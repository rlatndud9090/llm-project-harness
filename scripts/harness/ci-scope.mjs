#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TRAILER_KEY, parseGateTrailers } from "./gate-evidence.mjs";

// CI 게이트 모드 판정기. action.yml의 스코프 스텝이 실행하고, 결과 `mode`(check-only|full)를
// $GITHUB_OUTPUT에 기록하면 이후 스텝의 `if:`가 분기한다. `harness:check`(외부 npm 의존성 없는
// 순수 node 승인·정합 검사)는 어느 모드에서든 항상 돈다 — 모드가 정하는 건 의존성 설치와
// lint·build·test를 CI에서 다시 돌지 여부뿐이다.
//
// 정책 두 가지(action input `policy`, 결정 레지스트리 D-52):
// - `local-first`(기본값): 하네스 흐름은 push 전에 로컬 `gate.mjs`(check+lint+build+test)를 green으로
//   만든다. 그 gate가 검사한 트리를 commit-msg 훅이 `Harness-Gate: <tree>` trailer로 커밋에 남긴다
//   (gate-evidence.mjs). CI는 그 증거가 PR head 트리와 정확히 맞고, 머지 결과가 그 트리와 같고(브랜치가
//   최신 base를 포함), 로컬과 CI가 갈라질 수 있는 변경(의존성·lockfile·런타임 버전·CI 설정·대소문자만
//   바꾼 rename)이 PR에 없을 때만 full을 건너뛴다. 하나라도 어긋나면 full이다.
// - `full`: 예전 동작. docs/ 전용 변경만 check-only, 나머지는 full.
//
// 증거가 없거나 판정이 애매하면 언제나 full로 떨어진다(fail-safe — D-14). 그래서 아직 `/lph-init`을
// 다시 돌리지 않아 trailer를 남기지 못하는 저장소는 기본값이 바뀌어도 예전처럼 full로 돈다.
// 왜 harness:check는 항상 도는가: 단순 `paths-ignore`로 스킵하면 branch↔raw 정합·승인 원장 정합
// 같은 검사가 함께 누락된다(D-13).

export const POLICIES = new Set(["local-first", "full"]);
export const FULL_LABEL = "ci:full";

// 로컬 통과가 CI 통과를 보장하지 못하는 "환경" 파일. 하위 디렉터리(모노레포 패키지)도 basename으로
// 잡는다. 여기 걸리면 local-first에서도 full로 올린다.
const ENV_SENSITIVE_BASENAMES = new Set([
  ".gitmodules", // checkout 기본값은 submodules:false — 로컬엔 있고 CI엔 없다
  ".gitattributes", // LFS filter·eol이 checkout 결과를 바꾼다(checkout 기본값 lfs:false)
  ".pnpmfile.cjs",
  "bunfig.toml",
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "yarn.lock",
  ".yarnrc.yml",
  ".yarnrc",
  "bun.lock",
  "bun.lockb",
  ".nvmrc",
  ".node-version",
  ".tool-versions",
  ".npmrc",
]);
const ENV_SENSITIVE_PREFIXES = [".github/workflows/", ".github/actions/", "patches/", ".yarn/releases/", ".yarn/plugins/", ".yarn/patches/"];

export function isEnvSensitivePath(file) {
  if (ENV_SENSITIVE_PREFIXES.some((prefix) => file.startsWith(prefix))) return true;
  return ENV_SENSITIVE_BASENAMES.has(path.posix.basename(file));
}

// 변경 파일 목록 → 모드(`full` 정책의 docs-only 분기). 순수함수.
export function classifyChangeScope(changedFiles) {
  // 빈 목록(diff 실패·변경 없음 등 판정 불가)은 보수적으로 full.
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) return "full";
  // 모든 변경 파일이 docs/ 하위면 문서 전용 → check만.
  const allDocs = changedFiles.every((f) => f === "docs" || f.startsWith("docs/"));
  return allDocs ? "check-only" : "full";
}

// 대소문자만 바뀐 rename(`Foo.ts` → `foo.ts`). macOS 같은 대소문자 비구분 파일시스템에서는 로컬
// gate가 통과해도 Linux CI에서 import가 깨질 수 있어, 로컬 증거를 믿지 않는다.
export function caseOnlyRenames(renames) {
  return (Array.isArray(renames) ? renames : []).filter(
    ([from, to]) => typeof from === "string" && typeof to === "string" && from !== to && from.toLowerCase() === to.toLowerCase(),
  );
}

// 변경 경로들 가운데 대소문자만 다른 쌍. rename 감지 없이(--no-renames) 뽑은 목록이면 내용까지 바꾼 대소문자
// rename(git이 R이 아니라 D+A로 내는 경우)도 `Foo.js`(삭제)와 `foo.js`(추가)로 함께 들어와 여기 걸린다.
export function caseCollisions(files) {
  const seen = new Map();
  const pairs = [];
  for (const file of Array.isArray(files) ? files : []) {
    if (typeof file !== "string") continue;
    const key = file.toLowerCase();
    const prior = seen.get(key);
    if (prior !== undefined && prior !== file) pairs.push([prior, file]);
    else if (prior === undefined) seen.set(key, file);
  }
  return pairs;
}

// 정책·이벤트·변경·증거 → { mode, reason }. 순수함수(테스트가 이것만 import한다).
// - prFiles: PR 전체 변경(base...head three-dot). null이면 판정 불가.
// - renames: PR 전체 rename 쌍 [[from, to], ...].
// - mergedFiles: PR 커밋들이 부모별로 바꾼 파일(merge 커밋이 base에서 끌어온 변경 포함). 환경 파일 판정에만 쓴다.
// - fromFork: PR head 저장소가 base 저장소와 다르다(외부 기여자 — 하네스 흐름 밖이라 trailer를 믿지 않는다).
// - checkoutTree: CI가 실제로 검사할 트리(pull_request의 merge 커밋). 주어지면 headTree와 같아야 한다.
// - baseIsAncestor: PR base가 head의 조상인가(= 브랜치가 최신 base를 포함해 머지 결과 트리가 head 트리와 같다).
// - headTree: PR head 커밋의 tree 해시.
// - gateTrailers: PR 커밋들(base..head)의 Harness-Gate trailer 값.
export function decideGateMode({
  policy,
  event,
  labels = [],
  prFiles = null,
  renames = [],
  mergedFiles = [],
  fromFork = false,
  checkoutTree = null,
  baseIsAncestor = null,
  headTree = null,
  gateTrailers = [],
}) {
  const normalizedPolicy = policy ? String(policy).trim() : "local-first";
  if (!POLICIES.has(normalizedPolicy)) {
    return { mode: "full", reason: `알 수 없는 policy "${policy}" → full(fail-safe)` };
  }
  if (event !== "pull_request" && event !== "pull_request_target") {
    return { mode: "full", reason: `PR 이벤트가 아님(${event || "unknown"}) → full` };
  }
  if (!Array.isArray(prFiles) || prFiles.length === 0) {
    return { mode: "full", reason: "PR 변경 목록을 판정할 수 없음 → full(fail-safe)" };
  }

  const docsOnly = classifyChangeScope(prFiles) === "check-only";
  if (normalizedPolicy === "full") {
    return docsOnly
      ? { mode: "check-only", reason: "policy full: docs/ 전용 PR → check-only" }
      : { mode: "full", reason: "policy full: 코드 변경 → full" };
  }

  // local-first
  if (Array.isArray(labels) && labels.includes(FULL_LABEL)) {
    return { mode: "full", reason: `PR 라벨 ${FULL_LABEL} → full` };
  }
  if (docsOnly) {
    return { mode: "check-only", reason: "local-first: docs/ 전용 PR → check-only(lint·build·test 결과가 달라질 수 없음)" };
  }
  if (fromFork) {
    return { mode: "full", reason: "local-first: fork에서 온 PR → full(외부 기여자 커밋의 로컬 gate 증거는 믿지 않음)" };
  }
  // 환경 파일은 PR 전체로 본다. 이번 push 증분만 보면, 앞선 full이 취소·실패된 뒤 코드만 고친 push가
  // check-only로 green을 내 환경 변경이 한 번도 full로 통과하지 않은 채 묻힐 수 있다. base 동기화 merge가
  // 끌어온 lockfile 변경(mergedFiles)도 본다 — 로컬 node_modules가 옛 상태여도 gate는 통과할 수 있다.
  const sensitive = [...new Set([...prFiles, ...(Array.isArray(mergedFiles) ? mergedFiles : [])])].filter(isEnvSensitivePath);
  if (sensitive.length > 0) {
    const shown = sensitive.slice(0, 5).join(", ") + (sensitive.length > 5 ? ` 외 ${sensitive.length - 5}개` : "");
    return { mode: "full", reason: `local-first: PR에 환경 파일 변경(${shown}) → full(로컬과 CI 환경이 갈라질 수 있음)` };
  }
  const caseRenames = [...caseOnlyRenames(renames), ...caseCollisions(prFiles)];
  if (caseRenames.length > 0) {
    return { mode: "full", reason: `local-first: 대소문자만 다른 경로(${caseRenames[0][0]} ↔ ${caseRenames[0][1]}) → full(대소문자 비구분 로컬 FS와 CI가 다를 수 있음)` };
  }
  if (baseIsAncestor !== true) {
    return {
      mode: "full",
      reason:
        baseIsAncestor === false
          ? "local-first: 브랜치가 최신 base를 포함하지 않음 → full(머지 결과가 로컬에서 검증한 트리와 다름). base를 머지하고 gate를 돌린 뒤 커밋하면 다음 push부터 check-only"
          : "local-first: base 포함 여부를 판정할 수 없음 → full(fail-safe)",
    };
  }
  if (!headTree) {
    return { mode: "full", reason: "local-first: head 트리를 판정할 수 없음 → full(fail-safe)" };
  }
  if (checkoutTree && checkoutTree !== headTree) {
    return { mode: "full", reason: "local-first: CI가 검사할 머지 트리가 head 트리와 다름 → full(base가 그사이 움직였을 수 있음)" };
  }
  if (Array.isArray(gateTrailers) && gateTrailers.includes(headTree)) {
    return { mode: "check-only", reason: `local-first: 로컬 gate 증거(${TRAILER_KEY} ${headTree.slice(0, 12)})가 head 트리와 일치 → harness:check만` };
  }
  return {
    mode: "full",
    reason: `local-first: head 트리에 대한 로컬 gate 증거(${TRAILER_KEY} trailer) 없음 → full. gate.mjs를 마지막 커밋 트리 그대로 통과시키면 commit-msg 훅(/lph-init이 설치)이 trailer를 붙인다. full을 강제하려면 PR에 ${FULL_LABEL} 라벨을 달고 새로 push`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { mode, reason } = determineMode();
  writeOutput(mode);
  console.log(`[ci-scope] mode=${mode}`);
  console.log(`[ci-scope] reason: ${reason}`);
}

function determineMode() {
  const event = process.env.HARNESS_EVENT_NAME || "";
  const policy = process.env.HARNESS_CI_POLICY || "local-first";
  const base = process.env.HARNESS_PR_BASE_SHA || "";
  const head = process.env.HARNESS_PR_HEAD_SHA || "";
  const labels = parseLabels(process.env.HARNESS_PR_LABELS);
  const headRepo = process.env.HARNESS_PR_HEAD_REPO || "";
  const baseRepo = process.env.HARNESS_REPO || "";

  const isPr = event === "pull_request" || event === "pull_request_target";
  const ready = isPr && base && head;
  return decideGateMode({
    policy,
    event,
    labels,
    prFiles: ready ? diffFiles(`${base}...${head}`) : null,
    renames: ready ? diffRenames(`${base}...${head}`) : [],
    mergedFiles: ready ? commitFiles(`${base}..${head}`) : [],
    fromFork: Boolean(headRepo && baseRepo && headRepo.toLowerCase() !== baseRepo.toLowerCase()),
    // CI 러너에서만 본다(action이 HARNESS_VERIFY_CHECKOUT=1을 준다). pull_request의 기본 checkout은 merge 커밋이라
    // 그 트리가 곧 CI가 검사할 트리다. 로컬 실행에서는 HEAD가 아무 커밋이나 될 수 있어 보지 않는다.
    checkoutTree: ready && process.env.HARNESS_VERIFY_CHECKOUT === "1" ? revParse("HEAD^{tree}") : null,
    baseIsAncestor: ready ? ancestorState(base, head) : null,
    headTree: ready ? revParse(`${head}^{tree}`) : null,
    gateTrailers: ready ? collectGateTrailers(`${base}..${head}`) : [],
  });
}

function revParse(rev) {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", rev], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

// true/false = 판정됨, null = 판정 불가(sha가 로컬에 없음 등).
function ancestorState(ancestor, descendant) {
  if (!revParse(`${ancestor}^{commit}`) || !revParse(`${descendant}^{commit}`)) return null;
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], { stdio: "ignore" });
    return true;
  } catch (err) {
    return err?.status === 1 ? false : null;
  }
}

function collectGateTrailers(range) {
  try {
    const out = execFileSync("git", ["log", "--format=%B%x00", range], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    return out.split("\0").flatMap((message) => parseGateTrailers(message));
  } catch {
    return [];
  }
}

// 범위 안 각 커밋이 부모별로 바꾼 파일(-m: merge 커밋은 부모마다 diff → base에서 끌어온 변경도 나온다).
function commitFiles(range) {
  try {
    const out = execFileSync("git", ["-c", "core.quotePath=false", "log", "-m", "--no-renames", "--name-only", "--format=", range], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    return [...new Set(out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

function diffRenames(range) {
  try {
    const out = execFileSync("git", ["-c", "core.quotePath=false", "diff", "--name-status", "-M", range], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    return out
      .split(/\r?\n/)
      .filter((line) => /^R\d*\t/.test(line))
      .map((line) => line.split("\t").slice(1, 3));
  } catch {
    return [];
  }
}

function parseLabels(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function diffFiles(range) {
  try {
    // three-dot(base...head): merge-base부터 head까지 = PR이 도입한 변경.
    // core.quotePath=false: 비-ASCII 경로(예: 한글 wiki 섹션 파일 docs/wiki/<섹션>.md)를
    // 따옴표+이스케이프로 내보내면 startsWith("docs/")가 깨진다. 끄면 UTF-8 경로 그대로 나온다.
    // --no-renames: rename을 "원래 경로 삭제 + 새 경로 추가"로 낸다. 기본 rename 감지는 원래 경로를 숨겨,
    // src/→docs/ 이동이 docs-only로, patches/ 밖으로의 이동이 환경 변경 없음으로 오판된다.
    const out = execFileSync("git", ["-c", "core.quotePath=false", "diff", "--no-renames", "--name-only", range], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    // sha가 로컬에 없거나(fork·shallow) diff가 실패하면 판정 불가.
    return null;
  }
}

function writeOutput(mode) {
  const outFile = process.env.GITHUB_OUTPUT;
  if (!outFile) return;
  try {
    fs.appendFileSync(outFile, `mode=${mode}\n`);
  } catch (err) {
    console.error(`[ci-scope] failed to write GITHUB_OUTPUT: ${err.message}`);
  }
}

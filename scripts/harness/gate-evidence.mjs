#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 로컬 gate 증거(evidence). CI가 PR push마다 full gate를 반복하지 않아도 되는 근거를 남긴다.
//
// 흐름(결정 레지스트리 D-52·D-53):
// 1. 로컬 `gate.mjs`가 full(check+lint+build+test)로 통과하면, 검사한 작업 트리 내용의 tree 해시를
//    git 디렉터리 안 스탬프 파일에 한 줄 덧붙인다(커밋되지 않는 로컬 파일, 워크트리 전체 공유).
// 2. commit-msg 훅(`/lph-init`이 설치)이 이 파일의 `trailer` 서브커맨드를 부른다. 커밋될 트리가
//    스탬프에 있으면 커밋 메시지에 `Harness-Gate: <tree>` trailer를 붙이고, 없으면 (amend 등으로
//    남은) 옛 trailer를 지운다. 사람·에이전트는 이 trailer를 손으로 쓰지 않는다.
// 3. CI(`ci-scope.mjs`, policy local-first)는 PR head 트리와 같은 값의 trailer가 PR 커밋에 있을 때만
//    lint·build·test를 건너뛴다. 증거가 없거나 다르면 full이다(판정 불가 = full, D-14).
//
// 스탬프 키를 "커밋 트리"가 아니라 "작업 트리 전체(미추적·비무시 파일 포함)"로 잡는 이유: gate는
// 작업 트리에서 돈다. 새 소스 파일을 만들고 git add를 빠뜨린 채 커밋하면, 로컬 gate는 그 파일이 있는
// 상태로 통과했지만 커밋에는 파일이 없다. 작업 트리 기준 키는 이 경우 커밋 트리와 달라져 trailer가
// 붙지 않고, CI가 full로 잡아낸다. 무관한 파일을 커밋에서 뺀 경우도 같은 이유로 full이 된다(안전한 쪽).

export const TRAILER_KEY = "Harness-Gate";
const STAMP_HEADER = "lph-gate-pass v1";
const STAMP_LIMIT = 200;
const TRAILER_LINE_RE = new RegExp(`^${TRAILER_KEY}:\\s*([0-9a-f]{40,64})\\s*$`, "gim");

function git(args, options = {}) {
  return execFileSync("git", args, {
    cwd: options.cwd ?? process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: options.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

// 공용 git 디렉터리(워크트리 전체가 공유). 메인 워크트리에서 상대경로(.git)로 나오는 버전도 있어
// cwd 기준으로 절대화한다.
export function commonGitDir(cwd = process.cwd()) {
  try {
    const dir = git(["rev-parse", "--git-common-dir"], { cwd });
    return dir ? path.resolve(cwd, dir) : null;
  } catch {
    return null;
  }
}

export function stampFilePath(cwd = process.cwd()) {
  const dir = commonGitDir(cwd);
  return dir ? path.join(dir, "lph", "gate-pass") : null;
}

// 지금 작업 트리 내용(추적 파일의 미커밋 수정·삭제 + 미추적 비무시 파일)의 tree 해시.
// 실제 index를 건드리지 않도록 index를 임시 파일로 복사해(stat 캐시 재사용으로 빠름) 거기에
// `git add -A`한 뒤 write-tree한다. 실패하면 { tree: null, error }.
export function workingTreeHash(cwd = process.cwd()) {
  let tmpDir = null;
  try {
    const indexPath = path.resolve(cwd, git(["rev-parse", "--git-path", "index"], { cwd }));
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lph-gate-index-"));
    const tmpIndex = path.join(tmpDir, "index");
    if (fs.existsSync(indexPath)) {
      fs.copyFileSync(indexPath, tmpIndex);
      // racy-git 보호를 지킨다: git은 "파일 mtime ≥ index 파일 mtime"인 항목을 stat만 믿지 않고 다시 해싱한다.
      // 복사본 mtime이 "지금"이 되면 그 보호가 꺼져, 같은 초에 같은 크기로 바뀐 파일을 옛 내용으로 해싱한다
      // (검사하지 않은 트리를 스탬프하는 오류). 원본보다 2초 과거로 맞춰 racy 판정을 원본 이상으로 보수적으로 한다.
      const { atime, mtime } = fs.statSync(indexPath);
      const earlier = new Date(mtime.getTime() - 2000);
      fs.utimesSync(tmpIndex, atime, earlier);
    }
    const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    // submodule은 트리에 커밋 포인터(gitlink)로만 들어간다. submodule 작업 트리의 미커밋 수정·미추적 파일은
    // 해시에 안 잡히므로, 그 상태로 통과한 gate를 수정이 빠진 커밋 트리의 증거로 남기면 안 된다.
    const dirtySubmodules = git(["status", "--porcelain=v2", "--ignore-submodules=none"], { cwd })
      .split("\n")
      .map((line) => line.match(/^[12] \S{2} S[.C]([.M])([.U]) .* (\S+)$/))
      // porcelain v2 submodule 필드 S<c><m><u>: m=M(추적 파일 수정), u=U(미추적 파일). c(커밋 이동)는 gitlink로 잡힌다.
      .filter((match) => match && (match[1] === "M" || match[2] === "U"))
      .map((match) => match[3]);
    if (dirtySubmodules.length > 0) {
      return { tree: null, error: `submodule 작업 트리에 커밋되지 않은 변경이 있음(${dirtySubmodules.join(", ")}) — submodule을 커밋하거나 되돌린 뒤 gate를 다시 돌리세요` };
    }
    git(["add", "-A"], { cwd, env });
    return { tree: git(["write-tree"], { cwd, env }), error: null };
  } catch (err) {
    return { tree: null, error: firstLine(err) };
  } finally {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// 커밋될 트리(현재 index). commit-msg 훅 안에서는 git이 부분 커밋용 임시 index를 GIT_INDEX_FILE로
// 넘기므로, 상속한 env 그대로 write-tree하면 정확히 커밋될 내용이 나온다.
export function indexTreeHash(cwd = process.cwd()) {
  try {
    return git(["write-tree"], { cwd });
  } catch {
    return null;
  }
}

export function treeChangedPaths(fromTree, toTree, cwd = process.cwd()) {
  try {
    const out = git(["-c", "core.quotePath=false", "diff", "--name-only", fromTree, toTree], { cwd });
    return out ? out.split("\n").filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function readStamps(cwd = process.cwd()) {
  const file = stampFilePath(cwd);
  if (!file || !fs.existsSync(file)) return [];
  try {
    return fs
      .readFileSync(file, "utf8")
      .split("\n")
      .map((line) => line.trim().split(/\s+/)[0])
      .filter((tree) => /^[0-9a-f]{40,64}$/.test(tree));
  } catch {
    return [];
  }
}

export function hasStamp(tree, cwd = process.cwd()) {
  return Boolean(tree) && readStamps(cwd).includes(tree);
}

// 한 줄 append(작은 쓰기는 원자적이라 병렬 워크트리의 gate가 동시에 끝나도 줄이 섞이지 않는다).
// 줄 수가 한도를 넘을 때만 최근 것만 남겨 임시 파일→rename으로 정리한다.
export function recordStamp(tree, cwd = process.cwd()) {
  const file = stampFilePath(cwd);
  if (!file || !tree) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, `# ${STAMP_HEADER}\n`, "utf8");
  fs.appendFileSync(file, `${tree} ${new Date().toISOString()}\n`, "utf8");
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((line) => /^[0-9a-f]{40,64}\s/.test(line));
  if (lines.length > STAMP_LIMIT) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `# ${STAMP_HEADER}\n${lines.slice(-STAMP_LIMIT).join("\n")}\n`, "utf8");
    fs.renameSync(tmp, file);
  }
  return true;
}

// 커밋 메시지 본문에서 Harness-Gate trailer 값들.
export function parseGateTrailers(message) {
  const values = [];
  for (const match of String(message).matchAll(TRAILER_LINE_RE)) values.push(match[1].toLowerCase());
  return values;
}

// commit-msg 훅 본체. 메시지 파일을 제자리에서 고친다. 어떤 실패도 커밋을 막지 않는다(증거는
// 최적화일 뿐 — trailer가 없으면 CI가 full로 돈다).
export function applyTrailer(messagePath, cwd = process.cwd()) {
  let message;
  try {
    message = fs.readFileSync(messagePath, "utf8");
  } catch {
    return "skipped";
  }
  const tree = indexTreeHash(cwd);
  const stamped = hasStamp(tree, cwd);
  // 옛 trailer(amend·cherry-pick·메시지 재사용)는 항상 걷어낸다 — 다른 트리를 가리키는 증거가 남으면
  // CI가 어차피 무시하지만, 사람이 읽을 때 오해를 부른다.
  const stripped = message.replace(new RegExp(`^${TRAILER_KEY}:.*(?:\\r?\\n|$)`, "gim"), "");
  if (!stamped) {
    if (stripped !== message) fs.writeFileSync(messagePath, stripped, "utf8");
    return "no-stamp";
  }
  fs.writeFileSync(messagePath, stripped, "utf8");
  try {
    git(["interpret-trailers", "--in-place", "--if-exists", "replace", "--trailer", `${TRAILER_KEY}: ${tree}`, messagePath], { cwd });
  } catch {
    // interpret-trailers가 없거나 실패하면 끝에 문단을 하나 더해 직접 붙인다.
    const body = stripped.replace(/\s+$/, "");
    fs.writeFileSync(messagePath, `${body}\n\n${TRAILER_KEY}: ${tree}\n`, "utf8");
  }
  return "added";
}

function firstLine(err) {
  const text = String(err?.stderr || err?.message || err || "").trim();
  return text.split("\n")[0] || "unknown error";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [command, arg] = process.argv.slice(2);
  if (command === "trailer") {
    // commit-msg 훅: 실패해도 exit 0(커밋을 막지 않는다).
    try {
      if (arg) applyTrailer(arg);
    } catch {
      // 증거 부착 실패는 무시 — CI가 full로 돈다.
    }
    process.exit(0);
  } else if (command === "status") {
    const { tree, error } = workingTreeHash();
    const head = (() => {
      try {
        return git(["rev-parse", "HEAD^{tree}"]);
      } catch {
        return null;
      }
    })();
    console.log(`[gate-evidence] stamp file: ${stampFilePath() ?? "(not a git repo)"}`);
    console.log(`[gate-evidence] working tree: ${tree ?? `unknown (${error})`} ${tree && hasStamp(tree) ? "(stamped)" : "(not stamped)"}`);
    console.log(`[gate-evidence] HEAD tree:    ${head ?? "unknown"} ${head && hasStamp(head) ? "(stamped)" : "(not stamped)"}`);
    process.exit(0);
  } else {
    console.error("usage: gate-evidence.mjs trailer <commit-msg-file> | status");
    process.exit(2);
  }
}

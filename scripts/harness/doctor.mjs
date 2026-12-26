#!/usr/bin/env node
// `/lph-doctor` 엔진. 소비 프로젝트 루트(REPO_ROOT = process.cwd())에서 실행해 하네스
// 정합 상태를 진단한다: 이 프로젝트가 마지막으로 정합한 버전(`.harness.json`의 version)과
// 설치된 플러그인 버전(`.claude-plugin/plugin.json`)을 비교하고, 그 사이에 낀 버전의 소비자
// 정합 조치(`harness/reconcile.md`)를 골라 제시한다. 진단 도구이므로 항상 exit 0로 끝난다
// (게이트가 아니다 — 스킬/에이전트가 출력을 읽고 /lph-init 재실행 등 조치를 오케스트레이션한다).
import {
  compareVersions,
  harnessPath,
  isHarnessRepository,
  pathExists,
  readPluginVersion,
  readText,
  repoPath,
} from "./lib.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { auditWorkflows, formatFindings } from "./ci-audit.mjs";
import { knowledgeStatus } from "./knowledge-lib.mjs";

const pluginVersion = readPluginVersion();

// Provider repo doesn't adopt itself (no .harness.json). Doctor targets consumers.
if (isHarnessRepository()) {
  console.log("[lph-doctor] status=provider");
  console.log(`- 이 저장소는 하네스 provider입니다(플러그인 v${pluginVersion ?? "?"}). doctor는 소비 프로젝트에서 실행합니다.`);
  console.log("- 소비 프로젝트에서 /lph-doctor를 실행해 버전 정합을 진단하세요.");
  process.exit(0);
}

// ─── 소비자 마지막 정합 버전 ────────────────────────────────────────────────
const flagPath = repoPath(".harness.json");
let lastSynced = null;
let flagState = "missing";
if (pathExists(flagPath)) {
  try {
    const flag = JSON.parse(readText(flagPath));
    if (flag && typeof flag === "object" && typeof flag.version === "string" && flag.version) {
      lastSynced = flag.version;
      flagState = "ok";
    } else {
      flagState = "no-version";
    }
  } catch {
    flagState = "malformed";
  }
}

function emit(status, lines) {
  console.log(`[lph-doctor] status=${status}`);
  for (const line of lines) console.log(line);
  // Active checks run on EVERY consumer path (version-independent). Only the provider
  // path above bypasses emit(), which is correct — the provider repo keeps its own
  // settings.local.json for self-editing and must not be nagged.
  for (const line of bgIsolationWarning()) console.log(line);
  for (const line of knowledgeLines()) console.log(line);
  for (const line of hookLines()) console.log(line);
  for (const line of ciLines()) console.log(line);
}

// 훅 점검(버전 무관·진단만). local-first CI의 절감은 commit-msg 훅이 붙이는 Harness-Gate trailer에
// 달려 있다 — 훅이 없거나, 옛 버전이라 증거 단계가 없거나, 구운 엔진 경로가 정리됐으면 CI가 매번
// full로 돈다(안전하지만 분 절감이 없다). 줄은 `- 훅:` 접두.
function hookLines() {
  let hooksDir;
  let commonDir;
  try {
    const opts = { cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
    hooksDir = path.resolve(process.cwd(), execFileSync("git", ["rev-parse", "--git-path", "hooks"], opts).trim());
    commonDir = path.resolve(process.cwd(), execFileSync("git", ["rev-parse", "--git-common-dir"], opts).trim());
  } catch {
    return [];
  }
  const relToCommon = path.relative(commonDir, hooksDir);
  const outside = relToCommon.startsWith("..") || path.isAbsolute(relToCommon);
  // 실제로 증거를 붙이는지는 훅 본문으로 판단한다 — 위치(core.hooksPath 밖)나 marker 유무만 보면, 안내대로 훅
  // 매니저에 줄을 이어 붙인 저장소에도 오탐을 낸다. husky v9(.husky/_)는 사용자가 .husky/commit-msg를 편집한다.
  const candidates = [path.join(hooksDir, "commit-msg")];
  if (path.basename(hooksDir) === "_" && path.basename(path.dirname(hooksDir)) === ".husky") {
    candidates.push(path.join(path.dirname(hooksDir), "commit-msg"));
  }
  const bodies = candidates.filter((file) => fs.existsSync(file)).map((file) => ({ file, body: readText(file) }));
  const withEvidence = bodies.find(({ body }) => body.includes("gate-evidence.mjs"));
  if (withEvidence) {
    const engine =
      withEvidence.body.match(/^\s*LPH_ENGINE="([^"]+)"/m)?.[1] ??
      withEvidence.body.match(/node "([^"]+)[\\/]gate-evidence\.mjs"/)?.[1] ??
      null;
    if (engine && !engine.includes("$") && !fs.existsSync(engine)) {
      return [`- 훅: 훅에 구운 엔진 경로가 사라졌습니다(${engine}) — 플러그인 갱신으로 옛 버전이 정리됐습니다. /lph-init을 다시 실행해 훅을 다시 구우세요.`];
    }
    return [];
  }
  if (outside) {
    return [
      `- 훅: core.hooksPath가 git 디렉터리 밖(${hooksDir})이고 commit-msg에 증거 단계(gate-evidence.mjs)가 없습니다 — CI가 로컬 gate 증거를 못 받아 매번 full로 돕니다. /lph-init 출력의 안내 블록을 훅 매니저의 commit-msg에 이어 붙이세요.`,
    ];
  }
  if (bodies.length === 0) {
    return ["- 훅: commit-msg 훅이 없습니다 — 로컬 gate 증거(Harness-Gate trailer)가 커밋에 안 붙어 CI가 매번 full로 돕니다. /lph-init을 다시 실행하세요(--no-git-hooks로 뺐다면 의도된 상태)."];
  }
  if (bodies.some(({ body }) => body.includes("llm-project-harness commit-msg"))) {
    return ["- 훅: commit-msg 훅이 옛 버전이라 로컬 gate 증거를 붙이지 않습니다 — /lph-init을 다시 실행하면 CI local-first 절감이 켜집니다."];
  }
  return ["- 훅: commit-msg 훅이 하네스 것이 아니고 증거 단계(gate-evidence.mjs trailer)도 없습니다 — /lph-init 출력의 줄을 이어 붙이지 않으면 CI가 매번 full로 돕니다."];
}

// CI 분 낭비 감사(ci-audit.mjs). high/medium만 짧게 보여 주고, 전체는 CLI로 안내한다.
const CI_AUDIT_CLI = `node "${harnessPath("scripts", "harness", "ci-audit.mjs")}"`;
function ciLines() {
  let findings;
  try {
    findings = auditWorkflows(process.cwd()).findings;
  } catch {
    return [];
  }
  const important = findings.filter((f) => f.severity !== "info");
  if (important.length === 0) return [];
  return [
    `- CI: GitHub Actions 분 낭비 형태 ${important.length}건(전체: ${CI_AUDIT_CLI})`,
    ...formatFindings(important, { prefix: "  · " }).slice(0, 8),
  ];
}

// 지식 계층(docs/knowledge) 점검. bgIsolation과 마찬가지로 모든 소비자 경로·버전 무관으로
// 돌고 진단만 한다(exit 0). 상태 판정은 knowledge-lib의 knowledgeStatus() 하나만 쓴다.
// 줄은 항상 `- 지식:` 접두의 짧은 한국어 한두 줄이다.
// 실제 절대경로로 찍는다 — 출력을 그대로 복사해 실행하는 셸에서는 ${CLAUDE_PLUGIN_ROOT}가 확장되지 않는다.
const KNOWLEDGE_CLI = `node "${harnessPath("scripts", "harness", "knowledge.mjs")}"`;
const BOOTSTRAP_THRESHOLD = 5; // final 단위가 이 수를 넘으면 소급 부트스트랩을 권한다
function knowledgeLines() {
  let status;
  try {
    status = knowledgeStatus();
  } catch {
    return []; // 진단 도구는 지식 계층 파싱 실패로 죽지 않는다
  }
  if (status.state === "bootstrap-in-progress") {
    return [
      "- 지식: 소급 부트스트랩 진행 중입니다 — bootstrap 브랜치에서 이어가세요.",
      `  상태 확인: ${KNOWLEDGE_CLI} bootstrap status · 재개: /knowledge-distill --bootstrap`,
    ];
  }
  if (status.marker) {
    const base = `- 지식: 활성(항목 ${status.activeCount}건 · final 단위 ${status.finalUnitCount}).`;
    if (status.pendingCount < 1) return [base];
    return [
      `${base} 기록 대기 ${status.pendingCount}건.`,
      "  → /knowledge-distill --consolidate 로 정리하세요.",
    ];
  }
  const lines = [];
  if (status.legacyGotchasFiles.length) {
    lines.push(
      `- 지식: 다른 형식의 gotchas 파일 감지(${status.legacyGotchasFiles.join(", ")}) — 부트스트랩 시드 소스로 흡수할 수 있습니다(파일은 건드리지 않습니다).`,
    );
  }
  lines.push(
    status.finalUnitCount > BOOTSTRAP_THRESHOLD
      ? `- 지식: 미활성(final 단위 ${status.finalUnitCount}건). 이력이 있으니 /knowledge-distill --bootstrap 으로 소급 활성화를 권합니다.`
      : `- 지식: 미활성(final 단위 ${status.finalUnitCount}건). 이력이 적으니 ${KNOWLEDGE_CLI} seed 로 바로 시작하세요.`,
  );
  return lines;
}

// Active check: a consumer repo whose EFFECTIVE worktree.bgIsolation is "none" has
// background-session worktree isolation turned OFF — so a background session gets a
// "work in place / Skip EnterWorktree" instruction and kickoff makes the branch in the
// main working tree instead of isolating (the exact work-in-place symptom). Since v2.9.0
// init no longer writes this key, but a key seeded by an older init survives the
// additive merge, so we read the files and flag it regardless of version drift. Default
// (key absent) is isolate — removing the key restores isolation. We compute the EFFECTIVE
// value the way Claude Code merges settings — settings.local.json overrides
// settings.json — so a base "none" that local flips back to isolate does NOT nag, and we
// warn once against the source that actually wins. (user-level ~/.claude is out of a
// repo-scoped tool's reach; noted in the message.)
function bgIsolationWarning() {
  let effective; // last string value wins → local after base
  let source = null;
  for (const rel of [
    [".claude", "settings.json"],
    [".claude", "settings.local.json"], // higher precedence — read last
  ]) {
    const p = repoPath(...rel);
    if (!pathExists(p)) continue;
    let settings;
    try {
      settings = JSON.parse(readText(p));
    } catch {
      continue; // malformed settings — not this tool's job to parse-fail on
    }
    const value = settings?.worktree?.bgIsolation;
    if (typeof value === "string") {
      effective = value;
      source = rel.join("/");
    }
  }
  if (effective !== "none") return [];
  return [
    `- ⚠ ${source}의 worktree.bgIsolation="none"이 유효 설정입니다 — background 세션 워크트리 격리가 꺼져 있습니다.`,
    `  이 상태에서는 kickoff이 워크트리로 격리하지 않고 주 워킹트리에서 브랜치를 만듭니다(work-in-place).`,
    `  이 키를 제거해 기본값(isolate)으로 되돌리세요(v2.9.0부터 init은 이 키를 심지 않습니다). user-level ~/.claude 설정은 이 진단 범위 밖입니다.`,
  ];
}

// ─── uninitialized: 아직 한 번도 정합 안 됨 → /lph-init ──────────────────────
if (lastSynced === null) {
  const why =
    flagState === "missing"
      ? ".harness.json 플래그가 없습니다(이 레포는 아직 하네스를 적용하지 않았습니다)."
      : flagState === "malformed"
        ? ".harness.json이 유효한 JSON이 아닙니다."
        : ".harness.json에 version 필드가 없습니다.";
  emit("uninitialized", [
    `- ${why}`,
    `- 설치된 플러그인: v${pluginVersion ?? "(읽기 실패)"}`,
    "- 권장: /lph-init 을 실행해 배선을 심고 마지막 정합 버전을 기록하세요(먼저 --dry-run).",
    "  (마켓플레이스 미등록이면: /plugin marketplace add rlatndud9090/llm-project-harness 먼저)",
  ]);
  process.exit(0);
}

// ─── 플러그인 버전을 못 읽으면 비교 불가 ────────────────────────────────────
if (pluginVersion === null) {
  emit("undecidable", [
    `- 마지막 정합: v${lastSynced}`,
    "- 설치된 플러그인 버전을 읽지 못했습니다(.claude-plugin/plugin.json). 플러그인 설치를 확인하세요.",
  ]);
  process.exit(0);
}

const cmp = compareVersions(pluginVersion, lastSynced); // 1: plugin newer(behind), 0: fresh, -1: ahead, null: undecidable

if (cmp === null) {
  emit("undecidable", [
    `- 마지막 정합: v${lastSynced} · 설치된 플러그인: v${pluginVersion}`,
    "- 두 버전을 dotted-numeric으로 비교할 수 없습니다(프리릴리스 태그 등). 수동 확인하세요.",
  ]);
  process.exit(0);
}

if (cmp === 0) {
  emit("fresh", [
    `- 마지막 정합 == 설치된 플러그인: v${pluginVersion}. 정합 상태입니다.`,
    "- (선택) 산출물 게이트 재확인: /artifact-validation (또는 sh .git/hooks/pre-commit).",
  ]);
  process.exit(0);
}

if (cmp === -1) {
  emit("ahead", [
    `- 마지막 정합: v${lastSynced} > 설치된 플러그인: v${pluginVersion}.`,
    "- 이 레포 배선이 설치된 플러그인보다 앞섭니다. 플러그인을 갱신하세요:",
    "  /plugin marketplace update llm-project-harness",
  ]);
  process.exit(0);
}

// ─── behind: 버전 범프 감지 → 그 사이 정합 조치 제시 ─────────────────────────
const ledgerPath = harnessPath("harness", "reconcile.md");
const entries = pathExists(ledgerPath) ? parseReconcile(readText(ledgerPath)) : [];
// (lastSynced, pluginVersion] 구간의 항목만.
const applicable = entries.filter((e) => {
  const gtSynced = compareVersions(e.version, lastSynced);
  const lePlugin = compareVersions(e.version, pluginVersion);
  return gtSynced === 1 && (lePlugin === 0 || lePlugin === -1);
});

const wiringNeeded = applicable.some((e) => e.bullets.some((b) => b.startsWith("- (배선)")));
const artifactActions = applicable.flatMap((e) =>
  e.bullets.filter((b) => b.startsWith("- (산출물)")).map((b) => `  [v${e.version}] ${b}`),
);

const lines = [
  `- 마지막 정합: v${lastSynced} → 설치된 플러그인: v${pluginVersion} (버전 범프 감지).`,
  `- 정합 조치 (v${lastSynced} 이후 ~ v${pluginVersion}):`,
];
if (applicable.length === 0) {
  lines.push("  (reconcile 원장에 해당 구간 항목이 없습니다 — 안전상 /lph-init 재실행을 권장합니다.)");
} else {
  for (const e of applicable) {
    lines.push(`  ## ${e.version}`);
    for (const b of e.bullets) lines.push(`  ${b}`);
  }
}
lines.push("");
if (wiringNeeded || applicable.length === 0) {
  lines.push("- 권장(배선): /lph-init 재실행 → 훅 재-bake·.harness.json version 갱신(먼저 --dry-run). 재실행 후 /lph-doctor가 status=fresh면 완료.");
}
if (artifactActions.length) {
  lines.push("- 권장(산출물, 프로젝트가 손으로 반영):");
  for (const a of artifactActions) lines.push(a);
}
emit("behind", lines);
process.exit(0);

// ─── reconcile.md 파서 ──────────────────────────────────────────────────────
// `## <x.y.z>` 헤딩과 그 아래 `- (…)` 불릿(줄바꿈된 연속 줄은 이어붙임)을 수집한다.
// 다른 헤딩(`#`~`######`)이나 `---`를 만나면 현재 버전 블록을 닫는다.
function parseReconcile(text) {
  const entries = [];
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const trimmed = line.trim();
    const h = /^##\s+(\d+\.\d+\.\d+)\s*$/.exec(trimmed);
    if (h) {
      cur = { version: h[1], bullets: [] };
      entries.push(cur);
      continue;
    }
    if (/^#{1,6}\s/.test(trimmed) || trimmed === "---") {
      cur = null;
      continue;
    }
    if (!cur) continue;
    if (/^-\s+/.test(trimmed)) {
      cur.bullets.push(trimmed);
    } else if (trimmed && cur.bullets.length) {
      cur.bullets[cur.bullets.length - 1] += ` ${trimmed}`;
    }
  }
  return entries;
}

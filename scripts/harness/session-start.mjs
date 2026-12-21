#!/usr/bin/env node
// Plugin SessionStart hook (llm-project-harness).
//
// Fires at the start of every Claude Code session in which the plugin is
// enabled. It is scoped by the project root flag `.harness.json`: only a repo
// that has adopted the harness (via `/lph-init`, which writes that file)
// gets the harness session-start protocol injected. In any other repo this
// stays completely silent, so a globally-enabled plugin never intrudes on
// projects that do not opt in.
//
// Contract: stdout is added to the session context. Always exit 0 — a
// SessionStart hook must never wedge a session. Any error fails open (silent).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

try {
  main();
} catch {
  // fail open: never block or noise a session on a hook bug
}
process.exit(0);

function main() {
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const flagPath = path.join(projectDir, ".harness.json");
  if (!fs.existsSync(flagPath)) return; // not a harness project — stay silent

  let flag = {};
  try {
    flag = JSON.parse(fs.readFileSync(flagPath, "utf8"));
  } catch {
    // malformed flag: still announce harness mode, just without version detail
  }
  const version = typeof flag.version === "string" ? ` v${flag.version}` : "";

  const branch = currentBranch(projectDir);
  const workUnit = branch && /^(feature|bugfix|chore)\//.test(branch)
    ? `docs/raw/${branch}/`
    : null;

  const lines = [
    `이 저장소는 LLM Project Harness${version}를 적극 활용합니다 (.harness.json 감지).`,
    "세션 시작 순서를 따르세요:",
    "1. AGENTS.md",
    "2. docs/wiki/index.md (현재 프로젝트 방향)",
  ];
  if (workUnit) {
    lines.push(
      `3. 현재 브랜치 ${branch} → ${workUnit} 의 state.md를 가장 먼저 읽어 stage·승인 여부를 확인`,
      "4. 필요한 만큼만 prd.md / adr.md / notes.md",
    );
  } else {
    lines.push(
      "3. 브랜치가 main이면 wiki index에서 관련 raw link만 따라가기",
    );
  }
  lines.push(
    "열린 요청은 /lph:next-feature, 확정 작업은 /lph:kickoff → prd-helper,",
    "사전 승인된 구현은 feature-develop, PR 차례면 make-pr로 진입합니다.",
  );

  // 모델·effort 라우팅. 플러그인은 세션 모델을 설정할 수 없어(lph-init이 소비 settings에 기본값을
  // 넣는다) 위임 티어 규칙만 여기서 상시 안내한다. 정본은 harness/guides/model-routing.md.
  const routingGuide = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "harness", "guides", "model-routing.md");
  lines.push(
    `모델·effort 라우팅(정본 ${routingGuide}): 하네스 권장 세션 기본은 Opus 5.5 + high.`,
    "Agent 위임·Workflow agent()에는 model·effort를 명시하고 opus·sonnet만 쓴다(haiku·low·max 금지, 애매하면 한 단계 위).",
    "단 lph 역할 에이전트(architect·reviewer·researcher 등)는 frontmatter 고정값을 쓰므로 생략하고, 의도적으로 올릴 때만 준다(예: 계획 확정 직전 reviewer xhigh).",
    "- opus xhigh: 적대적 검증·최종 판정·원인 모를 디버깅·되돌리기 어려운 설계·중요한 계획서 확정",
    "- opus high: 다파일 구현·리뷰 finder·설계/계획/종합 · opus medium: 범위 정해진 구현·코드 읽기·지적별 일반 검증",
    "- sonnet high: 테스트 작성·넓은 조사(\"웹 검색으로 최신 확인, 학습 지식 의존 금지\" 명시)·긴 실행(\"끝까지 완료\" 명시) · sonnet medium: 수집·정형 수정·검사 실행",
    "티어는 fan-out 폭과 별개다 — 위임 비용 규율(명백히 작으면 메인 직접)은 그대로.",
  );

  // 이미 전용 워크트리 안(격리됨)이면 kickoff이 재격리하지 않도록 미리 신호한다. remote-control
  // --spawn worktree는 on-demand 세션마다 워크트리를 만들어 세션이 시작부터 격리돼 있는데,
  // 그 상태에서 kickoff이 EnterWorktree로 "다시" 격리하려 들면 도구가 "이미 워크트리 세션"이라
  // 거부한다. git 사실(linked worktree)로만 판정하므로 격리 방법(remote-control·EnterWorktree)에
  // 무관하다.
  if (isLinkedWorktree(projectDir)) {
    lines.push(
      "※ 이미 전용 워크트리 안입니다(격리됨 · remote-control --spawn worktree 등). " +
        "/lph:kickoff 시 EnterWorktree로 다시 격리하지 마세요 — 이미 격리돼 있어 재격리는 거부됩니다. " +
        "브랜치가 이미 feature|bugfix|chore/<slug>면 그대로 kickoff, 임의 이름이면 이 워크트리 안에서 --checkout으로 맞춥니다.",
    );
  }

  // 소급 부트스트랩이 진행 중이면 한 줄만 알린다. bootstrap.md 하나의 frontmatter만 읽는
  // O(1) 확인이고(지식 카탈로그를 파싱하지 않는다), 평소엔 0줄이다. 훅 자립 원칙대로 엔진을
  // import하지 않고 직접 읽으며, 실패하면 조용히 넘어간다.
  if (bootstrapInProgress(projectDir)) {
    lines.push(
      "※ 지식 계층 소급 부트스트랩이 진행 중입니다(docs/knowledge/bootstrap.md). 이어가려면 /knowledge-distill --bootstrap, 상태는 knowledge.mjs bootstrap status.",
    );
  }

  // 배선 신선도 넛지. 플러그인(엔진·스킬·훅)은 마켓플레이스로 자동 갱신되지만,
  // /lph-init이 소비 레포에 직접 커밋한 "배선"(git훅의 baked 절대경로·CI 워크플로·
  // .harness.json·settings)은 자동으로 안 바뀐다. 설치된 플러그인 버전이 이 저장소에
  // 마지막으로 새긴 배선 버전(.harness.json version)보다 새로우면, 재실행을 권한다.
  // 재실행하면 flag version이 올라가 넛지가 저절로 사라진다. 로컬 비교라 네트워크 없음.
  const pluginVersion = readPluginVersion();
  if (pluginVersion && typeof flag.version === "string" && isNewerVersion(pluginVersion, flag.version)) {
    lines.push(
      `※ 플러그인이 v${pluginVersion}로 업데이트됐습니다(이 저장소 배선은 v${flag.version}). ` +
        "배선(git훅·CI·.harness.json)이 뒤처졌을 수 있으니 /lph-init을 다시 실행해 갱신하세요(먼저 --dry-run으로 확인).",
    );
  }

  process.stdout.write(lines.join("\n") + "\n");
}

function bootstrapInProgress(projectDir) {
  try {
    const text = fs.readFileSync(path.join(projectDir, "docs", "knowledge", "bootstrap.md"), "utf8");
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    return front ? /^status:\s*["']?in-progress["']?\s*$/m.test(front[1]) : false;
  } catch {
    return false;
  }
}

// 이 훅 스크립트는 플러그인 안에 있으므로, 두 단계 위가 플러그인 루트다.
function readPluginVersion() {
  try {
    const manifest = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".claude-plugin", "plugin.json");
    const v = JSON.parse(fs.readFileSync(manifest, "utf8")).version;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

// 순수 숫자 dotted 버전만 비교한다(2.0.0 > 1.1.0). 파싱 불가(프리릴리스 태그 등)면
// 조용히 비교를 포기해(false) 애매한 넛지를 내지 않는다.
function isNewerVersion(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return false;
    if (x !== y) return x > y;
  }
  return false;
}

function currentBranch(cwd) {
  try {
    return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

// True when cwd is a linked git worktree (already isolated) rather than the main
// working tree. Mirrors lib.mjs isLinkedWorktree but stays self-contained — this hook
// intentionally imports nothing from the engine so a bug here can never wedge a
// session (fail open). A linked worktree's per-worktree git dir differs from the
// shared common dir; in the main worktree they coincide. Any error reads as false.
function isLinkedWorktree(cwd) {
  try {
    const gitDir = execFileSync("git", ["rev-parse", "--git-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const commonDir = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!gitDir || !commonDir) return false;
    return path.resolve(cwd, gitDir) !== path.resolve(cwd, commonDir);
  } catch {
    return false;
  }
}

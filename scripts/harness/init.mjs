#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { auditWorkflowText, auditWorkflows, formatFindings } from "./ci-audit.mjs";
import { findHarnessRoot, parseArgs, pathExists, readText, toPosix } from "./lib.mjs";

// `/lph-init` 엔진. 소비 프로젝트 루트(REPO_ROOT = process.cwd())에서 실행해 그
// 저장소를 LLM Project Harness "플러그인"에 적용하거나(신규), 옛 devDependency/submodule
// 설치에서 이관한다(retrofit). 하네스 엔진(scripts/harness/*.mjs)은 오직 플러그인
// (이 저장소) 안에만 있고, 소비 저장소에는 얇은 배선만 남는다:
//   - `.harness.json`        : 플러그인이 키로 삼는 루트 플래그(적용 표식 + 버전)
//   - `.claude/settings.json`: 네이티브 플러그인 활성화(마켓플레이스 + enabledPlugins)와
//     세션 모델 기본값(model + modelSettings effort, `--no-model-defaults`로 끔)
//   - `.github/workflows/harness.yml` : CI 게이트(공용 composite action 호출)
//   - docs 스캐폴드(AGENTS.md, docs/raw/README.md, docs/wiki/index.md)
//   - (opt-in) git 훅(pre-commit·commit-msg — commit-msg는 로컬 gate 증거 trailer도 붙인다)
//     + 에이전트 산출물 경로의 로컬 exclude(.git/info/exclude, 커밋되지 않음)
//
// 멱등·retrofit-safe: 이미 있는 프로젝트 파일은 기본적으로 덮어쓰지 않는다(없을 때만
// 생성). settings.json은 파괴적 병합 없이 필요한 키만 additive로 넣고, `.harness.json`은
// 있으면 version 필드만 현재 하네스 버전으로 갱신한다.

const projectRoot = process.cwd();
const harnessRoot = findHarnessRoot();
const args = parseArgs(process.argv.slice(2));
const dryRun = Boolean(args["dry-run"]);
const retrofit = Boolean(args.retrofit);
const installHooks = !args["no-git-hooks"];
const modelDefaults = !args["no-model-defaults"];
const reportPath = typeof args.report === "string" ? path.resolve(projectRoot, args.report) : null;

// 마켓플레이스/활성화 식별자: `.harness.json`의 `harness` 값과 소비 레포
// `.claude/settings.json`의 `extraKnownMarketplaces`/`enabledPlugins` 키에 쓰인다.
// 이 값은 배선(활성화 키)이므로 바꾸면 소비자가 재활성화해야 한다 — 그래서 고정한다.
const MARKETPLACE_NAME = "llm-project-harness";
const MARKETPLACE_REPO = "rlatndud9090/llm-project-harness";
// 슬래시 prefix: 플러그인이 노출하는 커맨드/스킬은 `/${PLUGIN_NAME}:<name>`으로 불린다
// (Claude Code는 `plugin.json`의 `name`을 prefix로 쓴다). 활성화 키(MARKETPLACE_NAME)와
// 별개라, 여기만 짧게 두면 마켓플레이스/활성화 배선을 건드리지 않고 prefix만 짧아진다.
const PLUGIN_NAME = "lph";

// 세션 모델·effort 기본값. 정본은 harness/guides/model-routing.md §1 — 값을 바꾸면 거기부터.
// effort는 top-level `effortLevel`이 아니라 `modelSettings[<모델 ID>].effortLevel`에 넣는다
// (Claude Code 문서상 5.5 세대 모델에는 top-level effortLevel이 무시될 수 있다). 키가 모델 ID라
// `opus` 별칭이 다음 세대로 넘어가면 이 ID도 함께 올려야 effort가 계속 걸린다.
const DEFAULT_MODEL = "opus";
const DEFAULT_EFFORT_MODEL_ID = "claude-opus-5-5";
const DEFAULT_EFFORT_LEVEL = "high";
// 모델 기본값은 이 버전을 "넘어올 때" 한 번만 채운다. 마지막 정합 버전(.harness.json version)이
// 이미 이 버전 이상이면, 빈 자리는 사용자가 지웠거나 `--no-model-defaults`로 뺀 의도로 보고
// 다시 채우지 않는다(옵트아웃 유지 — 플래그 스키마에 새 키를 두지 않는다, D-08).
const MODEL_DEFAULTS_SINCE = "2.14.0";

// 하네스 CI job 상한(분). 정본 템플릿과 ci-audit의 "timeout 없음" 판정이 이 값을 기준으로 맞춰진다.
const WORKFLOW_TIMEOUT_MINUTES = 20;

// 로컬 gate 증거(gate-evidence.mjs)는 작업 트리 전체(미추적·비무시 포함) 기준이라, 에이전트 런타임이
// 늘 만드는 미추적 산출물이 있으면 커밋 트리와 어긋나 증거가 안 붙는다(CI가 full로 돈다). 커밋되지 않는
// 로컬 exclude(\`<git-common-dir>/info/exclude\`)에만 넣어 소비 레포 발자국(D-06)을 늘리지 않는다.
const LOCAL_EXCLUDE_MARKER = "llm-project-harness local excludes";
// `.omc/`·`.omx/`는 AGENTS.md가 명시한 선택적 외부 가속기(oh-my-claudecode / OMX)의 세션 상태 디렉터리다 —
// 세션 내내 파일을 고쳐 써서, 무시되지 않으면 gate 도중 트리가 바뀌어 증거가 영영 남지 않는다. 다만 그 아래
// `skills/`는 커밋 대상(프로젝트 스킬)이라 디렉터리째(`.omc/`) 제외하면 안 된다 — 부모 디렉터리가 제외되면 `!`로
// 되살릴 수 없고, 무시된 파일은 worktree 제거 때 함께 지워진다. 그래서 자식만 제외(`.omc/*`)하고 skills를 되살린다.
const LOCAL_EXCLUDES = [
  ".claude/worktrees/",
  ".claude/settings.local.json",
  ".playwright-cli/",
  ".playwright-mcp/",
  ".omc/*",
  "!.omc/skills/",
  ".omx/*",
  "!.omx/skills/",
];

// AGENTS.md LLM-HARNESS 마커 블록. 지식 계층 조회 줄(brief)을 포함한다 — 마커가 이미 있는
// AGENTS.md에는 retrofit 여부와 무관하게 이 블록만 재작성해(멱등) 재실행으로 새 줄이 반영된다.
const AGENTS_MARKER = "LLM-HARNESS";
const KNOWLEDGE_BRIEF_LINE =
  'Before editing code, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" brief --paths <files…>` to see the project knowledge (gotchas/invariants) for those files.';
const AGENTS_MARKER_CONTENT = `## LLM Project Harness

This project adopts the shared LLM Project Harness as a Claude Code plugin.

- Read \`docs/wiki/index.md\` first when starting project work.
- The plugin provides the shared session-start protocol, skills, and commands.
- Keep project-specific decisions in this project's \`docs/raw/\` and \`docs/wiki/\`.
- Adoption is marked by the \`.harness.json\` flag at the repo root.
- ${KNOWLEDGE_BRIEF_LINE}
`;

if (sameRealPath(projectRoot, harnessRoot)) {
  fail("run this from a consuming project root, not from the harness plugin repository");
}

const operations = [];
const warnings = [];
const migrations = [];
const residuals = [];
let ciAuditFindings = [];

const harnessVersion = readHarnessVersion();
// ensureHarnessFlag가 version을 올리기 전에 마지막 정합 버전을 잡아 둔다.
const priorReconciledVersion = readPriorReconciledVersion();
const applyModelDefaultsNow =
  modelDefaults && !(priorReconciledVersion && !isOlderVersion(priorReconciledVersion, MODEL_DEFAULTS_SINCE));

migrateOldInstall();
ensureHarnessFlag();
ensureClaudeSettings();
ensureWorkflow();
ensureProjectDocs();
if (installHooks) ensureGitHooks();
reportResidualReferences();
runCiAudit();
writeReport();

printSummary();
process.exit(0);

// ─── .harness.json 루트 플래그 ───────────────────────────────────────────────
// 이 파일의 존재가 곧 "이 저장소는 하네스를 쓴다"는 표식이다. 플러그인의 SessionStart
// 훅과 모든 consumer-mode 게이트가 이 파일을 키로 삼는다. 없으면 생성하고, 있으면
// (retrofit) 나머지 필드는 보존하되 vestigial한 areas/sections는 걷어내고 version만
// 현재 하네스 버전으로 맞춘다.
function ensureHarnessFlag() {
  const flagPath = path.join(projectRoot, ".harness.json");

  if (!pathExists(flagPath)) {
    // 플래그는 "적용 표식 + 버전"만 담는다. area/section 계보는 wiki index의 `### ` 헤딩이
    // 진실이라(게이트가 거기서 파싱) 플래그에는 두지 않는다. 옛 스키마의 areas/sections는
    // 늘 빈 배열로 남아 현실과 불일치하던 vestigial 필드라 신규 플래그에서 제외한다.
    const flag = { harness: MARKETPLACE_NAME, version: harnessVersion };
    operations.push(`create .harness.json (v${harnessVersion})`);
    if (!dryRun) writeJsonFile(flagPath, flag);
    return;
  }

  let flag;
  try {
    flag = JSON.parse(fs.readFileSync(flagPath, "utf8"));
  } catch {
    operations.push("kept .harness.json (unparseable JSON)");
    warnings.push(".harness.json이 유효한 JSON이 아닙니다. version을 손으로 맞추세요.");
    return;
  }
  if (flag === null || typeof flag !== "object" || Array.isArray(flag)) {
    operations.push("kept .harness.json (unexpected shape)");
    warnings.push(".harness.json이 객체가 아닙니다. version을 손으로 맞추세요.");
    return;
  }

  if (flag.version === harnessVersion) {
    operations.push(`kept .harness.json (v${harnessVersion})`);
    return;
  }
  operations.push(`update .harness.json version ${flag.version ?? "(none)"} -> ${harnessVersion}`);
  if (!dryRun) {
    // 버전을 올리는 김에 vestigial한 areas/sections를 걷어낸다("항상 빈 배열"이 현실과
    // 불일치하는 오해를 없앤다). 그 외 소비자가 넣은 필드는 보존한다.
    const next = { ...flag, version: harnessVersion };
    delete next.areas;
    delete next.sections;
    writeJsonFile(flagPath, next);
  }
}

// ─── .claude/settings.json 네이티브 플러그인 활성화 + 세션 모델 기본값 ────────
// 소비 저장소가 이 마켓플레이스를 알고 플러그인을 켜도록 두 키를 additive로 넣는다:
//   extraKnownMarketplaces["llm-project-harness"] = { source: { source:"github", repo } }
//   enabledPlugins["llm-project-harness"] = true
// 그리고 `--no-model-defaults`가 아니고 MODEL_DEFAULTS_SINCE를 처음 넘어오는 실행이면 세션
// 기본값(Opus + high)을 "비어 있을 때만" 넣는다:
//   model = "opus"                                  (model 키가 없을 때만)
//   modelSettings["claude-opus-5-5"].effortLevel = "high"  (그 항목에 effortLevel이 없을 때만)
// 사용자가 이미 고른 값은 절대 덮어쓰지 않는다. 그 외 키·값도 전부 보존한다(파괴적 병합 금지).
// worktree 키(bgIsolation 등)는 쓰지 않는다 — 격리는 Claude Code 기본값에 맡긴다.
function ensureClaudeSettings() {
  const settingsPath = path.join(projectRoot, ".claude", "settings.json");
  const rel = relative(settingsPath);

  const desiredMarketplace = { source: { source: "github", repo: MARKETPLACE_REPO } };

  if (!pathExists(settingsPath)) {
    const settings = {
      extraKnownMarketplaces: { [MARKETPLACE_NAME]: desiredMarketplace },
      enabledPlugins: { [MARKETPLACE_NAME]: true },
    };
    const added = applyModelDefaultsNow ? applyModelDefaults(settings, rel) : [];
    operations.push(`create ${rel} (${["marketplace + enabledPlugins", ...added].join(" + ")})`);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
      writeJsonFile(settingsPath, settings);
    }
    return;
  }

  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    operations.push(`kept ${rel} (unparseable JSON)`);
    warnings.push(`${rel}이 유효한 JSON이 아닙니다. 마켓플레이스와 enabledPlugins를 손으로 병합하세요.`);
    return;
  }
  if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
    operations.push(`kept ${rel} (unexpected shape)`);
    warnings.push(`${rel}이 JSON 객체가 아닙니다. 마켓플레이스와 enabledPlugins를 손으로 병합하세요.`);
    return;
  }

  const marketplaces = isPlainObject(settings.extraKnownMarketplaces) ? settings.extraKnownMarketplaces : {};
  const enabled = isPlainObject(settings.enabledPlugins) ? settings.enabledPlugins : {};

  const marketplaceOk = JSON.stringify(marketplaces[MARKETPLACE_NAME]) === JSON.stringify(desiredMarketplace);
  const enabledOk = enabled[MARKETPLACE_NAME] === true;

  const next = {
    ...settings,
    extraKnownMarketplaces: { ...marketplaces, [MARKETPLACE_NAME]: desiredMarketplace },
    enabledPlugins: { ...enabled, [MARKETPLACE_NAME]: true },
  };
  const added = applyModelDefaultsNow ? applyModelDefaults(next, rel) : [];

  if (marketplaceOk && enabledOk && added.length === 0) {
    operations.push(`kept ${rel} (already wired)`);
    return;
  }

  const parts = [];
  if (!marketplaceOk || !enabledOk) parts.push("marketplace + enabledPlugins");
  parts.push(...added);
  operations.push(`merge ${rel} (${parts.join(" + ")})`);
  if (!dryRun) writeJsonFile(settingsPath, next);
}

// settings 객체에 세션 모델 기본값을 비어 있는 자리에만 채운다(제자리 변경). 넣은 항목 라벨을
// 돌려준다. 기존 값이 예상 밖 모양이면(modelSettings가 객체가 아님 등) 건드리지 않고 경고만 남긴다.
function applyModelDefaults(settings, rel) {
  const added = [];
  if (settings.model === undefined) {
    settings.model = DEFAULT_MODEL;
    added.push(`model=${DEFAULT_MODEL}`);
  }

  // top-level effortLevel이 있으면 그게 사용자의 effort 의도다. 모델별 값을 더하면 5.5 세대에선
  // 그 의도를 조용히 밀어내므로 넣지 않고 옮기라고만 알린다.
  if (settings.effortLevel !== undefined) {
    warnings.push(
      `${rel}에 top-level effortLevel이 있어 effort 기본값을 넣지 않았습니다. Opus 5.5 등 5.5 세대에는 무시될 수 있으니 modelSettings["${DEFAULT_EFFORT_MODEL_ID}"].effortLevel로 옮기세요.`,
    );
    return added;
  }
  if (settings.modelSettings !== undefined && !isPlainObject(settings.modelSettings)) {
    warnings.push(
      `${rel}의 modelSettings가 객체가 아니라 effort 기본값을 넣지 않았습니다. 필요하면 modelSettings["${DEFAULT_EFFORT_MODEL_ID}"].effortLevel="${DEFAULT_EFFORT_LEVEL}"을 손으로 넣으세요.`,
    );
    return added;
  }
  const modelSettings = settings.modelSettings ?? {};
  const entry = modelSettings[DEFAULT_EFFORT_MODEL_ID];
  if (entry !== undefined && !isPlainObject(entry)) {
    warnings.push(
      `${rel}의 modelSettings["${DEFAULT_EFFORT_MODEL_ID}"]가 객체가 아니라 effort 기본값을 넣지 않았습니다.`,
    );
    return added;
  }
  if (entry === undefined || entry.effortLevel === undefined) {
    settings.modelSettings = {
      ...modelSettings,
      [DEFAULT_EFFORT_MODEL_ID]: { ...(entry ?? {}), effortLevel: DEFAULT_EFFORT_LEVEL },
    };
    added.push(`${DEFAULT_EFFORT_MODEL_ID} effort=${DEFAULT_EFFORT_LEVEL}`);
  }
  return added;
}

// ─── CI 게이트 워크플로 ──────────────────────────────────────────────────────
// 소비자 PR마다 하네스 게이트를 서버사이드에서 돌려 승인 게이트를 우회 불가능하게 만든다.
// main 직접 push는 서버에서 게이트하지 않는다 — 코드 변경은 전부 PR을 거치고(PR 게이트가
// full로 커버), main 직접 커밋은 로컬 pre-commit(harness:check)이 막으며, squash-merge to
// main이 이미 통과한 게이트를 재실행하던 CI 낭비를 없앤다. 소비자 워크플로는 얇게 유지하고
// (checkout + setup-node + 공용 composite action 한 줄), docs-only/code 분기는 엔진(action.yml
// + ci-scope.mjs)이 감춘다 — 소비자는 재설치 없이 엔진 업데이트만으로 그 로직을 받는다.
function ensureWorkflow() {
  const workflowPath = path.join(projectRoot, ".github", "workflows", "harness.yml");
  const rel = relative(workflowPath);
  const refreshWorkflow = Boolean(args["refresh-workflow"]);

  // node를 하드코딩(옛 20)하면 소비 프로젝트 런타임보다 낮아 정상 코드를 오탐할 수 있다
  // (예: 신 ICU에서만 되는 Intl.NumberFormat maximumFractionDigits>20을 구 node에서 RangeError).
  // `.nvmrc`가 있으면 그 값을 따르고, 없으면 옛 버전을 못박는 대신 최신 LTS를 쓴다.
  const nvmrcPath = path.join(projectRoot, ".nvmrc");
  const setupNodeWith = pathExists(nvmrcPath)
    ? "          node-version-file: '.nvmrc'"
    : "          node-version: 'lts/*'";

  // cache:npm은 lockfile이 있어야 setup-node가 캐시 키를 만들 수 있다(없으면 그 스텝이
  // "Dependencies lock file is not found"로 실패한다). package-lock.json이 있을 때만 켠다.
  const cacheLine = pathExists(path.join(projectRoot, "package-lock.json")) ? "\n          cache: npm" : "";

  const content = `name: harness
on:
  pull_request:
    # main-타겟 PR만 게이트한다. 코드 변경은 전부 PR을 거쳐 여기서 검증하고, main 직접
    # push는 로컬 pre-commit(harness:check)이 막는다(서버 push 게이트는 두지 않는다 —
    # squash-merge to main이 이미 통과한 게이트를 재실행하던 낭비를 없앤다).
    branches: [main]

# 같은 PR의 이전 실행은 취소한다 — 연속 커밋 시 최신 커밋만 게이트해 무효화된 중간
# 커밋의 게이트가 끝까지 도는 낭비를 막는다.
concurrency:
  group: harness-\${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

jobs:
  gate:
    runs-on: ubuntu-latest
    # 멈춘 job이 기본 360분까지 과금되지 않게 상한을 둔다(무거운 프로젝트면 늘려도 된다).
    timeout-minutes: ${WORKFLOW_TIMEOUT_MINUTES}
    steps:
      # git-history 검사가 HEAD 대비 비교하고, action이 PR base 대비 변경 스코프와 로컬 gate
      # 증거(커밋 trailer)를 판정하므로 전체 히스토리가 필요하다.
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
${setupNodeWith}${cacheLine}
      # 기본 policy는 local-first: PR head 트리에 대한 로컬 gate 증거(Harness-Gate trailer)가 있으면
      # harness:check만, 없거나 의존성·CI 설정이 바뀌었으면 full gate. 코드 변경마다 full을 원하면
      # 아래에 \`with:\` / \`policy: full\`을 더한다. full 강제는 PR에 ci:full 라벨 + 새 push.
      - uses: ${MARKETPLACE_REPO}@main
`;

  if (pathExists(workflowPath)) {
    const existing = readText(workflowPath);
    const isPluginCi = existing.includes(`${MARKETPLACE_REPO}@`);
    const isOldDevDepCi = existing.includes("harness:gate") || existing.includes(".harness/scripts");

    // --refresh-workflow: 하네스 소유 CI(플러그인 CI 또는 옛 devDep CI)를 최신 템플릿으로
    // 교체한다(기존은 .bak 백업). 커스텀 워크플로(둘 다 아님)는 명시 opt-in이어도 건드리지
    // 않는다 — 소비자가 손수 넣은 job/matrix가 날아가지 않게.
    if (refreshWorkflow && (isPluginCi || isOldDevDepCi)) {
      // 이미 최신 템플릿과 동일하면 no-op — 재실행이 원본 .bak을 덮어써 최초 백업을
      // 잃는 것(리뷰 지적)을 막고, 멱등하게 유지한다.
      if (existing === content) {
        operations.push(`kept ${rel} (already latest workflow)`);
        return;
      }
      operations.push(`refresh ${rel} (→ latest PR-only workflow; backup ${path.basename(workflowPath)}.bak)`);
      migrations.push(`refresh ${rel} to latest template (push 트리거 제거·concurrency 취소·timeout-minutes·cache·local-first 증거 판정)`);
      if (!dryRun) {
        fs.copyFileSync(workflowPath, `${workflowPath}.bak`);
        fs.writeFileSync(workflowPath, content, "utf8");
      }
      return;
    }

    if (isPluginCi) {
      operations.push(`kept ${rel} (already plugin CI)`);
      // 구버전 하네스 CI(서버 push 게이트가 남아 있거나 concurrency 취소가 없음)는
      // squash-merge마다 게이트를 재실행하는 등 CI 분을 낭비한다. 재설치가 아니라 형태
      // 교체가 필요하므로 --refresh-workflow를 넛지한다(자동 교체는 커스텀 보존 위해 안 함).
      const outdated = auditWorkflowText(rel, existing).find((f) => f.code === "harness-ci-outdated");
      if (outdated) {
        warnings.push(
          `${rel}이 구버전 하네스 CI입니다(${outdated.message.replace(/^하네스 CI가 구버전 형태입니다: /, "")} → CI 분 낭비). "/lph-init --refresh-workflow"로 최신 PR-only 워크플로로 교체하세요(먼저 --dry-run; 기존은 .bak 백업).`,
        );
      }
      return;
    }

    // 옛 devDependency 모델 워크플로(`npm run harness:gate`/`.harness/scripts` 참조)는
    // 삭제된 `.harness` 마운트를 가리켜 CI가 깨진다. 하네스 CI로 식별되면 최신 composite
    // action 워크플로로 교체한다(마이그레이션). 하네스로 안 보이는 커스텀 워크플로는 보존.
    if (isOldDevDepCi) {
      operations.push(`migrate ${rel} (old harness CI → composite action)`);
      migrations.push(`replace old ${rel} (npm run harness:gate → uses: ${MARKETPLACE_REPO})`);
      if (!dryRun) fs.writeFileSync(workflowPath, content, "utf8");
      return;
    }

    operations.push(`kept ${rel} (non-harness workflow)`);
    warnings.push(`${rel}이 이미 있고 하네스 CI로 보이지 않습니다. 플러그인 CI가 필요하면 "- uses: ${MARKETPLACE_REPO}@<tag>" 스텝을 직접 추가하세요.`);
    return;
  }

  operations.push(`create ${rel}`);
  if (!dryRun) {
    fs.mkdirSync(path.dirname(workflowPath), { recursive: true });
    fs.writeFileSync(workflowPath, content, "utf8");
  }
}

// ─── 프로젝트 소유 docs 스캐폴드 ─────────────────────────────────────────────
// 없을 때만 생성한다. 위키 index는 하네스 템플릿에서 seed한다. retrofit이면 기존
// AGENTS.md/위키는 덮어쓰지 않고 marker block만 upsert한다(프로젝트 소유 보존).
function ensureProjectDocs() {
  // docs가 아직 없던 프로젝트만 "신규 스캐폴드"다 — 이때만 지식 계층 마커를 시드한다.
  // retrofit(이미 docs가 있음)은 docs/knowledge에 아무것도 만들지 않는다(옵트인은 doctor 안내).
  const freshDocs = !retrofit && !pathExists(path.join(projectRoot, "docs"));
  ensureDirectory(path.join(projectRoot, "docs", "raw"));
  ensureDirectory(path.join(projectRoot, "docs", "wiki"));

  ensureFileOrMarker(
    path.join(projectRoot, "docs", "wiki", "index.md"),
    readHarnessTemplate("wiki", "index.md"),
    "LLM-HARNESS:WIKI",
    // marker는 포인터만 넣고 작성 규칙 본문은 복사하지 않는다(위키에는 프로젝트 방향성 +
    // 계보 링크만). sentinel-free라 harness:check의 authoring-guidance leak 게이트에 안 걸린다.
    `이 위키에는 프로젝트 방향성과 raw unit 계보 링크만 둡니다. 위키 구조·영역(area)/섹션(section)
작성 규칙은 하네스 플러그인의 harness/protocols/wiki-ingest.md를 참고하세요(이 안내는 규칙 본문을
위키에 복사하지 않습니다).
`,
  );

  ensureFile(
    path.join(projectRoot, "docs", "raw", "README.md"),
    `# Raw Sources

이 디렉터리는 이 프로젝트의 raw PRD/ADR/notes를 저장한다.
공용 템플릿·작성 규칙은 LLM Project Harness 플러그인이 제공한다.
`,
  );

  ensureFileOrMarker(
    path.join(projectRoot, "AGENTS.md"),
    `# Project Agent Guide

This project adopts the shared LLM Project Harness as a Claude Code plugin
(enabled in \`.claude/settings.json\`; the \`.harness.json\` flag marks adoption).
Answer in Korean by default unless the user asks otherwise.

## Project Intent

TODO: describe this product.

## Harness Entry Points

1. Read \`docs/wiki/index.md\` first when starting project work.
2. The harness plugin injects the shared session-start protocol at session start.
3. Follow only raw links relevant to the task.
4. Use \`/${PLUGIN_NAME}:next-feature\` for open-ended product work.
5. Keep product-specific decisions in this project's \`docs/raw/\` and \`docs/wiki/\`.
6. ${KNOWLEDGE_BRIEF_LINE}

The shared harness workflow (PRD/ADR, raw/wiki, approval gate, commit protocol) is
provided entirely by the plugin — there is no local engine copy to maintain.
`,
    AGENTS_MARKER,
    AGENTS_MARKER_CONTENT,
  );
  ensureAgentsKnowledgeLine();
  if (freshDocs) seedKnowledge();
}

// 마커 블록이 이미 있는 AGENTS.md는 retrofit이 아니어도 블록만 갱신한다(블록 밖은 프로젝트
// 소유라 그대로). 마커가 없으면 프로젝트 소유 파일이라 건드리지 않는다. 멱등 — 이미 같으면 kept.
function ensureAgentsKnowledgeLine() {
  const agentsPath = path.join(projectRoot, "AGENTS.md");
  if (retrofit || !pathExists(agentsPath)) return; // retrofit은 ensureFileOrMarker가 이미 upsert
  const current = fs.readFileSync(agentsPath, "utf8");
  if (!current.includes(`<!-- ${AGENTS_MARKER}:START -->`)) return;
  const next = upsertMarkerBlock(current, AGENTS_MARKER, AGENTS_MARKER_CONTENT);
  if (next === current) return;
  operations.push(`update ${relative(agentsPath)} marker ${AGENTS_MARKER}`);
  if (!dryRun) fs.writeFileSync(agentsPath, next, "utf8");
}

// `knowledge.mjs seed`와 같은 결과: 활성화 마커 index.md + 빈 _tombstones.md.
function seedKnowledge() {
  ensureFile(path.join(projectRoot, "docs", "knowledge", "index.md"), readHarnessTemplate("knowledge", "index.md"));
  ensureFile(path.join(projectRoot, "docs", "knowledge", "_tombstones.md"), readHarnessTemplate("knowledge", "tombstones.md"));
}

// ─── git 훅 설치(opt-in) ─────────────────────────────────────────────────────
// `${CLAUDE_PLUGIN_ROOT}`은 Claude Code 세션 밖에서는 정의되지 않으므로, 훅 본문에는
// init 시점에 해석한 플러그인 절대경로를 구워 넣는다. 기존 훅은 marker로 식별해
// 비파괴로 갱신하고, 하네스가 아닌 훅이 이미 있으면 덮지 않고 경고만 남긴다
// (install-hooks.mjs의 provider-mode 규약과 동일). git 저장소가 아니면 건너뛴다.
function ensureGitHooks() {
  let hooksDir;
  let commonDir;
  try {
    hooksDir = execFileSync("git", ["rev-parse", "--git-path", "hooks"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    commonDir = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    warnings.push("git 저장소가 아니라 훅 설치를 건너뜁니다(--no-git-hooks와 동일). git init 후 /lph-init을 다시 실행하세요.");
    return;
  }
  const absoluteHooksDir = path.resolve(projectRoot, hooksDir);
  const absoluteCommonDir = path.resolve(projectRoot, commonDir);
  const engineDir = path.join(harnessRoot, "scripts", "harness");
  const hookLines = {
    "pre-commit": [`node "$LPH_ENGINE/artifact-check.mjs" || exit 1`],
    "commit-msg": [
      `node "$LPH_ENGINE/verify-commit-msg.mjs" "$1" || exit 1`,
      "# 로컬 gate가 이 커밋 트리 그대로 통과했으면 Harness-Gate trailer를 붙인다(CI local-first의 증거). 실패해도 커밋은 막지 않는다.",
      `node "$LPH_ENGINE/gate-evidence.mjs" trailer "$1"`,
    ],
  };

  ensureLocalExcludes(absoluteCommonDir);

  // core.hooksPath가 git 디렉터리 밖(husky의 .husky/ 같은 추적 디렉터리, 또는 전역 훅 디렉터리)을
  // 가리키면 쓰지 않는다. 추적 디렉터리에 쓰면 이 머신의 절대경로가 커밋되고, 전역 디렉터리에 쓰면
  // 무관한 저장소까지 영향을 받는다. 훅 매니저 설정에 이어 붙일 줄만 안내한다.
  if (!isInside(absoluteHooksDir, absoluteCommonDir)) {
    // 옛 init(v2.18 이하)은 이 위치에도 marker 훅을 썼다. 그 훅은 가드 없이 옛 플러그인 경로를 부르므로, 경로가
    // 정리되면 모든 커밋을 막는다 — 이미 있는 하네스 훅만 가드가 든 본문으로 갱신한다(새로 만들지는 않는다).
    let refreshed = 0;
    for (const name of Object.keys(hookLines)) {
      const existingPath = path.join(absoluteHooksDir, name);
      if (pathExists(existingPath) && readText(existingPath).includes(`llm-project-harness ${name}`)) {
        operations.push(`update ${relative(existingPath)} (existing harness hook outside the git dir)`);
        writeHook(existingPath, hookBody(name, engineDir, hookLines[name]));
        refreshed += 1;
      }
    }
    if (refreshed > 0) {
      warnings.push(
        `core.hooksPath(${relative(absoluteHooksDir)})에 있던 옛 하네스 훅을 가드가 든 본문으로 갱신했습니다. 이 디렉터리가 추적된다면 이 머신의 플러그인 절대경로가 커밋됩니다(다른 머신에서는 경로가 없어 조용히 건너뜀) — 가능하면 훅 매니저의 로컬 전용 설정으로 옮기세요.`,
      );
      return;
    }
    operations.push(`skip git hooks (core.hooksPath=${relative(absoluteHooksDir)} is outside the git dir)`);
    warnings.push(
      `core.hooksPath가 git 디렉터리 밖(${relative(absoluteHooksDir)})이라 하네스 훅을 설치하지 않았습니다. 훅 매니저(husky 등)의 commit-msg에 다음 블록을 이어 붙이세요(경로가 없는 머신에서는 건너뛰도록 가드가 들어 있습니다. 추적 파일이면 이 머신 경로가 커밋되니 가능하면 로컬 전용 설정에): LPH_ENGINE="${engineDir}"; if [ -d "$LPH_ENGINE" ]; then node "$LPH_ENGINE/verify-commit-msg.mjs" "$1" || exit 1; node "$LPH_ENGINE/gate-evidence.mjs" trailer "$1"; fi — pre-commit에는 같은 가드로 node "$LPH_ENGINE/artifact-check.mjs" || exit 1. commit-msg 줄이 없으면 로컬 gate 증거가 커밋에 안 붙어 CI가 매번 full로 돕니다.`,
    );
    return;
  }
  if (!dryRun) fs.mkdirSync(absoluteHooksDir, { recursive: true });

  installHook(absoluteHooksDir, "pre-commit", engineDir, hookLines["pre-commit"]);
  installHook(absoluteHooksDir, "commit-msg", engineDir, hookLines["commit-msg"]);
}

function hookBody(name, engineDir, lines) {
  const marker = `llm-project-harness ${name}`;
  return `#!/bin/sh
# >>> ${marker} >>>
# Installed by /lph-init (scripts/harness/init.mjs).
# Remove this file to opt out.
LPH_ENGINE="${engineDir}"
if [ ! -d "$LPH_ENGINE" ]; then
  echo "[lph] 하네스 훅 엔진 경로가 없습니다: $LPH_ENGINE" >&2
  echo "[lph] 플러그인 갱신으로 옛 버전이 정리된 것입니다. 이 저장소에서 /lph-init을 다시 실행해 훅을 다시 구우세요. 이번 ${name}은 로컬 검사 없이 진행합니다 — PR로 가면 CI가 검사하지만, main에 직접 커밋하면 지금은 아무것도 검사하지 않습니다." >&2
  exit 0
fi
${lines.join("\n")}
# <<< ${marker} <<<
`;
}

function installHook(hooksDir, name, engineDir, lines) {
  const marker = `llm-project-harness ${name}`;
  const hookPath = path.join(hooksDir, name);
  const rel = relative(hookPath);
  // 훅 본문에는 init 시점의 플러그인 절대경로를 굽는다(세션 밖에선 \${CLAUDE_PLUGIN_ROOT}가 없다).
  // 플러그인이 갱신되며 옛 버전 디렉터리가 정리되면 그 경로가 사라지는데, 그때 훅이 MODULE_NOT_FOUND로
  // 실패하면 모든 커밋이 막히고 복구 안내도 없다. 그래서 경로가 없으면 재-init 안내를 남기고 통과시킨다
  // (fail-open: 로컬 편의 계층만 빠지고, PR CI의 harness:check와 증거 없는 full gate는 그대로 돈다).
  const body = hookBody(name, engineDir, lines);

  if (!pathExists(hookPath)) {
    operations.push(`install ${rel}`);
    writeHook(hookPath, body);
    return;
  }
  if (readText(hookPath).includes(marker)) {
    operations.push(`update ${rel}`);
    writeHook(hookPath, body);
    return;
  }
  const commands = lines.filter((line) => !line.startsWith("#")).map((line) => line.replace(/\$LPH_ENGINE/g, engineDir));
  operations.push(`kept ${rel} (non-harness hook)`);
  warnings.push(`기존 ${name} 훅이 있어 덮지 않았습니다. 다음을 직접 이어 붙이거나 훅을 비우고 다시 실행하세요: ${commands.join(" ; ")}`);
}

function writeHook(hookPath, body) {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(hookPath), { recursive: true });
  fs.writeFileSync(hookPath, body, "utf8");
  fs.chmodSync(hookPath, 0o755);
}

// 커밋되지 않는 로컬 exclude에 에이전트 런타임 산출물 경로를 marker 블록으로 넣는다(멱등).
function ensureLocalExcludes(commonDir) {
  const excludePath = path.join(commonDir, "info", "exclude");
  const block = `# >>> ${LOCAL_EXCLUDE_MARKER} >>>\n${LOCAL_EXCLUDES.join("\n")}\n# <<< ${LOCAL_EXCLUDE_MARKER} <<<\n`;
  const current = pathExists(excludePath) ? readText(excludePath) : "";
  const pattern = new RegExp(`# >>> ${escapeRegExp(LOCAL_EXCLUDE_MARKER)} >>>[\\s\\S]*?# <<< ${escapeRegExp(LOCAL_EXCLUDE_MARKER)} <<<\\n?`);
  const next = pattern.test(current)
    ? current.replace(pattern, block)
    : `${current}${current && !current.endsWith("\n") ? "\n" : ""}${block}`;
  if (next === current) return;
  operations.push(`${pattern.test(current) ? "update" : "add"} local excludes (.git/info/exclude: ${LOCAL_EXCLUDES.join(" ")})`);
  if (dryRun) return;
  fs.mkdirSync(path.dirname(excludePath), { recursive: true });
  fs.writeFileSync(excludePath, next, "utf8");
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

// ─── CI 분 낭비 감사 ─────────────────────────────────────────────────────────
// 모든 워크플로를 읽어 분 낭비 형태를 보고한다(ci-audit.mjs). 소비자 커스텀 워크플로는 고치지 않는다 —
// 스킬이 이 목록을 사용자에게 보여 주고 확인을 받은 뒤에만 편집한다. dry-run에서는 아직 쓰지 않은
// 템플릿이 아니라 디스크의 현재 상태를 감사한다.
function runCiAudit() {
  try {
    // 하네스 CI 구버전은 ensureWorkflow 경고가 이미 다루므로 중복 보고하지 않는다.
    ciAuditFindings = auditWorkflows(projectRoot).findings.filter((f) => f.code !== "harness-ci-outdated");
  } catch {
    ciAuditFindings = [];
  }
}

// ─── 옛 설치 이관 ────────────────────────────────────────────────────────────
// devDependency/submodule 시대의 소비자를 매끄럽게 옮긴다. 아래가 있으면 되돌린다
// (dry-run 준수): `.harness` 심볼릭 링크, package.json의 llm-project-harness
// devDependency + link.mjs를 부르는 postinstall, `.harness-sync` 파일, 옛 하네스
// 마운트(.harness/node_modules)를 가리키던 `.codex/`·`.claude/` 어댑터 심볼릭 링크.
// 실제 로컬 파일은 절대 건드리지 않는다(심볼릭 링크만, 그것도 옛 마운트를 가리킬 때만).
function migrateOldInstall() {
  // 1) `.harness` 심볼릭 링크(옛 마운트)
  const harnessLink = path.join(projectRoot, ".harness");
  if (isSymlink(harnessLink)) {
    migrations.push("remove .harness symlink (old mount)");
    if (!dryRun) fs.rmSync(harnessLink, { force: true });
  }

  // 2) package.json: llm-project-harness devDependency + link.mjs postinstall 제거
  const packagePath = path.join(projectRoot, "package.json");
  if (pathExists(packagePath)) {
    let pkg = null;
    try {
      pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
    } catch {
      warnings.push("package.json이 유효한 JSON이 아니라 devDependency/postinstall 이관을 건너뜁니다.");
    }
    if (pkg && typeof pkg === "object") {
      let changed = false;
      for (const depKey of ["devDependencies", "dependencies"]) {
        if (isPlainObject(pkg[depKey]) && pkg[depKey][MARKETPLACE_NAME] !== undefined) {
          delete pkg[depKey][MARKETPLACE_NAME];
          migrations.push(`strip ${depKey}.${MARKETPLACE_NAME} from package.json`);
          changed = true;
        }
      }
      if (isPlainObject(pkg.scripts)) {
        // 옛 엔진 마운트를 가리키던 하네스 스크립트(harness:check/kickoff/gate/…)와 link.mjs
        // postinstall을 걷어낸다. 마운트는 devDep 시대엔 `node_modules/llm-project-harness`,
        // submodule/심볼릭 시대엔 `.harness/scripts/` 둘 다 있었으니 양쪽을 잡는다. 플러그인
        // 모델에선 소비자가 하네스 npm 스크립트를 두지 않는다(세션은 플러그인 스킬, CI는
        // composite action). 그대로 두면 죽은 경로를 가리켜 실행 시 깨진다.
        for (const [name, cmd] of Object.entries(pkg.scripts)) {
          if (typeof cmd !== "string") continue;
          if (
            cmd.includes(".harness/scripts/") ||
            cmd.includes(`node_modules/${MARKETPLACE_NAME}`) ||
            (name === "postinstall" && cmd.includes("link.mjs"))
          ) {
            delete pkg.scripts[name];
            migrations.push(`strip package.json script "${name}" (옛 하네스 엔진 마운트 참조)`);
            changed = true;
          }
        }
      }
      if (changed && !dryRun) writeJsonFile(packagePath, pkg);
    }
  }

  // 2b) lockfile 정합. package.json에서 devDep을 지워도 lockfile에 harness 항목이 남으면
  //     `npm ci`(엄격 설치, action.yml이 lockfile 있으면 이걸 씀)가 즉시 실패한다
  //     ("lock file does not satisfy package.json"). package-lock은 직접 걷어내고
  //     (오프라인·결정적), pnpm/yarn lock은 포맷이 달라 재생성만 안내한다.
  syncLockfiles();

  // 3) `.harness-sync` 파일(옛 동기화 원장)
  const syncFile = path.join(projectRoot, ".harness-sync");
  if (pathExists(syncFile)) {
    migrations.push("remove .harness-sync (old sync marker)");
    if (!dryRun) fs.rmSync(syncFile, { force: true });
  }

  // 4) 옛 마운트를 가리키던 어댑터 심볼릭 링크만 정리
  const adapterDirs = [
    [".codex", "agents"],
    [".codex", "skills"],
    [".claude", "agents"],
    [".claude", "commands"],
    [".claude", "skills"],
  ];
  for (const [toolDir, childDir] of adapterDirs) {
    const dir = path.join(projectRoot, toolDir, childDir);
    if (!pathExists(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const link = path.join(dir, entry.name);
      if (!pointsAtOldMount(link)) continue;
      migrations.push(`remove old adapter symlink ${relative(link)}`);
      if (!dryRun) fs.rmSync(link, { force: true });
    }
  }
}

// 옛 하네스 devDependency가 남긴 lockfile 잔재를 걷어낸다. package.json에서 devDep을
// 지워도 lockfile이 그대로면 manifest↔lock 불일치라 `npm ci`가 실패한다. package-lock은
// v1(legacy `dependencies` 트리)·v2/v3(`packages` 맵 + 루트 매니페스트 미러)를 모두 훑어
// 직접 제거하고(오프라인·결정적), pnpm/yarn lock은 재생성만 안내한다.
function syncLockfiles() {
  const lockPath = path.join(projectRoot, "package-lock.json");
  if (pathExists(lockPath)) {
    let lock = null;
    try {
      lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    } catch {
      warnings.push("package-lock.json이 유효한 JSON이 아니라 lockfile 동기화를 건너뜁니다. `npm install`로 재생성하세요.");
    }
    if (isPlainObject(lock)) {
      let changed = false;
      // v1(legacy) 트리
      if (isPlainObject(lock.dependencies) && lock.dependencies[MARKETPLACE_NAME] !== undefined) {
        delete lock.dependencies[MARKETPLACE_NAME];
        changed = true;
      }
      // v2/v3 packages 맵: 설치 엔트리 + 루트("") 매니페스트 미러
      if (isPlainObject(lock.packages)) {
        const nodeKey = `node_modules/${MARKETPLACE_NAME}`;
        if (lock.packages[nodeKey] !== undefined) {
          delete lock.packages[nodeKey];
          changed = true;
        }
        const rootPkg = lock.packages[""];
        if (isPlainObject(rootPkg)) {
          for (const depKey of ["devDependencies", "dependencies"]) {
            if (isPlainObject(rootPkg[depKey]) && rootPkg[depKey][MARKETPLACE_NAME] !== undefined) {
              delete rootPkg[depKey][MARKETPLACE_NAME];
              changed = true;
            }
          }
        }
      }
      if (changed) {
        migrations.push("strip llm-project-harness from package-lock.json (npm ci 정합)");
        if (!dryRun) writeJsonFile(lockPath, lock);
      }
    }
  }

  // pnpm/yarn lock은 포맷이 달라 파싱하지 않고 재생성만 안내한다(안 하면 frozen/ci 설치 실패).
  for (const [file, cmd] of [
    ["pnpm-lock.yaml", "pnpm install"],
    ["yarn.lock", "yarn install"],
  ]) {
    const lock = path.join(projectRoot, file);
    if (pathExists(lock) && readText(lock).includes(MARKETPLACE_NAME)) {
      warnings.push(`${file}에 ${MARKETPLACE_NAME} 항목이 남아 있습니다. \`${cmd}\`로 lockfile을 재생성하세요(안 하면 frozen/ci 설치가 실패).`);
    }
  }
}

// 심볼릭 링크이고, 그 타겟(문자열)이 옛 하네스 마운트를 가리킬 때만 true. 실제
// 파일(프로젝트가 손으로 둔 로컬 override)은 심볼릭 링크가 아니므로 절대 걸리지 않는다.
function pointsAtOldMount(link) {
  let raw;
  try {
    if (!fs.lstatSync(link).isSymbolicLink()) return false;
    raw = fs.readlinkSync(link);
  } catch {
    return false;
  }
  const target = toPosix(raw);
  return target.includes(".harness/") || target.includes(`node_modules/${MARKETPLACE_NAME}`);
}

// ─── 유틸 ────────────────────────────────────────────────────────────────────
function readHarnessVersion() {
  try {
    const pluginJson = JSON.parse(fs.readFileSync(path.join(harnessRoot, ".claude-plugin", "plugin.json"), "utf8"));
    if (typeof pluginJson.version === "string" && pluginJson.version) return pluginJson.version;
  } catch {
    // fall through
  }
  fail("could not read harness version from the plugin's .claude-plugin/plugin.json");
}

function readHarnessTemplate(...parts) {
  return fs.readFileSync(path.join(harnessRoot, "harness", "templates", ...parts), "utf8");
}

function ensureDirectory(directory) {
  if (pathExists(directory)) return;
  operations.push(`mkdir ${relative(directory)}`);
  if (!dryRun) fs.mkdirSync(directory, { recursive: true });
}

function ensureFile(filePath, content) {
  if (pathExists(filePath)) {
    operations.push(`kept ${relative(filePath)}`);
    return;
  }
  operations.push(`create ${relative(filePath)}`);
  if (dryRun) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function ensureFileOrMarker(filePath, content, markerName, markerContent) {
  if (!pathExists(filePath)) {
    ensureFile(filePath, content);
    return;
  }
  if (!retrofit) {
    operations.push(`kept ${relative(filePath)}`);
    return;
  }
  const current = fs.readFileSync(filePath, "utf8");
  const next = upsertMarkerBlock(current, markerName, markerContent);
  if (next === current) {
    operations.push(`kept ${relative(filePath)} marker ${markerName}`);
    return;
  }
  operations.push(`update ${relative(filePath)} marker ${markerName}`);
  if (!dryRun) fs.writeFileSync(filePath, next, "utf8");
}

function upsertMarkerBlock(content, markerName, markerContent) {
  const start = `<!-- ${markerName}:START -->`;
  const end = `<!-- ${markerName}:END -->`;
  const block = `${start}\n${markerContent.trim()}\n${end}`;
  const pattern = new RegExp(`${escapeRegExp(start)}[\\s\\S]*?${escapeRegExp(end)}`);
  if (pattern.test(content)) return content.replace(pattern, block);
  return `${content.trimEnd()}\n\n${block}\n`;
}

// 이관 후 소비 트리에 남은 옛 마운트(.harness)/제거된 harness:* 스크립트 참조를 스캔해
// "수동 후속" 체크리스트로 보고한다. 절대 자동 수정하지 않는다 — 라이브 README·런북·설정·
// 프로즈·스킬 지시라 무엇을 어떻게 고칠지는 문맥 판단이 필요하다. 핵심 함정(A5): docs/raw/**
// 는 append-only 이력이라 당시 사실인 .harness 언급을 그대로 두는 게 정답이므로 반드시
// 제외한다. tracked 파일만 본다(git ls-files) — init이 방금 쓴 배선은 아직 untracked라
// 자기 자신을 오탐하지 않고, 소비자가 이미 커밋해 둔 잔재만 드러난다. dry-run에서도 돈다
// (적용 전에 수동 범위를 미리 보여주는 C2 프리뷰).
function reportResidualReferences() {
  let tracked;
  try {
    tracked = execFileSync("git", ["ls-files", "-z"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\0")
      .filter(Boolean);
  } catch {
    return; // git 저장소가 아니거나 git이 없으면 스윕할 것이 없다
  }

  // 옛 마운트: `.harness/`(경로) 또는 bare `.harness`(예: .gitignore 항목). 단 `.harness.json`
  // (뒤에 `.`)·`.harness-sync`(뒤에 `-`) 같은 현행/전용 토큰은 negative lookahead로 제외한다.
  const mountRe = /\.harness(?![.\w-])/;
  // 제거된 하네스 npm 스크립트 이름(값에 남은 `npm run harness:gate` 같은 caller도 잡힌다).
  const scriptRe = /\bharness:(kickoff|ingest|check|sync|gate|hooks|approve)\b/;

  for (const rel of tracked) {
    if (rel.startsWith("docs/raw/")) continue; // A5: 불변 이력 제외
    const abs = path.join(projectRoot, rel);
    let text;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > 512 * 1024) continue; // 심볼릭/대용량/바이너리 회피
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\0")) continue; // 바이너리
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (mountRe.test(lines[i]) || scriptRe.test(lines[i])) {
        residuals.push(`${rel}:${i + 1}`);
      }
    }
  }
}

function writeReport() {
  if (!reportPath) return;
  operations.push(`${dryRun ? "would write" : "write"} report ${relative(reportPath)}`);
  if (dryRun) return;

  const content = [
    "# Harness Init Report",
    "",
    `- Mode: ${retrofit ? "retrofit" : "init"}${dryRun ? " (dry-run)" : ""}`,
    `- Harness version: ${harnessVersion}`,
    "",
    "## Operations",
    "",
    ...(operations.length ? operations.map((op) => `- ${op}`) : ["- None"]),
    "",
    "## Migrations",
    "",
    ...(migrations.length ? migrations.map((m) => `- ${m}`) : ["- None"]),
    "",
    "## Warnings",
    "",
    ...(warnings.length ? warnings.map((w) => `- ${w}`) : ["- None"]),
    "",
    "## Residual references (manual followup)",
    "",
    "> 이관 후에도 tracked 파일에 남은 옛 `.harness` 마운트/`harness:*` 스크립트 참조입니다. " +
      "init은 자동 수정하지 않습니다(라이브 README·런북·설정·프로즈·스킬 지시라 문맥 판단 필요). " +
      "`docs/raw/**`는 불변 이력이라 의도적으로 제외했습니다.",
    "",
    ...(residuals.length ? residuals.map((r) => `- ${r}`) : ["- None"]),
    "",
    "## CI audit (GitHub Actions 분 낭비)",
    "",
    "> 커스텀 워크플로는 init이 고치지 않습니다. 고칠지 사용자 확인 후 편집하세요.",
    "",
    ...(ciAuditFindings.length ? formatFindings(ciAuditFindings) : ["- None"]),
    "",
  ].join("\n");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, content, "utf8");
}

function printSummary() {
  const mode = retrofit ? "retrofit" : "init";
  if (dryRun) {
    console.log(`[harness:init] ${mode} dry-run — 적용될 변경:`);
  } else {
    console.log(`[harness:init] ${mode} 완료 (하네스 v${harnessVersion}).`);
  }
  for (const op of operations) console.log(`- ${op}`);
  for (const m of migrations) console.log(`- 이관: ${m}`);
  for (const w of warnings) console.log(`- 경고: ${w}`);
  if (residuals.length > 0) {
    console.log("- 잔존 참조(수동 후속 필요, 자동 수정 안 함; docs/raw/**는 의도적으로 제외):");
    for (const r of residuals) console.log(`  · ${r}`);
  }
  if (ciAuditFindings.length > 0) {
    console.log("- CI 감사(분 낭비 형태, 자동 수정 안 함 — 고칠지 사용자 확인 후 편집):");
    for (const line of formatFindings(ciAuditFindings, { prefix: "  · " })) console.log(line);
  }
  if (!dryRun) {
    console.log("다음: /plugin marketplace add rlatndud9090/llm-project-harness 로 마켓플레이스를 등록하고 플러그인을 활성화하세요.");
  }
}

function writeJsonFile(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

// 마지막 정합 버전(.harness.json version). 플래그가 없거나 읽을 수 없으면 null(첫 도입으로 본다).
function readPriorReconciledVersion() {
  try {
    const flag = JSON.parse(fs.readFileSync(path.join(projectRoot, ".harness.json"), "utf8"));
    return isPlainObject(flag) && typeof flag.version === "string" ? flag.version : null;
  } catch {
    return null;
  }
}

// 순수 숫자 dotted 버전 비교: a < b면 true. 파싱 불가면 true(옛 설치로 보고 기본값을 채운다).
function isOlderVersion(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return true;
    if (x !== y) return x < y;
  }
  return false;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSymlink(filePath) {
  try {
    return fs.lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

function sameRealPath(left, right) {
  try {
    return fs.realpathSync(left) === fs.realpathSync(right);
  } catch {
    return false;
  }
}

function relative(filePath) {
  return toPosix(path.relative(projectRoot, filePath)) || ".";
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fail(message) {
  console.error(`[harness:init] ${message}`);
  process.exit(1);
}

#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditWorkflows, formatFindings } from "./ci-audit.mjs";
import { findHarnessRoot, parseArgs, pathExists } from "./lib.mjs";

// `/lph-new` 엔진. 빈 폴더(또는 커밋이 아직 없는 새 저장소)를 하네스 표준 저장소로 세운다.
// 결정적이고 멱등한 로컬 작업만 한다 — 원격 저장소 생성(gh repo create)처럼 바깥에 공개되는 일은
// 프로토콜(harness/protocols/lph-new.md)이 사용자 확인을 받은 뒤 직접 실행한다.
//
//   node new-repo.mjs [--name <n>] [--description <d>] [--commit] [--dry-run]
//                     [--no-package-json] [--no-git-hooks] [--no-model-defaults]
//   node new-repo.mjs publish-check     # 원격 공개 직전 점검(계정·비밀 의심 파일·workflow scope)
//
// 하는 일(없을 때만 생성, 이미 있으면 보존 — 생성 후에는 프로젝트 소유이고 하네스가 다시 맞추지 않는다):
//   git init(main) · .gitignore · .gitattributes · .editorconfig · .nvmrc(짝수=LTS major일 때만) ·
//   README.md · package.json(스택 미정 자리표시) → init.mjs(하네스 배선·CI·훅) → (--commit) 초기 커밋.
// 이미 커밋이 있는 저장소는 대상이 아니다 — `/lph-init --retrofit`으로 안내하고 멈춘다.

const projectRoot = process.cwd();
const harnessRoot = findHarnessRoot();
const argv = process.argv.slice(2);
const subcommand = argv[0] && !argv[0].startsWith("--") ? argv[0] : null;
const args = parseArgs(subcommand ? argv.slice(1) : argv);
const dryRun = Boolean(args["dry-run"]);

// 자리표시 스크립트가 출력하는 센티널. gate.mjs가 이 문자열을 보면 그 스텝을 "설정 안 됨" WARNING으로
// 공시하고 로컬 gate 증거를 남기지 않는다(가짜 green 방지). gate.mjs의 UNCONFIGURED_SENTINEL과 같아야 한다.
const UNCONFIGURED_SENTINEL = "[lph:not-configured]";

const operations = [];
const warnings = [];

function bootstrap() {
  if (samePath(projectRoot, harnessRoot)) fail("하네스 플러그인 저장소 자신에서는 실행하지 않습니다. 새 프로젝트 폴더에서 실행하세요.");
  if (pathExists(path.join(projectRoot, ".harness.json"))) {
    // 앞선 실행이 배선까지 마치고 초기 커밋에서 실패한 경우(커밋 0개)에만 커밋을 이어서 한다.
    if (args.commit && tryGit(["rev-parse", "--is-inside-work-tree"]) === "true" && !tryGit(["rev-parse", "--verify", "--quiet", "HEAD"])) {
      operations.push("resume: 배선은 이미 끝남(.harness.json 있음, 커밋 없음) — 초기 커밋만 다시 시도");
      checkGitIdentity();
      initialCommit();
      printSummary();
      return;
    }
    fail("이미 하네스가 적용된 저장소입니다(.harness.json 있음). 상태 점검은 /lph-doctor, 배선 갱신은 /lph-init을 쓰세요.");
  }

  const name = sanitizeName(typeof args.name === "string" ? args.name : path.basename(projectRoot));
  const description = typeof args.description === "string" ? args.description.trim() : "";

  ensureGitRepo();
  checkGitIdentity();

  ensureFile(".gitignore", GITIGNORE);
  ensureFile(".gitattributes", "* text=auto eol=lf\n");
  ensureFile(".editorconfig", EDITORCONFIG);
  ensureNvmrc();
  ensureFile("README.md", `# ${name}\n\n${description || "TODO: 이 프로젝트가 무엇인지 한두 문장으로 적으세요."}\n`);
  if (!args["no-package-json"]) ensurePackageJson(name, description);

  runInit();
  if (args.commit) initialCommit();

  printSummary();
}

// ─── git ────────────────────────────────────────────────────────────────────

function git(gitArgs, options = {}) {
  return execFileSync("git", gitArgs, { cwd: projectRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options }).trim();
}

function tryGit(gitArgs) {
  try {
    return git(gitArgs);
  } catch {
    return null;
  }
}

function ensureGitRepo() {
  const inside = tryGit(["rev-parse", "--is-inside-work-tree"]) === "true";
  if (inside) {
    const top = tryGit(["rev-parse", "--show-toplevel"]);
    if (top && !samePath(top, projectRoot)) {
      fail(`이 폴더는 다른 git 저장소(${top})의 하위 폴더입니다. 새 저장소는 그 바깥의 빈 폴더에서 만드세요.`);
    }
    if (tryGit(["rev-parse", "--verify", "--quiet", "HEAD"])) {
      fail("이미 커밋이 있는 저장소입니다. 진행 중인 저장소에는 /lph-init --retrofit(먼저 --dry-run)을 쓰세요.");
    }
    // 커밋이 없는 저장소: git 기본값(init.defaultBranch 미설정)이면 master다. 커밋이 없으니 HEAD를 main으로
    // 옮겨도 잃는 것이 없다 — CI 템플릿이 main-타겟 PR을 게이트하므로 기본 브랜치를 main으로 맞춘다.
    const branch = tryGit(["symbolic-ref", "--short", "HEAD"]);
    if (branch && branch !== "main") {
      operations.push(`switch unborn branch ${branch} → main`);
      if (!dryRun) git(["symbolic-ref", "HEAD", "refs/heads/main"]);
    } else {
      operations.push("kept git repository (no commits yet, branch main)");
    }
    return;
  }
  operations.push("git init (branch main)");
  if (dryRun) return;
  try {
    git(["init", "-b", "main"]);
  } catch {
    // git 2.28 미만은 -b를 모른다.
    git(["init"]);
    git(["symbolic-ref", "HEAD", "refs/heads/main"]);
  }
}

function checkGitIdentity() {
  const userName = tryGit(["config", "user.name"]);
  const userEmail = tryGit(["config", "user.email"]);
  if (userName && userEmail) return;
  const message = "git user.name/user.email이 설정되지 않았습니다. `git config --global user.name \"...\"`·`git config --global user.email \"...\"`로 먼저 설정하세요.";
  if (args.commit && !dryRun) fail(message);
  warnings.push(message);
}

function initialCommit() {
  operations.push("initial commit (git add -A; pre-commit·commit-msg 훅 통과)");
  if (dryRun) return;
  git(["add", "-A"]);
  const message = [
    "chore: 저장소 부트스트랩과 LLM Project Harness 적용",
    "",
    "기본 설정 파일, 하네스 배선(.harness.json·.claude/settings.json·CI 워크플로·git 훅), docs 스캐폴드를 만든다.",
    "",
    "관련 문서:",
    "[AGENTS](AGENTS.md)",
    "[Wiki](docs/wiki/index.md)",
    "",
  ].join("\n");
  const result = spawnSync("git", ["commit", "-q", "-F", "-"], { cwd: projectRoot, input: message, encoding: "utf8" });
  if (result.status !== 0) {
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    fail("초기 커밋이 실패했습니다(위 훅 출력 참고). 원인을 고친 뒤 같은 명령(--commit)을 다시 실행하면 커밋만 이어서 합니다.");
  }
}

// ─── 파일 ───────────────────────────────────────────────────────────────────

function ensureFile(rel, content) {
  const target = path.join(projectRoot, rel);
  if (pathExists(target)) {
    operations.push(`kept ${rel} (exists)`);
    return;
  }
  operations.push(`create ${rel}`);
  if (dryRun) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

// 현재 node major가 짝수(LTS 계열)일 때만 고정한다. 홀수(비LTS)를 고정하면 CI가 수명이 짧은 버전에
// 묶인다 — 그때는 만들지 않고 하네스 CI의 lts/* 폴백을 쓴다(D-09).
function ensureNvmrc() {
  const major = Number(process.versions.node.split(".")[0]);
  if (pathExists(path.join(projectRoot, ".nvmrc"))) {
    operations.push("kept .nvmrc (exists)");
    return;
  }
  if (major % 2 !== 0) {
    warnings.push(`현재 node ${process.versions.node}는 LTS 계열이 아니라 .nvmrc를 만들지 않았습니다(CI는 lts/*). 프로젝트 node를 정하면 .nvmrc에 적으세요.`);
    return;
  }
  ensureFile(".nvmrc", `${major}\n`);
}

function ensurePackageJson(name, description) {
  if (pathExists(path.join(projectRoot, "package.json"))) {
    operations.push("kept package.json (exists — 스캐폴더가 만든 것을 보존)");
    return;
  }
  const placeholder = (step) => `echo "${UNCONFIGURED_SENTINEL} ${step} — 스택을 정하면 실제 도구로 바꾸세요"`;
  const pkg = {
    name,
    version: "0.0.0",
    private: true,
    ...(description ? { description } : {}),
    scripts: {
      lint: placeholder("lint"),
      build: placeholder("build"),
      "test:run": placeholder("test:run"),
    },
  };
  ensureFile("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
  warnings.push("package.json의 lint·build·test:run은 자리표시입니다. gate가 'not configured'로 공시하고 로컬 gate 증거를 남기지 않으니(CI는 full) 스택을 정하면 실제 도구로 바꾸세요.");
}

// ─── 하네스 배선 ────────────────────────────────────────────────────────────

function runInit() {
  const initArgs = [];
  const docsExistedBefore = pathExists(path.join(projectRoot, "docs"));
  // 스캐폴더(create-next-app 등)가 AGENTS.md를 이미 만들었으면 retrofit으로 불러 LLM-HARNESS 마커만 넣는다.
  if (pathExists(path.join(projectRoot, "AGENTS.md"))) initArgs.push("--retrofit");
  for (const flag of ["dry-run", "no-git-hooks", "no-model-defaults"]) if (args[flag]) initArgs.push(`--${flag}`);
  // dry-run에서는 git init을 건너뛰었으므로 init이 "git 저장소가 아니라 훅 설치를 건너뜁니다"라고 경고한다 — 실제 실행에선 나오지 않는다.
  if (dryRun && tryGit(["rev-parse", "--is-inside-work-tree"]) !== "true") warnings.push("dry-run이라 git init 전에 init을 미리 본 것입니다 — 아래 '훅 설치를 건너뜁니다' 경고는 실제 실행에서는 나오지 않습니다.");
  operations.push(`run lph-init ${initArgs.join(" ")}`.trim());
  const result = spawnSync(process.execPath, [path.join(harnessRoot, "scripts", "harness", "init.mjs"), ...initArgs], {
    cwd: projectRoot,
    encoding: "utf8",
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (output) for (const line of output.split("\n")) operations.push(`  ${line}`);
  if (result.status !== 0) fail("lph-init이 실패했습니다(위 출력 참고).");
  // AGENTS.md 때문에 --retrofit으로 불렀으면 init은 지식 계층 마커를 시드하지 않는다(retrofit = 기존 저장소 가정).
  // 새 저장소인데 docs/가 원래 없었다면 신규 스캐폴드와 같게 마커를 시드한다.
  if (initArgs.includes("--retrofit") && !docsExistedBefore && !dryRun && !pathExists(path.join(projectRoot, "docs", "knowledge", "index.md"))) {
    const seed = spawnSync(process.execPath, [path.join(harnessRoot, "scripts", "harness", "knowledge.mjs"), "seed"], { cwd: projectRoot, encoding: "utf8" });
    operations.push(seed.status === 0 ? "seed docs/knowledge (retrofit 경로의 새 저장소)" : "knowledge seed 실패 — 나중에 /lph-doctor 안내대로 시드하세요");
  }
}

// ─── 공개 직전 점검 ──────────────────────────────────────────────────────────
// 원격 생성·push는 되돌리기 어렵다(public이면 특히). 프로토콜이 사용자에게 확인을 받기 전에 이 출력을
// 그대로 보여 준다: 인증 계정·프로토콜·scope, 커밋된 파일 수, 비밀로 보이는 추적 파일.
function publishCheck() {
  const lines = [];
  const login = tryCommand("gh", ["api", "user", "-q", ".login"]);
  lines.push(`- gh 계정: ${login ?? "(확인 실패 — gh auth login 필요)"}`);
  const status = tryCommand("gh", ["auth", "status"], { mergeStderr: true }) ?? "";
  const protocol = status.match(/Git operations protocol:\s*(\S+)/i)?.[1] ?? "unknown";
  const scopes = status.match(/Token scopes:\s*(.+)/i)?.[1] ?? "";
  lines.push(`- git 프로토콜: ${protocol}${scopes ? ` · token scopes: ${scopes}` : ""}`);
  if (protocol === "https" && scopes && !/workflow/.test(scopes)) {
    lines.push("  ⚠ https인데 workflow scope가 없어 .github/workflows가 든 push가 거부됩니다 → gh auth refresh -h github.com -s workflow");
  }
  const origin = tryGit(["remote", "get-url", "origin"]);
  lines.push(`- origin: ${origin ?? "(없음)"}`);
  const branch = tryGit(["symbolic-ref", "--short", "HEAD"]);
  lines.push(`- 브랜치: ${branch ?? "(unknown)"}`);
  const tracked = (tryGit(["-c", "core.quotePath=false", "ls-files"]) ?? "").split("\n").filter(Boolean);
  lines.push(`- 추적 파일: ${tracked.length}개`);
  const suspicious = tracked.filter(isSuspiciousPath);
  if (suspicious.length > 0) {
    lines.push(`  ⚠ 비밀로 보이는 추적 파일 ${suspicious.length}개: ${suspicious.slice(0, 20).join(", ")} — 공개 전에 제거하고 .gitignore에 넣으세요.`);
  } else {
    lines.push("  비밀로 보이는 추적 파일 없음(.env*·*.pem·*.key·id_rsa·credentials* 기준).");
  }
  console.log("[lph-new] publish-check");
  for (const line of lines) console.log(line);
}

export function isSuspiciousPath(file) {
  const base = path.posix.basename(file).toLowerCase();
  if (/^\.env(\..+)?$/.test(base) && !/\.(example|sample|template)$/.test(base)) return true;
  if (/\.(pem|key|p12|pfx|keystore|jks)$/.test(base)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(base)) return true;
  return /^(credentials|secrets?)(\..+)?$/.test(base);
}

function tryCommand(cmd, cmdArgs, { mergeStderr = false } = {}) {
  const result = spawnSync(cmd, cmdArgs, { cwd: projectRoot, encoding: "utf8" });
  if (result.error) return null;
  const out = mergeStderr ? `${result.stdout ?? ""}${result.stderr ?? ""}` : result.stdout ?? "";
  if (!mergeStderr && result.status !== 0) return null;
  return out.trim() || null;
}

// ─── 출력 ───────────────────────────────────────────────────────────────────

function printSummary() {
  console.log(`[lph-new] ${dryRun ? "dry-run — 적용될 변경:" : "완료."}`);
  for (const op of operations) console.log(`- ${op}`);
  for (const w of warnings) console.log(`- 경고: ${w}`);
  if (!dryRun) {
    const { findings } = auditWorkflows(projectRoot);
    const shown = findings.filter((f) => f.severity !== "info");
    console.log(shown.length ? "- CI 감사:" : "- CI 감사: 분 낭비 형태 없음");
    for (const line of formatFindings(shown, { prefix: "  · " })) console.log(line);
  }
}

function sanitizeName(raw) {
  const cleaned = String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[-]+$/g, "");
  return cleaned || "app";
}

function samePath(a, b) {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

function fail(message) {
  console.error(`[lph-new] ${message}`);
  process.exit(1);
}

const GITIGNORE = `# dependencies
node_modules/

# build output
dist/
build/
coverage/
*.tsbuildinfo

# env / secrets
.env
.env.*
!.env.example

# logs
*.log
npm-debug.log*

# OS / editor
.DS_Store
Thumbs.db
.idea/
.vscode/*
!.vscode/extensions.json

# Claude Code local settings
.claude/settings.local.json
`;

const EDITORCONFIG = `root = true

[*]
charset = utf-8
end_of_line = lf
indent_style = space
indent_size = 2
insert_final_newline = true
trim_trailing_whitespace = true

[*.md]
trim_trailing_whitespace = false
`;

// 직접 실행할 때만 동작한다(테스트가 isSuspiciousPath를 import할 수 있게). 상수 정의 뒤에 두어야
// bootstrap()이 GITIGNORE·EDITORCONFIG를 참조할 때 TDZ 오류가 나지 않는다.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (subcommand === "publish-check") publishCheck();
  else if (subcommand) fail(`unknown subcommand: ${subcommand} (use publish-check or no subcommand)`);
  else bootstrap();
}

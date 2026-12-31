#!/usr/bin/env node
// ClaudeCode PreToolUse guard — deep-interview enforcement at the PRE-approval gate.
//
// Policy (harness/protocols/deep-interview.md §4): when the user's plugin option
// `deep_interview_force` is on (default), $prd-helper / $adr-helper must run the bundled
// deep-interview and leave its upstream spec in the work unit before pre-approval. The
// single sanctioned pre-approval path is `harness:approve` (approve.mjs) — hand-editing
// status is already blocked by claude-approval-guard + harness:check — so intercepting
// that one command closes the "skipped the interview, asked for approval anyway" class.
//
// It blocks a PRE-approval (`approve.mjs`/`harness:approve` without `--final`) when the
// target unit lacks interview-prd.md (and interview-adr.md when `--adr`) or that spec's
// `## Metadata` fails the structural checks in interview-lib.mjs.
//
// Enforcement is decided PER STAGE (prd / adr) of the transition: the user's per-run
// override recorded in the unit's state.md frontmatter (`deep_interview_prd: on|off`,
// `deep_interview_adr: on|off` — written by $prd-helper/$adr-helper when invoked with
// `--deep on|off` or via the handoff option) wins for that stage; without one, the global
// option applies. So `--deep off` passes without a spec, and `--deep on` enforces even
// when the global option is off. Recording `off` without the user's choice is forgery,
// the same residual risk as a fabricated approval quote (D-17).
//
// Exempt / fail-open (exit 0):
//   - no transitioning stage is enforced (global off and no `on` override, or an `off`
//     override), or not an approve call;
//   - `--final` (the pre-approval it follows was already checked here);
//   - `--transport one-shot` ($one-shot is a blanket unattended delegation: nobody to ask);
//   - the unit can't be resolved, isn't a feature unit, or doesn't exist (approve.mjs
//     itself will refuse those, with its own message);
//   - any parse/read error — a hook bug must never wedge normal work.
// The option is personal, so CI's harness:check does not enforce this; the hook is the
// only enforcement point, and it checks structure only (interview quality is the model's).
//
// Why cwd matters: lib.mjs binds its git/file helpers to the hook process cwd, which is
// not the consumer repo, so — like the other guards — only pure helpers are imported and
// git/files are read against payload.cwd.
//
// Contract: PreToolUse JSON on stdin; exit 2 + stderr blocks the call. Wired in
// hooks/hooks.json as a PreToolUse (Bash) hook.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  DEEP_INTERVIEW_OVERRIDE_KEYS,
  INTERVIEW_SPEC_FILES,
  findApproveInvocation,
  parseDeepOverride,
  resolveInterviewOptions,
  resolveStageForce,
  validateInterviewSpec,
} from "./interview-lib.mjs";
import { parseFrontmatter, parseWorkBranch } from "./lib.mjs";

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  raw += chunk;
});
process.stdin.on("end", () => {
  try {
    run(raw);
  } catch {
    process.exit(0); // fail open
  }
});

function run(input) {
  const payload = JSON.parse(input || "{}");
  if (payload.tool_name !== "Bash" || typeof payload.tool_input?.command !== "string") process.exit(0);

  // The global option alone no longer decides: a per-run override recorded in state.md
  // (`deep_interview_prd`/`deep_interview_adr`) can turn enforcement on or off for one
  // stage, so resolution happens per stage below, after the unit is known.
  const options = resolveInterviewOptions(process.env);

  const baseCwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
  const invocation = findApproveInvocation(payload.tool_input.command, baseCwd);
  if (!invocation) process.exit(0);
  const { args, cwd } = invocation;
  if (args.final) process.exit(0);
  if (args.transport === "one-shot") process.exit(0);

  const unitDir = resolveUnitDir(args, cwd);
  if (!unitDir) process.exit(0);
  // Judge by the path's own tail (…/docs/raw/feature/<slug>) rather than relative to the
  // git top-level: on macOS `git rev-parse --show-toplevel` returns the realpath
  // (/private/var/…) while cwd may be /var/…, and a relative() across the two would
  // silently fail open.
  const parts = path.resolve(unitDir).split(path.sep);
  const [docs, rawDir, type] = parts.slice(-4, -1);
  if (docs !== "docs" || rawDir !== "raw" || type !== "feature") process.exit(0);
  if (!fs.existsSync(unitDir)) process.exit(0);

  // Check only the artifacts THIS command will transition (approve.mjs leaves an
  // already-advanced PRD/ADR unchanged): a late ADR on an already pre-approved PRD needs
  // only interview-adr.md; an idempotent re-run needs nothing new. Unreadable status →
  // check it (conservative).
  const transitioning = [];
  if ((statusOf(path.join(unitDir, "prd.md")) ?? "review") === "review") transitioning.push("prd");
  if (args.adr && (statusOf(path.join(unitDir, "adr.md")) ?? "proposed") === "proposed") transitioning.push("adr");
  // Per stage: the user's per-run override for that stage (state.md frontmatter), else
  // the global option. Unreadable state.md → no override (global applies).
  const state = frontmatterOf(path.join(unitDir, "state.md"));
  const stages = transitioning.filter((stage) => resolveStageForce(options.force, state, stage));
  if (stages.length === 0) process.exit(0);
  const failures = [];
  for (const stage of stages) {
    const file = path.join(unitDir, INTERVIEW_SPEC_FILES[stage]);
    let content;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      failures.push(`${INTERVIEW_SPEC_FILES[stage]}: 파일이 없다 — ${stage === "prd" ? "$prd-helper" : "$adr-helper"} Phase 1의 deep-interview를 거치지 않았다`);
      continue;
    }
    for (const problem of validateInterviewSpec(content, { threshold: options.threshold })) {
      failures.push(`${INTERVIEW_SPEC_FILES[stage]}: ${problem}`);
    }
  }
  if (failures.length === 0) process.exit(0);

  process.stderr.write(
    `사전 승인 차단: deep-interview 강제 대상(${stages.map((stage) => `${stage}: ${forceSource(state, stage)}`).join(", ")}, 임계값 ${options.threshold})인데 인터뷰 기록이 요건을 못 채웠습니다.\n` +
      failures.map((line) => `  - ${line}`).join("\n") +
      `\n해결: \${CLAUDE_PLUGIN_ROOT}/harness/protocols/deep-interview.md대로 번들 deep-interview를 진행해 ` +
      `docs/raw/<type>/<slug>/interview-<stage>.md에 원본 spec(## Metadata·## Interview Transcript)을 남긴 뒤 다시 승인을 받으세요.\n` +
      `막힌 단계를 인터뷰 없이 갈지는 사용자에게 묻는다("지금 deep interview 진행 / 이 단계는 deep interview 없이 / 나중에"). ` +
      `"없이"를 고르면 지금 스킬이 state.md에 deep_interview_<막힌 stage>: off와 단계 로그를 쓰고 다시 승인한다(deep-interview.md §4 "막혔을 때"). ` +
      `전역으로 끄려면 사용자가 /config의 lph "PRD·ADR deep-interview 강제"를 끈다. 모델이 사용자 선택 없이 대신 끄지 않는다.\n`,
  );
  process.exit(2);
}

// Mirrors approve.mjs: --unit, else the first positional, else infer from the branch.
function resolveUnitDir(args, cwd) {
  const unitArg = typeof args.unit === "string" ? args.unit : args._[0];
  if (unitArg) return path.resolve(cwd, unitArg);
  const branch = currentBranch(cwd);
  const parsed = branch ? parseWorkBranch(branch) : null;
  if (!parsed || parsed.invalid) return null;
  const top = repoTop(cwd);
  return top ? path.join(top, "docs", "raw", parsed.type, parsed.slug) : null;
}

function frontmatterOf(file) {
  try {
    return parseFrontmatter(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function statusOf(file) {
  return frontmatterOf(file)?.status ?? null;
}

// Human-readable reason an (enforced) stage is enforced, for the block message: either
// the user's per-run `on` override, or no override and the global option on.
function forceSource(state, stage) {
  const key = DEEP_INTERVIEW_OVERRIDE_KEYS[stage];
  return parseDeepOverride(state?.[key]) === true ? `state.md ${key}=on(이번 실행 오버라이드)` : "개인 옵션 deep_interview_force=on";
}

function git(cwd, args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

function repoTop(cwd) {
  return git(cwd, ["rev-parse", "--show-toplevel"]);
}

function currentBranch(cwd) {
  const branch = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch && branch !== "HEAD") return branch;
  return git(cwd, ["symbolic-ref", "--short", "HEAD"]);
}

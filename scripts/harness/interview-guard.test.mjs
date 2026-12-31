import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEEP_INTERVIEW_FORCE_DEFAULT,
  DEEP_INTERVIEW_THRESHOLD_DEFAULT,
  DEEP_INTERVIEW_THRESHOLD_MIN,
  findApproveInvocation,
  parseDeepOverride,
  resolveInterviewOptions,
  resolveStageForce,
  validateInterviewSpec,
} from "./interview-lib.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const vendorDir = path.join(repoRoot, "harness", "vendor", "omc-deep-interview");
const guardScript = path.join(repoRoot, "scripts", "harness", "claude-interview-guard.mjs");

// A spec shaped exactly like the upstream template's metadata + transcript.
function spec({ rounds = 4, ambiguity = "15%", threshold = "0.2", status = "PASSED", transcriptRounds = rounds, extraMeta = "" } = {}) {
  const transcript = Array.from({ length: transcriptRounds }, (_, i) => `### Round ${i + 1}\n**Q:** q\n**A:** a\n`).join("\n");
  return [
    "# Deep Interview Spec: 테스트",
    "",
    "## Metadata",
    "- Interview ID: 7f1c",
    `- Rounds: ${rounds}`,
    `- Final Ambiguity Score: ${ambiguity}`,
    "- Type: brownfield",
    "- Generated: 2026-12-29T10:00:00+09:00",
    `- Threshold: ${threshold}`,
    "- Threshold Source: default",
    "- Initial Context Summarized: no",
    `- Status: ${status}`,
    extraMeta,
    "",
    "## Goal",
    "목표",
    "",
    "## Interview Transcript",
    "<details>",
    "<summary>Full Q&A</summary>",
    "",
    transcript,
    "</details>",
    "",
  ].join("\n");
}

describe("bundled deep-interview vendor copy", () => {
  const provenance = JSON.parse(fs.readFileSync(path.join(vendorDir, "provenance.json"), "utf8"));

  it("keeps every vendored file byte-identical to the pinned upstream sha256", () => {
    for (const [name, sha] of Object.entries(provenance.files)) {
      const digest = createHash("sha256").update(fs.readFileSync(path.join(vendorDir, name))).digest("hex");
      expect(digest, `${name} was edited — vendored upstream files must stay verbatim (adapt via harness/protocols/deep-interview.md)`).toBe(sha);
    }
  });

  it("ships nothing in the vendor folder beyond the pinned files and provenance.json", () => {
    const present = fs.readdirSync(vendorDir).filter((name) => !name.startsWith("."));
    expect(present.sort()).toEqual([...Object.keys(provenance.files), "provenance.json"].sort());
    for (const required of ["SKILL.md", "reference.md", "spec-template.md", "examples.md", "LICENSE"]) {
      expect(provenance.files).toHaveProperty(required);
    }
  });

  it("is not exposed as a plugin skill (harness/ is not a skills root)", () => {
    expect(fs.existsSync(path.join(repoRoot, "skills", "deep-interview"))).toBe(false);
  });
});

describe("deep-interview plugin options", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, ".claude-plugin", "plugin.json"), "utf8"));

  it("declares userConfig whose defaults match the guard's constants", () => {
    expect(manifest.userConfig.deep_interview_force.type).toBe("boolean");
    expect(manifest.userConfig.deep_interview_force.default).toBe(DEEP_INTERVIEW_FORCE_DEFAULT);
    expect(manifest.userConfig.deep_interview_threshold.type).toBe("number");
    expect(manifest.userConfig.deep_interview_threshold.default).toBe(DEEP_INTERVIEW_THRESHOLD_DEFAULT);
    expect(manifest.userConfig.deep_interview_threshold.min).toBe(DEEP_INTERVIEW_THRESHOLD_MIN);
  });

  it("wires the guard as a Bash PreToolUse hook", () => {
    const hooks = JSON.parse(fs.readFileSync(path.join(repoRoot, "hooks", "hooks.json"), "utf8"));
    const wired = hooks.hooks.PreToolUse.some(
      (entry) => /\bBash\b/.test(entry.matcher) && entry.hooks.some((h) => h.command.includes("claude-interview-guard.mjs")),
    );
    expect(wired).toBe(true);
  });

  it("references the options from both helper adapters", () => {
    for (const skill of ["prd-helper", "adr-helper"]) {
      const body = fs.readFileSync(path.join(repoRoot, "skills", skill, "SKILL.md"), "utf8");
      expect(body).toContain("${user_config.deep_interview_force}");
      expect(body).toContain("${user_config.deep_interview_threshold}");
      expect(body).toContain("harness/vendor/omc-deep-interview/SKILL.md");
    }
  });

  it("resolves options: unset → defaults, explicit falsy → off, bad threshold → default", () => {
    expect(resolveInterviewOptions({})).toEqual({ force: true, threshold: 0.2 });
    for (const off of ["false", "FALSE", "0", "off", "no"]) {
      expect(resolveInterviewOptions({ CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_FORCE: off }).force).toBe(false);
    }
    expect(resolveInterviewOptions({ CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_FORCE: "true" }).force).toBe(true);
    expect(resolveInterviewOptions({ CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_THRESHOLD: "0.1" }).threshold).toBe(0.1);
    for (const bad of ["abc", "0", "1", "-0.2", "5", "0.05"]) {
      expect(resolveInterviewOptions({ CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_THRESHOLD: bad }).threshold).toBe(0.2);
    }
  });
});

describe("per-run --deep override", () => {
  it("parses on/off spellings and treats anything else as no override", () => {
    for (const on of ["on", "ON", "true", "1", "yes", '"on"']) expect(parseDeepOverride(on)).toBe(true);
    for (const off of ["off", "false", "0", "no", "'off'"]) expect(parseDeepOverride(off)).toBe(false);
    for (const none of [undefined, null, "", "maybe", "of"]) expect(parseDeepOverride(none)).toBe(null);
  });

  it("overrides the global option for its own stage only", () => {
    const state = { deep_interview_prd: "off", deep_interview_adr: "on" };
    expect(resolveStageForce(true, state, "prd")).toBe(false);
    expect(resolveStageForce(false, state, "adr")).toBe(true);
    expect(resolveStageForce(true, { deep_interview_prd: "off" }, "adr")).toBe(true);
    expect(resolveStageForce(false, null, "prd")).toBe(false);
  });

  it("is referenced by both helper adapters and offered at both handoffs", () => {
    for (const skill of ["prd-helper", "adr-helper"]) {
      const body = fs.readFileSync(path.join(repoRoot, "skills", skill, "SKILL.md"), "utf8");
      expect(body).toContain("--deep");
      expect(body).toContain(skill === "prd-helper" ? "deep_interview_prd" : "deep_interview_adr");
    }
    // kickoff → $prd-helper and $prd-helper → $adr-helper handoffs offer the opposite-of-global option.
    for (const skill of ["kickoff", "prd-helper"]) {
      const body = fs.readFileSync(path.join(repoRoot, "skills", skill, "SKILL.md"), "utf8");
      expect(body).toContain("${user_config.deep_interview_force}");
      expect(body).toContain("deep interview 없이");
    }
  });
});

describe("findApproveInvocation", () => {
  const cwd = "/repo";

  it("matches node approve.mjs and npm run harness:approve, parsing argv like approve.mjs", () => {
    const node = findApproveInvocation(
      'node "/plugins/lph/scripts/harness/approve.mjs" --unit docs/raw/feature/x --quote "이대로 가자" --adr',
      cwd,
    );
    expect(node.args).toMatchObject({ unit: "docs/raw/feature/x", quote: "이대로 가자", adr: true });
    const npm = findApproveInvocation("npm run harness:approve -- --unit docs/raw/feature/x --quote '좋아 진행' --final", cwd);
    expect(npm.args).toMatchObject({ unit: "docs/raw/feature/x", final: true });
  });

  it("tracks a leading cd and ignores approval text that only appears inside quotes", () => {
    expect(findApproveInvocation("cd app && npm run harness:approve -- --quote ok", cwd).cwd).toBe(path.resolve("/repo/app"));
    expect(findApproveInvocation('echo "npm run harness:approve -- --unit x"', cwd)).toBeNull();
    expect(findApproveInvocation('git commit -m "approve.mjs 수정"', cwd)).toBeNull();
    expect(findApproveInvocation("npm run harness:check", cwd)).toBeNull();
  });

  it("does not treat reading or searching approve as an approval", () => {
    for (const read of [
      "cat scripts/harness/approve.mjs",
      "sed -n 1,40p scripts/harness/approve.mjs",
      "grep -rn harness:approve harness/protocols",
      "rg approve.mjs",
      "git log -- scripts/harness/approve.mjs",
      "npm run harness:check # then approve.mjs",
    ]) {
      expect(findApproveInvocation(read, cwd), read).toBeNull();
    }
  });

  it("strips shell syntax the program never sees (redirections, &, comments, continuations)", () => {
    for (const command of [
      'npm run harness:approve -- --quote "ok" 2>&1',
      "node /x/approve.mjs --quote ok >/dev/null &",
      "node /x/approve.mjs --quote ok > out.log",
      "node /x/approve.mjs --quote ok &> log",
      "node /x/approve.mjs --quote ok # memo",
    ]) {
      const found = findApproveInvocation(command, cwd);
      expect(found.args._, command).toEqual([]);
      expect(found.args.unit, command).toBeUndefined();
    }
    expect(findApproveInvocation("node /x/approve.mjs \\\n --unit docs/raw/feature/a --quote ok", cwd).args.unit).toBe("docs/raw/feature/a");
    expect(findApproveInvocation("env -u GITHUB_TOKEN node /x/approve.mjs --adr>/dev/null --quote ok", cwd).args.adr).toBe(true);
    expect(findApproveInvocation("yarn harness:approve --quote ok", cwd)).not.toBeNull();
  });
});

describe("validateInterviewSpec", () => {
  it("accepts a PASSED spec within threshold and an early exit from round 3", () => {
    expect(validateInterviewSpec(spec())).toEqual([]);
    expect(validateInterviewSpec(spec({ status: "BELOW_THRESHOLD_EARLY_EXIT", ambiguity: "31%", rounds: 3 }))).toEqual([]);
    expect(validateInterviewSpec(spec({ threshold: "20%" }))).toEqual([]);
    expect(validateInterviewSpec(spec({ ambiguity: "`~15%`", threshold: "`0.2`" }).replace("- Status: PASSED", "- Status: `PASSED`"))).toEqual([]);
  });

  it("rejects structural shortcuts", () => {
    const cases = [
      [spec().replace("## Metadata", "## Meta"), /Metadata/],
      [spec({ ambiguity: "35%" }), /PASSED/],
      [spec({ status: "BELOW_THRESHOLD_EARLY_EXIT", ambiguity: "40%", rounds: 2 }), /Round 3/],
      [spec({ threshold: "0.5" }), /느슨/],
      [spec({ rounds: 5, transcriptRounds: 2 }), /Round N/],
      [spec({ rounds: 0, transcriptRounds: 0 }), /Rounds/],
      [spec({ status: "DONE" }), /Status/],
      [spec({ extraMeta: "- Generated: {timestamp}" }), /자리표시자/],
    ];
    for (const [content, pattern] of cases) {
      const problems = validateInterviewSpec(content);
      expect(problems.join("\n"), content.slice(0, 200)).toMatch(pattern);
    }
  });

  it("honours a stricter user threshold", () => {
    expect(validateInterviewSpec(spec({ threshold: "0.2" }), { threshold: 0.1 }).join("\n")).toMatch(/느슨/);
  });
});

describe("claude-interview-guard (end to end)", () => {
  function withUnit(fn) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lph-interview-guard-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "main", root]);
      execFileSync("git", ["-C", root, "checkout", "-q", "-b", "feature/login-flow"]);
      const unit = path.join(root, "docs", "raw", "feature", "login-flow");
      fs.mkdirSync(unit, { recursive: true });
      fs.writeFileSync(path.join(unit, "state.md"), "---\nstage: prd-review\n---\n");
      fn(root, unit);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  function runGuard(root, command, env = {}) {
    const childEnv = { ...process.env, ...env };
    for (const key of Object.keys(childEnv)) {
      if (key.startsWith("CLAUDE_PLUGIN_OPTION_") && !(key in env)) delete childEnv[key];
    }
    return spawnSync(process.execPath, [guardScript], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: root }),
      cwd: root,
      encoding: "utf8",
      env: childEnv,
    });
  }

  const approve = 'npm run harness:approve -- --unit docs/raw/feature/login-flow --quote "이대로 구현 들어가자"';

  it("blocks pre-approval without an interview spec when forced (default)", () => {
    withUnit((root) => {
      const result = runGuard(root, approve);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("interview-prd.md");
    });
  });

  it("passes with a valid spec, and requires the ADR spec too when --adr", () => {
    withUnit((root, unit) => {
      fs.writeFileSync(path.join(unit, "interview-prd.md"), spec());
      expect(runGuard(root, approve).status).toBe(0);
      const withAdr = runGuard(root, `${approve} --adr`);
      expect(withAdr.status).toBe(2);
      expect(withAdr.stderr).toContain("interview-adr.md");
      fs.writeFileSync(path.join(unit, "interview-adr.md"), spec({ rounds: 3 }));
      expect(runGuard(root, `${approve} --adr`).status).toBe(0);
    });
  });

  it("checks only the artifacts this command transitions (late ADR on a pre-approved PRD)", () => {
    withUnit((root, unit) => {
      fs.writeFileSync(path.join(unit, "prd.md"), "---\nstatus: pre-approved\n---\n# PRD\n");
      fs.writeFileSync(path.join(unit, "adr.md"), "---\nstatus: proposed\n---\n# ADR\n");
      const blocked = runGuard(root, `${approve} --adr`);
      expect(blocked.status).toBe(2);
      expect(blocked.stderr).toContain("interview-adr.md");
      expect(blocked.stderr).not.toContain("interview-prd.md");
      fs.writeFileSync(path.join(unit, "interview-adr.md"), spec({ rounds: 3 }));
      expect(runGuard(root, `${approve} --adr`).status).toBe(0);
      fs.writeFileSync(path.join(unit, "prd.md"), "---\nstatus: review\n---\n# PRD\n");
      expect(runGuard(root, `${approve} --adr`).stderr).toContain("interview-prd.md");
    });
  });

  it("is not bypassed by trailing shell syntax and does not block reads", () => {
    withUnit((root) => {
      expect(runGuard(root, 'node "$X/approve.mjs" --quote "이대로 진행" 2>&1').status).toBe(2);
      expect(runGuard(root, "cat scripts/harness/approve.mjs").status).toBe(0);
    });
  });

  it("infers the unit from the branch like approve.mjs when --unit is absent", () => {
    withUnit((root) => {
      expect(runGuard(root, 'node "$X/approve.mjs" --quote "이대로 진행"').status).toBe(2);
    });
  });

  it("exempts option-off, --final, one-shot, non-approve commands, and non-feature units", () => {
    withUnit((root) => {
      expect(runGuard(root, approve, { CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_FORCE: "false" }).status).toBe(0);
      expect(runGuard(root, `${approve} --final --transport make-pr`).status).toBe(0);
      expect(runGuard(root, `${approve} --transport one-shot`).status).toBe(0);
      expect(runGuard(root, "npm run harness:check").status).toBe(0);
      expect(runGuard(root, 'npm run harness:approve -- --unit docs/raw/bugfix/x --quote "ok"').status).toBe(0);
    });
  });

  it("honours a per-run override recorded in state.md, per stage", () => {
    withUnit((root, unit) => {
      const state = (fields) => fs.writeFileSync(path.join(unit, "state.md"), `---\nstage: prd-review\n${fields}---\n`);
      // --deep off on this PRD run: forced globally, yet no spec needed for the PRD.
      state("deep_interview_prd: off\n");
      expect(runGuard(root, approve).status).toBe(0);
      // ...but the override is per stage: the ADR still follows the global option.
      const withAdr = runGuard(root, `${approve} --adr`);
      expect(withAdr.status).toBe(2);
      expect(withAdr.stderr).toContain("interview-adr.md");
      expect(withAdr.stderr).not.toContain("interview-prd.md");
      // --deep on with the global option off: enforced for that stage, and the message says why.
      state("deep_interview_prd: on\n");
      const forced = runGuard(root, approve, { CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_FORCE: "false" });
      expect(forced.status).toBe(2);
      expect(forced.stderr).toContain("deep_interview_prd=on");
      fs.writeFileSync(path.join(unit, "interview-prd.md"), spec());
      expect(runGuard(root, approve, { CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_FORCE: "false" }).status).toBe(0);
      // An unrecognized value is no override: the global option applies.
      fs.rmSync(path.join(unit, "interview-prd.md"));
      state("deep_interview_prd: maybe\n");
      expect(runGuard(root, approve).status).toBe(2);
      expect(runGuard(root, approve, { CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_FORCE: "false" }).status).toBe(0);
    });
  });

  it("applies the user's stricter threshold from the option env", () => {
    withUnit((root, unit) => {
      fs.writeFileSync(path.join(unit, "interview-prd.md"), spec({ ambiguity: "15%", threshold: "0.2" }));
      const result = runGuard(root, approve, { CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_THRESHOLD: "0.1" });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("느슨");
    });
  });

  it("fails open on malformed hook input", () => {
    const result = spawnSync(process.execPath, [guardScript], { input: "not json", encoding: "utf8" });
    expect(result.status).toBe(0);
  });
});

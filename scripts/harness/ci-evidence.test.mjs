import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  auditWorkflowText,
  auditWorkflows,
  formatFindings,
  parseWorkflow,
} from "./ci-audit.mjs";
import { FULL_LABEL, POLICIES, caseCollisions, caseOnlyRenames, decideGateMode, isEnvSensitivePath } from "./ci-scope.mjs";
import { TRAILER_KEY, applyTrailer, indexTreeHash, parseGateTrailers, readStamps, recordStamp, workingTreeHash } from "./gate-evidence.mjs";
import { isSuspiciousPath } from "./new-repo.mjs";

// v2.19.0 계약(local-first CI 증거 · CI 감사 · lph-new)의 테스트. 소비 레포 흉내는
// harness-flows.test.mjs와 같은 방식이다: 임시 폴더에서 엔진 스크립트를 이 저장소에서 직접 spawn한다.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const engine = (name) => path.join(repoRoot, "scripts", "harness", name);

const TREE_A = "a".repeat(40);
const TREE_B = "b".repeat(40);

// ─── (a) decideGateMode ──────────────────────────────────────────────────────

describe("decideGateMode (local-first rule table)", () => {
  // 모든 조건이 충족된 기준 입력: check-only가 나와야 한다. 각 케이스는 여기서 한 가지씩만 어긋나게 한다.
  const ok = () => ({
    policy: "local-first",
    event: "pull_request",
    labels: [],
    prFiles: ["src/app.js", "docs/raw/chore/x/notes.md"],
    renames: [],
    baseIsAncestor: true,
    headTree: TREE_A,
    gateTrailers: [TREE_A],
  });
  const decide = (override = {}) => decideGateMode({ ...ok(), ...override });

  it("exports the policy set and the on-demand full label", () => {
    expect([...POLICIES].sort()).toEqual(["full", "local-first"]);
    expect(FULL_LABEL).toBe("ci:full");
  });

  it("returns check-only when every condition holds (default policy is local-first)", () => {
    const r = decide();
    expect(r.mode).toBe("check-only");
    expect(r.reason).toContain(TRAILER_KEY);
    expect(decide({ policy: undefined }).mode).toBe("check-only");
    expect(decide({ policy: "" }).mode).toBe("check-only");
    expect(decide({ event: "pull_request_target" }).mode).toBe("check-only");
  });

  it("falls to full on an unknown policy (fail-safe), even if everything else is perfect", () => {
    const r = decide({ policy: "turbo" });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain("알 수 없는 policy");
    // 알 수 없는 policy는 docs-only여도 full이다(정책 해석 이전에 막는다)
    expect(decide({ policy: "turbo", prFiles: ["docs/a.md"] }).mode).toBe("full");
  });

  it("falls to full on non-PR events and on an undeterminable file list", () => {
    expect(decide({ event: "push" }).mode).toBe("full");
    expect(decide({ event: "workflow_dispatch" }).mode).toBe("full");
    expect(decide({ event: undefined }).mode).toBe("full");
    expect(decide({ prFiles: null }).mode).toBe("full");
    expect(decide({ prFiles: [] }).mode).toBe("full");
    // 비PR 이벤트는 docs-only·증거와 무관하게 full
    expect(decide({ event: "push", prFiles: ["docs/a.md"] }).mode).toBe("full");
  });

  it("the ci:full label forces full and beats docs-only", () => {
    const r = decide({ labels: [FULL_LABEL] });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain(FULL_LABEL);
    // 라벨이 docs-only보다 우선
    expect(decide({ labels: [FULL_LABEL], prFiles: ["docs/a.md"] }).mode).toBe("full");
    // 다른 라벨은 영향 없음
    expect(decide({ labels: ["bug", "ci:full-ish"] }).mode).toBe("check-only");
  });

  it("docs-only is check-only without needing evidence, and wins over env-sensitivity and ancestry", () => {
    const r = decide({
      prFiles: ["docs/wiki/index.md", "docs/raw/feature/x/prd.md"],
      gateTrailers: [],
      baseIsAncestor: false,
      headTree: null,
    });
    expect(r.mode).toBe("check-only");
    expect(r.reason).toContain("docs/ 전용");
    // docs/ 아래의 package.json은 환경 민감 basename이지만 docs-only 판정이 먼저다
    expect(decide({ prFiles: ["docs/package.json"], gateTrailers: [] }).mode).toBe("check-only");
  });

  it("full when an environment-sensitive file is anywhere in the PR (even with perfect evidence)", () => {
    for (const file of ["package.json", "packages/ui/package.json", "package-lock.json", ".nvmrc", ".github/workflows/ci.yml", "patches/x.patch", ".gitattributes"]) {
      const r = decide({ prFiles: ["src/app.js", file] });
      expect(r.mode, file).toBe("full");
      expect(r.reason, file).toContain("환경 파일");
    }
  });

  it("environment files are checked before case-only renames and before ancestry", () => {
    const r = decide({ prFiles: ["package.json", "src/Foo.ts"], renames: [["src/Foo.ts", "src/foo.ts"]], baseIsAncestor: false });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain("환경 파일");
  });

  it("full on a case-only rename, before ancestry and evidence", () => {
    const r = decide({ prFiles: ["src/Foo.ts", "src/foo.ts"], renames: [["src/Foo.ts", "src/foo.ts"]] });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain("대소문자만 다른 경로");
    const beforeAncestry = decide({ prFiles: ["src/Foo.ts", "src/foo.ts"], renames: [["src/Foo.ts", "src/foo.ts"]], baseIsAncestor: false });
    expect(beforeAncestry.reason).toContain("대소문자만 다른 경로");
    // 이름 자체가 바뀐 rename은 영향 없음
    expect(decide({ renames: [["src/a.ts", "src/b.ts"]] }).mode).toBe("check-only");
  });

  it("full when the branch does not contain the latest base (false) or ancestry is unknown (null)", () => {
    const behind = decide({ baseIsAncestor: false });
    expect(behind.mode).toBe("full");
    expect(behind.reason).toContain("최신 base를 포함하지 않음");
    const unknown = decide({ baseIsAncestor: null });
    expect(unknown.mode).toBe("full");
    expect(unknown.reason).toContain("판정할 수 없음");
    expect(decide({ baseIsAncestor: undefined }).mode).toBe("full");
  });

  it("full when the head tree is unknown", () => {
    const r = decide({ headTree: null });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain("head 트리");
  });

  it("full when the head tree has no matching gate trailer", () => {
    for (const gateTrailers of [[], [TREE_B], undefined]) {
      const r = decide({ gateTrailers });
      expect(r.mode).toBe("full");
      expect(r.reason).toContain("로컬 gate 증거");
    }
    // 여러 trailer 중 하나만 맞아도 증거로 인정(이후 커밋의 증거가 최종 트리와 맞는 정상 흐름)
    expect(decide({ gateTrailers: [TREE_B, TREE_A] }).mode).toBe("check-only");
  });

  it("policy full keeps the legacy behavior: docs-only → check-only, anything else → full", () => {
    expect(decide({ policy: "full", prFiles: ["docs/a.md"] }).mode).toBe("check-only");
    const code = decide({ policy: "full" });
    expect(code.mode).toBe("full");
    expect(code.reason).toContain("policy full");
    // 증거가 완벽해도 코드 변경은 full
    expect(decide({ policy: "full", gateTrailers: [TREE_A] }).mode).toBe("full");
    // 공백이 낀 값도 정규화
    expect(decide({ policy: " full " }).mode).toBe("full");
    // policy full에서도 비PR·판정 불가는 full
    expect(decide({ policy: "full", event: "push", prFiles: ["docs/a.md"] }).mode).toBe("full");
    expect(decide({ policy: "full", prFiles: null }).mode).toBe("full");
  });

  it("policy full does not consult the label (docs-only stays check-only)", () => {
    expect(decide({ policy: "full", prFiles: ["docs/a.md"], labels: [FULL_LABEL] }).mode).toBe("check-only");
  });
});

// ─── (b) isEnvSensitivePath · (c) caseOnlyRenames ────────────────────────────

describe("isEnvSensitivePath", () => {
  it("flags dependency, runtime-version, and CI-config files by basename (sub-packages included)", () => {
    for (const file of [
      "package.json",
      "packages/ui/package.json",
      "apps/web/sub/package.json",
      "package-lock.json",
      "npm-shrinkwrap.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "yarn.lock",
      ".yarnrc",
      ".yarnrc.yml",
      "bun.lock",
      "bun.lockb",
      ".nvmrc",
      ".node-version",
      ".tool-versions",
      ".npmrc",
      "packages/a/.npmrc",
      ".gitmodules",
      ".gitattributes",
      ".pnpmfile.cjs",
      "bunfig.toml",
    ]) {
      expect(isEnvSensitivePath(file), file).toBe(true);
    }
  });

  it("flags the CI/patch/yarn-release prefixes", () => {
    for (const file of [
      ".github/workflows/harness.yml",
      ".github/workflows/nested/x.yml",
      ".github/actions/setup/action.yml",
      "patches/left-pad+1.0.0.patch",
      ".yarn/releases/yarn-4.cjs",
      ".yarn/plugins/p.cjs",
      ".yarn/patches/x.patch",
    ]) {
      expect(isEnvSensitivePath(file), file).toBe(true);
    }
  });

  it("does not flag ordinary sources and docs (README.md, CODEOWNERS, lookalike names)", () => {
    for (const file of [
      "README.md",
      "src/index.js",
      "docs/guide.md",
      ".github/CODEOWNERS",
      ".github/workflowsx/a.yml",
      "patch/x.patch",
      "package.jsonc",
      "src/package.json.ts",
      "lib/yarn.lock.md",
      ".yarn/cache/x.zip",
    ]) {
      expect(isEnvSensitivePath(file), file).toBe(false);
    }
  });
});

describe("caseOnlyRenames", () => {
  it("returns only the pairs that differ by letter case alone", () => {
    expect(
      caseOnlyRenames([
        ["src/Foo.ts", "src/foo.ts"],
        ["a.ts", "b.ts"],
        ["same.ts", "same.ts"],
        ["Dir/File.js", "dir/file.js"],
      ]),
    ).toEqual([
      ["src/Foo.ts", "src/foo.ts"],
      ["Dir/File.js", "dir/file.js"],
    ]);
  });

  it("is tolerant of bad input", () => {
    expect(caseOnlyRenames(undefined)).toEqual([]);
    expect(caseOnlyRenames(null)).toEqual([]);
    expect(caseOnlyRenames([])).toEqual([]);
    expect(caseOnlyRenames([[1, 2], ["a"], [null, "A"]])).toEqual([]);
  });
});

// ─── (d) E2E: init → kickoff → gate → commit(trailer) → ci-scope ─────────────

describe("local-first CI evidence (real git end to end)", () => {
  it("attaches Harness-Gate only to a gate-verified commit tree, and ci-scope trusts exactly that", { timeout: 180000 }, () => {
    withGitProject((root) => {
      // 훅을 설치하는 init(훅 본문에 이 머신의 플러그인 절대경로가 구워진다).
      harnessInit(root, []);
      writeFile(
        path.join(root, "package.json"),
        `${JSON.stringify(
          {
            name: "evidence-fixture",
            private: true,
            scripts: {
              lint: 'node -e "console.log(0)"',
              build: 'node -e "console.log(0)"',
              "test:run": 'node -e "console.log(0)"',
            },
          },
          null,
          2,
        )}\n`,
      );
      commitAll(root); // main의 첫 커밋(base 후보)
      const base = gitSha(root, "HEAD");

      // 작업 브랜치 + kickoff(chore). 이미 chore/x 위라 그 브랜치에서 notes를 만든다.
      git(root, ["checkout", "-q", "-b", "chore/x"]);
      const k = kickoff(root, ["--type", "chore", "--slug", "x", "--title", "X"]);
      expect(k.status, `${k.stdout}${k.stderr}`).toBe(0);
      expect(currentBranch(root)).toBe("chore/x");
      writeFile(path.join(root, "src", "app.js"), "export const v = 1;\n");

      // gate를 이 트리 그대로 통과 → 증거 기록
      const gate1 = runGate(root);
      const gate1Out = `${gate1.stdout}${gate1.stderr}`;
      expect(gate1.status, gate1Out).toBe(0);
      expect(gate1Out).toContain("[harness:gate] evidence: tree");
      expect(readStamps(root)).toHaveLength(1);

      // 같은 트리 그대로 커밋 → commit-msg 훅이 trailer를 붙인다
      git(root, ["add", "-A"]);
      const c1 = commitWithHooks(root, "chore: x 시작");
      expect(c1.status, `${c1.stdout}${c1.stderr}`).toBe(0);
      const head1 = gitSha(root, "HEAD");
      const tree1 = gitSha(root, "HEAD^{tree}");
      expect(commitMessage(root, "HEAD")).toContain(`${TRAILER_KEY}: ${tree1}`);
      expect(readStamps(root)).toContain(tree1);

      // PR(base..head1): 증거 + base 포함 + 환경 파일 없음 → check-only
      const ok = runCiScopeDetailed(root, { base, head: head1 });
      expect(ok.mode, ok.output).toBe("check-only");
      expect(ok.output).toContain("[ci-scope] reason:");
      // policy full이면 같은 입력도 full(코드 변경)
      expect(runCiScope(root, { base, head: head1, policy: "full" })).toBe("full");
      // ci:full 라벨이면 증거가 있어도 full
      const labeled = runCiScopeDetailed(root, { base, head: head1, labels: [FULL_LABEL] });
      expect(labeled.mode).toBe("full");
      expect(labeled.output).toContain(FULL_LABEL);
      // 라벨 JSON이 깨졌으면 라벨 없음으로 보고 증거대로 판정
      expect(runCiScope(root, { base, head: head1, rawLabels: "not json" })).toBe("check-only");

      // gate 없이 코드 커밋 → 옛 증거는 head 트리와 달라 full
      writeFile(path.join(root, "src", "app.js"), "export const v = 2;\n");
      git(root, ["add", "-A"]);
      const c2 = commitWithHooks(root, "chore: gate 없이 수정");
      expect(c2.status, `${c2.stdout}${c2.stderr}`).toBe(0);
      const head2 = gitSha(root, "HEAD");
      expect(commitMessage(root, "HEAD")).not.toContain(TRAILER_KEY);
      const noEvidence = runCiScopeDetailed(root, { base, head: head2 });
      expect(noEvidence.mode).toBe("full");
      expect(noEvidence.output).toContain("증거");

      // 다시 gate → 커밋: 마지막 트리에 대한 증거로 check-only 복구(중간 커밋엔 trailer 없어도 됨)
      writeFile(path.join(root, "src", "app.js"), "export const v = 3;\n");
      const gate2 = runGate(root);
      expect(gate2.status, `${gate2.stdout}${gate2.stderr}`).toBe(0);
      git(root, ["add", "-A"]);
      const c3 = commitWithHooks(root, "chore: 다시 gate 후 수정");
      expect(c3.status, `${c3.stdout}${c3.stderr}`).toBe(0);
      const head3 = gitSha(root, "HEAD");
      expect(commitMessage(root, "HEAD")).toContain(`${TRAILER_KEY}: ${gitSha(root, "HEAD^{tree}")}`);
      expect(runCiScope(root, { base, head: head3 })).toBe("check-only");

      // base가 앞서가면(브랜치가 최신 base를 포함하지 않음) full
      git(root, ["checkout", "-q", "main"]);
      writeFile(path.join(root, "src", "other.js"), "export const o = 1;\n");
      commitAll(root);
      const baseAhead = gitSha(root, "HEAD");
      git(root, ["checkout", "-q", "chore/x"]);
      const behind = runCiScopeDetailed(root, { base: baseAhead, head: head3 });
      expect(behind.mode).toBe("full");
      expect(behind.output).toContain("최신 base를 포함하지 않음");

      // 의존성 파일(package.json) 변경은 증거가 있어도 full
      const pkg = JSON.parse(read(path.join(root, "package.json")));
      pkg.scripts.extra = 'node -e "console.log(1)"';
      writeFile(path.join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
      const gate3 = runGate(root);
      expect(gate3.status, `${gate3.stdout}${gate3.stderr}`).toBe(0);
      git(root, ["add", "-A"]);
      const c4 = commitWithHooks(root, "chore: package.json 변경");
      expect(c4.status, `${c4.stdout}${c4.stderr}`).toBe(0);
      const head4 = gitSha(root, "HEAD");
      expect(commitMessage(root, "HEAD")).toContain(`${TRAILER_KEY}: ${gitSha(root, "HEAD^{tree}")}`);
      const env = runCiScopeDetailed(root, { base, head: head4 });
      expect(env.mode).toBe("full");
      expect(env.output).toContain("package.json");
    });
  });

  it("a commit that leaves out a gated untracked file gets no trailer (working-tree key ≠ commit tree)", { timeout: 180000 }, () => {
    withGitProject((root) => {
      seedGateScripts(root);
      commitAll(root);
      writeFile(path.join(root, "src", "kept.js"), "a\n");
      writeFile(path.join(root, "src", "forgotten.js"), "b\n"); // gate는 이 파일이 있는 트리를 검사한다
      const gate = runGate(root);
      expect(gate.status, `${gate.stdout}${gate.stderr}`).toBe(0);
      expect(`${gate.stdout}${gate.stderr}`).toContain("evidence: tree");
      git(root, ["add", "src/kept.js"]); // 일부만 커밋
      git(root, ["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "--no-verify", "-m", "partial"]);
      // 훅을 직접 호출한 것과 같은 효과: 커밋 index 트리가 스탬프에 없다
      expect(readStamps(root)).not.toContain(indexTreeHash(root));
    });
  });
});

// ─── (e)(f) gate 증거 기록 규칙 ──────────────────────────────────────────────

describe("gate evidence recording", () => {
  it("records the stamp of the exact working tree on a green full gate", { timeout: 120000 }, () => {
    withGitProject((root) => {
      seedGateScripts(root);
      const before = workingTreeHash(root).tree;
      const gate = runGate(root);
      const out = `${gate.stdout}${gate.stderr}`;
      expect(gate.status, out).toBe(0);
      expect(out).toContain(`evidence: tree ${before.slice(0, 12)} recorded`);
      expect(readStamps(root)).toEqual([before]);
    });
  });

  it("skips evidence (still exit 0) when the gate itself changes the working tree", { timeout: 120000 }, () => {
    withGitProject((root) => {
      seedGateScripts(root, { "test:run": `node -e "require('node:fs').writeFileSync('gate-made.txt', 'x')"` });
      const gate = runGate(root);
      const out = `${gate.stdout}${gate.stderr}`;
      expect(gate.status, out).toBe(0);
      expect(out).toContain("evidence skipped");
      expect(out).toContain("gate 도중 작업 트리가 바뀌었습니다");
      expect(out).toContain("gate-made.txt");
      expect(out).not.toContain("evidence: tree");
      expect(readStamps(root)).toEqual([]);
    });
  });

  it("sentinel placeholder scripts are announced as WARNING, not counted ok, and leave no evidence", { timeout: 120000 }, () => {
    withGitProject((root) => {
      seedGateScripts(root, { lint: `node -e "console.log('[lph:not-configured] lint')"` });
      const gate = runGate(root);
      const out = `${gate.stdout}${gate.stderr}`;
      expect(gate.status, out).toBe(0);
      expect(out).toContain("WARNING: lint is not configured");
      expect(out).not.toContain("[harness:gate] lint ok");
      expect(out).toContain("[harness:gate] build ok");
      expect(out).toContain("[harness:gate] ok (WARNING: not configured: lint)");
      expect(out).toContain("evidence skipped");
      expect(out).toContain("lint");
      expect(readStamps(root)).toEqual([]);
    });
  });

  it("leaves no evidence when disabled (LPH_GATE_EVIDENCE=off), on CI runners, with --check-only, or on a failing gate", { timeout: 180000 }, () => {
    withGitProject((root) => {
      seedGateScripts(root);
      for (const env of [{ LPH_GATE_EVIDENCE: "off" }, { GITHUB_ACTIONS: "true" }]) {
        const gate = runGate(root, env);
        expect(gate.status, `${gate.stdout}${gate.stderr}`).toBe(0);
        expect(`${gate.stdout}${gate.stderr}`).not.toContain("evidence");
      }
      const checkOnly = runGate(root, {}, ["--check-only"]);
      expect(checkOnly.status).toBe(0);
      expect(`${checkOnly.stdout}${checkOnly.stderr}`).not.toContain("evidence");
      expect(readStamps(root)).toEqual([]);
    });
    withGitProject((root) => {
      seedGateScripts(root, { build: `node -e "process.exit(3)"` });
      const gate = runGate(root);
      expect(gate.status).toBe(3);
      expect(`${gate.stdout}${gate.stderr}`).not.toContain("evidence: tree");
      expect(readStamps(root)).toEqual([]);
    });
  });

  it("silently has no evidence concept outside a git repository (gate still green)", { timeout: 120000 }, () => {
    withProject((root) => {
      seedGateScripts(root);
      const gate = runGate(root);
      expect(gate.status, `${gate.stdout}${gate.stderr}`).toBe(0);
      expect(`${gate.stdout}${gate.stderr}`).not.toContain("evidence: tree");
    });
  });
});

// ─── (g) gate-evidence applyTrailer ──────────────────────────────────────────

describe("gate-evidence trailer", () => {
  function stagedProject(root) {
    writeFile(path.join(root, "a.txt"), "hello\n");
    git(root, ["add", "-A"]);
    return indexTreeHash(root);
  }

  it("parseGateTrailers reads 40+ hex values, lowercases them, and ignores malformed lines", () => {
    const message = [
      "subject",
      "",
      "body",
      "",
      `${TRAILER_KEY}: ${TREE_A}`,
      `harness-gate: ${"C".repeat(40)}`,
      `${TRAILER_KEY}: ${"d".repeat(39)}`,
      `${TRAILER_KEY}: not-a-hash`,
      `Other-Key: ${TREE_B}`,
    ].join("\n");
    expect(parseGateTrailers(message)).toEqual([TREE_A, "c".repeat(40)]);
    expect(parseGateTrailers("")).toEqual([]);
  });

  it("without a stamp: strips a stale trailer and adds nothing", () => {
    withGitProject((root) => {
      stagedProject(root);
      const msg = path.join(root, "MSG");
      writeFile(msg, `subject\n\nbody\n\n${TRAILER_KEY}: ${TREE_B}\n`);
      expect(applyTrailer(msg, root)).toBe("no-stamp");
      const after = read(msg);
      expect(after).not.toContain(TRAILER_KEY);
      expect(after).toContain("subject");
      expect(after).toContain("body");
    });
  });

  it("without a stamp and without a trailer: leaves the message byte-for-byte alone", () => {
    withGitProject((root) => {
      stagedProject(root);
      const msg = path.join(root, "MSG");
      const original = "subject\n\nbody\n";
      writeFile(msg, original);
      expect(applyTrailer(msg, root)).toBe("no-stamp");
      expect(read(msg)).toBe(original);
    });
  });

  it("with a stamp for the index tree: appends exactly one trailer, idempotently", () => {
    withGitProject((root) => {
      const tree = stagedProject(root);
      recordStamp(tree, root);
      const msg = path.join(root, "MSG");
      writeFile(msg, "subject\n\n관련 문서:\n[Notes](docs/raw/chore/x/notes.md)\n");
      expect(applyTrailer(msg, root)).toBe("added");
      expect(applyTrailer(msg, root)).toBe("added");
      const after = read(msg);
      expect(parseGateTrailers(after)).toEqual([tree]);
      expect(after.split(`${TRAILER_KEY}:`).length - 1).toBe(1);
      expect(after).toContain("관련 문서:");
    });
  });

  it("replaces a stale trailer that points at another tree", () => {
    withGitProject((root) => {
      const tree = stagedProject(root);
      recordStamp(tree, root);
      const msg = path.join(root, "MSG");
      writeFile(msg, `subject\n\nbody\n\n${TRAILER_KEY}: ${TREE_B}\n`);
      expect(applyTrailer(msg, root)).toBe("added");
      expect(parseGateTrailers(read(msg))).toEqual([tree]);
    });
  });

  it("a stamp for a different tree does not attach", () => {
    withGitProject((root) => {
      stagedProject(root);
      recordStamp(TREE_B, root);
      const msg = path.join(root, "MSG");
      writeFile(msg, "subject\n");
      expect(applyTrailer(msg, root)).toBe("no-stamp");
      expect(read(msg)).not.toContain(TRAILER_KEY);
    });
  });

  it("a missing message file is skipped, and the CLI never blocks a commit (exit 0)", () => {
    withGitProject((root) => {
      expect(applyTrailer(path.join(root, "nope"), root)).toBe("skipped");
      const missing = spawnSync(process.execPath, [engine("gate-evidence.mjs"), "trailer", path.join(root, "nope")], { cwd: root, encoding: "utf8" });
      expect(missing.status).toBe(0);
      const noArg = spawnSync(process.execPath, [engine("gate-evidence.mjs"), "trailer"], { cwd: root, encoding: "utf8" });
      expect(noArg.status).toBe(0);
      const bad = spawnSync(process.execPath, [engine("gate-evidence.mjs"), "bogus"], { cwd: root, encoding: "utf8" });
      expect(bad.status).toBe(2);
    });
  });

  it("status reports whether the working tree and HEAD are stamped", () => {
    withGitProject((root) => {
      writeFile(path.join(root, "a.txt"), "x\n");
      commitAll(root);
      const tree = workingTreeHash(root).tree;
      const before = spawnSync(process.execPath, [engine("gate-evidence.mjs"), "status"], { cwd: root, encoding: "utf8" });
      expect(before.status).toBe(0);
      expect(before.stdout).toContain("(not stamped)");
      recordStamp(tree, root);
      const after = spawnSync(process.execPath, [engine("gate-evidence.mjs"), "status"], { cwd: root, encoding: "utf8" });
      expect(after.stdout).toContain("(stamped)");
    });
  });

  it("stamp file keeps only the most recent 200 entries", { timeout: 60000 }, () => {
    withGitProject((root) => {
      for (let i = 0; i < 205; i += 1) recordStamp(i.toString(16).padStart(40, "0"), root);
      const stamps = readStamps(root);
      expect(stamps).toHaveLength(200);
      expect(stamps.at(-1)).toBe((204).toString(16).padStart(40, "0"));
      expect(stamps).not.toContain((0).toString(16).padStart(40, "0"));
    });
  });
});

// ─── (h) ci-audit ────────────────────────────────────────────────────────────

describe("ci-audit", () => {
  const codes = (findings) => findings.map((f) => f.code);
  const audit = (text) => auditWorkflowText(".github/workflows/ci.yml", text);

  const OLD_HARNESS_CI = `name: harness
on:
  push:
    branches: [main]
  pull_request:
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: rlatndud9090/llm-project-harness@main
`;

  it("on: scalar — unfiltered push without PR is medium; job without timeout is high", () => {
    const findings = audit(`name: ci
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
`);
    const push = findings.find((f) => f.code === "push-unfiltered");
    expect(push?.severity).toBe("medium");
    expect(findings.find((f) => f.code === "no-timeout")?.severity).toBe("high");
    expect(findings.find((f) => f.code === "no-timeout")?.message).toContain("build");
    expect(codes(findings)).toContain("no-concurrency");
  });

  it("on: sequence — push plus pull_request is the high-severity double run", () => {
    const findings = audit(`name: ci
on: [push, pull_request]
concurrency:
  group: x
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - run: echo hi
`);
    expect(findings.find((f) => f.code === "push-unfiltered")?.severity).toBe("high");
    expect(codes(findings)).not.toContain("no-timeout");
    expect(codes(findings)).not.toContain("no-concurrency");
  });

  it("on: map — a branch-filtered push is fine; wildcard and branches-ignore are not", () => {
    const wf = (pushBody) => `name: ci
on:
  push:
${pushBody}
  pull_request:
concurrency:
  group: x
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - run: echo hi
`;
    expect(codes(audit(wf("    branches: [main]")))).not.toContain("push-unfiltered");
    expect(codes(audit(wf("    branches:\n      - main\n      - release")))).not.toContain("push-unfiltered");
    expect(codes(audit(wf("    tags: ['v*']")))).not.toContain("push-unfiltered");
    expect(codes(audit(wf("    branches: ['**']")))).toContain("push-unfiltered");
    expect(codes(audit(wf("    branches-ignore: [gh-pages]")))).toContain("push-unfiltered");
    // 필터 키가 아예 없는 push:는 무필터
    expect(codes(audit(wf("    paths: ['src/**']")))).toContain("push-unfiltered");
  });

  it("parseWorkflow extracts triggers for all three `on:` shapes", () => {
    expect([...parseWorkflow("on: push\njobs:\n  a:\n    runs-on: x\n").triggers.keys()]).toEqual(["push"]);
    expect([...parseWorkflow("on: [push, pull_request]\n").triggers.keys()]).toEqual(["push", "pull_request"]);
    expect([...parseWorkflow("on:\n  push:\n    branches: [main]\n  pull_request:\n").triggers.keys()]).toEqual(["push", "pull_request"]);
  });

  it("timeout-minutes silences no-timeout, and reusable-workflow `uses:` jobs are excluded", () => {
    const withTimeout = audit(`on: pull_request
concurrency:
  group: x
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - run: echo
`);
    expect(codes(withTimeout)).not.toContain("no-timeout");

    const reusable = audit(`on: pull_request
concurrency:
  group: x
jobs:
  call:
    uses: ./.github/workflows/reuse.yml
  real:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - run: echo
`);
    expect(codes(reusable)).not.toContain("no-timeout");

    const mixed = audit(`on: pull_request
concurrency:
  group: x
jobs:
  call:
    uses: ./.github/workflows/reuse.yml
  slow:
    runs-on: ubuntu-latest
    steps:
      - run: echo
`);
    const finding = mixed.find((f) => f.code === "no-timeout");
    expect(finding?.message).toContain("slow");
    expect(finding?.message).not.toContain("call");
  });

  it("flags macOS and Windows runners as costly, and matrix as info", () => {
    const findings = audit(`on: pull_request
concurrency:
  group: x
jobs:
  mac:
    runs-on: macos-latest
    timeout-minutes: 10
    steps:
      - run: echo
  win:
    runs-on: windows-2022
    timeout-minutes: 10
    steps:
      - run: echo
  lin:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    strategy:
      matrix:
        node: [18, 20]
    steps:
      - run: echo
`);
    const costly = findings.filter((f) => f.code === "costly-runner");
    expect(costly).toHaveLength(2);
    expect(costly.every((f) => f.severity === "medium")).toBe(true);
    expect(costly[0].message + costly[1].message).toMatch(/macOS/);
    expect(costly[0].message + costly[1].message).toMatch(/Windows/);
    expect(findings.find((f) => f.code === "matrix")?.severity).toBe("info");
  });

  it("schedules: hourly-or-more is medium, a weekly cron is info", () => {
    const wf = (cron) => `on:
  schedule:
    - cron: '${cron}'
concurrency:
  group: x
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - run: echo
`;
    expect(audit(wf("0 * * * *")).find((f) => f.code === "schedule")?.severity).toBe("medium");
    expect(audit(wf("*/15 * * * *")).find((f) => f.code === "schedule")?.severity).toBe("medium");
    expect(audit(wf("0 3 * * 1")).find((f) => f.code === "schedule")?.severity).toBe("info");
  });

  it("an old harness CI (push trigger, no concurrency, no timeout) is flagged harness-ci-outdated with the refresh fix", () => {
    const findings = auditWorkflowText(".github/workflows/harness.yml", OLD_HARNESS_CI);
    const outdated = findings.find((f) => f.code === "harness-ci-outdated");
    expect(outdated?.severity).toBe("high");
    expect(outdated?.message).toContain("timeout-minutes");
    expect(outdated?.message).toContain("concurrency");
    expect(outdated?.message).toContain("push");
    expect(outdated?.fix).toContain("--refresh-workflow");
    // 하네스 CI는 비하네스 전용 판정(no-timeout/no-concurrency)을 중복으로 내지 않는다
    expect(codes(findings)).not.toContain("no-timeout");
    expect(codes(findings)).not.toContain("no-concurrency");
  });

  it("the template init writes is NOT outdated and yields no findings (audited for real)", () => {
    withProject((root) => {
      harnessInit(root);
      const text = read(path.join(root, ".github", "workflows", "harness.yml"));
      expect(text).toContain("timeout-minutes: 20");
      const findings = auditWorkflowText(".github/workflows/harness.yml", text);
      expect(codes(findings)).not.toContain("harness-ci-outdated");
      expect(findings).toEqual([]);
      // 디렉터리 단위 감사에서 남는 건 .nvmrc 안내(info)뿐
      const dirAudit = auditWorkflows(root);
      expect(dirAudit.workflows).toEqual([".github/workflows/harness.yml"]);
      expect(codes(dirAudit.findings)).toEqual(["no-nvmrc"]);
      expect(dirAudit.findings[0].severity).toBe("info");
    });
  });

  it("policy: full on the harness action is reported as info", () => {
    withProject((root) => {
      harnessInit(root);
      const text = `${read(path.join(root, ".github", "workflows", "harness.yml"))}        with:\n          policy: full\n`;
      const findings = auditWorkflowText(".github/workflows/harness.yml", text);
      expect(findings.find((f) => f.code === "harness-policy-full")?.severity).toBe("info");
      expect(codes(findings)).not.toContain("harness-ci-outdated");
    });
  });

  it("comments do not count: a commented-out push trigger or policy line is ignored", () => {
    withProject((root) => {
      harnessInit(root);
      const text = read(path.join(root, ".github", "workflows", "harness.yml"));
      expect(text).toContain("push"); // 템플릿 주석에 push 단어가 있다
      expect(parseWorkflow(text).triggers.has("push")).toBe(false);
      expect(parseWorkflow(text).harnessPolicy).toBeNull();
    });
  });

  it("auditWorkflows reports duplicate-gate only when a harness CI exists in the repo", () => {
    const customCi = `name: ci
on: pull_request
concurrency:
  group: x
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - run: npm run lint
      - run: npm test
`;
    // 단독 감사(텍스트)는 항상 보고하지만…
    expect(codes(auditWorkflowText(".github/workflows/ci.yml", customCi))).toContain("duplicate-gate");
    // 디렉터리 감사는 하네스 CI가 없으면 그 job이 유일한 검증이라 보고하지 않는다
    withProject((root) => {
      writeFile(path.join(root, ".github", "workflows", "ci.yml"), customCi);
      const result = auditWorkflows(root);
      expect(codes(result.findings)).not.toContain("duplicate-gate");
      expect(codes(result.findings)).not.toContain("no-nvmrc");
    });
    // 하네스 CI가 같이 있으면 보고(.yaml 확장자도 읽는다)
    withProject((root) => {
      harnessInit(root);
      writeFile(path.join(root, ".github", "workflows", "ci.yaml"), customCi);
      const result = auditWorkflows(root);
      expect(result.workflows).toEqual([".github/workflows/ci.yaml", ".github/workflows/harness.yml"]);
      const dup = result.findings.find((f) => f.code === "duplicate-gate");
      expect(dup?.file).toBe(".github/workflows/ci.yaml");
      expect(dup?.severity).toBe("medium");
      expect(dup?.message).toContain("test");
    });
  });

  it("no-nvmrc appears only with a harness CI and disappears once .nvmrc or .node-version exists", () => {
    withProject((root) => {
      harnessInit(root);
      expect(codes(auditWorkflows(root).findings)).toContain("no-nvmrc");
      writeFile(path.join(root, ".node-version"), "22\n");
      expect(codes(auditWorkflows(root).findings)).not.toContain("no-nvmrc");
    });
  });

  it("returns empty results when there is no workflows directory", () => {
    withProject((root) => {
      expect(auditWorkflows(root)).toEqual({ workflows: [], findings: [] });
    });
  });

  it("formatFindings sorts high before medium before info and honors the prefix", () => {
    const lines = formatFindings(
      [
        { file: "b.yml", severity: "info", code: "c", message: "m3", fix: "f3" },
        { file: "a.yml", severity: "high", code: "a", message: "m1", fix: "f1" },
        { file: "a.yml", severity: "medium", code: "b", message: "m2", fix: "f2" },
      ],
      { prefix: "  · " },
    );
    expect(lines).toEqual(["  · [high] a.yml: m1 → f1", "  · [medium] a.yml: m2 → f2", "  · [info] b.yml: m3 → f3"]);
  });

  it("CLI exits 0 and supports --json", () => {
    withProject((root) => {
      writeFile(path.join(root, ".github", "workflows", "ci.yml"), "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n");
      const text = spawnSync(process.execPath, [engine("ci-audit.mjs")], { cwd: root, encoding: "utf8" });
      expect(text.status).toBe(0);
      expect(text.stdout).toContain("[high]");
      const json = spawnSync(process.execPath, [engine("ci-audit.mjs"), "--json"], { cwd: root, encoding: "utf8" });
      expect(json.status).toBe(0);
      expect(JSON.parse(json.stdout).findings.some((f) => f.code === "no-timeout")).toBe(true);
    });
  });
});

// ─── (i) init ────────────────────────────────────────────────────────────────

describe("lph-init v2.19 wiring", () => {
  it("scaffolds a workflow with timeout-minutes: 20 and no explicit policy (central default)", () => {
    withProject((root) => {
      harnessInit(root);
      const wf = read(path.join(root, ".github", "workflows", "harness.yml"));
      expect(wf).toContain("timeout-minutes: 20");
      expect(wf).not.toMatch(/^\s+policy:/m);
      expect(parseWorkflow(wf).harnessPolicy).toBeNull();
      expect(wf).toContain("fetch-depth: 0");
    });
  });

  it("nudges --refresh-workflow for a harness CI that lacks timeout-minutes, and --refresh-workflow upgrades it", () => {
    withProject((root) => {
      harnessInit(root);
      const wfPath = path.join(root, ".github", "workflows", "harness.yml");
      const latest = read(wfPath);
      writeFile(wfPath, latest.replace(/^\s*timeout-minutes:.*\n/m, "").replace(/^\s*# 멈춘 job.*\n/m, ""));
      const out = harnessInitOutput(root);
      expect(out).toContain("구버전 하네스 CI");
      expect(out).toContain("--refresh-workflow");
      expect(out).toContain("timeout-minutes");
      // 구버전 harness-ci-outdated는 경고로 다뤘으니 CI 감사 요약에 중복 보고하지 않는다
      expect(out).not.toContain("[high] .github/workflows/harness.yml");
      harnessInit(root, ["--no-git-hooks", "--refresh-workflow"]);
      expect(read(wfPath)).toBe(latest);
    });
  });

  it("reports custom-workflow findings in the summary and in --report ('## CI audit'), without editing them", () => {
    withProject((root) => {
      const custom = "name: ci\non: push\njobs:\n  a:\n    runs-on: macos-latest\n    steps:\n      - run: echo\n";
      writeFile(path.join(root, ".github", "workflows", "ci.yml"), custom);
      const out = harnessInitOutput(root, ["--no-git-hooks", "--report", "init-report.md"]);
      expect(out).toContain("CI 감사");
      expect(out).toContain("timeout-minutes");
      expect(out).toContain("macOS");
      expect(read(path.join(root, ".github", "workflows", "ci.yml"))).toBe(custom);
      const report = read(path.join(root, "init-report.md"));
      expect(report).toContain("## CI audit");
      expect(report).toContain("ci.yml");
      expect(report).toContain("timeout-minutes");
    });
    withProject((root) => {
      harnessInit(root, ["--no-git-hooks", "--report", "r.md"]);
      const report = read(path.join(root, "r.md"));
      expect(report).toContain("## CI audit");
    });
  });

  it("bakes hooks with the LPH_ENGINE guard, the verify step, and the gate-evidence trailer line", () => {
    withGitProject((root) => {
      harnessInit(root, []);
      const engineDir = path.join(repoRoot, "scripts", "harness");
      const preCommit = read(path.join(root, ".git", "hooks", "pre-commit"));
      const commitMsg = read(path.join(root, ".git", "hooks", "commit-msg"));
      for (const body of [preCommit, commitMsg]) {
        expect(body).toContain(`LPH_ENGINE="${engineDir}"`);
        expect(body).toContain('if [ ! -d "$LPH_ENGINE" ]; then');
        expect(body).toContain("exit 0");
        expect(body).not.toContain("CLAUDE_PLUGIN_ROOT");
      }
      expect(preCommit).toContain('node "$LPH_ENGINE/artifact-check.mjs" || exit 1');
      expect(commitMsg).toContain('node "$LPH_ENGINE/verify-commit-msg.mjs" "$1" || exit 1');
      expect(commitMsg).toContain('node "$LPH_ENGINE/gate-evidence.mjs" trailer "$1"');
      // 검증이 trailer 부착보다 먼저
      expect(commitMsg.indexOf("verify-commit-msg.mjs")).toBeLessThan(commitMsg.indexOf("gate-evidence.mjs"));
      // 실행 비트
      expect(fs.statSync(path.join(root, ".git", "hooks", "commit-msg")).mode & 0o111).not.toBe(0);
    });
  });

  it("hook fails open (exit 0 with a re-init hint) when the baked engine path is gone", () => {
    withGitProject((root) => {
      harnessInit(root, []);
      for (const name of ["pre-commit", "commit-msg"]) {
        const broken = read(path.join(root, ".git", "hooks", name)).replace(/^LPH_ENGINE="[^"]*"/m, 'LPH_ENGINE="/nonexistent/lph-engine-dir"');
        const hookFile = path.join(root, `broken-${name}.sh`);
        writeFile(hookFile, broken);
        const msgFile = path.join(root, "MSG");
        writeFile(msgFile, "no related docs here\n");
        const r = spawnSync("sh", [hookFile, msgFile], { cwd: root, encoding: "utf8" });
        expect(r.status, `${name}: ${r.stdout}${r.stderr}`).toBe(0);
        expect(r.stderr).toContain("/nonexistent/lph-engine-dir");
        expect(r.stderr).toContain("/lph-init");
      }
    });
  });

  it("commit-msg hook with an intact engine still rejects a message without 관련 문서", () => {
    withGitProject((root) => {
      harnessInit(root, []);
      const hook = path.join(root, ".git", "hooks", "commit-msg");
      const bad = path.join(root, "BAD");
      writeFile(bad, "just a subject\n");
      expect(spawnSync("sh", [hook, bad], { cwd: root, encoding: "utf8" }).status).toBe(1);
      const good = path.join(root, "GOOD");
      writeFile(good, "subject\n\n관련 문서:\n[AGENTS](AGENTS.md)\n");
      expect(spawnSync("sh", [hook, good], { cwd: root, encoding: "utf8" }).status).toBe(0);
    });
  });

  it("does not install hooks when core.hooksPath points inside the repo (husky) and warns what to append", () => {
    withGitProject((root) => {
      git(root, ["config", "core.hooksPath", ".husky"]);
      const out = harnessInitOutput(root, []);
      expect(out).toContain("core.hooksPath");
      expect(out).toContain("gate-evidence.mjs");
      expect(out).toContain("verify-commit-msg.mjs");
      expect(fs.existsSync(path.join(root, ".husky", "pre-commit"))).toBe(false);
      expect(fs.existsSync(path.join(root, ".husky", "commit-msg"))).toBe(false);
      expect(fs.existsSync(path.join(root, ".git", "hooks", "commit-msg"))).toBe(false);
    });
  });

  it("does not install hooks into a global hooks directory outside the repo either", () => {
    withGitProject((root) => {
      const globalHooks = fs.mkdtempSync(path.join(os.tmpdir(), "lph-global-hooks-"));
      try {
        git(root, ["config", "core.hooksPath", globalHooks]);
        const out = harnessInitOutput(root, []);
        expect(out).toContain("core.hooksPath");
        expect(fs.readdirSync(globalHooks)).toEqual([]);
      } finally {
        fs.rmSync(globalHooks, { recursive: true, force: true });
      }
    });
  });

  it("writes the local-exclude marker block once (idempotent), preserving the user's own lines", () => {
    withGitProject((root) => {
      const excludePath = path.join(root, ".git", "info", "exclude");
      fs.mkdirSync(path.dirname(excludePath), { recursive: true });
      fs.writeFileSync(excludePath, "# mine\nscratch/\n", "utf8");
      harnessInit(root, []);
      harnessInit(root, []);
      harnessInit(root, []);
      const text = read(excludePath);
      const marker = "llm-project-harness local excludes";
      expect(text.split(`# >>> ${marker} >>>`).length - 1).toBe(1);
      expect(text.split(`# <<< ${marker} <<<`).length - 1).toBe(1);
      for (const entry of [".claude/worktrees/", ".claude/settings.local.json", ".playwright-cli/", ".playwright-mcp/", ".omc/*", "!.omc/skills/", ".omx/*", "!.omx/skills/"]) {
        expect(text.split("\n").filter((line) => line === entry), entry).toHaveLength(1);
      }
      expect(text).toContain("scratch/");
      expect(text).toContain("# mine");
      // 실제로 git이 무시한다(gate 증거가 에이전트 산출물에 흔들리지 않게)
      writeFile(path.join(root, ".omc", "state.json"), "{}");
      expect(execFileSync("git", ["status", "--porcelain", "--", ".omc"], { cwd: root, encoding: "utf8" }).trim()).toBe("");
    });
  });

  it("skips local excludes entirely with --no-git-hooks", () => {
    withGitProject((root) => {
      harnessInit(root, ["--no-git-hooks"]);
      const excludePath = path.join(root, ".git", "info", "exclude");
      const text = fs.existsSync(excludePath) ? read(excludePath) : "";
      expect(text).not.toContain("llm-project-harness local excludes");
    });
  });

  it("writes the local exclude into the shared git dir when run from a linked worktree", () => {
    withGitProject((root) => {
      writeFile(path.join(root, "a.txt"), "x\n");
      commitAll(root);
      const wt = fs.mkdtempSync(path.join(os.tmpdir(), "lph-wt-"));
      fs.rmSync(wt, { recursive: true, force: true });
      try {
        git(root, ["worktree", "add", "-q", "-b", "chore/wt", wt]);
        harnessInit(wt, []);
        expect(read(path.join(root, ".git", "info", "exclude"))).toContain("llm-project-harness local excludes");
      } finally {
        fs.rmSync(wt, { recursive: true, force: true });
      }
    });
  });
});

// ─── (j) doctor ──────────────────────────────────────────────────────────────

describe("lph-doctor hook and CI lines", () => {
  const pluginVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, ".claude-plugin", "plugin.json"), "utf8")).version;
  const doctor = (root) => spawnSync(process.execPath, [engine("doctor.mjs")], { cwd: root, encoding: "utf8" });
  const writeFlag = (root) => writeFile(path.join(root, ".harness.json"), JSON.stringify({ harness: "llm-project-harness", version: pluginVersion }));

  it("prints a '- 훅:' line when the commit-msg hook is missing", () => {
    withGitProject((root) => {
      writeFlag(root);
      const r = doctor(root);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("- 훅: commit-msg 훅이 없습니다");
    });
  });

  it("prints a '- 훅:' line for an old harness hook that has no gate-evidence step", () => {
    withGitProject((root) => {
      writeFlag(root);
      const hook = path.join(root, ".git", "hooks", "commit-msg");
      fs.writeFileSync(
        hook,
        '#!/bin/sh\n# >>> llm-project-harness commit-msg >>>\nnode "/old/plugin/scripts/harness/verify-commit-msg.mjs" "$1"\n# <<< llm-project-harness commit-msg <<<\n',
        { mode: 0o755 },
      );
      const r = doctor(root);
      expect(r.stdout).toContain("- 훅: commit-msg 훅이 옛 버전");
      expect(r.stdout).toContain("gate");
    });
  });

  it("prints a '- 훅:' line for a non-harness commit-msg hook", () => {
    withGitProject((root) => {
      writeFlag(root);
      fs.writeFileSync(path.join(root, ".git", "hooks", "commit-msg"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      expect(doctor(root).stdout).toContain("- 훅: commit-msg 훅이 하네스 것이 아니고 증거 단계");
    });
  });

  it("prints a '- 훅:' line when the baked engine path has vanished", () => {
    withGitProject((root) => {
      harnessInit(root, []);
      const hook = path.join(root, ".git", "hooks", "commit-msg");
      fs.writeFileSync(hook, read(hook).replace(/^LPH_ENGINE="[^"]*"/m, 'LPH_ENGINE="/nonexistent/lph-engine-dir"'), { mode: 0o755 });
      const r = doctor(root);
      expect(r.stdout).toContain("- 훅: 훅에 구운 엔진 경로가 사라졌습니다");
      expect(r.stdout).toContain("/nonexistent/lph-engine-dir");
    });
  });

  it("prints a '- 훅:' line when core.hooksPath is outside the git dir", () => {
    withGitProject((root) => {
      writeFlag(root);
      git(root, ["config", "core.hooksPath", ".husky"]);
      expect(doctor(root).stdout).toContain("- 훅: core.hooksPath가 git 디렉터리 밖");
    });
  });

  it("is silent about hooks and CI on a healthy freshly-initialized repo", () => {
    withGitProject((root) => {
      harnessInit(root, []);
      const r = doctor(root);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("status=fresh");
      expect(r.stdout).not.toContain("- 훅:");
      expect(r.stdout).not.toContain("- CI:");
    });
  });

  it("prints a '- CI:' line for a non-harness workflow without timeout-minutes (high/medium only, info hidden)", () => {
    withGitProject((root) => {
      writeFlag(root);
      writeFile(path.join(root, ".github", "workflows", "ci.yml"), "name: ci\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n");
      const r = doctor(root);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("- CI: GitHub Actions 분 낭비 형태");
      expect(r.stdout).toContain("timeout-minutes");
      expect(r.stdout).toContain("ci-audit.mjs");
    });
    withGitProject((root) => {
      writeFlag(root);
      // info 등급(주간 cron)만 있으면 CI 줄이 없다
      writeFile(
        path.join(root, ".github", "workflows", "weekly.yml"),
        "on:\n  schedule:\n    - cron: '0 3 * * 1'\nconcurrency:\n  group: x\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo\n",
      );
      expect(doctor(root).stdout).not.toContain("- CI:");
    });
  });

  it("emits hook and CI lines even when .harness.json is absent (every consumer path)", () => {
    withGitProject((root) => {
      writeFile(path.join(root, ".github", "workflows", "ci.yml"), "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n");
      const r = doctor(root);
      expect(r.stdout).toContain("status=uninitialized");
      expect(r.stdout).toContain("- 훅:");
      expect(r.stdout).toContain("- CI:");
    });
  });
});

// ─── (k) new-repo.mjs (/lph-new engine) ──────────────────────────────────────

describe("new-repo (/lph-new engine)", () => {
  // 전역 git 설정에 의존하지 않는다: 격리된 global config로 identity를 준다(또는 비운다).
  function isolatedGitEnv(withIdentity = true) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lph-gitcfg-"));
    const cfg = path.join(dir, "gitconfig");
    fs.writeFileSync(cfg, withIdentity ? "[user]\n\tname = Harness Test\n\temail = test@example.com\n" : "", "utf8");
    return { dir, env: { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: "1", HOME: dir } };
  }

  function runNew(cwd, args, env) {
    return spawnSync(process.execPath, [engine("new-repo.mjs"), ...args], { cwd, encoding: "utf8", env });
  }

  function withNewDir(callback, { identity = true } = {}) {
    const { dir: cfgDir, env } = isolatedGitEnv(identity);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lph-new-"));
    try {
      callback(root, env);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(cfgDir, { recursive: true, force: true });
    }
  }

  const gitOut = (root, args, env) => execFileSync("git", args, { cwd: root, encoding: "utf8", env }).trim();

  it("bootstraps an empty folder with --commit: main branch, one commit, standard files, harness wiring", { timeout: 120000 }, () => {
    withNewDir((root, env) => {
      const r = runNew(root, ["--name", "My Cool App", "--description", "설명 한 줄", "--commit"], env);
      const out = `${r.stdout}${r.stderr}`;
      expect(r.status, out).toBe(0);

      expect(gitOut(root, ["symbolic-ref", "--short", "HEAD"], env)).toBe("main");
      expect(gitOut(root, ["rev-list", "--count", "HEAD"], env)).toBe("1");
      const message = gitOut(root, ["log", "-1", "--format=%B"], env);
      expect(message).toContain("관련 문서:");
      expect(message).toContain("[AGENTS](AGENTS.md)");
      expect(message).toContain("[Wiki](docs/wiki/index.md)");
      expect(gitOut(root, ["status", "--porcelain"], env)).toBe("");

      for (const file of [".gitignore", ".gitattributes", ".editorconfig", "README.md", "package.json", ".harness.json", "AGENTS.md", ".claude/settings.json", ".github/workflows/harness.yml", "docs/wiki/index.md"]) {
        expect(fs.existsSync(path.join(root, file)), file).toBe(true);
      }
      const tracked = gitOut(root, ["ls-files"], env).split("\n");
      expect(tracked).toContain(".harness.json");
      expect(tracked).toContain("package.json");

      const pkg = JSON.parse(read(path.join(root, "package.json")));
      expect(pkg.name).toBe("my-cool-app");
      expect(pkg.description).toBe("설명 한 줄");
      for (const script of ["lint", "build", "test:run"]) expect(pkg.scripts[script]).toContain("[lph:not-configured]");
      expect(read(path.join(root, "README.md"))).toContain("# my-cool-app");
      expect(read(path.join(root, ".gitignore"))).toContain("node_modules/");
      expect(read(path.join(root, ".gitignore"))).toContain("!.env.example");
      expect(read(path.join(root, ".gitattributes"))).toContain("* text=auto eol=lf");
      expect(JSON.parse(read(path.join(root, ".harness.json")))).toMatchObject({ harness: "llm-project-harness" });
      expect(out).toContain("package.json의 lint·build·test:run은 자리표시");

      // .nvmrc는 짝수 node major일 때만
      const major = Number(process.versions.node.split(".")[0]);
      expect(fs.existsSync(path.join(root, ".nvmrc"))).toBe(major % 2 === 0);
      if (major % 2 === 0) expect(read(path.join(root, ".nvmrc")).trim()).toBe(String(major));

      // 센티널 자리표시 gate는 WARNING으로 공시되고 증거를 남기지 않는다
      const gate = runGate(root);
      expect(gate.status, `${gate.stdout}${gate.stderr}`).toBe(0);
      expect(`${gate.stdout}${gate.stderr}`).toContain("WARNING: lint is not configured");
      expect(`${gate.stdout}${gate.stderr}`).toContain("evidence skipped");
    });
  });

  it("without --commit leaves everything uncommitted and warns when git identity is missing (no failure)", { timeout: 120000 }, () => {
    withNewDir(
      (root, env) => {
        const r = runNew(root, [], env);
        expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
        expect(`${r.stdout}${r.stderr}`).toContain("user.name");
        expect(gitOut(root, ["symbolic-ref", "--short", "HEAD"], env)).toBe("main");
        expect(spawnSync("git", ["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: root, env }).status).not.toBe(0);
      },
      { identity: false },
    );
  });

  it("fails with --commit when git identity is missing", { timeout: 120000 }, () => {
    withNewDir(
      (root, env) => {
        const r = runNew(root, ["--commit"], env);
        expect(r.status).toBe(1);
        expect(`${r.stdout}${r.stderr}`).toContain("user.name");
        expect(fs.existsSync(path.join(root, ".harness.json"))).toBe(false);
      },
      { identity: false },
    );
  });

  it("fails on a repository that already has commits (points to lph-init --retrofit)", { timeout: 120000 }, () => {
    withNewDir((root, env) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, env });
      writeFile(path.join(root, "a.txt"), "x\n");
      execFileSync("git", ["add", "-A"], { cwd: root, env });
      execFileSync("git", ["commit", "-q", "-m", "seed"], { cwd: root, env });
      const r = runNew(root, ["--commit"], env);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("이미 커밋이 있는 저장소");
      expect(r.stderr).toContain("--retrofit");
      expect(fs.existsSync(path.join(root, ".harness.json"))).toBe(false);
      expect(fs.existsSync(path.join(root, "package.json"))).toBe(false);
    });
  });

  it("fails when .harness.json already exists (points to doctor / lph-init)", () => {
    withNewDir((root, env) => {
      writeFile(path.join(root, ".harness.json"), JSON.stringify({ harness: "llm-project-harness", version: "1.0.0" }));
      const r = runNew(root, [], env);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(".harness.json");
      expect(r.stderr).toMatch(/lph-doctor|lph-init/);
      expect(fs.existsSync(path.join(root, ".git"))).toBe(false);
    });
  });

  it("fails inside a subfolder of another git repository", () => {
    withNewDir((root, env) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, env });
      const sub = path.join(root, "sub");
      fs.mkdirSync(sub);
      const r = runNew(sub, [], env);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("하위 폴더");
      expect(fs.existsSync(path.join(sub, ".harness.json"))).toBe(false);
    });
  });

  it("refuses to run in the harness plugin repository itself (dry-run so nothing can be touched)", () => {
    const { dir, env } = isolatedGitEnv();
    try {
      const r = runNew(repoRoot, ["--dry-run"], env);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("하네스 플러그인 저장소 자신");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preserves an existing package.json (scaffolder output) and existing standard files", { timeout: 120000 }, () => {
    withNewDir((root, env) => {
      const pkg = `${JSON.stringify({ name: "scaffolded", version: "1.2.3", scripts: { lint: "eslint .", build: "vite build", "test:run": "vitest run" } }, null, 2)}\n`;
      writeFile(path.join(root, "package.json"), pkg);
      writeFile(path.join(root, "README.md"), "# existing readme\n");
      writeFile(path.join(root, ".gitignore"), "custom-ignore\n");
      const r = runNew(root, ["--no-git-hooks"], env);
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      expect(read(path.join(root, "package.json"))).toBe(pkg);
      expect(read(path.join(root, "README.md"))).toBe("# existing readme\n");
      expect(read(path.join(root, ".gitignore"))).toBe("custom-ignore\n");
      // 실제 스크립트가 있으니 자리표시 경고가 없다
      expect(`${r.stdout}${r.stderr}`).not.toContain("자리표시");
    });
  });

  it("uses lph-init --retrofit when a scaffolder already wrote AGENTS.md", { timeout: 120000 }, () => {
    withNewDir((root, env) => {
      writeFile(path.join(root, "AGENTS.md"), "# Scaffolder agents\n\nkeep me\n");
      const r = runNew(root, ["--no-git-hooks"], env);
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      const agents = read(path.join(root, "AGENTS.md"));
      expect(agents).toContain("keep me");
      expect(agents).toContain("LLM-HARNESS");
    });
  });

  it("moves an unborn master repository to main (no commits yet) and commits there", { timeout: 120000 }, () => {
    withNewDir((root, env) => {
      execFileSync("git", ["init", "-q"], { cwd: root, env });
      execFileSync("git", ["symbolic-ref", "HEAD", "refs/heads/master"], { cwd: root, env });
      const r = runNew(root, ["--commit"], env);
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      expect(gitOut(root, ["symbolic-ref", "--short", "HEAD"], env)).toBe("main");
      expect(gitOut(root, ["rev-list", "--count", "HEAD"], env)).toBe("1");
      expect(spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/heads/master"], { cwd: root, env }).status).not.toBe(0);
    });
  });

  it("--dry-run writes nothing", () => {
    withNewDir((root, env) => {
      const r = runNew(root, ["--dry-run", "--commit"], env);
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      expect(r.stdout).toContain("dry-run");
      expect(fs.readdirSync(root)).toEqual([]);
    });
  });

  it("--no-package-json skips package.json", { timeout: 120000 }, () => {
    withNewDir((root, env) => {
      const r = runNew(root, ["--no-package-json", "--no-git-hooks"], env);
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      expect(fs.existsSync(path.join(root, "package.json"))).toBe(false);
      expect(fs.existsSync(path.join(root, ".harness.json"))).toBe(true);
    });
  });

  it("rejects an unknown subcommand", () => {
    withNewDir((root, env) => {
      const r = runNew(root, ["bogus"], env);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("unknown subcommand");
    });
  });

  describe("isSuspiciousPath", () => {
    it("flags env files, keys, private keys, credentials, and secrets", () => {
      for (const file of [
        ".env",
        ".env.local",
        ".env.production",
        "apps/web/.env",
        "server.pem",
        "certs/private.key",
        "store.p12",
        "store.pfx",
        "release.keystore",
        "release.jks",
        "id_rsa",
        "id_dsa",
        "id_ecdsa",
        "id_ed25519",
        "home/.ssh/id_ed25519",
        "credentials",
        "credentials.json",
        "secrets.json",
        "config/secrets.yml",
        "secret",
      ]) {
        expect(isSuspiciousPath(file), file).toBe(true);
      }
    });

    it("does not flag templates and look-alikes", () => {
      for (const file of [".env.example", ".env.sample", ".env.template", "apps/web/.env.example", "id_rsa.pub", "README.md", "src/key.ts", "src/secretary.ts", "docs/credentials-guide.md", "environment.ts"]) {
        expect(isSuspiciousPath(file), file).toBe(false);
      }
    });
  });

  describe("publish-check", () => {
    it("lists tracked files and flags suspicious ones, then clears once removed", () => {
      withNewDir((root, env) => {
        execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, env });
        writeFile(path.join(root, "a.txt"), "x\n");
        writeFile(path.join(root, ".env"), "SECRET=1\n");
        writeFile(path.join(root, ".env.example"), "SECRET=\n");
        execFileSync("git", ["add", "-A"], { cwd: root, env });
        const dirty = runNew(root, ["publish-check"], { ...env, PATH: process.env.PATH });
        expect(dirty.status, `${dirty.stdout}${dirty.stderr}`).toBe(0);
        expect(dirty.stdout).toContain("[lph-new] publish-check");
        expect(dirty.stdout).toContain("브랜치: main");
        expect(dirty.stdout).toContain("추적 파일: 3개");
        expect(dirty.stdout).toContain("비밀로 보이는 추적 파일 1개");
        expect(dirty.stdout).toContain(".env");
        expect(dirty.stdout).not.toMatch(/비밀로 보이는 추적 파일 \d+개: .*\.env\.example/);
        execFileSync("git", ["rm", "-q", "--cached", ".env"], { cwd: root, env });
        const clean = runNew(root, ["publish-check"], env);
        expect(clean.stdout).toContain("비밀로 보이는 추적 파일 없음");
      });
    });
  });
});

// ─── helpers (harness-flows.test.mjs의 것을 최소 복제) ───────────────────────

function withProject(callback) {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "llm-harness-evidence-"));
  try {
    callback(projectRoot);
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
}

function withGitProject(callback) {
  withProject((projectRoot) => {
    git(projectRoot, ["init", "-q"]);
    git(projectRoot, ["checkout", "-q", "-b", "main"]);
    callback(projectRoot);
  });
}

function harnessInit(projectRoot, extraArgs = ["--no-git-hooks"]) {
  execFileSync(process.execPath, [engine("init.mjs"), ...extraArgs], { cwd: projectRoot, encoding: "utf8" });
}

function harnessInitOutput(projectRoot, extraArgs = ["--no-git-hooks"]) {
  const result = spawnSync(process.execPath, [engine("init.mjs"), ...extraArgs], { cwd: projectRoot, encoding: "utf8" });
  expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  return `${result.stdout}${result.stderr}`;
}

// gate 픽스처: 유효한 하네스 프로젝트 + 즉시 끝나는 lint/build/test:run 스텁.
function seedGateScripts(projectRoot, overrides = {}) {
  harnessInit(projectRoot);
  const scripts = {
    lint: 'node -e "console.log(0)"',
    build: 'node -e "console.log(0)"',
    "test:run": 'node -e "console.log(0)"',
    ...overrides,
  };
  writeFile(path.join(projectRoot, "package.json"), `${JSON.stringify({ name: "gate-fixture", private: true, scripts }, null, 2)}\n`);
}

// 증거 기록이 켜지는 기본 환경(CI·off 스위치 제거)에서 gate를 돌린다.
function runGate(projectRoot, envOverrides = {}, extraArgs = []) {
  const env = { ...process.env, npm_execpath: undefined, HARNESS_GATE_VERBOSE: undefined, GITHUB_ACTIONS: undefined, LPH_GATE_EVIDENCE: undefined, ...envOverrides };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  return spawnSync(process.execPath, [engine("gate.mjs"), ...extraArgs], { cwd: projectRoot, encoding: "utf8", env });
}

function kickoff(projectRoot, args) {
  return spawnSync(process.execPath, [engine("kickoff.mjs"), ...args], { cwd: projectRoot, encoding: "utf8" });
}

// 훅을 거치는 실제 커밋(테스트 identity는 -c로 준다 — 전역 설정에 의존하지 않는다).
function commitWithHooks(projectRoot, subject) {
  const message = `${subject}\n\n관련 문서:\n[Notes](docs/raw/chore/x/notes.md)\n`;
  return spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Harness Test", "commit", "-q", "-m", message], {
    cwd: projectRoot,
    encoding: "utf8",
  });
}

function commitAll(projectRoot) {
  git(projectRoot, ["add", "-A"]);
  git(projectRoot, ["-c", "user.email=test@example.com", "-c", "user.name=Harness Test", "commit", "-q", "-m", "seed", "--no-verify"]);
}

function commitMessage(projectRoot, ref) {
  return execFileSync("git", ["log", "-1", "--format=%B", ref], { cwd: projectRoot, encoding: "utf8" });
}

function git(projectRoot, args) {
  execFileSync("git", args, { cwd: projectRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function gitSha(projectRoot, ref) {
  return execFileSync("git", ["rev-parse", ref], { cwd: projectRoot, encoding: "utf8" }).trim();
}

function currentBranch(projectRoot) {
  return execFileSync("git", ["symbolic-ref", "--short", "HEAD"], { cwd: projectRoot, encoding: "utf8" }).trim();
}

// action.yml처럼 env로 ci-scope를 돌려 { mode, output }을 돌려준다.
function runCiScopeDetailed(projectRoot, { event = "pull_request", base, head, labels = [], policy = "local-first", rawLabels, extraEnv = {} } = {}) {
  const outFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ci-scope-out-")), "gh-output");
  fs.writeFileSync(outFile, "");
  const env = {
    ...process.env,
    HARNESS_EVENT_NAME: event,
    HARNESS_PR_BASE_SHA: base || "",
    HARNESS_PR_HEAD_SHA: head || "",
    HARNESS_CI_POLICY: policy,
    HARNESS_PR_LABELS: rawLabels ?? JSON.stringify(labels),
    GITHUB_OUTPUT: outFile,
    ...extraEnv,
  };
  const result = spawnSync(process.execPath, [engine("ci-scope.mjs")], { cwd: projectRoot, encoding: "utf8", env });
  expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  const match = read(outFile).match(/mode=(\S+)/);
  return { mode: match ? match[1] : null, output: `${result.stdout}${result.stderr}` };
}

function runCiScope(projectRoot, options) {
  return runCiScopeDetailed(projectRoot, options).mode;
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function read(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

// 회귀(racy-git): workingTreeHash는 stat 캐시를 쓰려고 index를 임시 파일로 복사한다. 복사본 mtime이 "지금"이
// 되면 git의 racy 보호가 꺼져, 커밋 직후 같은 초에 같은 크기로 바뀐 파일을 옛 내용으로 해싱했다(검사하지 않은
// 트리를 스탬프하는 오류 — 간헐 실패로 발견). stat 캐시 없이 계산한 정답 트리와 매번 같아야 한다.
describe("gate-evidence workingTreeHash (racy-git)", () => {
  it("hashes same-size edits made right after an index write", { timeout: 30000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lph-racy-"));
    try {
      const run = (args, env) => execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env } }).trim();
      run(["init", "-q", "-b", "main"]);
      for (let i = 0; i < 3; i += 1) {
        fs.writeFileSync(path.join(root, "app.js"), `export const v = ${i};\n`);
        run(["add", "-A"]);
        run(["-c", "user.email=t@e.com", "-c", "user.name=T", "commit", "-q", "--no-verify", "-m", `c${i}`]);
        // 같은 크기, 같은 초 안의 수정 — 그다음 초 경계를 넘긴 뒤 해싱한다(gate가 lint·build·test를 돈 뒤 T1을
        // 계산하는 시점). 이때 복사본 mtime이 "지금"이면 racy 보호가 꺼져 옛 내용으로 해싱된다.
        fs.writeFileSync(path.join(root, "app.js"), `export const v = ${(i + 1) % 10};\n`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
        const freshIndex = path.join(root, ".git", `fresh-index-${i}`);
        run(["add", "-A"], { GIT_INDEX_FILE: freshIndex });
        const expected = run(["write-tree"], { GIT_INDEX_FILE: freshIndex });
        fs.rmSync(freshIndex, { force: true });
        expect(workingTreeHash(root).tree).toBe(expected);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

// ─── v2.19 리뷰 회귀: 엔진 수정별 테스트 ──────────────────────────────────────

// 코드 변경 1커밋짜리 PR 픽스처. evidence=true면 head 트리와 같은 Harness-Gate trailer를 amend로 붙인다.
function seedPr(root, { evidence = false, change } = {}) {
  writeFile(path.join(root, "src", "legacy.js"), "export const a = 1;\n");
  writeFile(path.join(root, "patches", "x.patch"), "p\n");
  commitAll(root);
  const base = gitSha(root, "HEAD");
  git(root, ["checkout", "-q", "-b", "feature/x"]);
  if (change) change(root);
  else writeFile(path.join(root, "src", "new.js"), "export const b = 1;\n");
  git(root, ["add", "-A"]);
  git(root, ["-c", "user.email=t@e.com", "-c", "user.name=T", "commit", "-q", "--no-verify", "-m", "pr"]);
  if (evidence) {
    const tree = gitSha(root, "HEAD^{tree}");
    git(root, ["-c", "user.email=t@e.com", "-c", "user.name=T", "commit", "-q", "--no-verify", "--amend", "-m", `pr\n\n${TRAILER_KEY}: ${tree}`]);
  }
  return { base, head: gitSha(root, "HEAD") };
}

describe("review regression: ci-scope diff and evidence rules", () => {
  it("E2: a move from src/ into docs/ is not docs-only (diffFiles uses --no-renames)", { timeout: 60000 }, () => {
    withGitProject((root) => {
      const { base, head } = seedPr(root, {
        change: (r) => {
          fs.mkdirSync(path.join(r, "docs"), { recursive: true });
          git(r, ["mv", "src/legacy.js", "docs/legacy.js"]);
        },
      });
      expect(runCiScope(root, { base, head, policy: "full" })).toBe("full");
      expect(runCiScope(root, { base, head, policy: "local-first" })).toBe("full");
    });
  });

  it("E2: moving a file out of patches/ keeps the env-sensitive original path visible, even with matching evidence", { timeout: 60000 }, () => {
    withGitProject((root) => {
      const { base, head } = seedPr(root, {
        evidence: true,
        change: (r) => {
          fs.mkdirSync(path.join(r, "archive"), { recursive: true });
          git(r, ["mv", "patches/x.patch", "archive/x.patch"]);
        },
      });
      const r = runCiScopeDetailed(root, { base, head });
      expect(r.mode, r.output).toBe("full");
      expect(r.output).toContain("patches/x.patch");
    });
    expect(decideGateMode({ policy: "local-first", event: "pull_request", prFiles: ["patches/x.patch", "archive/x.patch"], baseIsAncestor: true, headTree: TREE_A, gateTrailers: [TREE_A] }).mode).toBe("full");
  });

  it("E1: caseCollisions pairs paths that differ only by case; decideGateMode goes full with a case reason", () => {
    expect(caseCollisions(["src/Foo.js", "src/foo.js"])).toEqual([["src/Foo.js", "src/foo.js"]]);
    expect(caseCollisions(["a.js", "b.js"])).toEqual([]);
    const r = decideGateMode({
      policy: "local-first",
      event: "pull_request",
      prFiles: ["src/Foo.js", "src/foo.js"],
      baseIsAncestor: true,
      headTree: TREE_A,
      gateTrailers: [TREE_A],
    });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain("대소문자");
  });

  it("P1: a lockfile pulled in by a base-sync merge (mergedFiles) forces full (unit)", () => {
    const base = { policy: "local-first", event: "pull_request", prFiles: ["src/a.js"], baseIsAncestor: true, headTree: TREE_A, gateTrailers: [TREE_A] };
    expect(decideGateMode({ ...base, mergedFiles: [] }).mode).toBe("check-only");
    const r = decideGateMode({ ...base, mergedFiles: ["package-lock.json"] });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain("package-lock.json");
  });

  it("P1: a base-sync merge that pulls package.json from main goes full end to end (gate evidence attached)", { timeout: 240000 }, () => {
    withGitProject((root) => {
      harnessInit(root, []);
      const pkg = (extra = {}) =>
        `${JSON.stringify({ name: "merge-fixture", private: true, scripts: { lint: 'node -e "console.log(0)"', build: 'node -e "console.log(0)"', "test:run": 'node -e "console.log(0)"', ...extra } }, null, 2)}\n`;
      writeFile(path.join(root, "package.json"), pkg());
      commitAll(root);
      git(root, ["checkout", "-q", "-b", "chore/x"]);
      const k = kickoff(root, ["--type", "chore", "--slug", "x", "--title", "X"]);
      expect(k.status, `${k.stdout}${k.stderr}`).toBe(0);
      writeFile(path.join(root, "src", "a.js"), "export const a = 1;\n");
      commitAll(root);
      // main이 package.json을 바꾼다
      git(root, ["checkout", "-q", "main"]);
      writeFile(path.join(root, "package.json"), pkg({ extra: 'node -e "console.log(1)"' }));
      commitAll(root);
      const mainTip = gitSha(root, "HEAD");
      git(root, ["checkout", "-q", "chore/x"]);
      git(root, ["-c", "user.email=t@e.com", "-c", "user.name=T", "merge", "--no-commit", "--no-ff", "main"]);
      const gate = runGate(root);
      expect(gate.status, `${gate.stdout}${gate.stderr}`).toBe(0);
      const c = commitWithHooks(root, "chore: base 동기화 merge");
      expect(c.status, `${c.stdout}${c.stderr}`).toBe(0);
      const head = gitSha(root, "HEAD");
      expect(commitMessage(root, "HEAD")).toContain(`${TRAILER_KEY}: ${gitSha(root, "HEAD^{tree}")}`);
      const r = runCiScopeDetailed(root, { base: mainTip, head });
      expect(r.mode, r.output).toBe("full");
      expect(r.output).toContain("package.json");
    });
  });

  it("P2: fromFork forces full (unit)", () => {
    const input = { policy: "local-first", event: "pull_request", prFiles: ["src/a.js"], baseIsAncestor: true, headTree: TREE_A, gateTrailers: [TREE_A] };
    expect(decideGateMode(input).mode).toBe("check-only");
    const r = decideGateMode({ ...input, fromFork: true });
    expect(r.mode).toBe("full");
    expect(r.reason).toContain("fork");
  });

  it("P2: CLI compares HARNESS_PR_HEAD_REPO with HARNESS_REPO case-insensitively", { timeout: 60000 }, () => {
    withGitProject((root) => {
      const { base, head } = seedPr(root, { evidence: true });
      expect(runCiScope(root, { base, head })).toBe("check-only");
      const fork = runCiScopeDetailed(root, { base, head, extraEnv: { HARNESS_PR_HEAD_REPO: "other/repo", HARNESS_REPO: "me/repo" } });
      expect(fork.mode, fork.output).toBe("full");
      expect(fork.output).toContain("fork");
      expect(runCiScope(root, { base, head, extraEnv: { HARNESS_PR_HEAD_REPO: "me/repo", HARNESS_REPO: "me/repo" } })).toBe("check-only");
      expect(runCiScope(root, { base, head, extraEnv: { HARNESS_PR_HEAD_REPO: "Me/Repo", HARNESS_REPO: "me/repo" } })).toBe("check-only");
    });
  });

  it("E5: checkoutTree must equal headTree (unit)", () => {
    const input = { policy: "local-first", event: "pull_request", prFiles: ["src/a.js"], baseIsAncestor: true, headTree: TREE_A, gateTrailers: [TREE_A] };
    expect(decideGateMode({ ...input, checkoutTree: TREE_A }).mode).toBe("check-only");
    expect(decideGateMode({ ...input, checkoutTree: TREE_B }).mode).toBe("full");
    expect(decideGateMode({ ...input, checkoutTree: null }).mode).toBe("check-only");
  });

  it("E5: HARNESS_VERIFY_CHECKOUT=1 compares the checked-out HEAD tree with the head tree", { timeout: 60000 }, () => {
    withGitProject((root) => {
      const { base, head } = seedPr(root, { evidence: true });
      const verify = { HARNESS_VERIFY_CHECKOUT: "1" };
      expect(runCiScope(root, { base, head, extraEnv: verify })).toBe("check-only"); // HEAD == head
      git(root, ["checkout", "-q", base]); // 다른 커밋을 checkout
      const r = runCiScopeDetailed(root, { base, head, extraEnv: verify });
      expect(r.mode, r.output).toBe("full");
      expect(r.output).toContain("머지 트리");
      // 스위치가 없으면 HEAD를 보지 않는다
      expect(runCiScope(root, { base, head })).toBe("check-only");
    });
  });
});

describe("review regression: gate-evidence submodule handling (E3)", () => {
  it("returns a tree for a clean submodule and an error for a modified or untracked-file submodule", { timeout: 60000 }, () => {
    const sub = fs.mkdtempSync(path.join(os.tmpdir(), "lph-sub-"));
    try {
      const id = ["-c", "user.email=t@e.com", "-c", "user.name=T"];
      git(sub, ["init", "-q", "-b", "main"]);
      writeFile(path.join(sub, "lib.txt"), "one\n");
      git(sub, ["add", "-A"]);
      git(sub, [...id, "commit", "-q", "-m", "sub"]);
      withGitProject((root) => {
        writeFile(path.join(root, "a.txt"), "a\n");
        git(root, ["add", "-A"]);
        git(root, [...id, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "vendor/sub"]);
        git(root, [...id, "commit", "-q", "--no-verify", "-m", "with sub"]);

        const clean = workingTreeHash(root);
        expect(clean.error).toBeNull();
        expect(clean.tree).toMatch(/^[0-9a-f]{40}$/);

        writeFile(path.join(root, "vendor", "sub", "lib.txt"), "changed\n");
        const modified = workingTreeHash(root);
        expect(modified.tree).toBeNull();
        expect(modified.error).toContain("submodule");
        git(path.join(root, "vendor", "sub"), ["checkout", "-q", "--", "lib.txt"]);
        expect(workingTreeHash(root).tree).toMatch(/^[0-9a-f]{40}$/);

        writeFile(path.join(root, "vendor", "sub", "untracked.txt"), "u\n");
        const untracked = workingTreeHash(root);
        expect(untracked.tree).toBeNull();
        expect(untracked.error).toContain("submodule");
      });
    } finally {
      fs.rmSync(sub, { recursive: true, force: true });
    }
  });
});

describe("review regression: ci-audit parsing (E4, E7)", () => {
  it("E4: an unindented `steps:` list (GitHub Node.js starter shape) is not read as a job-level `uses`", () => {
    const text = `name: Node.js CI
on:
  push:
    branches: [ "main" ]
  pull_request:
    branches: [ "main" ]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
    - uses: actions/checkout@v4
    - uses: actions/setup-node@v4
    - run: npm test
`;
    const wf = parseWorkflow(text);
    expect(wf.jobs).toHaveLength(1);
    expect(wf.jobs[0].uses).toBe(false);
    const findings = auditWorkflowText(".github/workflows/node.yml", text);
    const noTimeout = findings.find((f) => f.code === "no-timeout");
    expect(noTimeout).toBeDefined();
    expect(noTimeout.message).toContain("build");
  });

  it("E7: cron frequency — every-6-hours is info, every-15-minutes and hourly are medium", () => {
    const sev = (cron) => auditWorkflowText(".github/workflows/s.yml", `on:\n  schedule:\n    - cron: '${cron}'\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo\n`).find((f) => f.code === "schedule")?.severity;
    expect(sev("0 */6 * * *")).toBe("info");
    expect(sev("*/15 * * * *")).toBe("medium");
    expect(sev("0 * * * *")).toBe("medium");
  });
});

describe("review regression: init hooks and local excludes (P3, P4)", () => {
  it("P3: local excludes hide .omc runtime state but keep .omc/skills visible", { timeout: 60000 }, () => {
    withGitProject((root) => {
      harnessInit(root, []);
      const exclude = read(path.join(root, ".git", "info", "exclude"));
      expect(exclude).toContain(".omc/*");
      expect(exclude).toContain("!.omc/skills/");
      writeFile(path.join(root, ".omc", "skills", "x.md"), "skill\n");
      writeFile(path.join(root, ".omc", "state", "s.json"), "{}\n");
      const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" });
      expect(status).toContain(".omc/skills/x.md");
      expect(status).not.toContain(".omc/state");
    });
  });

  it("P4: an old marker hook under an in-repo core.hooksPath is refreshed to the guarded body", { timeout: 60000 }, () => {
    withGitProject((root) => {
      git(root, ["config", "core.hooksPath", ".githooks"]);
      const hook = path.join(root, ".githooks", "pre-commit");
      writeFile(
        hook,
        '#!/bin/sh\n# >>> llm-project-harness pre-commit >>>\nnode "/gone/x/artifact-check.mjs" || exit 1\n# <<< llm-project-harness pre-commit <<<\n',
      );
      harnessInit(root, []);
      const body = read(hook);
      expect(body).toContain(`LPH_ENGINE="${path.join(repoRoot, "scripts", "harness")}"`);
      expect(body).toContain('if [ ! -d "$LPH_ENGINE" ]; then');
      expect(body).not.toContain("/gone/x");
      // 없던 commit-msg 훅은 새로 만들지 않는다
      expect(fs.existsSync(path.join(root, ".githooks", "commit-msg"))).toBe(false);
    });
  });

  it("P4: without any marker hook under core.hooksPath nothing is created and a guarded block is advised", { timeout: 60000 }, () => {
    withGitProject((root) => {
      git(root, ["config", "core.hooksPath", ".githooks"]);
      const out = harnessInitOutput(root, []);
      expect(fs.existsSync(path.join(root, ".githooks", "pre-commit"))).toBe(false);
      expect(fs.existsSync(path.join(root, ".githooks", "commit-msg"))).toBe(false);
      expect(out).toContain('if [ -d "$LPH_ENGINE" ]');
    });
  });
});

describe("review regression: doctor hook line with hook managers (P6)", () => {
  const doctor = (root) => spawnSync(process.execPath, [engine("doctor.mjs")], { cwd: root, encoding: "utf8" });
  const engineDir = path.join(repoRoot, "scripts", "harness");
  const hookBody = (dir) => `#!/bin/sh\nLPH_ENGINE="${dir}"\nif [ -d "$LPH_ENGINE" ]; then\n  node "$LPH_ENGINE/gate-evidence.mjs" trailer "$1"\nfi\n`;

  it("is silent when core.hooksPath=.githooks has a commit-msg with the evidence step", () => {
    withGitProject((root) => {
      git(root, ["config", "core.hooksPath", ".githooks"]);
      writeFile(path.join(root, ".githooks", "commit-msg"), hookBody(engineDir));
      expect(doctor(root).stdout).not.toContain("- 훅:");
    });
  });

  it("is silent for the husky v9 shape (core.hooksPath=.husky/_, user hook in .husky/commit-msg)", () => {
    withGitProject((root) => {
      git(root, ["config", "core.hooksPath", ".husky/_"]);
      writeFile(path.join(root, ".husky", "commit-msg"), hookBody(engineDir));
      expect(doctor(root).stdout).not.toContain("- 훅:");
    });
  });

  it("warns that the baked engine path has vanished when it does not exist", () => {
    withGitProject((root) => {
      git(root, ["config", "core.hooksPath", ".githooks"]);
      writeFile(path.join(root, ".githooks", "commit-msg"), hookBody("/nonexistent/lph-engine-dir"));
      expect(doctor(root).stdout).toContain("사라졌습니다");
    });
  });
});

describe("review regression: new-repo retrofit path seeds the knowledge layer (F4)", () => {
  it("an empty folder holding only AGENTS.md runs lph-init --retrofit and still gets docs/knowledge/index.md", { timeout: 120000 }, () => {
    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "lph-gitcfg-"));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lph-new-"));
    try {
      const cfg = path.join(cfgDir, "gitconfig");
      fs.writeFileSync(cfg, "[user]\n\tname = Harness Test\n\temail = test@example.com\n", "utf8");
      const env = { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: "1", HOME: cfgDir };
      writeFile(path.join(root, "AGENTS.md"), "# Agents\n");
      const r = spawnSync(process.execPath, [engine("new-repo.mjs"), "--name", "retro-app"], { cwd: root, encoding: "utf8", env });
      const out = `${r.stdout}${r.stderr}`;
      expect(r.status, out).toBe(0);
      expect(out).toContain("run lph-init --retrofit");
      expect(fs.existsSync(path.join(root, "docs", "knowledge", "index.md"))).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(cfgDir, { recursive: true, force: true });
    }
  });
});

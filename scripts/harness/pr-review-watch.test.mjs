import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// pr-codex-loop의 read-only watch 헬퍼(Python)를 gh 호출 없이 검증한다.
// gh를 부르는 모듈 함수들을 픽스처로 바꿔 끼우고 fetch_watch_state / watch_mode를 직접 돌린다.
const HELPER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "skills",
  "pr-codex-loop",
  "scripts",
  "pr_review_watch.py",
);

const DRIVER = String.raw`
import argparse, importlib.util, io, json, sys, contextlib
spec = importlib.util.spec_from_file_location("prw", sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
case = json.load(sys.stdin)
op = case["op"]

def install(polls):
    seq = iter(polls)
    heads = iter(case["heads"]) if "heads" in case else None
    rollups = iter(case["rollups"]) if "rollups" in case else None
    m.gh_json = lambda args: {
        "headRefOid": next(heads) if heads else case.get("head", "226a9832558d81cf55572c47da3c77bb885bddb6"),
        "statusCheckRollup": next(rollups) if rollups else [],
    }
    m.fetch_review_comments_since = lambda *a: []
    m.fetch_recent_reviews = lambda *a: []
    m.fetch_unresolved_codex_threads = lambda *a: 0
    m.fetch_issue_reactions = lambda *a: []
    m.fetch_issue_comments_since = lambda *a: next(seq)
    m.append_stat = lambda *a, **k: None
    m.time.sleep = lambda s: None

if op == "parse":
    print(json.dumps(m.parse_codex_review_state(case["body"])))
elif op == "is_status":
    print(json.dumps([m.is_codex_status_comment(b) for b in case["bodies"]]))
elif op == "polls":
    install(case["polls"])
    scan = {
        "last_issue_comment_since": case["trigger_ts"],
        "last_review_comment_since": case["trigger_ts"],
        "seen_issue_comment_ids": set(), "seen_review_comment_ids": set(),
        "seen_review_ids": set(), "seen_issue_reaction_ids": set(),
        "has_seen_actual_response": False, "has_seen_no_issues": False,
        "trigger_ack_state": "acknowledged", "codex_review_status": None,
        "stale_receipt_ids": set(), "verdict_head": None,
    }
    out = []
    for _ in case["polls"]:
        st = m.fetch_watch_state("o", "r", 5, case["trigger_ts"], scan)
        out.append({k: st[k] for k in (
            "codex_terminal_state", "has_actual_response", "has_seen_no_issues",
            "new_codex_comments", "codex_issue_comments", "codex_review_status", "stale_receipt_ids")})
    print(json.dumps(out))
elif op == "ci":
    m.gh_json = lambda args: {"headRefOid": "head", "statusCheckRollup": case["rollup"]}
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        m.ci_mode(argparse.Namespace(owner="o", repo="r", pr_number=5))
    print(buf.getvalue().strip())
elif op == "watch":
    install(case["polls"])
    args = argparse.Namespace(
        owner="o", repo="r", pr_number=5, trigger_ts=case["trigger_ts"],
        trigger_comment_id=1, trigger_ack_state="acknowledged",
        max_total_wait=case.get("max_total_wait", 7200), schedule="30", hot_interval=20,
        stats_path="/dev/null")
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        m.watch_mode(args)
    print(buf.getvalue().strip().splitlines()[-1])
`;

function py(input) {
  const res = spawnSync("python3", ["-I", "-c", DRIVER, HELPER], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`python3 failed (${res.status}): ${res.stderr}`);
  return JSON.parse(res.stdout);
}

const BOT = { login: "chatgpt-codex-connector[bot]", type: "Bot" };
const TRIGGER_TS = "2026-12-28T00:09:27Z";

// rlatndud9090/zipsalife#5에서 실측한 본문 형태(요지 보존, 표·안내문 축약).
function summaryBody(status, sha = "226a9832558d81cf55572c47da3c77bb885bddb6") {
  const state = {
    code_review: { commit_sha: sha, has_any_findings: status === "completed" ? false : null, has_unresolved_findings: status === "completed" ? false : null, status },
    security_review: { commit_sha: null, has_any_findings: null, has_unresolved_findings: null, status: null },
  };
  return [
    "<!-- codex-pull-request-review-summary -->",
    `<!-- codex-review-state:v1 ${JSON.stringify(state)} -->`,
    "",
    "<details>",
    "<summary><strong>Codex Review Summary</strong>: ✅ Completed</summary>",
    "",
    "This comment shows the latest Codex review activity on this pull request.",
    "</details>",
  ].join("\n");
}
const RECEIPT_BODY = [
  "<!-- codex-review-receipt:v1 -->",
  "",
  "Codex Review: Didn't find any major issues. What shall we delve into next?",
  "",
  "**Reviewed commit:** `226a983255`",
].join("\n");

const summary = (status, updated_at) => ({
  id: 8133956163,
  user: BOT,
  created_at: "2026-12-28T00:09:41Z",
  updated_at,
  body: summaryBody(status),
});
const receipt = { id: 8133993532, user: BOT, created_at: "2026-12-28T00:11:29Z", updated_at: "2026-12-28T00:11:29Z", body: RECEIPT_BODY };

describe("pr_review_watch.py — Codex status-summary comment", () => {
  it("recognizes the status comment by either hidden marker, and nothing else", () => {
    expect(
      py({
        op: "is_status",
        bodies: [
          summaryBody("completed"),
          '<!-- codex-review-state:v2 {"code_review":{}} -->',
          "<!-- codex-pull-request-review-summary -->\nreworded table",
          RECEIPT_BODY,
          "@codex review",
          "",
          null,
        ],
      }),
    ).toEqual([true, true, true, false, false, false, false]);
  });

  it("parses the code_review state, and is total on malformed input", () => {
    expect(py({ op: "parse", body: summaryBody("completed") })).toEqual({
      status: "completed",
      commit_sha: "226a9832558d81cf55572c47da3c77bb885bddb6",
      has_any_findings: false,
      has_unresolved_findings: false,
    });
    for (const body of [
      "<!-- codex-review-state:v1 {not json -->",
      "<!-- codex-review-state:v1 -->",
      "<!-- codex-review-state:v1 [1,2] -->",
      '<!-- codex-review-state:v1 {"code_review": 3} -->',
      "<!-- codex-review-state:v1 {",
      "no marker at all",
      null,
    ]) {
      expect(py({ op: "parse", body })).toBeNull();
    }
  });

  it("does not count the in-progress status comment as activity or as an actual response", () => {
    const [first] = py({ op: "polls", trigger_ts: TRIGGER_TS, polls: [[summary("running", "2026-12-28T00:09:41Z")]] });
    expect(first.codex_terminal_state).toBe("waiting");
    expect(first.has_actual_response).toBe(false);
    expect(first.new_codex_comments).toBe(0);
    expect(first.codex_issue_comments).toEqual([]);
    expect(first.codex_review_status).toMatchObject({ comment_id: 8133956163, status: "running" });
  });

  it("tracks the in-place edit as diagnostics only; the receipt stays the verdict", () => {
    const [, second] = py({
      op: "polls",
      trigger_ts: TRIGGER_TS,
      polls: [[summary("running", "2026-12-28T00:09:41Z")], [summary("completed", "2026-12-28T00:11:31Z"), receipt]],
    });
    expect(second.codex_terminal_state).toBe("terminal-no-issues");
    expect(second.has_actual_response).toBe(true);
    expect(second.codex_issue_comments.map((c) => c.id)).toEqual([8133993532]);
    expect(second.codex_review_status).toMatchObject({ status: "completed", has_any_findings: false, updated_at: "2026-12-28T00:11:31Z" });
  });

  it("a status comment saying completed + no findings for the current head is an OR no-issues verdict", () => {
    const [only] = py({ op: "polls", trigger_ts: TRIGGER_TS, polls: [[summary("completed", "2026-12-28T00:11:31Z")]] });
    expect(only.codex_terminal_state).toBe("terminal-no-issues");
    expect(only.has_seen_no_issues).toBe(true);
    expect(only.has_actual_response).toBe(true);
    expect(only.codex_issue_comments).toEqual([]); // still never activity
  });

  it("status JSON is a verdict only when strictly completed, findings literally false, and for this head", () => {
    const H = "226a9832558d81cf55572c47da3c77bb885bddb6";
    const withState = (code_review) => ({
      id: 8133956163, user: BOT, created_at: "2026-12-28T00:09:41Z", updated_at: "2026-12-28T00:11:31Z",
      body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ${JSON.stringify({ code_review })} -->`,
    });
    const verdictOf = (code_review, head = H) =>
      py({ op: "polls", trigger_ts: TRIGGER_TS, head, polls: [[withState(code_review)]] })[0].has_seen_no_issues;
    expect(verdictOf({ status: "completed", commit_sha: H, has_any_findings: false })).toBe(true);
    expect(verdictOf({ status: "completed", commit_sha: H.slice(0, 10), has_any_findings: false })).toBe(true);
    expect(verdictOf({ status: "completed", commit_sha: H, has_any_findings: true })).toBe(false);
    expect(verdictOf({ status: "completed", commit_sha: H, has_any_findings: null })).toBe(false);
    expect(verdictOf({ status: "running", commit_sha: H, has_any_findings: false })).toBe(false);
    expect(verdictOf({ status: "failed", commit_sha: H, has_any_findings: false })).toBe(false);
    expect(verdictOf({ status: "completed", commit_sha: "bbbb9832558d81cf55572c47da3c77bb885bddb6", has_any_findings: false })).toBe(false);
    expect(verdictOf({ status: "completed", commit_sha: null, has_any_findings: false })).toBe(false);
    expect(verdictOf({ status: "completed", commit_sha: "226a98", has_any_findings: false })).toBe(false);
  });

  it("watch no longer wakes on the status comment: PR #5 sequence ends in no_issues, not new_activity", () => {
    const verdict = py({
      op: "watch",
      trigger_ts: TRIGGER_TS,
      polls: [
        [summary("running", "2026-12-28T00:09:41Z")],
        [summary("running", "2026-12-28T00:09:41Z")],
        [summary("completed", "2026-12-28T00:11:31Z"), receipt],
      ],
    });
    expect(verdict.result).toBe("no_issues");
    expect(verdict.cumulative_wait_seconds).toBe(90);
    expect(verdict.codex_review_status.status).toBe("completed");
  });

  it("timeout output carries the last status so a resumed agent can tell 'still running'", () => {
    const verdict = py({
      op: "watch",
      trigger_ts: TRIGGER_TS,
      max_total_wait: 60,
      polls: [[summary("running", "2026-12-28T00:09:41Z")], [summary("running", "2026-12-28T00:09:41Z")]],
    });
    expect(verdict.result).toBe("timeout");
    // 정상 timeout(루프 안 timeout-check 경로)에서도 최상위 고정 경로에 실린다.
    expect(verdict.codex_review_status).toMatchObject({ status: "running" });
  });

  it("ci subcommand reuses the watch completion rule (entry 'already clean' gate)", () => {
    const run = (rollup) => py({ op: "ci", rollup }).ci_state;
    expect(run([])).toBe("NONE");
    expect(run([{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }])).toBe("SUCCESS");
    expect(run([{ __typename: "CheckRun", status: "IN_PROGRESS", conclusion: "" }])).toBe("PENDING");
    expect(run([{ __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE" }, { __typename: "StatusContext", state: "SUCCESS" }])).toBe("FAILURE");
  });

  it("a receipt for another commit (overlapping older review) is neither a verdict nor activity", () => {
    const [poll] = py({ op: "polls", trigger_ts: TRIGGER_TS, head: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", polls: [[receipt]] });
    expect(poll.codex_terminal_state).toBe("waiting");
    expect(poll.has_seen_no_issues).toBe(false);
    expect(poll.has_actual_response).toBe(false);
    expect(poll.stale_receipt_ids).toEqual([receipt.id]);
  });

  it("a receipt naming no commit is still read (fail toward reading, not dropping)", () => {
    const bare = { ...receipt, id: 9, body: "<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues." };
    const [poll] = py({ op: "polls", trigger_ts: TRIGGER_TS, head: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", polls: [[bare]] });
    expect(poll.codex_terminal_state).toBe("terminal-no-issues");
  });

  it("a no-issues verdict does not survive a head change mid-watch (no false done on an unreviewed push)", () => {
    const H2 = "226a9832558d81cf55572c47da3c77bb885bddb6";
    const H3 = "bbbb9832558d81cf55572c47da3c77bb885bddb6";
    const pending = [{ __typename: "CheckRun", status: "IN_PROGRESS", conclusion: "" }];
    const verdict = py({
      op: "watch",
      trigger_ts: TRIGGER_TS,
      max_total_wait: 90,
      // 폴 시점 30(H2·CI 진행·receipt) → HOT 20 → 50(H3로 push됨) → 80 → 90(마지막, 루프 안 timeout).
      heads: [H2, H3, H3, H3],
      rollups: [pending, [], [], []],
      polls: [[receipt], [], [], []],
    });
    expect(verdict.result).toBe("timeout");
    expect(verdict.state.has_seen_no_issues).toBe(false);
    expect(verdict.state.head_sha).toBe(H3);
  });

  it("a real Codex issue comment after the trigger is still new activity", () => {
    const finding = { id: 1, user: BOT, created_at: "2026-12-28T00:12:00Z", updated_at: "2026-12-28T00:12:00Z", body: "P1: this breaks X" };
    const [poll] = py({ op: "polls", trigger_ts: TRIGGER_TS, polls: [[summary("running", "2026-12-28T00:09:41Z"), finding]] });
    expect(poll.codex_terminal_state).toBe("new-issues");
    expect(poll.codex_issue_comments.map((c) => c.id)).toEqual([1]);
  });
});

// 스킬 문서에 박힌 jq는 helper와 같은 판정을 해야 한다(문서-helper 정합). 셸 이스케이프가 한 번
// 깨져 정규식 `\\{`가 `\{`로 바뀌면 jq 파싱 자체가 실패했다 — 문서에서 그대로 추출해 돌린다.
describe("skill docs jq — Codex meta comments", () => {
  const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const DOCS = ["skills/pr-codex-loop/SKILL.md", "skills/pr-codex-once/SKILL.md"];
  const human = { id: 7, user: { login: "someone", type: "User" }, created_at: TRIGGER_TS, updated_at: TRIGGER_TS, body: "@codex review" };
  const comments = [human, summary("running", "2026-12-28T00:09:41Z"), receipt];

  function docJqs(rel) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    return [...text.matchAll(/--jq '([^\n]*)'/g)].map((m) => m[1]).filter((q) => q.includes("codex-pull-request-review-summary"));
  }
  function jq(query, input) {
    const res = spawnSync("jq", ["-c", query], { input: JSON.stringify(input), encoding: "utf8" });
    if (res.status !== 0) throw new Error(`jq failed (${res.status}): ${res.stderr}`);
    return JSON.parse(res.stdout);
  }

  for (const rel of DOCS) {
    it(`${rel}: issue-comment jq drops the status comment and keeps the receipt; status jq projects state only`, () => {
      const qs = docJqs(rel);
      const collect = qs.filter((q) => q.includes("|not"));
      const status = qs.filter((q) => q.includes("code_review"));
      expect(collect.length).toBeGreaterThan(0);
      expect(status.length).toBeGreaterThan(0);
      for (const q of collect) expect(jq(q, comments).map((c) => c.id)).toEqual([receipt.id]);
      for (const q of status) {
        expect(jq(q, comments)).toEqual([
          { id: 8133956163, updated_at: "2026-12-28T00:09:41Z", code_review: { status: "running", commit_sha: "226a9832558d81cf55572c47da3c77bb885bddb6", has_any_findings: null } },
        ]);
        const broken = { ...summary("running", "x"), body: "<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {broken -->" };
        expect(jq(q, [broken])[0].code_review).toBeNull();
      }
    });
  }
});

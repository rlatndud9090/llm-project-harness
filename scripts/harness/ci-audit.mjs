#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// CI 분(minute) 낭비 감사기. 소비 저장소의 `.github/workflows/*.yml|yaml`를 읽어 GitHub
// Actions 분을 새게 만드는 형태를 찾아 보고한다. 진단 전용이다 — 아무 파일도 고치지 않고
// 항상 exit 0으로 끝난다. `/lph-init`·`/lph-doctor`·`/lph-new`가 같은 판정을 공유한다.
//
// 왜 필요한가: GitHub는 job마다 분을 올림해서 과금하고(10초 job도 1분), `timeout-minutes`가
// 없는 job은 기본 360분까지 돈다. PR 브랜치 push마다 같은 검사가 두 워크플로에서 돌거나(전
// 브랜치 push + pull_request), macOS 러너(리눅스의 10배)를 쓰면 Free 플랜 포함량이 금방 바닥난다.
//
// YAML 라이브러리 없이 들여쓰기 기반으로 읽는다(하네스 엔진은 외부 npm 의존성이 없다). 그래서
// 앵커·멀티문서·흐름 매핑 같은 드문 문법은 놓칠 수 있다 — 놓치면 finding이 안 나올 뿐 오수정은
// 없다(이 도구는 보고만 한다). 판정이 애매하면 finding을 내지 않는 쪽으로 기운다.

export const HARNESS_ACTION_REF = "rlatndud9090/llm-project-harness@";

// 하네스 CI 템플릿이 갖춰야 할 형태. init.mjs의 템플릿과 같이 움직인다(템플릿을 바꾸면 여기도).
const HARNESS_CI_REQUIREMENTS = [
  { test: (wf) => wf.jobs.every((job) => job.uses || job.timeout), reason: "job에 timeout-minutes 없음(기본 360분까지 돌 수 있음)" },
  { test: (wf) => wf.hasConcurrency, reason: "concurrency 취소 없음(연속 push마다 이전 실행이 끝까지 돎)" },
  { test: (wf) => !wf.triggers.has("push"), reason: "push 트리거가 있음(PR에서 이미 통과한 게이트를 다시 돎)" },
];

const GATE_COMMAND_RE =
  /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|build|test:run|typecheck|check)\b|npx\s+(?:vitest|jest|eslint|tsc)\b)/;

// ─── 워크플로 파싱(들여쓰기 기반) ────────────────────────────────────────────

function stripComment(line) {
  // 따옴표 밖의 ` #` 이후를 주석으로 본다. 줄 맨 앞의 `#`도 주석이다.
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function toLines(text) {
  return String(text)
    .split(/\r?\n/)
    .map((raw, index) => {
      const content = stripComment(raw).replace(/\s+$/, "");
      const indent = content.length - content.trimStart().length;
      return { index, indent, text: content.trim() };
    })
    .filter((line) => line.text.length > 0 && line.text !== "---");
}

// `key: value` → { key, value }. 리스트 항목 접두(`- `)는 떼고 본다.
function splitKey(text) {
  const body = text.startsWith("- ") ? text.slice(2).trim() : text;
  const match = body.match(/^(["']?)([^"':]+)\1\s*:(?:\s+(.*))?$/);
  if (!match) return null;
  return { key: match[2].trim(), value: (match[3] ?? "").trim() };
}

// lines[start]의 자식 블록(더 깊은 들여쓰기의 연속 줄) 끝 인덱스(배타).
function blockEnd(lines, start) {
  const base = lines[start].indent;
  let end = start + 1;
  while (end < lines.length && lines[end].indent > base) end += 1;
  return end;
}

// [from, to) 범위에서 가장 얕은 들여쓰기의 키 줄들.
function directChildren(lines, from, to) {
  let minIndent = Infinity;
  for (let i = from; i < to; i += 1) minIndent = Math.min(minIndent, lines[i].indent);
  const children = [];
  for (let i = from; i < to; i += 1) {
    if (lines[i].indent !== minIndent) continue;
    const kv = splitKey(lines[i].text);
    if (kv) children.push({ ...kv, start: i, end: blockEnd(lines, i), line: lines[i].index + 1 });
  }
  return children;
}

function parseInlineList(value) {
  const inner = value.replace(/^\[/, "").replace(/\]$/, "");
  return inner
    .split(",")
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

// 블록 안의 리스트 값(`- a` 줄들 또는 `[a, b]`)을 문자열 배열로.
function listValue(lines, node) {
  if (node.value) return node.value.startsWith("[") ? parseInlineList(node.value) : [node.value.replace(/^["']|["']$/g, "")];
  const items = [];
  for (let i = node.start + 1; i < node.end; i += 1) {
    const text = lines[i].text;
    if (text.startsWith("- ")) items.push(text.slice(2).trim().replace(/^["']|["']$/g, ""));
  }
  return items;
}

export function parseWorkflow(text) {
  const lines = toLines(text);
  const top = directChildren(lines, 0, lines.length);
  const byKey = new Map(top.map((node) => [node.key, node]));

  // on: 트리거 — 스칼라(`on: push`), 흐름 리스트(`on: [push, pull_request]`), 매핑 세 형태.
  const triggers = new Map();
  const onNode = byKey.get("on") ?? byKey.get("true");
  if (onNode) {
    if (onNode.value) {
      for (const name of onNode.value.startsWith("[") ? parseInlineList(onNode.value) : [onNode.value]) {
        triggers.set(name, { filters: {}, line: onNode.line });
      }
    } else if (onNode.end > onNode.start + 1) {
      for (const event of directChildren(lines, onNode.start + 1, onNode.end)) {
        const filters = {};
        if (event.end > event.start + 1) {
          for (const filter of directChildren(lines, event.start + 1, event.end)) {
            filters[filter.key] = filter.key === "types" || filter.key.startsWith("branches") || filter.key.startsWith("tags") || filter.key.startsWith("paths")
              ? listValue(lines, filter)
              : filter.value;
          }
        }
        triggers.set(event.key, { filters, line: event.line });
      }
    }
  }

  const jobs = [];
  const jobsNode = byKey.get("jobs");
  if (jobsNode && jobsNode.end > jobsNode.start + 1) {
    for (const jobNode of directChildren(lines, jobsNode.start + 1, jobsNode.end)) {
      // job 매핑 키만 본다. `steps:` 아래 항목을 들여쓰지 않은 YAML(GitHub 공식 starter 형태)에서는 `- uses: …`가
      // job 키와 같은 들여쓰기에 오는데, 시퀀스 항목은 job 키가 될 수 없으므로 제외한다(job 수준 `uses` 오인 방지).
      const props = (jobNode.end > jobNode.start + 1 ? directChildren(lines, jobNode.start + 1, jobNode.end) : []).filter(
        (p) => !lines[p.start].text.startsWith("- "),
      );
      const prop = (key) => props.find((p) => p.key === key);
      const runsOnNode = prop("runs-on");
      const runsOn = runsOnNode ? listValue(lines, runsOnNode).join(" ") : "";
      const runCommands = [];
      for (let i = jobNode.start + 1; i < jobNode.end; i += 1) {
        const kv = splitKey(lines[i].text);
        if (kv && kv.key === "run") {
          if (kv.value && !/^[|>][-+]?$/.test(kv.value)) runCommands.push(kv.value);
          else {
            const end = blockEnd(lines, i);
            for (let j = i + 1; j < end; j += 1) runCommands.push(lines[j].text);
          }
        }
      }
      const strategy = prop("strategy");
      jobs.push({
        id: jobNode.key,
        line: jobNode.line,
        uses: Boolean(prop("uses")), // reusable workflow 호출 job — timeout은 호출된 쪽 소관
        timeout: Boolean(prop("timeout-minutes")),
        concurrency: Boolean(prop("concurrency")),
        runsOn,
        matrix: Boolean(strategy && lines.slice(strategy.start, strategy.end).some((l) => /^matrix\s*:/.test(l.text))),
        runCommands,
        steps: lines.slice(jobNode.start, jobNode.end).map((l) => l.text),
      });
    }
  }

  const schedules = [];
  const schedule = triggers.get("schedule");
  if (schedule && onNode) {
    for (let i = onNode.start; i < onNode.end; i += 1) {
      const match = lines[i].text.match(/cron\s*:\s*["']?([^"']+)["']?/);
      if (match) schedules.push(match[1].trim());
    }
  }

  const usesHarnessAction = lines.some((l) => l.text.includes(HARNESS_ACTION_REF));
  const policyLine = lines.find((l) => /^policy\s*:/.test(l.text));
  return {
    triggers,
    jobs,
    schedules,
    hasConcurrency: byKey.has("concurrency") || jobs.some((job) => job.concurrency),
    usesHarnessAction,
    harnessPolicy: policyLine ? policyLine.text.replace(/^policy\s*:\s*/, "").replace(/^["']|["']$/g, "") : null,
  };
}

// ─── 판정 ───────────────────────────────────────────────────────────────────

function isUnfilteredPush(push) {
  if (!push) return false;
  const { filters } = push;
  const branches = filters.branches;
  const hasBranchFilter = Array.isArray(branches) && branches.length > 0;
  const hasOtherFilter = ["branches-ignore", "tags", "tags-ignore"].some((key) => Array.isArray(filters[key]) && filters[key].length > 0);
  if (hasBranchFilter) return branches.some((b) => b === "**" || b === "*");
  // tags만 걸린 push는 브랜치 push에 안 돈다. branches-ignore는 나머지 모든 브랜치에 돈다.
  if (Array.isArray(filters["branches-ignore"]) && filters["branches-ignore"].length > 0) return true;
  return !hasOtherFilter;
}

// 매시간 이상 도는가: 분 필드가 `*`·`*/N`이면 한 시간에 여러 번, 시 필드가 `*`·`*/1`이면 매시간.
// `0 */6 * * *`(6시간마다)처럼 시 필드의 `*/N`(N≥2)은 매시간이 아니다.
function isFrequentCron(cron) {
  const [minute = "", hour = ""] = cron.split(/\s+/);
  return minute === "*" || /^\*\/\d+$/.test(minute) || hour === "*" || hour === "*/1";
}

export function auditWorkflowText(relPath, text) {
  const findings = [];
  const add = (severity, code, message, fix) => findings.push({ file: relPath, severity, code, message, fix });
  let wf;
  try {
    wf = parseWorkflow(text);
  } catch {
    return findings; // 파싱 실패는 finding 없음(보고 도구라 침묵이 안전)
  }

  if (wf.usesHarnessAction) {
    const reasons = HARNESS_CI_REQUIREMENTS.filter((req) => !req.test(wf)).map((req) => req.reason);
    if (reasons.length > 0) {
      add("high", "harness-ci-outdated", `하네스 CI가 구버전 형태입니다: ${reasons.join(" · ")}`, '"/lph-init --refresh-workflow"(먼저 --dry-run, 기존은 .bak 백업)');
    }
    if (wf.harnessPolicy === "full") {
      add("info", "harness-policy-full", "하네스 CI가 policy: full입니다 — 코드가 바뀐 모든 PR push에서 npm ci·lint·build·test를 다시 돕니다.", "로컬 gate를 신뢰한다면 policy: local-first(기본값)로 되돌리세요.");
    }
  }

  const push = wf.triggers.get("push");
  const hasPr = wf.triggers.has("pull_request") || wf.triggers.has("pull_request_target");
  if (isUnfilteredPush(push)) {
    add(
      hasPr ? "high" : "medium",
      "push-unfiltered",
      hasPr
        ? "push 트리거에 브랜치 필터가 없어 PR 브랜치에 push할 때마다 push 실행과 pull_request 실행이 이중으로 돕니다."
        : "push 트리거에 브랜치 필터가 없어 모든 브랜치 push마다 돕니다.",
      "push를 `branches: [main]`으로 좁히거나(또는 제거하고) PR 검증은 pull_request에 맡기세요.",
    );
  }

  if (!wf.usesHarnessAction) {
    if ((push || hasPr) && !wf.hasConcurrency) {
      add("medium", "no-concurrency", "concurrency 취소가 없어 같은 브랜치에 연속 push하면 이전 실행이 끝까지 돕니다.", "concurrency: { group: <workflow>-${{ github.event.pull_request.number || github.ref }}, cancel-in-progress: true }");
    }
    const missingTimeout = wf.jobs.filter((job) => !job.uses && !job.timeout);
    if (missingTimeout.length > 0) {
      add("high", "no-timeout", `timeout-minutes가 없는 job: ${missingTimeout.map((j) => j.id).join(", ")} (멈추면 기본 360분까지 과금)`, "각 job에 timeout-minutes(예: 15)를 넣으세요.");
    }
    if (hasPr) {
      const dupJobs = wf.jobs.filter((job) => job.runCommands.some((cmd) => GATE_COMMAND_RE.test(cmd)));
      if (dupJobs.length > 0) {
        add("medium", "duplicate-gate", `PR에서 lint/build/test를 직접 도는 job: ${dupJobs.map((j) => j.id).join(", ")} — 하네스 gate와 같은 검사를 중복으로 돌 수 있습니다.`, "하네스 harness.yml이 같은 검사를 하면 이 job을 지우거나 push: [main]/수동 실행으로 옮기세요.");
      }
    }
  }

  for (const job of wf.jobs) {
    if (/macos/i.test(job.runsOn)) add("medium", "costly-runner", `job ${job.id}이 macOS 러너를 씁니다(private 레포에서 리눅스 대비 분 단가 10배).`, "꼭 필요한 job만 macOS로, 나머지는 ubuntu-latest로.");
    else if (/windows/i.test(job.runsOn)) add("medium", "costly-runner", `job ${job.id}이 Windows 러너를 씁니다(private 레포에서 리눅스 대비 분 단가 2배).`, "꼭 필요한 job만 Windows로, 나머지는 ubuntu-latest로.");
    if (job.matrix) add("info", "matrix", `job ${job.id}에 matrix가 있습니다 — 조합 수만큼 분이 곱해집니다.`, "PR에서는 대표 조합만, 전체 조합은 main/수동 실행에서.");
  }

  for (const cron of wf.schedules) {
    add(isFrequentCron(cron) ? "medium" : "info", "schedule", `schedule cron "${cron}"`, isFrequentCron(cron) ? "매시간 이상 도는 스케줄은 빈도를 낮추세요." : "필요한 스케줄인지 확인하세요.");
  }

  return findings;
}

export function auditWorkflows(projectRoot) {
  const dir = path.join(projectRoot, ".github", "workflows");
  let entries;
  try {
    entries = fs.readdirSync(dir).filter((name) => /\.ya?ml$/i.test(name)).sort();
  } catch {
    return { workflows: [], findings: [] };
  }
  let findings = [];
  let harnessPresent = false;
  for (const name of entries) {
    const rel = `.github/workflows/${name}`;
    let text;
    try {
      text = fs.readFileSync(path.join(dir, name), "utf8");
    } catch {
      continue;
    }
    if (text.includes(HARNESS_ACTION_REF)) harnessPresent = true;
    findings.push(...auditWorkflowText(rel, text));
  }
  // "하네스 gate와 중복"은 하네스 CI가 실제로 있을 때만 의미가 있다 — 없으면 그 job이 유일한 검증이다.
  if (!harnessPresent) findings = findings.filter((f) => f.code !== "duplicate-gate");
  // .nvmrc가 없으면 하네스 CI는 lts/*를 쓴다 — LTS가 바뀌는 날 로컬과 CI의 node가 조용히 갈라진다.
  if (harnessPresent && ![".nvmrc", ".node-version"].some((name) => fs.existsSync(path.join(projectRoot, name)))) {
    findings.push({
      file: ".nvmrc",
      severity: "info",
      code: "no-nvmrc",
      message: ".nvmrc가 없어 하네스 CI가 lts/*를 씁니다 — 로컬 node와 CI node가 갈라질 수 있습니다.",
      fix: "로컬에서 쓰는 node major를 .nvmrc에 적고 /lph-init --refresh-workflow로 node-version-file을 쓰게 하세요.",
    });
  }
  return { workflows: entries.map((name) => `.github/workflows/${name}`), findings };
}

const SEVERITY_ORDER = { high: 0, medium: 1, info: 2 };

export function formatFindings(findings, { prefix = "- " } = {}) {
  return [...findings]
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.file.localeCompare(b.file))
    .map((f) => `${prefix}[${f.severity}] ${f.file}: ${f.message} → ${f.fix}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { workflows, findings } = auditWorkflows(process.cwd());
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ workflows, findings }, null, 2));
  } else if (workflows.length === 0) {
    console.log("[ci-audit] .github/workflows 없음 — 감사할 워크플로가 없습니다.");
  } else if (findings.length === 0) {
    console.log(`[ci-audit] ok — 워크플로 ${workflows.length}개에서 분 낭비 패턴을 찾지 못했습니다.`);
  } else {
    console.log(`[ci-audit] 워크플로 ${workflows.length}개에서 ${findings.length}건:`);
    for (const line of formatFindings(findings)) console.log(line);
  }
}

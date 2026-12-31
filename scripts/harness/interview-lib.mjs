// Pure helpers for the bundled deep-interview enforcement (harness/protocols/deep-interview.md §4).
//
// The interview body itself is the vendored upstream skill (harness/vendor/omc-deep-interview/,
// byte-identical, sha256-pinned). This module only reads what that upstream spec already
// writes — its `## Metadata` block and `### Round N` transcript headings — so the approval
// guard can check STRUCTURE (rounds happened, threshold not loosened, status consistent).
// Interview quality and scoring honesty stay with the model (D-15/D-23).
import path from "node:path";
import { parseArgs } from "./lib.mjs";

// Must equal `.claude-plugin/plugin.json` userConfig defaults (a test pins the parity).
export const DEEP_INTERVIEW_FORCE_DEFAULT = true;
// Upstream deep-interview's own default ambiguity threshold.
export const DEEP_INTERVIEW_THRESHOLD_DEFAULT = 0.2;
// Must equal the userConfig `min` (see resolveInterviewOptions).
export const DEEP_INTERVIEW_THRESHOLD_MIN = 0.1;

export const INTERVIEW_SPEC_FILES = { prd: "interview-prd.md", adr: "interview-adr.md" };

// Upstream: early exit is allowed from round 3 (`minRoundsBeforeExit: 3`).
const MIN_ROUNDS_BEFORE_EXIT = 3;
const STATUSES = new Set(["PASSED", "BELOW_THRESHOLD_EARLY_EXIT"]);

// Claude Code exports each plugin userConfig option to hook processes as
// CLAUDE_PLUGIN_OPTION_<KEY>. An unset/blank value means the user never changed it, so
// the manifest default applies. Only an explicit falsy spelling turns enforcement off.
export function resolveInterviewOptions(env = process.env) {
  const rawForce = String(env.CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_FORCE ?? "").trim();
  const force = rawForce === "" ? DEEP_INTERVIEW_FORCE_DEFAULT : !/^(false|0|off|no)$/i.test(rawForce);
  const rawThreshold = String(env.CLAUDE_PLUGIN_OPTION_DEEP_INTERVIEW_THRESHOLD ?? "").trim();
  const parsed = rawThreshold === "" ? NaN : Number(rawThreshold);
  // Floor 0.1: below it, upstream's own fast path ("all dimensions ≥ 0.9 → crystallize",
  // ambiguity ≈ 0.1) could never be recorded as PASSED, and an early exit needs round 3 —
  // no honest status would pass the guard. Matches the userConfig `min`.
  const threshold =
    Number.isFinite(parsed) && parsed >= DEEP_INTERVIEW_THRESHOLD_MIN && parsed < 1 ? parsed : DEEP_INTERVIEW_THRESHOLD_DEFAULT;
  return { force, threshold };
}

// Per-run override (`$prd-helper --deep on|off`, `$adr-helper --deep on|off`, or the
// matching handoff option). The skill records the user's choice for THAT stage of the
// unit in state.md frontmatter, so the hook — which only sees the approve command —
// can honour it. It overrides the global option for that stage only; the global
// option itself is never changed.
export const DEEP_INTERVIEW_OVERRIDE_KEYS = { prd: "deep_interview_prd", adr: "deep_interview_adr" };

// "on"/"off" (also true/false, 1/0, yes/no) → boolean; anything else (absent, blank,
// typo) → null = no override, the global option applies.
export function parseDeepOverride(value) {
  const text = String(value ?? "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase();
  if (/^(on|true|1|yes)$/.test(text)) return true;
  if (/^(off|false|0|no)$/.test(text)) return false;
  return null;
}

// Effective enforcement per stage: that stage's recorded override, else the global option.
export function resolveStageForce(globalForce, stateFrontmatter, stage) {
  const override = parseDeepOverride(stateFrontmatter?.[DEEP_INTERVIEW_OVERRIDE_KEYS[stage]]);
  return override === null ? globalForce : override;
}

// Shell-ish tokenizer: honours single/double quotes and backslash escapes, and splits
// into command segments on unquoted `&&`, `||`, `;`, `|`, `&`, and newlines. It also
// removes what the shell removes before the program sees argv — backslash-newline
// continuations, `#` comments, and redirections (`2>&1`, `>/dev/null`, `> out`, `&>f`) —
// so a leftover shell token can never be mistaken for an approve.mjs argument (that was
// a fail-open bypass: `… 2>&1` became the positional unit). Anything more exotic just
// fails to match and the guard fails open, like the other harness hooks.
export function tokenizeSegments(command) {
  const segments = [[]];
  let token = null;
  let quoted = false; // the current token contains quoted text (never a redirection/comment)
  const push = () => {
    if (token !== null) segments[segments.length - 1].push({ text: token, quoted });
    token = null;
    quoted = false;
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (ch === "'") {
      const end = command.indexOf("'", i + 1);
      const stop = end === -1 ? command.length : end;
      token = (token ?? "") + command.slice(i + 1, stop);
      quoted = true;
      i = stop;
    } else if (ch === '"') {
      let value = "";
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j += 1) {
        if (command[j] === "\\" && j + 1 < command.length) {
          j += 1;
          if (command[j] === "\n") continue;
        }
        value += command[j];
      }
      token = (token ?? "") + value;
      quoted = true;
      i = j;
    } else if (ch === "\\" && i + 1 < command.length) {
      if (command[i + 1] !== "\n") token = (token ?? "") + command[i + 1];
      i += 1;
    } else if (ch === "#" && token === null) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i += 1;
    } else if (ch === " " || ch === "\t") {
      push();
    } else if (ch === "\n" || ch === ";" || ch === "|" || ch === "&") {
      // `&>file` / `&>>file` is a redirection, not a separator.
      if (ch === "&" && command[i + 1] === ">") {
        push();
        token = "&";
        continue;
      }
      // `2>&1`, `>&2`: the `&` belongs to the redirection token being built.
      if (ch === "&" && token !== null && /[<>]$/.test(token)) {
        token += ch;
        continue;
      }
      push();
      if ((ch === "&" || ch === "|") && command[i + 1] === ch) i += 1;
      segments.push([]);
    } else {
      token = (token ?? "") + ch;
    }
  }
  push();
  return segments.map(stripRedirections).filter((segment) => segment.length > 0);
}

const REDIRECT_RE = /^(?:\d*|&)(?:>>?|<)(?:&\d+|&-)?/;

// Drops redirection operators and their targets from a token list (unquoted tokens only).
function stripRedirections(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const { text, quoted } = tokens[i];
    if (!quoted) {
      const op = REDIRECT_RE.exec(text);
      if (op && op[0].length > 0) {
        // Bare operator (`>`, `2>`, `&>`) → its target is the next token.
        if (op[0] === text && !/&\d+$|&-$/.test(text)) i += 1;
        continue;
      }
      // A redirection glued to the end of a word (`--adr>/dev/null`) keeps the word.
      const glued = /^([^<>]+)[<>]/.exec(text);
      if (glued) {
        out.push(glued[1]);
        continue;
      }
    }
    out.push(text);
  }
  return out;
}

const NODE_RE = /(?:^|[/\\])node(?:\.exe)?$/;
const APPROVE_SCRIPT_RE = /(?:^|[/\\])approve\.mjs$/;
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn"]);

// Index of the first real command word: skips `VAR=val` assignments and an `env`
// prefix with its options/assignments (e.g. `env -u GITHUB_TOKEN FOO=1 node …`).
function commandStart(tokens) {
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i += 1;
  if (tokens[i] === "env") {
    i += 1;
    while (i < tokens.length) {
      if (tokens[i] === "-u" || tokens[i] === "--unset") i += 2;
      else if (tokens[i].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i += 1;
      else break;
    }
  }
  return i;
}

// Finds a PRE/FINAL approval invocation in a Bash command and returns its parsed argv —
// parsed with the SAME parseArgs approve.mjs uses, so `--adr`/`--unit` semantics match
// exactly — plus the working directory after any leading `cd <dir>` segments. Only a
// real invocation counts, judged by POSITION: `node [node-flags] …/approve.mjs …` as the
// command, or `npm|pnpm|yarn run[-script] harness:approve [--] …` (yarn also without
// `run`). Reading or searching the file (`cat approve.mjs`, `grep harness:approve`) is
// not an approval and must not be blocked. Returns null when nothing invokes approval.
export function findApproveInvocation(command, cwd) {
  let dir = cwd;
  for (const tokens of tokenizeSegments(command)) {
    const start = commandStart(tokens);
    const head = tokens[start];
    if (head === "cd" && tokens[start + 1]) {
      dir = path.resolve(dir, tokens[start + 1]);
      continue;
    }
    let argStart = -1;
    if (head && NODE_RE.test(head)) {
      let i = start + 1;
      while (i < tokens.length && tokens[i].startsWith("-")) i += 1;
      if (i < tokens.length && APPROVE_SCRIPT_RE.test(tokens[i])) argStart = i + 1;
    } else if (head && PACKAGE_MANAGERS.has(head)) {
      let i = start + 1;
      if (tokens[i] === "run" || tokens[i] === "run-script") i += 1;
      else if (head !== "yarn") i = -1;
      if (i !== -1 && tokens[i] === "harness:approve") {
        argStart = i + 1;
        if (tokens[argStart] === "--") argStart += 1;
      }
    }
    if (argStart === -1) continue;
    return { args: parseArgs(tokens.slice(argStart)), cwd: dir };
  }
  return null;
}

function metadataSection(content) {
  const match = /^##\s+Metadata\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(content);
  return match ? match[1] : null;
}

function metadataField(section, label) {
  const re = new RegExp(`^\\s*[-*]\\s*(?:\\*\\*)?${label}(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?\\s*(.+?)\\s*$`, "mi");
  const match = re.exec(section);
  // Harness-side tolerance only (upstream text untouched): drop markdown emphasis /
  // code ticks and an approximation prefix (`~15%`, `≈15%`).
  return match ? match[1].replace(/\*\*|`/g, "").trim().replace(/^(?:~|≈|약\s*)/, "").trim() : null;
}

// "15%" → 0.15, "0.15" → 0.15, "15" → 0.15 (a bare number above 1 is a percentage).
function parseRatio(value) {
  if (value === null) return NaN;
  const match = /^(-?\d+(?:\.\d+)?)\s*(%)?/.exec(value);
  if (!match) return NaN;
  const number = Number(match[1]);
  return match[2] || number > 1 ? number / 100 : number;
}

// Counts the distinct `### Round N` (N ≥ 1) headings the upstream transcript writes.
function transcriptRoundCount(content) {
  const start = content.search(/^##\s+Interview Transcript\s*$/m);
  if (start === -1) return 0;
  const rounds = new Set();
  for (const match of content.slice(start).matchAll(/^#{3,4}\s*Round\s+(\d+)\b/gm)) {
    const n = Number(match[1]);
    if (n >= 1) rounds.add(n);
  }
  return rounds.size;
}

// Structural validation of an upstream deep-interview spec. Returns a list of problems
// (empty = passes). `threshold` is the user's configured ceiling.
export function validateInterviewSpec(content, { threshold = DEEP_INTERVIEW_THRESHOLD_DEFAULT } = {}) {
  const problems = [];
  const section = metadataSection(content);
  if (section === null) return ["`## Metadata` 섹션이 없다(원본 spec의 메타데이터 블록을 그대로 써야 한다)"];
  if (/\{[^}\n]{1,80}\}/.test(section)) problems.push("`## Metadata`에 채워지지 않은 템플릿 자리표시자 `{…}`가 남아 있다");

  const roundsRaw = metadataField(section, "Rounds");
  const rounds = roundsRaw && /^\d+/.test(roundsRaw) ? Number(/^\d+/.exec(roundsRaw)[0]) : NaN;
  const ambiguity = parseRatio(metadataField(section, "Final Ambiguity Score"));
  const recorded = parseRatio(metadataField(section, "Threshold"));
  const statusRaw = metadataField(section, "Status");
  const status = statusRaw ? statusRaw.split(/[\s(]/)[0].toUpperCase() : "";

  if (!Number.isInteger(rounds) || rounds < 1) problems.push("`- Rounds:`가 1 이상의 정수가 아니다");
  if (!Number.isFinite(ambiguity) || ambiguity < 0 || ambiguity > 1) problems.push("`- Final Ambiguity Score:`를 읽을 수 없다(예: `15%`)");
  if (!Number.isFinite(recorded) || recorded <= 0) {
    problems.push("`- Threshold:`를 읽을 수 없다(예: `0.2`)");
  } else if (recorded > threshold + 1e-9) {
    problems.push(`기록된 Threshold ${recorded}가 설정 임계값 ${threshold}보다 느슨하다`);
  }
  if (!STATUSES.has(status)) problems.push("`- Status:`가 `PASSED` 또는 `BELOW_THRESHOLD_EARLY_EXIT`가 아니다");

  if (Number.isInteger(rounds) && rounds >= 1) {
    const transcript = transcriptRoundCount(content);
    if (transcript < rounds) problems.push(`\`## Interview Transcript\`의 \`### Round N\`이 ${transcript}개뿐이다(Rounds ${rounds})`);
    if (status === "BELOW_THRESHOLD_EARLY_EXIT" && rounds < MIN_ROUNDS_BEFORE_EXIT) {
      problems.push(`조기 종료는 Round ${MIN_ROUNDS_BEFORE_EXIT}부터 허용된다(Rounds ${rounds})`);
    }
  }
  if (status === "PASSED" && Number.isFinite(ambiguity) && Number.isFinite(recorded) && ambiguity > recorded + 1e-9) {
    problems.push(`Status PASSED인데 Final Ambiguity ${ambiguity}가 Threshold ${recorded}를 넘는다`);
  }
  return problems;
}

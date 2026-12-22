#!/usr/bin/env node
// 디자인 결정 제출 서버 (design-pick). 정본 절차는 harness/protocols/design-pick.md.
//
// 에이전트가 쓴 "내용 파일"(짧은 HTML 조각)을 플러그인 안의 고정 셸(harness/templates/design/shell/)과 조립해
// 로컬에서 렌더하고, 사용자가 "제출"을 누르면 결과 JSON을 stdout에 찍고 종료한다. 이 프로세스의 종료가 곧
// 신호다 — Claude Code는 메인 대화가 백그라운드로 띄운 Bash가 끝나면 결과를 새 턴으로 전달한다. 그래서
// 프로세스를 분리(nohup, &)하지 않고, 라운드마다 제출은 한 번만 받는다.
//
// 라운드: 같은 --file로 다시 띄우면 직전 라운드의 포트·토큰을 이어 쓰고 round를 올린다. "고쳐서 다시 보기"를
// 누른 탭은 /<token>/status를 폴링하다 라운드가 오르면 스스로 새로 불러온다. 라운드 사이에는 프로세스가 없다
// (상주 데몬이 아니다, D-50). 세션 상태는 os.tmpdir()/lph-design-pick-<경로 해시>/session.json에 둔다.
//
// 도달 범위는 --share로 고른다. 그 밖의 원격 접근(사설망·공개 터널)은 지원하지 않는다(D-50).
//   local(기본) 127.0.0.1만
//   lan         같은 와이파이·유선망. 휴대폰에서 열 때 쓴다(그 네트워크의 누구나 포트에 닿는다)
// 어떤 모드든 URL 경로의 1회용 토큰이 1차 자격이고, Host/Origin 대조가 2차 방어다.
//
// --bundle <out.html>: 서버 없이 같은 조립 결과를 파일로 쓴다(제출 meta가 없어 버튼이 붙여넣을 요약을 만든다).
// 자체 확인 스크린샷과 파일 폴백에 쓴다.
//
// 종료 코드: 0 제출됨(또는 --bundle 완료) / 1 내부 오류 / 2 시작 실패(인자·파일·내용 형식·포트·주소) /
//           3 시간 초과 / 128+N 신호
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const SHARE_MODES = ["local", "lan"];
export const KINDS = ["options", "detail"];

const SHELL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "harness", "templates", "design", "shell");
const MAX_BODY_BYTES = 256 * 1024;
const MAX_TEXT = 20_000;
const MAX_ITEMS = 200;
const LOG_TAG = "[design-pick]";
const FORMAT_HINT = "형식은 harness/protocols/design-pick.md \"내용 파일\"을 보세요";

class StartError extends Error {}
export class ContentError extends Error {}

// ---------- 내용 파일 → 페이지 조립 ----------

const ATTRS = String.raw`((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>`;

export function parseAttributes(source) {
  const attrs = {};
  for (const m of source.matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

// 내용 파일의 뼈대를 브라우저 파서와 같은 규칙으로 훑는다. 셸 스크립트(options.js·detail.js)는 <lph-design>의
// 직계 자식만 화면으로 만들기 때문에, 정규식으로 개수만 세면 감싼 <div> 안이나 표지 밖의 section이 검사를 통과하고
// 빈 페이지가 뜬다. 그래서 깊이를 추적하고, 파서를 삼키는 구성(닫히지 않은 주석·textarea·script 등)은 거부한다.
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
// 닫는 태그까지 내용을 글자로 읽는 요소. <textarea/>처럼 스스로 닫은 꼴도 HTML에서는 열린 채로 남아 뒤를 다 삼킨다.
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"]);
// 열린 <p>를 암묵적으로 닫는 시작 태그(HTML 파서 규칙의 블록 요소들).
const CLOSES_P = new Set([
  "address", "article", "aside", "blockquote", "details", "dialog", "div", "dl", "fieldset", "figcaption", "figure",
  "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "li", "main", "menu", "nav", "ol",
  "p", "pre", "section", "summary", "table", "ul",
]);
const TAG_AT = new RegExp(String.raw`<(\/?)([a-zA-Z][^\s"'>\/=]*)${ATTRS}`, "y");

export function scanContent(text) {
  const stack = [];
  const found = { covers: [], sections: [], strayScripts: [], outside: [] };
  const inLabeled = () => stack.some((e) => e.labeled);
  const outside = (what) => {
    if (!stack.some((e) => e.name === "lph-design")) found.outside.push(what);
  };
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    const chunk = text.slice(i, lt === -1 ? text.length : lt);
    if (chunk.trim()) outside(chunk.trim().slice(0, 40));
    if (lt === -1) break;
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end === -1) throw new ContentError("닫히지 않은 주석(<!--)이 있습니다. -->로 닫거나 지우세요 — 닫히지 않으면 뒤의 내용이 전부 사라집니다");
      i = end + 3;
      continue;
    }
    if (text.startsWith("<!", lt) || text.startsWith("<?", lt)) {
      const end = text.indexOf(">", lt);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (!/^<\/?[a-zA-Z]/.test(text.slice(lt, lt + 3))) {
      i = lt + 1;
      continue;
    }
    TAG_AT.lastIndex = lt;
    const m = TAG_AT.exec(text);
    if (!m) throw new ContentError(`태그가 끝나지 않았습니다(>가 없음): ${text.slice(lt, lt + 40)}`);
    i = TAG_AT.lastIndex;
    const name = m[2].toLowerCase();
    const foreign = stack.some((e) => e.name === "svg" || e.name === "math");

    if (m[1]) {
      // 닫는 태그: 같은 이름이 열려 있으면 그 위의 것까지 함께 닫는다. 없으면 무시한다(브라우저와 같다).
      let at = -1;
      for (let k = stack.length - 1; k >= 0; k--) if (stack[k].name === name) { at = k; break; }
      if (at !== -1) stack.length = at;
      continue;
    }

    const attrs = parseAttributes(m[3]);
    if (name === "plaintext") throw new ContentError("<plaintext>는 쓸 수 없습니다 — 뒤의 내용이 전부 글자가 됩니다");
    if (!foreign && CLOSES_P.has(name) && stack.at(-1)?.name === "p") stack.pop();

    if (name === "lph-design") {
      found.covers.push({ attrs, depth: stack.length });
    } else if (name === "section" && "data-label" in attrs) {
      found.sections.push({ attrs, direct: stack.length === 1 && stack[0].name === "lph-design" });
      outside(`<section data-label="${attrs["data-label"]}">`);
    } else {
      outside(`<${name}>`);
    }
    if (name === "script" && !inLabeled()) found.strayScripts.push(m[0]);

    if (RAW_TEXT_TAGS.has(name) && !foreign) {
      const close = new RegExp(`</${name}[\\s/>]`, "gi");
      close.lastIndex = i;
      const end = close.exec(text);
      if (!end) {
        const selfClosed = m[0].endsWith("/>") ? ` <${name} />처럼 스스로 닫는 꼴은 HTML에서 닫히지 않습니다.` : "";
        throw new ContentError(`<${name}>이 닫히지 않았습니다.${selfClosed} </${name}>로 닫으세요 — 닫히지 않으면 뒤의 내용이 전부 글자가 됩니다`);
      }
      const gt = text.indexOf(">", end.index);
      i = gt === -1 ? text.length : gt + 1;
      continue;
    }
    if (VOID_TAGS.has(name) || (foreign && m[0].endsWith("/>"))) continue;
    stack.push({ name, labeled: name === "section" && "data-label" in attrs });
  }
  return found;
}

// 서버가 기계적으로 확인할 수 있는 것은 여기서 다 잡는다(자체 확인 스크린샷을 줄이는 몫). 실패는 한국어 한 줄.
export function inspectContent(text) {
  if (/<!doctype\b|<html[\s>]|<head[\s>]|name=["']lph-submit["']/i.test(text)) {
    throw new ContentError(
      "옛 형식(완전한 HTML 문서)입니다. 템플릿 복사본은 더 받지 않습니다. 내용 파일 형식으로 다시 쓰세요 — " +
        `<lph-design kind="options|detail" title="…"> 아래 <section data-label="…">만. ${FORMAT_HINT}`,
    );
  }
  const scan = scanContent(text);
  if (scan.covers.length !== 1 || scan.covers[0].depth !== 0) {
    throw new ContentError(`내용 파일 맨 앞에 <lph-design kind="options|detail" title="…"> 표지가 한 번 있어야 합니다. ${FORMAT_HINT}`);
  }
  const { kind, title = "" } = scan.covers[0].attrs;
  if (!KINDS.includes(kind)) throw new ContentError(`<lph-design kind>는 ${KINDS.join("|")} 중 하나여야 합니다: ${kind ?? "(없음)"}`);
  if (!title.trim()) throw new ContentError("<lph-design title>이 비어 있습니다");
  if (scan.outside.length) {
    throw new ContentError(
      `<lph-design>…</lph-design> 밖에 내용이 있습니다(${scan.outside[0]}). 맥락·스타일·section은 모두 표지 안에 넣고, ` +
        "표지를 <lph-design …></lph-design>처럼 바로 닫지 마세요 — 화면은 표지 안만 그립니다",
    );
  }
  const nested = scan.sections.find((t) => !t.direct);
  if (nested) {
    throw new ContentError(
      `<section data-label="${nested.attrs["data-label"]}">이 <lph-design>의 직계 자식이 아닙니다. <div> 등으로 감싸거나 ` +
        "다른 요소 안에 두면 화면에 나오지 않습니다 — 표지 바로 아래에 두세요",
    );
  }
  if (scan.strayScripts.length) {
    throw new ContentError("<script>는 section 안 목업에만 둘 수 있습니다(목업은 격리된 프레임에서 돕니다). 표지 바로 아래·맥락 문단에는 넣지 마세요");
  }
  const sections = scan.sections;
  const labels = sections.map((t) => t.attrs["data-label"].trim());
  const min = kind === "options" ? 2 : 1;
  if (labels.length < min) {
    throw new ContentError(`${kind === "options" ? "대안" : "화면"} <section data-label="…">이 ${min}개 이상 있어야 합니다(지금 ${labels.length}개)`);
  }
  if (labels.some((l) => !l)) throw new ContentError("비어 있는 data-label이 있습니다");
  const dup = labels.find((l, i) => labels.indexOf(l) !== i);
  if (dup) throw new ContentError(`data-label이 겹칩니다: ${dup}`);

  if (kind === "detail") {
    for (const { attrs } of sections) {
      const frame = Number(attrs["data-frame"]);
      if (!(Number.isInteger(frame) && frame >= 240 && frame <= 3840)) {
        throw new ContentError(`화면 "${attrs["data-label"]}"의 data-frame(실제 뷰포트 폭 px, 예: 1280·390)이 없거나 올바르지 않습니다`);
      }
      if ("data-frame-height" in attrs && !(Number(attrs["data-frame-height"]) >= 240)) {
        throw new ContentError(`화면 "${attrs["data-label"]}"의 data-frame-height가 올바르지 않습니다`);
      }
    }
    if (!/<style[\s>]/i.test(text) && !/<link\b/i.test(text)) {
      throw new ContentError("디자인 각은 프로젝트 스타일이 필요합니다. <style>에 토큰·컴포넌트 스타일을 넣거나 <link rel=\"stylesheet\" href=\"<CSS 경로>\">로 가리키세요");
    }
  }

  // 서버가 CSP로 외부 요청을 막으므로 넣어도 뜨지 않는다. 조용히 빈 화면이 되기 전에 알린다.
  if (/<script\b[^>]*\bsrc\s*=|\b(?:src|srcset|poster)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\/|@import\b/i.test(text)) {
    throw new ContentError("외부 스크립트·이미지·폰트·@import를 참조할 수 없습니다. 인라인하거나 data: URI로 넣으세요");
  }
  for (const [, css] of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style/gi)) checkCss(css, "<style>");
  return { kind, title: title.trim(), labels };
}

// 목업은 about:srcdoc 프레임에서 렌더되므로 CSS의 상대 url()·@import는 풀 곳이 없다. 조용히 토큰·이미지가 빠지기 전에 알린다.
// @font-face 안의 url()은 넘긴다 — 글꼴은 못 읽으면 시스템 글꼴로 대체될 뿐이다(프로토콜 "디자인 각 재료").
export function checkCss(css, where) {
  if (/@import\b/i.test(css)) {
    throw new ContentError(`${where}의 @import는 따라가지 않습니다 — 빌드된 단일 CSS를 가리키거나, 가져오는 파일을 직접 가리키세요`);
  }
  const body = css.replace(/@font-face\s*\{[^}]*\}/gi, "");
  for (const [, , raw] of body.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) {
    if (!/^(?:data:|#)/i.test(raw.trim())) {
      throw new ContentError(`${where}의 url(${raw.slice(0, 60)})은 목업 프레임에서 열리지 않습니다 — data: URI로 넣거나 그 규칙을 빼세요`);
    }
  }
}

// <link rel="stylesheet" href="경로">를 그 파일 내용의 <style>로 바꾼다. 경로는 내용 파일 기준 상대경로다(임시 폴더의
// 내용 파일만 절대경로 가능 — docs/raw에 커밋되는 시안의 절대경로는 다른 컴퓨터·워크트리에서 깨진다).
// 프로젝트 토큰·컴포넌트 CSS를 내용 파일에 다시 출력하지 않고 원본을 가리키게 하는 장치다.
export function inlineStylesheets(text, baseDir) {
  return text.replace(new RegExp(`<link\\b${ATTRS}`, "gi"), (raw, attrSource) => {
    const { rel = "", href = "" } = parseAttributes(attrSource);
    if (rel.toLowerCase() !== "stylesheet" || !href) throw new ContentError(`<link>는 rel="stylesheet" href="<CSS 경로>"만 씁니다: ${raw}`);
    if (/^[a-z][\w+.-]*:|^\/\//i.test(href)) throw new ContentError(`외부 CSS는 쓸 수 없습니다. 로컬 파일 경로를 주세요: ${href}`);
    if (!/\.css$/i.test(href)) throw new ContentError(`<link href>는 .css 파일이어야 합니다: ${href}`);
    if (path.isAbsolute(href) && /(?:^|[\\/])docs[\\/]raw[\\/]/.test(`${baseDir}${path.sep}`)) {
      throw new ContentError(`docs/raw 안 내용 파일의 <link href>는 내용 파일 기준 상대경로여야 합니다(커밋되면 절대경로는 깨집니다): ${href}`);
    }
    let css;
    try {
      css = fs.readFileSync(path.resolve(baseDir, href), "utf8");
    } catch (error) {
      throw new ContentError(`스타일 파일을 읽지 못했습니다(${href}): ${error.message}`);
    }
    checkCss(css, `링크한 CSS(${href})`);
    return `<style data-src="${href.replace(/[&"<>]/g, "")}">\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`;
  });
}

function parseSlots(text) {
  const slots = {};
  const parts = text.split(/<!-- slot:([\w-]+) -->\n?/);
  for (let i = 1; i < parts.length; i += 2) slots[parts[i]] = parts[i + 1];
  return slots;
}

let cachedShell = null;
export function loadShell(dir = SHELL_DIR) {
  if (dir === SHELL_DIR && cachedShell) return cachedShell;
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  const shell = {
    page: read("page.html"),
    css: read("common.css"),
    js: read("common.js"),
    kinds: Object.fromEntries(KINDS.map((k) => [k, { slots: parseSlots(read(`${k}.html`)), css: read(`${k}.css`), js: read(`${k}.js`) }])),
  };
  if (dir === SHELL_DIR) cachedShell = shell;
  return shell;
}

// submit이 있으면 제출 meta와 라운드를 넣는다(서버). 없으면 버튼이 요약 복사로 동작한다(--bundle).
export function assemblePage(text, { baseDir, submit = null, shell = loadShell() } = {}) {
  const info = inspectContent(text);
  const content = inlineStylesheets(text, baseDir ?? process.cwd());
  const kind = shell.kinds[info.kind];
  const values = {
    kind: info.kind,
    "doc-title": kind.slots["doc-title"].trim(),
    css: `${shell.css}\n${kind.css}`,
    js: `${shell.js}\n${kind.js}`,
    body: kind.slots.body.trim(),
    overall: kind.slots.overall.trim(),
    meta: submit ? `<meta name="lph-submit" content="submit" />\n<meta name="lph-round" content="${Number(submit.round)}" />\n` : "",
    title: info.title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    // 내용은 마크업이 아니라 JSON 문자열로 넣는다. 마크업으로 끼우면 내용 속 <textarea/>·</template>·닫히지 않은 주석이
    // 셸 문서의 파싱에 끼어들어 제출 스크립트까지 삼킨다. '<'를 \u003c로 바꿔 </script·<!--도 생기지 않게 한다.
    content: JSON.stringify(content).replace(/</g, "\\u003c"),
  };
  // 셸 조각을 먼저 끼우고, 제목·내용은 마지막에 끼운다. 콜백 치환은 결과를 다시 훑지 않으므로 내용 속 {{…}}는 그대로 남는다.
  return shell.page
    .replace(/\{\{(kind|doc-title|css|js|body|overall)\}\}/g, (_, key) => values[key])
    .replace(/\{\{(meta|title|content)\}\}/g, (_, key) => values[key]);
}

// ---------- 라운드 세션 ----------

export function sessionDirFor(file, tmp = os.tmpdir()) {
  return path.join(tmp, `lph-design-pick-${crypto.createHash("sha256").update(file).digest("hex").slice(0, 16)}`);
}

export function readSession(dir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, "session.json"), "utf8"));
    const valid =
      Number.isInteger(s.port) && s.port > 0 && s.port < 65536 && /^[0-9a-f]{32}$/.test(s.token) &&
      SHARE_MODES.includes(s.share) && Number.isInteger(s.round) && s.round >= 1 && Number.isFinite(s.updatedAt);
    return valid ? s : null;
  } catch {
    return null;
  }
}

// 오래됐거나(마지막 갱신이 시간 제한보다 전), 도달 범위·주소가 달라졌으면 이어 쓰지 않는다.
export function reusableSession(state, { share, address = null, now = Date.now(), maxAgeMs }) {
  return Boolean(state) && state.share === share && (state.address ?? null) === address && now - state.updatedAt <= maxAgeMs;
}

function writeSession(dir, state) {
  const file = path.join(dir, "session.json");
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

// 다른 사용자가 미리 만든(공유 /tmp) 디렉터리의 토큰을 이어 쓰면 안 된다. 내 소유·0700이 아니면 이어 쓰지 않는다.
function ensurePrivateDir(dir) {
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const st = fs.lstatSync(dir);
  const mine = typeof process.getuid !== "function" || st.uid === process.getuid();
  return st.isDirectory() && !st.isSymbolicLink() && mine && (process.platform === "win32" || (st.mode & 0o077) === 0);
}

// ---------- 제출 ----------

export function isPrivateAddress(address) {
  const [a, b] = address.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

// VPN·가상 브리지도 사설 대역을 쓴다. 고른 적 없는 망에 열지 않도록 물리 어댑터에 붙은 주소만 받는다.
export function pickLanAddress(interfaces) {
  for (const [name, list] of Object.entries(interfaces)) {
    if (!/^(en|eth|wl|Wi-?Fi|Ethernet|이더넷)/i.test(name)) continue;
    const entry = (list ?? []).find(
      (e) => !e.internal && (e.family === "IPv4" || e.family === 4) && isPrivateAddress(e.address),
    );
    if (entry) return entry.address;
  }
  return null;
}

// 결과는 도구 출력으로 에이전트 컨텍스트에 들어간다. 알려진 필드만 옮기고 제어문자(ANSI 이스케이프
// 포함)를 지운다. 길이 초과는 조용히 자르지 않고 거부해 사용자가 화면에서 알게 한다.
export function normalizeSubmission(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("본문이 JSON 객체가 아닙니다");
  if (input.verdict !== "confirm" && input.verdict !== "revise") throw new Error("verdict는 confirm 또는 revise여야 합니다");
  const items = input.items ?? [];
  if (!Array.isArray(items) || items.length > MAX_ITEMS) throw new Error("items 형식이 올바르지 않습니다");
  return {
    stage: cleanText(input.stage),
    title: cleanText(input.title),
    verdict: input.verdict,
    base: input.base == null ? null : cleanText(input.base),
    overall: cleanText(input.overall),
    items: items.map((item) => ({
      label: cleanText(item?.label),
      choice: item?.choice == null ? null : cleanText(item.choice),
      note: cleanText(item?.note),
    })),
  };
}

function cleanText(value) {
  if (value == null) return "";
  if (typeof value !== "string") throw new Error("문자열이어야 하는 칸에 다른 값이 왔습니다");
  if (value.length > MAX_TEXT) throw new Error(`한 칸은 ${MAX_TEXT}자를 넘을 수 없습니다`);
  return Array.from(value.replace(/\r\n?/g, "\n"))
    .filter((ch) => {
      const code = ch.codePointAt(0);
      return ch === "\n" || ch === "\t" || (code >= 0x20 && !(code >= 0x7f && code <= 0x9f));
    })
    .join("")
    .trim();
}

function sameToken(given, expected) {
  const digest = (s) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(digest(given), digest(expected));
}

// ---------- HTTP ----------

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  // 자기완결 원칙을 브라우저가 강제한다: 외부 스크립트·폰트·이미지·전송 전부 차단. 폴링(/status)은 같은 출처라 허용된다.
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; " +
    "connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};

// ctx: { token, round, file, hosts:Set, origins:Set, submitted:boolean, saveResult(result), onSubmitted(result) }
function createHandler(ctx) {
  return async (req, res) => {
    try {
      await route(ctx, req, res);
    } catch (error) {
      if (!res.headersSent) sendJson(res, error.httpStatus ?? 500, { ok: false, error: error.message });
      else res.destroy();
    }
  };
}

async function route(ctx, req, res) {
  // DNS rebinding 방어: 브라우저는 재바인딩 뒤에도 Host를 위조하지 못한다.
  if (!ctx.hosts.has(req.headers.host ?? "")) return sendJson(res, 403, { ok: false, error: "허용되지 않은 Host입니다" });

  const { pathname } = new URL(req.url, "http://localhost");
  const [, token = "", ...rest] = pathname.split("/");
  if (!sameToken(token, ctx.token)) return sendJson(res, 404, { ok: false, error: "없는 페이지입니다" });
  const target = rest.join("/");

  // GET은 상태를 바꾸지 않는다 — 메신저 링크 미리보기 봇이 URL을 먼저 열어도 제출이 소모되지 않는다.
  if (req.method === "GET" || req.method === "HEAD") {
    if (rest.length === 0) {
      res.writeHead(302, { ...SECURITY_HEADERS, Location: `/${ctx.token}/` });
      return res.end();
    }
    if (target === "status") return sendJson(res, 200, { round: ctx.round });
    if (target !== "") return sendJson(res, 404, { ok: false, error: "없는 페이지입니다" });
    // 요청마다 다시 읽어 조립한다.
    let html;
    try {
      html = assemblePage(fs.readFileSync(ctx.file, "utf8"), { baseDir: path.dirname(ctx.file), submit: { round: ctx.round } });
    } catch (error) {
      res.writeHead(500, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
      return res.end(`내용 파일을 조립하지 못했습니다: ${error.message}`);
    }
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" });
    return res.end(req.method === "HEAD" ? undefined : html);
  }

  if (req.method !== "POST" || target !== "submit") return sendJson(res, 405, { ok: false, error: "지원하지 않는 요청입니다" });

  const origin = req.headers.origin;
  if ((origin && !ctx.origins.has(origin)) || req.headers["sec-fetch-site"] === "cross-site") {
    return sendJson(res, 403, { ok: false, error: "다른 출처의 제출입니다" });
  }
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
    return sendJson(res, 415, { ok: false, error: "application/json만 받습니다" });
  }

  const body = await readBody(req);
  let result;
  let round;
  try {
    const parsed = JSON.parse(body);
    result = normalizeSubmission(parsed);
    round = parsed.round;
    if (!Number.isInteger(round)) throw new Error("round가 없습니다");
  } catch (error) {
    return sendJson(res, 400, { ok: false, error: `제출을 읽지 못했습니다: ${error.message}` });
  }
  // 다른 탭에 남은 지난 라운드 화면의 제출은 받지 않는다.
  if (round !== ctx.round) return sendJson(res, 409, { ok: false, reason: "round", error: "지난 라운드의 화면입니다" });
  if (ctx.submitted) return sendJson(res, 409, { ok: false, reason: "submitted", error: "이미 제출된 페이지입니다" });
  ctx.submitted = true;
  result = { ...result, round: ctx.round };
  try {
    ctx.saveResult(result);
  } catch (error) {
    ctx.submitted = false;
    throw error;
  }
  // 'finish'는 정상 전송, 'close'는 응답 도중 연결이 끊긴 경우다. 결과는 이미 저장됐으니 둘 다 종료로 이어진다.
  res.once("close", () => ctx.onSubmitted(result));
  return sendJson(res, 200, { ok: true });
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("제출 내용이 너무 큽니다"), { httpStatus: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res, status, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8", Connection: "close" });
  res.end(JSON.stringify(body));
}

function listen(handler, host, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.headersTimeout = 10_000;
    server.requestTimeout = 30_000;
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      server.on("error", (error) => console.error(`${LOG_TAG} 서버 오류: ${error.message}`));
      resolve(server);
    });
  });
}

// 모든 주소를 한 포트로 연다(lan이면 사설 주소와 127.0.0.1). port 0은 첫 주소가 고른 포트를 나머지가 따른다.
async function bindAll(handler, hosts, port) {
  for (let attempt = 0; ; attempt++) {
    const servers = [];
    try {
      let next = port;
      for (const host of hosts) {
        const server = await listen(handler, host, next);
        servers.push(server);
        next = server.address().port;
      }
      return { servers, port: next };
    } catch (error) {
      for (const server of servers) server.close();
      if (error.code === "EADDRINUSE" && port === 0 && attempt < 5) continue;
      throw error;
    }
  }
}

// 직전 라운드의 포트에 이미 누가 응답하는지 본다. bind의 EADDRINUSE만 믿으면 안 된다 — macOS(libuv의 SO_REUSEADDR)에서는
// 다른 프로그램이 와일드카드('::'·0.0.0.0)로 연 포트에 127.0.0.1 bind가 성공해, 그 프로그램의 IPv4 루프백 트래픽을 가로챈다.
// 연결이 받아지거나 응답 없이 붙잡히면 쓰는 중으로 본다. 거절(ECONNREFUSED)·주소 없음(::1 미지원)은 비어 있는 것이다.
function accepts(host, port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (taken) => {
      socket.destroy();
      resolve(taken);
    };
    socket.setTimeout(timeoutMs, () => done(true));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

export async function portTaken(hosts, port) {
  const targets = [...new Set([...hosts, "127.0.0.1", "::1"])];
  return (await Promise.all(targets.map((host) => accepts(host, port)))).some(Boolean);
}

// ---------- 실행 ----------

async function main(argv) {
  const { values } = readArgs(argv);
  const share = values.share || process.env.LPH_DESIGN_SHARE || "local";
  if (!SHARE_MODES.includes(share)) throw new StartError(`--share는 ${SHARE_MODES.join("|")} 중 하나여야 합니다: ${share}`);
  const timeoutMinutes = Number(values["timeout-min"] ?? 480);
  // setTimeout은 2^31-1ms를 넘으면 즉시 발화하므로 상한을 둔다(7일이면 충분하다).
  if (!(timeoutMinutes > 0 && timeoutMinutes <= 10_080)) throw new StartError("--timeout-min은 0보다 크고 10080 이하여야 합니다");
  if (!values.file) throw new StartError("--file <내용 파일>이 필요합니다");
  let file = path.resolve(values.file);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
    file = fs.realpathSync(file);
  } catch (error) {
    throw new StartError(`파일을 읽지 못했습니다: ${error.message}`);
  }
  let bundled;
  try {
    bundled = assemblePage(text, { baseDir: path.dirname(file), submit: values.bundle ? null : { round: 1 } });
  } catch (error) {
    throw new StartError(error.message);
  }

  if (values.bundle) {
    const out = path.resolve(values.bundle);
    try {
      fs.writeFileSync(out, bundled);
    } catch (error) {
      throw new StartError(`조립 결과를 쓰지 못했습니다: ${error.message}`);
    }
    console.log(`${LOG_TAG} BUNDLE ${JSON.stringify({ path: out })}`);
    return;
  }

  let address = null;
  if (share === "lan") {
    address = pickLanAddress(os.networkInterfaces());
    if (!address) throw new StartError("같은 와이파이로 열 주소를 찾지 못했습니다. 와이파이나 유선망에 연결돼 있는지 확인하세요");
  }
  const hosts = address ? [address, "127.0.0.1"] : ["127.0.0.1"];
  const maxAgeMs = timeoutMinutes * 60_000;

  let dir = sessionDirFor(file);
  let persistent = ensurePrivateDir(dir);
  if (!persistent) {
    console.error(`${LOG_TAG} 세션 폴더(${dir})가 내 전용이 아니어서 이번 라운드는 이어 쓰지 않습니다`);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lph-design-pick-"));
  }
  const resultPath = path.join(dir, "result.json");
  const sessionPath = path.join(dir, "session.json");
  fs.rmSync(resultPath, { force: true });

  const previous = persistent ? readSession(dir) : null;
  let reused = reusableSession(previous, { share, address, maxAgeMs }) && !(await portTaken(hosts, previous.port));
  const servers = [];
  let timer = null;
  let stopping = false;
  let ready = false;

  const ctx = {
    token: reused ? previous.token : crypto.randomBytes(16).toString("hex"),
    round: reused ? previous.round + 1 : 1,
    file,
    hosts: new Set(),
    origins: new Set(),
    submitted: false,
    saveResult(result) {
      const temp = `${resultPath}.tmp`;
      fs.writeFileSync(temp, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(temp, resultPath);
    },
    onSubmitted(result) {
      console.log(`${LOG_TAG} RESULT\n${JSON.stringify(result, null, 2)}\n${LOG_TAG} END`);
      // 응답은 아직 네트워크를 지나는 중이다. 바로 끊으면 사용자 화면이 실패로 보인다.
      setTimeout(() => stop(0, result.verdict), 300);
    },
  };
  let state = null;

  // outcome: confirm·timeout이면 세션을 지운다. revise·신호·오류면 남겨 다음 라운드가 같은 주소를 쓴다.
  const stop = (exitCode, outcome = "signal") => {
    if (stopping) return;
    stopping = true;
    process.exitCode = exitCode;
    clearTimeout(timer);
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    try {
      if (!persistent) {
        // 제출된 결과는 알림이 유실됐을 때 다시 읽어야 하므로 남긴다.
        if (!ctx.submitted) fs.rmSync(dir, { recursive: true, force: true });
      } else if (ready && (outcome === "confirm" || outcome === "timeout")) {
        fs.rmSync(sessionPath, { force: true });
      } else if (ready && outcome === "revise") {
        writeSession(dir, { ...state, updatedAt: Date.now() });
      }
      if (persistent && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch (error) {
      console.error(`${LOG_TAG} 세션 정리 실패: ${error.message}`);
    }
  };

  for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130], ["SIGHUP", 129]]) process.once(signal, () => stop(code));

  try {
    const handler = createHandler(ctx);
    let bound;
    if (reused) {
      try {
        bound = await bindAll(handler, hosts, previous.port);
      } catch (error) {
        if (error.code !== "EADDRINUSE") throw error;
        reused = false;
        ctx.token = crypto.randomBytes(16).toString("hex");
        ctx.round = 1;
      }
    }
    bound ??= await bindAll(handler, hosts, 0);
    servers.push(...bound.servers);
    if (stopping) {
      for (const server of servers) server.close();
      return;
    }
    const { port } = bound;
    for (const host of hosts) {
      for (const name of host === "127.0.0.1" ? [host, "localhost"] : [host]) {
        ctx.hosts.add(`${name}:${port}`);
        ctx.origins.add(`http://${name}:${port}`);
      }
    }
    const localUrl = `http://127.0.0.1:${port}/${ctx.token}/`;
    const url = address ? `http://${address}:${port}/${ctx.token}/` : localUrl;

    state = { port, token: ctx.token, share, address, round: ctx.round, updatedAt: Date.now() };
    if (persistent) writeSession(dir, state);
    ready = true;
    timer = setTimeout(() => {
      console.log(`${LOG_TAG} TIMEOUT ${JSON.stringify({ minutes: timeoutMinutes })}`);
      stop(3, "timeout");
    }, maxAgeMs);
    console.log(`${LOG_TAG} READY ${JSON.stringify({ url, share, localUrl, resultPath, round: ctx.round, reused })}`);
  } catch (error) {
    if (stopping) return;
    stop(2, "failed");
    throw error;
  }
}

function readArgs(argv) {
  try {
    return parseArgs({
      args: argv,
      options: {
        file: { type: "string" },
        share: { type: "string" },
        "timeout-min": { type: "string" },
        bundle: { type: "string" },
      },
    });
  } catch (error) {
    throw new StartError(error.message);
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    const startFailure = error instanceof StartError || typeof error.code === "string";
    console.error(`${LOG_TAG} ${error.message}`);
    if (error.code === "EPERM" || error.code === "EACCES") {
      console.error(
        `${LOG_TAG} 샌드박스가 포트 열기를 막은 것으로 보입니다. 사용자에게 sandbox.network.allowLocalBinding(macOS) 또는 ` +
          "sandbox.excludedCommands(Linux) 설정을 안내하고, 임의로 바꾸지 마세요.",
      );
    }
    process.exitCode = startFailure ? 2 : 1;
  });
}

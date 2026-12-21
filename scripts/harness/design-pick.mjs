#!/usr/bin/env node
// 디자인 결정 제출 서버 (design-pick). 정본 절차는 harness/protocols/design-pick.md.
//
// 채워진 디자인 템플릿 HTML 하나를 로컬에서 렌더하고, 사용자가 "제출"을 누르면 결과 JSON을 stdout에
// 찍고 종료한다. 이 프로세스의 종료가 곧 신호다 — Claude Code는 메인 대화가 백그라운드로 띄운 Bash가
// 끝나면 결과를 새 턴으로 전달하므로, 사용자가 요약을 복사해 붙여넣지 않아도 세션이 이어진다. 그래서
// 프로세스를 분리(nohup, &)하지 않고, 제출은 한 번만 받는다.
//
// 도달 범위는 --share로 고른다. 그 밖의 원격 접근(사설망·공개 터널)은 지원하지 않는다(D-50).
//   local(기본) 127.0.0.1만
//   lan         같은 와이파이·유선망. 휴대폰에서 열 때 쓴다(그 네트워크의 누구나 포트에 닿는다)
// 어떤 모드든 URL 경로의 1회용 토큰이 1차 자격이고, Host/Origin 대조가 2차 방어다.
//
// 종료 코드: 0 제출됨 / 1 내부 오류 / 2 시작 실패(인자·파일·포트·주소) / 3 시간 초과 / 128+N 신호
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const SHARE_MODES = ["local", "lan"];

const MAX_BODY_BYTES = 256 * 1024;
const MAX_TEXT = 20_000;
const MAX_ITEMS = 200;
const LOG_TAG = "[design-pick]";

class StartError extends Error {}

// ---------- 순수 함수 ----------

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

// 템플릿은 이 meta가 있을 때만 제출 버튼을 켠다. 파일로 직접 열면 meta가 없어 요약 복사 폴백이 보인다.
export function injectSubmitMeta(html) {
  return html.replace(/<head(\s[^>]*)?>/i, (head) => `${head}\n<meta name="lph-submit" content="submit" />`);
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
  // 템플릿의 자기완결 원칙을 브라우저가 강제한다: 외부 스크립트·폰트·이미지·전송 전부 차단.
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; " +
    "connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};

// ctx: { token, file, hosts:Set, origins:Set, submitted:boolean, saveResult(result), onSubmitted(result) }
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
    if (target !== "") return sendJson(res, 404, { ok: false, error: "없는 페이지입니다" });
    // 요청마다 다시 읽어, 자체 확인 중 파일을 고치면 새로고침으로 반영된다.
    const html = injectSubmitMeta(fs.readFileSync(ctx.file, "utf8"));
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
  try {
    result = normalizeSubmission(JSON.parse(body));
  } catch (error) {
    return sendJson(res, 400, { ok: false, error: `제출을 읽지 못했습니다: ${error.message}` });
  }
  if (ctx.submitted) return sendJson(res, 409, { ok: false, error: "이미 제출된 페이지입니다" });
  ctx.submitted = true;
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

function listen(handler, host) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.headersTimeout = 10_000;
    server.requestTimeout = 30_000;
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      server.on("error", (error) => console.error(`${LOG_TAG} 서버 오류: ${error.message}`));
      resolve(server);
    });
  });
}

// ---------- 실행 ----------

async function main(argv) {
  const { values } = readArgs(argv);
  const share = values.share || process.env.LPH_DESIGN_SHARE || "local";
  if (!SHARE_MODES.includes(share)) throw new StartError(`--share는 ${SHARE_MODES.join("|")} 중 하나여야 합니다: ${share}`);
  const timeoutMinutes = Number(values["timeout-min"] ?? 480);
  // setTimeout은 2^31-1ms를 넘으면 즉시 발화하므로 상한을 둔다(7일이면 충분하다).
  if (!(timeoutMinutes > 0 && timeoutMinutes <= 10_080)) throw new StartError("--timeout-min은 0보다 크고 10080 이하여야 합니다");
  if (!values.file) throw new StartError("--file <채워진 디자인 HTML>이 필요합니다");
  const file = path.resolve(values.file);
  let html;
  try {
    html = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new StartError(`파일을 읽지 못했습니다: ${error.message}`);
  }
  if (!html.includes('name="lph-submit"')) {
    throw new StartError("제출을 지원하지 않는 파일입니다. harness/templates/design/ 의 최신 템플릿을 복사해 채우세요");
  }

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "lph-design-pick-"));
  const resultPath = path.join(runDir, "result.json");
  const servers = [];
  let timer = null;
  let stopping = false;

  const stop = (exitCode) => {
    if (stopping) return;
    stopping = true;
    process.exitCode = exitCode;
    clearTimeout(timer);
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    // 제출된 결과는 알림이 유실됐을 때 다시 읽어야 하므로 남기고, 제출이 없었으면 흔적을 지운다.
    if (!ctx.submitted) fs.rmSync(runDir, { recursive: true, force: true });
  };

  const ctx = {
    token: crypto.randomBytes(16).toString("hex"),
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
      setTimeout(() => stop(0), 300);
    },
  };
  const allow = (host) => {
    ctx.hosts.add(host);
    ctx.origins.add(`http://${host}`);
  };
  const open = async (host) => {
    const server = await listen(createHandler(ctx), host);
    servers.push(server);
    const { port } = server.address();
    allow(`${host}:${port}`);
    if (host === "127.0.0.1") allow(`localhost:${port}`);
    return port;
  };

  for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130], ["SIGHUP", 129]]) process.once(signal, () => stop(code));

  try {
    const localUrl = `http://127.0.0.1:${await open("127.0.0.1")}/${ctx.token}/`;
    let url = localUrl;

    if (share === "lan") {
      const address = pickLanAddress(os.networkInterfaces());
      if (!address) throw new StartError("같은 와이파이로 열 주소를 찾지 못했습니다. 와이파이나 유선망에 연결돼 있는지 확인하세요");
      url = `http://${address}:${await open(address)}/${ctx.token}/`;
    }

    if (stopping) return;
    timer = setTimeout(() => {
      console.log(`${LOG_TAG} TIMEOUT ${JSON.stringify({ minutes: timeoutMinutes })}`);
      stop(3);
    }, timeoutMinutes * 60_000);
    console.log(`${LOG_TAG} READY ${JSON.stringify({ url, share, localUrl, resultPath })}`);
  } catch (error) {
    if (stopping) return;
    stop(2);
    throw error;
  }
}

function readArgs(argv) {
  try {
    return parseArgs({
      args: argv,
      options: { file: { type: "string" }, share: { type: "string" }, "timeout-min": { type: "string" } },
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

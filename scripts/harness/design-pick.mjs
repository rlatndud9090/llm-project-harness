#!/usr/bin/env node
// 디자인 결정 제출 서버 (design-pick). 정본 절차는 harness/protocols/design-pick.md.
//
// 채워진 디자인 템플릿 HTML 하나를 로컬에서 렌더하고, 사용자가 "제출"을 누르면 결과 JSON을 stdout에
// 찍고 종료한다. 이 프로세스의 종료가 곧 신호다 — Claude Code는 메인 대화가 백그라운드로 띄운 Bash가
// 끝나면 결과를 새 턴으로 전달하므로, 사용자가 요약을 복사해 붙여넣지 않아도 세션이 이어진다. 그래서
// 프로세스를 분리(nohup, &)하지 않고, 제출은 한 번만 받는다.
//
// 원격(휴대폰)에서는 localhost가 열리지 않는다. --share로 도달 범위를 고른다:
//   auto(기본)  tailnet 주소가 있으면 거기에, 없으면 로컬에만
//   local       127.0.0.1만
//   tailnet     Tailscale 등 100.64.0.0/10 주소 (사설망 안에서만 보임)
//   lan         같은 네트워크의 사설 IPv4 (그 네트워크의 누구나 포트에 닿는다)
//   cloudflared Cloudflare quick tunnel (주소를 아는 누구나 접근하는 공개 URL)
// 어떤 모드든 URL 경로의 1회용 토큰이 1차 자격이고, Host/Origin 대조가 2차 방어다.
//
// 종료 코드: 0 제출됨 / 1 내부 오류 / 2 시작 실패(인자·파일·포트·공유 수단) / 3 시간 초과 / 128+N 신호
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const SHARE_MODES = ["auto", "local", "tailnet", "lan", "cloudflared"];

const MAX_BODY_BYTES = 256 * 1024;
const MAX_TEXT = 20_000;
const MAX_ITEMS = 200;
const TUNNEL_START_TIMEOUT_MS = 40_000;
const LOG_TAG = "[design-pick]";

class StartError extends Error {}

// ---------- 순수 함수 ----------

export function isTailnetAddress(address) {
  const [a, b] = address.split(".").map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

export function isPrivateAddress(address) {
  const [a, b] = address.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function pickShareAddress(mode, interfaces) {
  const candidates = Object.entries(interfaces).flatMap(([name, list]) =>
    (list ?? [])
      .filter((entry) => !entry.internal && (entry.family === "IPv4" || entry.family === 4))
      .map((entry) => ({ name, address: entry.address })),
  );
  if (mode === "tailnet") {
    // 100.64.0.0/10은 CGNAT 공용 대역이라 와이파이가 직접 나눠 주기도 한다. 그 망에 묻지 않고 열지 않도록
    // VPN 터널 인터페이스(macOS utun*, Linux·Windows tailscale*)에 붙은 주소만 받는다.
    return candidates.find((c) => /^(utun|tailscale)/i.test(c.name) && isTailnetAddress(c.address))?.address ?? null;
  }
  const lan = candidates.filter((c) => isPrivateAddress(c.address));
  // VPN·가상 브리지 인터페이스도 사설 대역을 쓰므로 물리 어댑터 이름을 먼저 고른다.
  const physical = lan.find((c) => /^(en|eth|wl|Wi-?Fi|Ethernet)/i.test(c.name));
  return (physical ?? lan[0])?.address ?? null;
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

// ---------- cloudflared quick tunnel ----------

async function startCloudflared(localPort, runDir, { onSpawn, onExit }) {
  const metricsPort = await freePort();
  // 사용자의 named tunnel 설정(~/.cloudflared/config.yml)을 읽으면 그 ingress 규칙이 섞이므로 빈 설정을 준다.
  const emptyConfig = path.join(runDir, "cloudflared.yml");
  fs.writeFileSync(emptyConfig, "");
  const child = spawn(
    "cloudflared",
    ["tunnel", "--no-autoupdate", "--config", emptyConfig, "--metrics", `127.0.0.1:${metricsPort}`, "--url", `http://127.0.0.1:${localPort}`],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  onSpawn(child);
  let log = "";
  let failure = null;
  child.stderr.on("data", (chunk) => { log = (log + chunk).slice(-4000); });
  child.once("error", (error) => {
    failure = error.code === "ENOENT"
      ? "cloudflared가 설치돼 있지 않습니다(macOS: brew install cloudflared)"
      : `cloudflared 실행 실패: ${error.message}`;
  });
  child.once("exit", (code) => {
    failure ??= `cloudflared가 종료됐습니다(code ${code}): ${log.trim().split("\n").slice(-3).join(" / ")}`;
    onExit(failure);
  });

  const deadline = Date.now() + TUNNEL_START_TIMEOUT_MS;
  while (!failure && Date.now() < deadline) {
    const hostname = await readTunnelHostname(metricsPort);
    if (hostname) return hostname;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  child.kill("SIGKILL");
  throw new StartError(failure ?? "cloudflared 터널이 제시간에 연결되지 않았습니다");
}

// 로그 문구 대신 메트릭 엔드포인트를 읽는다. 주소가 나와도 /ready 전에는 아직 닿지 않는다.
async function readTunnelHostname(metricsPort) {
  try {
    const signal = AbortSignal.timeout(2000);
    const tunnel = await fetch(`http://127.0.0.1:${metricsPort}/quicktunnel`, { signal });
    const { hostname } = await tunnel.json();
    const ready = await fetch(`http://127.0.0.1:${metricsPort}/ready`, { signal });
    return hostname && ready.status === 200 ? hostname : null;
  } catch {
    return null;
  }
}

async function freePort() {
  const server = await listen(() => {}, "127.0.0.1");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// ---------- 실행 ----------

async function main(argv) {
  const { values } = readArgs(argv);
  const share = values.share || process.env.LPH_DESIGN_SHARE || "auto";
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
  let tunnel = null;
  let tunnelReady = false;
  let timer = null;
  let stopping = false;

  const stop = (exitCode) => {
    if (stopping) return;
    stopping = true;
    process.exitCode = exitCode;
    clearTimeout(timer);
    // cloudflared는 SIGTERM을 받으면 최대 30초를 더 버티고, 그동안 이 프로세스도 끝나지 못해 제출 신호가 늦는다.
    tunnel?.kill("SIGKILL");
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
      // 응답은 아직 네트워크(특히 터널 바깥 구간)를 지나는 중이다. 바로 끊으면 사용자 화면이 실패로 보인다.
      setTimeout(() => stop(0), tunnel ? 1500 : 300);
    },
  };
  const allow = (scheme, host) => {
    ctx.hosts.add(host);
    ctx.origins.add(`${scheme}://${host}`);
  };
  const open = async (host) => {
    const server = await listen(createHandler(ctx), host);
    servers.push(server);
    const { port } = server.address();
    allow("http", `${host}:${port}`);
    if (host === "127.0.0.1") allow("http", `localhost:${port}`);
    return port;
  };

  for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130], ["SIGHUP", 129]]) process.once(signal, () => stop(code));

  try {
    const localPort = await open("127.0.0.1");
    const localUrl = `http://127.0.0.1:${localPort}/${ctx.token}/`;
    let resolved = "local";
    let url = localUrl;

    if (share === "cloudflared") {
      const hostname = await startCloudflared(localPort, runDir, {
        onSpawn: (child) => { tunnel = child; },
        onExit: (reason) => {
          if (stopping || !tunnelReady) return;
          console.error(`${LOG_TAG} 터널이 끊겼습니다: ${reason}`);
          stop(ctx.submitted ? 0 : 1);
        },
      });
      tunnelReady = true;
      allow("https", hostname);
      resolved = "cloudflared";
      url = `https://${hostname}/${ctx.token}/`;
    } else if (share !== "local") {
      const mode = share === "auto" ? "tailnet" : share;
      const address = pickShareAddress(mode, os.networkInterfaces());
      if (address) {
        try {
          url = `http://${address}:${await open(address)}/${ctx.token}/`;
          resolved = mode;
        } catch (error) {
          if (share !== "auto") throw error;
        }
      } else if (share !== "auto") {
        throw new StartError(`${mode} 주소를 찾지 못했습니다`);
      }
    }

    if (stopping) return;
    timer = setTimeout(() => {
      console.log(`${LOG_TAG} TIMEOUT ${JSON.stringify({ minutes: timeoutMinutes })}`);
      stop(3);
    }, timeoutMinutes * 60_000);
    console.log(`${LOG_TAG} READY ${JSON.stringify({ url, share: resolved, localUrl, resultPath })}`);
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

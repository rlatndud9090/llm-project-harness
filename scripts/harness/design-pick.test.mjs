import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { injectSubmitMeta, normalizeSubmission, pickShareAddress } from "./design-pick.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = path.join(repoRoot, "scripts", "harness", "design-pick.mjs");
const template = path.join(repoRoot, "harness", "templates", "design", "design-options.html");

let tmp;
let running;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "design-pick-test-"));
  running = [];
});
afterEach(async () => {
  for (const server of running) {
    server.child.kill("SIGKILL");
    await server.exited;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

// 기본은 --share local: 테스트 머신의 네트워크 구성에 결과가 흔들리지 않게 한다.
function start({ args = ["--share", "local"], env = {}, file = template } = {}) {
  const child = spawn(process.execPath, [script, "--file", file, ...args], {
    env: { ...process.env, LPH_DESIGN_SHARE: "", TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...env },
  });
  const server = { child, stdout: "", stderr: "" };
  child.stderr.on("data", (chunk) => { server.stderr += chunk; });
  server.exited = new Promise((resolve) => child.once("close", (code) => resolve(code)));
  server.ready = new Promise((resolve, reject) => {
    child.stdout.on("data", (chunk) => {
      server.stdout += chunk;
      const line = server.stdout.match(/^\[design-pick\] READY (.*)$/m);
      if (line) resolve(JSON.parse(line[1]));
    });
    server.exited.then((code) => reject(new Error(`exit ${code}: ${server.stderr}`)));
  });
  server.ready.catch(() => {});
  running.push(server);
  return server;
}

// fetch는 Host를 바꿀 수 없어 http.request를 쓴다.
function request(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

const JSON_HEADERS = { "Content-Type": "application/json" };
const submission = {
  stage: "options",
  title: "목록 화면",
  verdict: "confirm",
  base: "대안 B — 2단",
  overall: "여백을\n줄여 주세요",
  items: [{ label: "대안 A", choice: null, note: "" }, { label: "대안 B", choice: null, note: "제목 \"크게\" $& `x`" }],
};
const post = (url, body, headers = {}) =>
  request(`${url}submit`, { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

function printedResult(server) {
  return JSON.parse(server.stdout.match(/^\[design-pick\] RESULT\n([\s\S]*)\n\[design-pick\] END$/m)[1]);
}

describe("design-pick server", () => {
  it("serves the page, prints the submission, saves it, and exits 0", async () => {
    const server = start();
    const { url, share, localUrl, resultPath } = await server.ready;
    expect(share).toBe("local");
    expect(url).toBe(localUrl);

    const page = await request(url);
    expect(page.status).toBe(200);
    expect(page.text).toContain('<meta name="lph-submit" content="submit" />');
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    // GET은 제출을 소모하지 않는다(링크 미리보기 봇).
    expect((await request(url)).status).toBe(200);
    expect(fs.existsSync(resultPath)).toBe(false);

    const res = await post(url, submission);
    expect(res.status).toBe(200);
    expect(await server.exited).toBe(0);
    expect(printedResult(server)).toEqual(submission);
    expect(JSON.parse(fs.readFileSync(resultPath, "utf8"))).toEqual(submission);
  });

  it("re-reads the file on every request so a fix shows up on refresh", async () => {
    const file = path.join(tmp, "page.html");
    fs.copyFileSync(template, file);
    const { url } = await start({ file }).ready;
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll("{제목}", "고친 제목"));
    expect((await request(url)).text).toContain("고친 제목");
  });

  it("rejects a wrong token, a foreign Host, and cross-origin submissions without consuming the page", async () => {
    const server = start();
    const { url } = await server.ready;
    const { origin, port } = new URL(url);
    expect((await request(`${origin}/`)).status).toBe(404);
    expect((await request(`${origin}/${"0".repeat(32)}/`)).status).toBe(404);
    expect((await post(`${origin}/${"0".repeat(32)}/`, submission)).status).toBe(404);
    expect((await request(url, { headers: { Host: `evil.test:${port}` } })).status).toBe(403);
    expect((await post(url, submission, { Origin: "http://evil.test" })).status).toBe(403);
    expect((await post(url, submission, { Origin: "null" })).status).toBe(403);
    expect((await post(url, submission, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await post(url, submission, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await post(url, submission, { Origin: origin })).status).toBe(200);
    expect(await server.exited).toBe(0);
  });

  it("answers malformed and oversized bodies with 4xx and keeps waiting", async () => {
    const server = start();
    const { url } = await server.ready;
    for (const body of ["", "{", "null", "[]", JSON.stringify({ ...submission, verdict: "approve" }), JSON.stringify({ ...submission, overall: 0 }), JSON.stringify({ ...submission, items: {} })]) {
      expect((await post(url, body)).status, body).toBe(400);
    }
    expect((await post(url, "x".repeat(300 * 1024))).status).toBe(413);
    expect((await post(url, submission)).status).toBe(200);
    expect(await server.exited).toBe(0);
  });

  it("accepts only the first submission", async () => {
    const server = start();
    const { url } = await server.ready;
    const statuses = (await Promise.all([post(url, submission), post(url, { ...submission, base: "다른 안" })])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);
    expect(await server.exited).toBe(0);
    expect(server.stdout.match(/RESULT/g)).toHaveLength(1);
  });

  it("exits 3 on timeout and 143 on SIGTERM, leaving no temp files behind", async () => {
    const timedOut = start({ args: ["--share", "local", "--timeout-min", "0.005"] });
    expect(await timedOut.exited).toBe(3);
    expect(timedOut.stdout).toContain("TIMEOUT");
    const stopped = start();
    await stopped.ready;
    stopped.child.kill("SIGTERM");
    expect(await stopped.exited).toBe(143);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it("fails fast with exit 2 and a reason", async () => {
    const plain = path.join(tmp, "plain.html");
    fs.writeFileSync(plain, "<html><head></head><body></body></html>");
    const cases = [
      [{ file: path.join(tmp, "missing.html") }, /읽지 못했습니다/],
      [{ file: plain }, /최신 템플릿/],
      [{ args: ["--share", "public"] }, /--share/],
      [{ args: ["--timeout-min", "nope"] }, /--timeout-min/],
      [{ args: ["--bogus"] }, /bogus/],
      [{ args: [], env: { LPH_DESIGN_SHARE: "typo" } }, /--share/],
      [{ args: ["--share", "cloudflared"], env: { PATH: tmp } }, /설치돼 있지 않습니다/],
    ];
    for (const [options, reason] of cases) {
      const server = start(options);
      expect(await server.exited).toBe(2);
      expect(server.stderr).toMatch(reason);
    }
    expect(fs.readdirSync(tmp)).toEqual(["plain.html"]);
  });
});

describe.skipIf(process.platform === "win32")("design-pick --share cloudflared", () => {
  // 실제 터널 대신 메트릭 엔드포인트만 흉내 낸다: /quicktunnel이 주소를, /ready가 연결 여부를 알린다.
  function fakeCloudflared(body) {
    const bin = path.join(tmp, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "cloudflared"), `#!${process.execPath}\n${body}`, { mode: 0o755 });
    return { PATH: bin, FAKE_LOG: path.join(tmp, "argv.json") };
  }

  it("waits until the tunnel is ready, then accepts the public host and origin", async () => {
    const env = fakeCloudflared(`
      const fs = require("node:fs"), http = require("node:http");
      const args = process.argv.slice(2);
      const value = (name) => args[args.indexOf(name) + 1];
      fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ args, config: fs.readFileSync(value("--config"), "utf8") }));
      let polls = 0;
      http.createServer((req, res) => {
        if (req.url === "/quicktunnel") return res.end(JSON.stringify({ hostname: "abc-def.trycloudflare.com" }));
        res.writeHead(++polls > 1 ? 200 : 503).end();
      }).listen(Number(value("--metrics").split(":")[1]), "127.0.0.1");
    `);
    const server = start({ args: ["--share", "cloudflared"], env });
    const { url, share, localUrl } = await server.ready;
    expect(share).toBe("cloudflared");
    expect(url).toMatch(/^https:\/\/abc-def\.trycloudflare\.com\/[0-9a-f]{32}\/$/);
    const { args, config } = JSON.parse(fs.readFileSync(env.FAKE_LOG, "utf8"));
    expect(config).toBe("");
    expect(args).toContain(new URL(localUrl).origin);

    const viaTunnel = { Host: "abc-def.trycloudflare.com" };
    expect((await request(localUrl, { headers: viaTunnel })).status).toBe(200);
    expect((await post(localUrl, submission, { ...viaTunnel, Origin: "https://abc-def.trycloudflare.com" })).status).toBe(200);
    expect(await server.exited).toBe(0);
  });

  it("exits promptly even when cloudflared ignores SIGTERM, because the exit is the submission signal", async () => {
    const env = fakeCloudflared(`
      process.on("SIGTERM", () => {});
      const args = process.argv.slice(2);
      require("node:http").createServer((req, res) => res.end(JSON.stringify({ hostname: "abc.trycloudflare.com" })))
        .listen(Number(args[args.indexOf("--metrics") + 1].split(":")[1]), "127.0.0.1");
    `);
    const server = start({ args: ["--share", "cloudflared"], env });
    const { localUrl } = await server.ready;
    const submittedAt = Date.now();
    expect((await post(localUrl, submission)).status).toBe(200);
    expect(await server.exited).toBe(0);
    expect(Date.now() - submittedAt).toBeLessThan(5000);
  });

  it("reports why the tunnel failed instead of handing out a dead link", async () => {
    const env = fakeCloudflared('console.error("429 Too Many Requests"); process.exit(1);');
    const server = start({ args: ["--share", "cloudflared"], env });
    expect(await server.exited).toBe(2);
    expect(server.stdout).not.toContain("READY");
    expect(server.stderr).toContain("429 Too Many Requests");
  });
});

describe("design-pick helpers", () => {
  it("picks the tailnet or LAN address and never a loopback one", () => {
    const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });
    const interfaces = {
      lo0: [v4("127.0.0.1", true)],
      utun3: [v4("10.8.0.2")],
      en0: [{ family: "IPv6", address: "fe80::1", internal: false }, v4("192.168.0.7")],
      utun5: [v4("100.101.102.103")],
    };
    expect(pickShareAddress("tailnet", interfaces)).toBe("100.101.102.103");
    expect(pickShareAddress("lan", interfaces)).toBe("192.168.0.7");
    expect(pickShareAddress("lan", { utun3: interfaces.utun3 })).toBe("10.8.0.2");
    expect(pickShareAddress("tailnet", { utun1: [v4("100.128.0.1"), v4("8.8.8.8")] })).toBeNull();
    // CGNAT 와이파이가 물리 어댑터에 100.64/10을 직접 준 경우: 묻지 않고 그 망에 열면 안 된다.
    expect(pickShareAddress("tailnet", { en0: [v4("100.72.3.4")] })).toBeNull();
    expect(pickShareAddress("tailnet", { en0: [v4("100.72.3.4")], tailscale0: [v4("100.101.1.1")] })).toBe("100.101.1.1");
    expect(pickShareAddress("lan", { en0: [v4("100.64.0.1"), v4("172.32.0.1")] })).toBeNull();
  });

  it("keeps only known fields and strips terminal control characters", () => {
    const esc = String.fromCharCode(27);
    const result = normalizeSubmission({ ...submission, extra: 1, overall: `${esc}[31m빨강\r\n둘째\t줄 👍`, items: [{ label: "x", choice: "", note: "n", extra: 1 }] });
    expect(result).toEqual({ ...submission, overall: "[31m빨강\n둘째\t줄 👍", items: [{ label: "x", choice: "", note: "n" }] });
  });

  it("rejects over-long text instead of truncating it silently", () => {
    expect(() => normalizeSubmission({ ...submission, overall: "가".repeat(20_001) })).toThrow(/20000자/);
  });

  it("injects the submit marker into <head> only, not <header>", () => {
    expect(injectSubmitMeta('<html><head lang="ko"><title>$&</title></head><header></header>')).toBe(
      '<html><head lang="ko">\n<meta name="lph-submit" content="submit" /><title>$&</title></head><header></header>',
    );
  });
});

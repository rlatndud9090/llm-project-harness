import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { injectSubmitMeta, normalizeSubmission, pickLanAddress } from "./design-pick.mjs";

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
      [{ args: ["--share", "cloudflared"] }, /local\|lan/],
      [{ args: ["--timeout-min", "nope"] }, /--timeout-min/],
      [{ args: ["--bogus"] }, /bogus/],
      [{ args: [], env: { LPH_DESIGN_SHARE: "typo" } }, /--share/],
    ];
    for (const [options, reason] of cases) {
      const server = start(options);
      expect(await server.exited).toBe(2);
      expect(server.stderr).toMatch(reason);
    }
    expect(fs.readdirSync(tmp)).toEqual(["plain.html"]);
  });
});

describe("design-pick helpers", () => {
  it("picks the LAN address of a physical adapter and never a VPN, bridge, public, or loopback one", () => {
    const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });
    const others = { lo0: [v4("127.0.0.1", true)], utun3: [v4("10.8.0.2")], bridge100: [v4("192.168.64.1")], docker0: [v4("172.17.0.1")] };
    expect(pickLanAddress({ ...others, en0: [{ family: "IPv6", address: "fe80::1", internal: false }, v4("192.168.0.7")] })).toBe("192.168.0.7");
    expect(pickLanAddress(others)).toBeNull();
    expect(pickLanAddress({ en0: [v4("172.32.0.1"), v4("8.8.8.8")] })).toBeNull();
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

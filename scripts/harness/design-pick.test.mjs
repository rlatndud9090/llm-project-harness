import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assemblePage,
  inlineStylesheets,
  inspectContent,
  normalizeSubmission,
  pickLanAddress,
  portTaken,
  reusableSession,
  sessionDirFor,
} from "./design-pick.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = path.join(repoRoot, "scripts", "harness", "design-pick.mjs");

const OPTIONS = `<lph-design kind="options" title="목록 화면">
<p>맥락 한 줄 {{content}}</p>
<section data-label="대안 A — 카드"><div class="box">카드</div></section>
<section data-label="대안 B — 2단"><div class="row"><div class="box">목록</div><div class="box">상세</div></div></section>
</lph-design>
`;
const DETAIL = `<lph-design kind="detail" title="목록">
<link rel="stylesheet" href="tokens.css">
<section data-label="목록 — 데스크톱" data-frame="1280"><div class="page">23건</div></section>
<section data-label="빈 상태 — 모바일" data-frame="390" data-frame-height="700">
  <template data-variant="A"><div class="empty">없음</div></template>
  <template data-variant="B"><div class="card">없음</div></template>
</section>
</lph-design>
`;

let tmp;
let running;
let content;

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "design-pick-test-")));
  running = [];
  content = write("content.html", OPTIONS);
});
afterEach(async () => {
  for (const server of running) {
    server.child.kill("SIGKILL");
    await server.exited;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

function write(name, text) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, text);
  return file;
}

// 기본은 --share local: 테스트 머신의 네트워크 구성에 결과가 흔들리지 않게 한다. TMPDIR을 tmp로 돌려 세션 상태를 격리한다.
function start({ args = ["--share", "local"], env = {}, file = content } = {}) {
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
  request(`${url}submit`, {
    method: "POST",
    headers: { ...JSON_HEADERS, ...headers },
    body: typeof body === "string" ? body : JSON.stringify({ round: 1, ...body }),
  });

function printedResult(server) {
  return JSON.parse(server.stdout.match(/^\[design-pick\] RESULT\n([\s\S]*)\n\[design-pick\] END$/m)[1]);
}
// 내용은 셸 문서에 마크업이 아니라 JSON 문자열로 들어간다.
function embedded(html) {
  const block = html.match(/<script type="application\/json" id="lph-content">([\s\S]*?)<\/script>/);
  expect(block, "content block").not.toBeNull();
  expect(block[1]).not.toContain("<");
  return JSON.parse(block[1]);
}
const sessionFile = (file = content) => path.join(sessionDirFor(file, tmp), "session.json");
const readState = (file = content) => JSON.parse(fs.readFileSync(sessionFile(file), "utf8"));

describe("design-pick server", () => {
  it("serves the assembled page, prints the submission with its round, saves it, and clears the session on confirm", async () => {
    const server = start();
    const ready = await server.ready;
    expect(ready).toMatchObject({ share: "local", round: 1, reused: false });
    expect(ready.url).toBe(ready.localUrl);
    const state = readState();
    expect(state).toMatchObject({ port: Number(new URL(ready.url).port), share: "local", round: 1 });
    expect(ready.url).toContain(state.token);
    if (process.platform !== "win32") {
      expect(fs.statSync(sessionFile()).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.dirname(sessionFile())).mode & 0o777).toBe(0o700);
    }

    const page = await request(ready.url);
    expect(page.status).toBe(200);
    expect(page.text).toContain('<meta name="lph-submit" content="submit" />');
    expect(page.text).toContain('<meta name="lph-round" content="1" />');
    expect(page.text).toContain("디자인 골격 비교 — 목록 화면");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    // GET은 제출을 소모하지 않는다(링크 미리보기 봇).
    expect((await request(ready.url)).status).toBe(200);
    expect(fs.existsSync(ready.resultPath)).toBe(false);

    expect((await post(ready.url, submission)).status).toBe(200);
    expect(await server.exited).toBe(0);
    expect(printedResult(server)).toEqual({ ...submission, round: 1 });
    expect(JSON.parse(fs.readFileSync(ready.resultPath, "utf8"))).toEqual({ ...submission, round: 1 });
    // confirm이면 다음 실행이 같은 주소를 이어 쓰지 않는다. 결과 파일은 알림 유실 대비로 남는다.
    expect(fs.existsSync(sessionFile())).toBe(false);
  });

  it("re-reads the content file on every request so a fix shows up on refresh", async () => {
    const { url } = await start().ready;
    fs.writeFileSync(content, OPTIONS.replace("목록 화면", "고친 제목"));
    expect((await request(url)).text).toContain("고친 제목");
    fs.writeFileSync(content, "<p>망가진 내용</p>");
    const broken = await request(url);
    expect(broken.status).toBe(500);
    expect(broken.text).toMatch(/lph-design/);
  });

  it("reuses the port and token on the next round after revise, and the waiting tab sees the round go up", async () => {
    const first = start();
    const r1 = await first.ready;
    expect(JSON.parse((await request(`${r1.url}status`)).text)).toEqual({ round: 1 });
    expect((await post(r1.url, { ...submission, verdict: "revise" })).status).toBe(200);
    expect(await first.exited).toBe(0);
    expect(printedResult(first)).toMatchObject({ verdict: "revise", round: 1 });
    expect(readState().round).toBe(1);

    const second = start();
    const r2 = await second.ready;
    expect(r2).toMatchObject({ url: r1.url, localUrl: r1.localUrl, round: 2, reused: true });
    const status = await request(`${r2.url}status`);
    expect(status.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(status.text)).toEqual({ round: 2 });
    expect((await request(r2.url)).text).toContain('<meta name="lph-round" content="2" />');
    // 다른 탭에 남은 지난 라운드 화면의 제출은 받지 않고, 이번 라운드 제출은 소모하지 않는다.
    const stale = await post(r2.url, submission);
    expect(stale.status).toBe(409);
    expect(JSON.parse(stale.text)).toMatchObject({ ok: false, reason: "round" });
    expect((await post(r2.url, { ...submission, round: 2 })).status).toBe(200);
    expect(await second.exited).toBe(0);
    expect(printedResult(second).round).toBe(2);
    expect(fs.existsSync(sessionFile())).toBe(false);

    const third = start();
    expect(await third.ready).toMatchObject({ round: 1, reused: false });
  });

  it("keeps the session on a signal so a restart reuses the address", async () => {
    const first = start();
    const r1 = await first.ready;
    first.child.kill("SIGTERM");
    expect(await first.exited).toBe(143);
    expect(readState().round).toBe(1);
    expect(await start().ready).toMatchObject({ url: r1.url, round: 2, reused: true });
  });

  it("starts fresh with a new port and token when the old port is taken", async () => {
    const first = start();
    const r1 = await first.ready;
    await post(r1.url, { ...submission, verdict: "revise" });
    await first.exited;
    const squatter = http.createServer((req, res) => res.end("other app"));
    await new Promise((resolve) => squatter.listen(Number(new URL(r1.url).port), "127.0.0.1", resolve));
    try {
      const r2 = await start().ready;
      expect(r2).toMatchObject({ round: 1, reused: false });
      expect(new URL(r2.url).port).not.toBe(new URL(r1.url).port);
      const oldToken = new URL(r1.url).pathname.split("/")[1];
      expect(readState().token).not.toBe(oldToken);
      expect(r2.url).not.toContain(oldToken);
    } finally {
      squatter.close();
    }
  });

  it("starts fresh when another program holds the old port on the wildcard address", async () => {
    const first = start();
    const r1 = await first.ready;
    await post(r1.url, { ...submission, verdict: "revise" });
    await first.exited;
    const port = Number(new URL(r1.url).port);
    // 호스트 없이 listen하면 '::'(듀얼 스택)에 묶인다. macOS에서는 이 위에 127.0.0.1 bind가 EADDRINUSE 없이 성공한다.
    const squatter = http.createServer((req, res) => res.end("other app"));
    await new Promise((resolve) => squatter.listen(port, resolve));
    try {
      expect(await portTaken(["127.0.0.1"], port)).toBe(true);
      const r2 = await start().ready;
      expect(r2).toMatchObject({ round: 1, reused: false });
      expect(new URL(r2.url).port).not.toBe(String(port));
      expect((await request(`http://127.0.0.1:${port}/`)).text).toBe("other app");
    } finally {
      squatter.close();
    }
  });

  it("ignores a stale or malformed session and overwrites it", async () => {
    const dir = sessionDirFor(content, tmp);
    fs.mkdirSync(dir, { mode: 0o700 });
    const old = { port: 45_678, token: "a".repeat(32), share: "local", address: null, round: 4, updatedAt: Date.now() - 9 * 3_600_000 };
    fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify(old), { mode: 0o600 });
    const r1 = await start().ready;
    expect(r1).toMatchObject({ round: 1, reused: false });
    expect(r1.url).not.toContain(old.token);
    expect(readState().token).not.toBe(old.token);

    running[0].child.kill("SIGTERM");
    await running[0].exited;
    fs.writeFileSync(path.join(dir, "session.json"), "{ not json");
    expect(await start().ready).toMatchObject({ round: 1, reused: false });
  });

  it("rejects a wrong token, a foreign Host, and cross-origin submissions without consuming the page", async () => {
    const server = start();
    const { url } = await server.ready;
    const { origin, port } = new URL(url);
    expect((await request(`${origin}/`)).status).toBe(404);
    expect((await request(`${origin}/${"0".repeat(32)}/`)).status).toBe(404);
    expect((await request(`${origin}/${"0".repeat(32)}/status`)).status).toBe(404);
    expect((await post(`${origin}/${"0".repeat(32)}/`, submission)).status).toBe(404);
    expect((await request(url, { headers: { Host: `evil.test:${port}` } })).status).toBe(403);
    expect((await request(`${url}status`, { headers: { Host: `evil.test:${port}` } })).status).toBe(403);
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
    for (const body of [
      "",
      "{",
      "null",
      "[]",
      JSON.stringify({ ...submission, round: 1, verdict: "approve" }),
      JSON.stringify({ ...submission, round: 1, overall: 0 }),
      JSON.stringify({ ...submission, round: 1, items: {} }),
      JSON.stringify(submission),
      JSON.stringify({ ...submission, round: "1" }),
    ]) {
      expect((await post(url, body)).status, body).toBe(400);
    }
    expect((await post(url, "x".repeat(300 * 1024))).status).toBe(413);
    expect((await post(url, submission)).status).toBe(200);
    expect(await server.exited).toBe(0);
  });

  it("accepts only the first submission", async () => {
    const server = start();
    const { url } = await server.ready;
    const responses = await Promise.all([post(url, submission), post(url, { ...submission, base: "다른 안" })]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(JSON.parse(responses.find((r) => r.status === 409).text).reason).toBe("submitted");
    expect(await server.exited).toBe(0);
    expect(server.stdout.match(/RESULT/g)).toHaveLength(1);
  });

  it("exits 3 on timeout leaving no temp files, and 143 on SIGTERM leaving only the session state", async () => {
    const timedOut = start({ args: ["--share", "local", "--timeout-min", "0.005"] });
    expect(await timedOut.exited).toBe(3);
    expect(timedOut.stdout).toContain("TIMEOUT");
    expect(fs.readdirSync(tmp)).toEqual(["content.html"]);
    const stopped = start();
    await stopped.ready;
    stopped.child.kill("SIGTERM");
    expect(await stopped.exited).toBe(143);
    expect(fs.readdirSync(path.dirname(sessionFile()))).toEqual(["session.json"]);
  });

  it("--bundle writes the assembled page without the submit marker and starts no server", async () => {
    const out = path.join(tmp, "bundle.html");
    const server = start({ args: ["--bundle", out] });
    expect(await server.exited).toBe(0);
    expect(JSON.parse(server.stdout.match(/BUNDLE (.*)/)[1])).toEqual({ path: out });
    const html = fs.readFileSync(out, "utf8");
    expect(html).toContain("디자인 골격 비교 — 목록 화면");
    expect(html).not.toContain("<meta name=\"lph-submit\"");
    expect(html).not.toContain("<meta name=\"lph-round\"");
    expect(fs.existsSync(path.dirname(sessionFile()))).toBe(false);
  });

  it("fails fast with exit 2 and a Korean reason", async () => {
    const legacy = write("legacy.html", '<!DOCTYPE html><html><head><meta name="lph-submit" content="submit"></head><body></body></html>');
    const plain = write("plain.html", "<p>그냥 조각</p>");
    const one = write("one.html", '<lph-design kind="options" title="t"><section data-label="A">a</section></lph-design>');
    const cases = [
      [{ file: path.join(tmp, "missing.html") }, /읽지 못했습니다/],
      [{ file: legacy }, /옛 형식.*내용 파일 형식으로 다시 쓰세요/],
      [{ file: plain }, /<lph-design kind/],
      [{ file: one }, /2개 이상/],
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
    expect(fs.readdirSync(tmp).sort()).toEqual(["content.html", "legacy.html", "one.html", "plain.html"]);
  });
});

describe("design-pick content files", () => {
  it("assembles an options page from the shell and the content", () => {
    const html = assemblePage(OPTIONS, { baseDir: tmp, submit: { round: 3 } });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<meta name="lph-round" content="3" />');
    expect(html).toContain("<title>디자인 골격 비교 · 목록 화면</title>");
    expect(html).toContain('<body class="lph-options">');
    expect(embedded(html)).toBe(OPTIONS);
    expect(html).toContain('id="lph-grid"');
    // 내용 안의 {{…}}는 셸 자리로 치환되지 않는다.
    expect(embedded(html)).toContain("맥락 한 줄 {{content}}");
    expect(html).not.toMatch(/\{\{(kind|doc-title|css|js|body|overall|meta|title)\}\}/);
    expect(html).toContain("function makeCard");
    expect(html).not.toContain("lph-screens");
  });

  it("assembles a detail page and inlines a linked project stylesheet", () => {
    fs.writeFileSync(path.join(tmp, "tokens.css"), ":root{--brand:#123456}\n.x::after{content:'</style>'}");
    const html = assemblePage(DETAIL, { baseDir: tmp });
    expect(html).toContain('<body class="lph-detail">');
    const inner = embedded(html);
    expect(inner).toContain('<style data-src="tokens.css">\n:root{--brand:#123456}');
    expect(inner).not.toContain("<link");
    expect(inner).not.toContain("'</style>'");
    expect(html).toContain('id="lph-screens"');
    expect(html).toContain("setAttribute('sandbox', 'allow-scripts')");
    expect(html).not.toContain("<meta name=\"lph-submit\"");
  });

  it("rejects contents the shell cannot render, with a reason", () => {
    const bad = [
      ['<!DOCTYPE html><html lang="ko"><head></head><body></body></html>', /옛 형식/],
      ['<lph-design kind="poster" title="t"></lph-design>', /options\|detail/],
      ['<lph-design kind="options"><section data-label="A"></section><section data-label="B"></section>', /title/],
      ['<lph-design kind="options" title="t"><section data-label="A"></section><section data-label="A"></section>', /겹칩니다: A/],
      ['<lph-design kind="options" title="t"><section data-label="A"></section><section data-label=" "></section>', /비어 있는/],
      ['<lph-design kind="detail" title="t"><style></style><section data-label="A"></section>', /data-frame/],
      ['<lph-design kind="detail" title="t"><section data-label="A" data-frame="390"></section>', /프로젝트 스타일/],
      ['<lph-design kind="options" title="t"><section data-label="A"><script src="x.js"></script></section><section data-label="B"></section>', /외부/],
      ['<lph-design kind="options" title="t"><section data-label="A"><img src="https://x/y.png"></section><section data-label="B"></section>', /외부/],
      // 셸은 표지의 직계 자식 section만 그린다. 감싸거나 표지 밖에 두면 빈 페이지가 뜨므로 시작에서 막는다.
      ['<lph-design kind="options" title="t"><div class="grid"><section data-label="A"></section><section data-label="B"></section></div></lph-design>', /직계 자식/],
      ['<lph-design kind="options" title="t"></lph-design>\n<section data-label="A"></section><section data-label="B"></section>', /밖에 내용/],
      ['<lph-design kind="detail" title="t"><style></style><main><section data-label="A" data-frame="390"></section></main></lph-design>', /직계 자식/],
      ['<lph-design kind="options" title="t"><section data-label="A"><section data-label="A2"></section></section><section data-label="B"></section></lph-design>', /직계 자식/],
      ['<p>먼저 쓴 문단</p><lph-design kind="options" title="t"><section data-label="A"></section><section data-label="B"></section></lph-design>', /밖에 내용/],
      ['<lph-design kind="options" title="t"><section data-label="A"></section><section data-label="B"></section></lph-design><p>꼬리</p>', /밖에 내용/],
      // 파서를 삼키는 구성: 닫히지 않으면 뒤의 section이 전부 글자가 된다.
      ['<lph-design kind="options" title="t"><section data-label="A"><textarea placeholder="문의" /></section><section data-label="B"></section></lph-design>', /<textarea>이 닫히지 않았습니다.*스스로 닫는/],
      ['<lph-design kind="options" title="t"><section data-label="A"><textarea>x</section><section data-label="B"></section></lph-design>', /<textarea>이 닫히지/],
      ['<lph-design kind="options" title="t"><!-- 대안 A --<section data-label="A"></section><section data-label="B"></section></lph-design>', /닫히지 않은 주석/],
      ['<lph-design kind="options" title="t"><section data-label="A"><title>x</section><section data-label="B"></section></lph-design>', /<title>이 닫히지/],
      ['<lph-design kind="options" title="t"><style>.a{}<section data-label="A"></section><section data-label="B"></section></lph-design>', /<style>이 닫히지/],
      ['<lph-design kind="options" title="t"><section data-label="A"><div class="x"</section><section data-label="B"></section></lph-design>', /끝나지 않았습니다/],
      // 셸 문서에서 도는 스크립트는 셸 것뿐이다. 목업 스크립트는 격리된 프레임에서만 돈다.
      ['<lph-design kind="options" title="t"><script>document.title="x"</script><section data-label="A"></section><section data-label="B"></section></lph-design>', /<script>는 section 안/],
      ['<lph-design kind="detail" title="t"><style></style><p><script>x()</script></p><section data-label="A" data-frame="390"></section></lph-design>', /<script>는 section 안/],
      ['<lph-design kind="detail" title="t"><style>.hero{background:url(img/hero.png)}</style><section data-label="A" data-frame="390"></section></lph-design>', /url\(img\/hero\.png\)/],
    ];
    for (const [text, reason] of bad) expect(() => inspectContent(text), text).toThrow(reason);
    expect(inspectContent(DETAIL)).toEqual({ kind: "detail", title: "목록", labels: ["목록 — 데스크톱", "빈 상태 — 모바일"] });
  });

  it("accepts what the browser parses the same way the shell reads it", () => {
    const ok = [
      // 닫지 않은 <p>는 다음 section이 암묵적으로 닫는다. 주석·SVG 자기 닫기·이상한 속성 이름도 브라우저와 같게 읽는다.
      '<!-- 시안 --><lph-design kind="options" title="t"><p>맥락<section data-label="A"><svg viewBox="0 0 1 1"><path d="M0 0"/></svg>' +
        '<button @click="x" x-on:y="z">b</button><textarea>완결</textarea></section><section data-label="B"><script>window.x=1</script></section></lph-design>\n',
      // 내용 속 </template>·</script> 글자도 셸을 깨지 못한다(내용은 JSON으로 들어간다).
      '<lph-design kind="options" title="t"><section data-label="A">이 태그로 끝남 </template> </script></section><section data-label="B">b</section>',
      '<lph-design kind="detail" title="t"><style>@font-face{font-family:x;src:url(fonts/x.woff2)}.i{background:url("data:image/png;base64,AA")}</style><section data-label="A" data-frame="390"></section></lph-design>',
    ];
    for (const text of ok) {
      expect(() => inspectContent(text), text).not.toThrow();
      const html = assemblePage(text, { baseDir: tmp, submit: { round: 1 } });
      expect(embedded(html)).toBe(text);
      // 셸의 스크립트는 하나이고 내용 블록 뒤에 온전히 남는다.
      expect(html.match(/<script>[\s\S]*?<\/script>/g)).toHaveLength(1);
      expect(html).toMatch(/lphWireSubmit\(function[\s\S]*<\/script>\n<\/body>/);
    }
  });

  it("only inlines local .css files", () => {
    expect(() => inlineStylesheets('<link rel="stylesheet" href="https://cdn/x.css">', tmp)).toThrow(/외부 CSS/);
    expect(() => inlineStylesheets('<link rel="icon" href="a.png">', tmp)).toThrow(/rel="stylesheet"/);
    expect(() => inlineStylesheets('<link rel="stylesheet" href="a.scss">', tmp)).toThrow(/\.css/);
    expect(() => inlineStylesheets('<link rel="stylesheet" href="nope.css">', tmp)).toThrow(/읽지 못했습니다/);
  });

  it("refuses linked CSS whose imports or relative urls the mockup frame cannot resolve", () => {
    fs.writeFileSync(path.join(tmp, "entry.css"), '@import "./vars.css";\n.card{color:var(--fg)}');
    fs.writeFileSync(path.join(tmp, "bg.css"), ".hero{background:url(../img/hero.png)}");
    fs.writeFileSync(path.join(tmp, "font.css"), "@font-face{font-family:x;src:url(./x.woff2)}\n.a{background:url(data:image/png;base64,AA)}");
    expect(() => inlineStylesheets('<link rel="stylesheet" href="entry.css">', tmp)).toThrow(/링크한 CSS\(entry\.css\)의 @import/);
    expect(() => inlineStylesheets('<link rel="stylesheet" href="bg.css">', tmp)).toThrow(/url\(\.\.\/img\/hero\.png\)/);
    expect(inlineStylesheets('<link rel="stylesheet" href="font.css">', tmp)).toContain("@font-face");
  });

  it("requires a relative stylesheet path for content files committed under docs/raw", () => {
    const raw = path.join(tmp, "repo", "docs", "raw", "feature", "x");
    fs.mkdirSync(raw, { recursive: true });
    const css = path.join(tmp, "repo", "tokens.css");
    fs.writeFileSync(css, ":root{--a:1}");
    expect(() => inlineStylesheets(`<link rel="stylesheet" href="${css}">`, raw)).toThrow(/상대경로/);
    expect(inlineStylesheets('<link rel="stylesheet" href="../../../../tokens.css">', raw)).toContain("--a:1");
    // 작업 단위 밖(OS 임시 폴더)의 내용 파일은 절대경로로 가리켜도 된다.
    expect(inlineStylesheets(`<link rel="stylesheet" href="${css}">`, tmp)).toContain("--a:1");
  });
});

describe("design-pick helpers", () => {
  it("reuses a session only for the same reach, address, and within the timeout", () => {
    const state = { port: 4000, token: "a".repeat(32), share: "local", address: null, round: 1, updatedAt: 1_000 };
    const opts = { share: "local", now: 2_000, maxAgeMs: 5_000 };
    expect(reusableSession(state, opts)).toBe(true);
    expect(reusableSession(null, opts)).toBe(false);
    expect(reusableSession(state, { ...opts, share: "lan" })).toBe(false);
    expect(reusableSession({ ...state, share: "lan", address: "192.168.0.7" }, { ...opts, share: "lan", address: "192.168.0.9" })).toBe(false);
    expect(reusableSession(state, { ...opts, now: 7_001 })).toBe(false);
  });

  it("keys the session folder by the content file path", () => {
    expect(sessionDirFor("/a/b.html", "/t")).toMatch(/^\/t\/lph-design-pick-[0-9a-f]{16}$/);
    expect(sessionDirFor("/a/b.html", "/t")).not.toBe(sessionDirFor("/a/c.html", "/t"));
  });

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
});

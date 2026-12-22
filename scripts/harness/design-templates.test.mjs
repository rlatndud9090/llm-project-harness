import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assemblePage, KINDS, loadShell } from "./design-pick.mjs";

// design-pick 셸(harness/templates/design/shell/)의 구조 계약. 에이전트는 셸을 읽지도 복사하지도 않고
// 내용 파일만 쓴다. 그래서 고정부(CSS·제출 패널·모든 JS)는 여기 한 벌만 있어야 하고, 조립 결과는 자기완결이어야
// 한다. 브라우저가 필요한 동작은 여기서 검사하지 않는다. 서버·조립 계약은 design-pick.test.mjs가 본다.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shellDir = path.join(repoRoot, "harness", "templates", "design", "shell");
const read = (name) => fs.readFileSync(path.join(shellDir, name), "utf8");
const SHELL_FILES = ["page.html", "common.css", "common.js", ...KINDS.flatMap((k) => [`${k}.html`, `${k}.css`, `${k}.js`])];
const SUBMIT_IDS = ["lph-confirm", "lph-revise", "lph-status", "lph-hint", "lph-overall", "lph-fallback", "lph-summary", "lph-copy", "lph-reload", "lph-overlay", "lph-overlay-late"];

const SAMPLES = {
  options: '<lph-design kind="options" title="t"><section data-label="A"><div class="box">a</div></section><section data-label="B">b</section></lph-design>',
  detail: '<lph-design kind="detail" title="t"><style>.a{}</style><section data-label="A" data-frame="390">a</section></lph-design>',
};

describe("design-pick shell", () => {
  it("is exactly the expected set of files, without the old copy-and-fill templates", () => {
    expect(fs.readdirSync(shellDir).sort()).toEqual([...SHELL_FILES].sort());
    for (const old of ["design-options.html", "design-detail.html"]) {
      expect(fs.existsSync(path.join(repoRoot, "harness", "templates", "design", old))).toBe(false);
    }
  });

  it("is self-contained and free of raw control bytes", () => {
    for (const name of SHELL_FILES) {
      const text = read(name);
      expect(text, name).not.toMatch(/<link\b/i);
      expect(text, name).not.toMatch(/<script\b[^>]*\bsrc=/i);
      expect(text, name).not.toMatch(/@import\b/i);
      expect(text, name).not.toMatch(/url\(\s*['"]?(https?:)?\/\//i);
      expect(text, name).not.toMatch(/\b(?:src|href)=["']https?:/i);
      const bytes = fs.readFileSync(path.join(shellDir, name));
      expect(bytes.some((b) => b < 0x09 || (b > 0x0d && b < 0x20)), name).toBe(false);
    }
  });

  it("keeps one submit panel and one submit script for both stages", () => {
    const page = read("page.html");
    // 전체 의견 칸만 단계별 문구가 달라 단계 셸이 갖고, 나머지 패널은 page.html 한 곳에만 있다.
    for (const id of SUBMIT_IDS.filter((i) => i !== "lph-overall")) {
      expect(page, id).toContain(`id="${id}"`);
      for (const k of KINDS) expect(read(`${k}.html`), `${k} ${id}`).not.toContain(`id="${id}"`);
    }
    expect(page).toContain("{{overall}}");
    expect(read("common.js")).toContain("var lphWireSubmit");
    for (const k of KINDS) {
      // 제출·초안·폴백·라이브 리로드는 common.js에만 있다. 단계 스크립트가 복붙으로 갖지 않는다.
      expect(read(`${k}.js`)).toContain("lphWireSubmit(");
      expect(read(`${k}.js`)).not.toMatch(/sessionStorage|fetch\(|location\.reload|window\.close/);
      expect(read(`${k}.html`)).toContain("{{title}}");
      expect(read(`${k}.html`)).toContain('id="lph-overall"');
    }
  });

  it("polls the status endpoint after revise and closes the tab after confirm, with a fallback message", () => {
    const js = read("common.js");
    expect(js).toContain("fetch('status'");
    expect(js).toContain("location.reload()");
    expect(js).toContain("window.close()");
    expect(js).toMatch(/POLL_FAST_MS = 1500, POLL_SLOW_MS = 5000, SLOW_AFTER_MS = 120000, LATE_AFTER_MS = 600000, CLOSE_GRACE_MS = 300/);
    expect(js).toContain("이 탭은 닫아도 됩니다");
    expect(read("page.html")).toContain("다시 작업 중…");
    expect(read("page.html")).toContain("새 주소로 열렸을 수 있어요");
  });

  it("reads the content apart from the shell document and never runs or styles it there", () => {
    const page = read("page.html");
    // 내용은 마크업이 아니라 JSON 데이터 블록으로 들어간다. 셸 스크립트는 그 뒤에 하나만 있다.
    expect(page).toContain('<script type="application/json" id="lph-content">{{content}}</script>');
    expect(page).not.toContain('<template id="lph-content">');
    const common = read("common.js");
    expect(common).toContain("function lphReadContent");
    expect(common).toContain("JSON.parse(document.getElementById('lph-content').textContent)");
    // 맥락 문단은 서식 태그 허용 목록으로만 옮긴다(속성·스크립트·폼·스타일 없이).
    expect(common).toMatch(/var LPH_KEEP = \/\^\(p\|b\|strong/);
    for (const k of KINDS) {
      const js = read(`${k}.js`);
      expect(js).toContain("lphReadContent()");
      // 내용 노드를 셸 문서로 그대로 들여오지 않는다(스크립트가 셸에서 돌고 스타일이 셸을 다시 칠한다).
      expect(js, k).not.toMatch(/importNode|document\.head\.appendChild/);
      // 목업은 제출 페이지와 격리된다. allow-same-origin을 더하면 목업이 스스로 샌드박스를 벗을 수 있다.
      expect(js, k).toContain("setAttribute('sandbox', 'allow-scripts')");
      expect(js, k).not.toContain("allow-same-origin");
      expect(js, k).toContain("lphFrameDoc(");
      // 화면을 하나도 못 만들면 셸이 알리고 "이대로 진행"을 막을 수 있게 개수를 넘긴다.
      expect(js, k).toMatch(/\}, (cards|screens)\.length\);\n\}\)\(\);/);
    }
  });

  it("detail renders mockups in fixed-size frames only", () => {
    const js = read("detail.js");
    // 프레임 높이를 내용(scrollHeight)에 맞춰 늘리면 프로젝트 CSS의 100vh 규칙과 맞물려 무한히 커진다.
    expect(js).toContain("data-frame-height");
    expect(js).not.toMatch(/scrollHeight|ResizeObserver|postMessage/);
    expect(read("detail.html")).toContain('id="lph-fit"');
  });

  it("assembles pages whose single script parses and whose shell slots are all filled", () => {
    const shell = loadShell();
    for (const kind of KINDS) {
      const html = assemblePage(SAMPLES[kind], { baseDir: shellDir, submit: { round: 1 }, shell });
      const scripts = html.match(/<script>([\s\S]*?)<\/script>/g) ?? [];
      expect(scripts, kind).toHaveLength(1);
      expect(() => new Function(scripts[0].slice(8, -9))).not.toThrow();
      expect(html).not.toMatch(/\{\{[\w-]+\}\}/);
    }
  });

  it("protocol and role point at the shell and the content-file format instead of templates", () => {
    const protocol = fs.readFileSync(path.join(repoRoot, "harness", "protocols", "design-pick.md"), "utf8");
    const role = fs.readFileSync(path.join(repoRoot, "harness", "roles", "designer.md"), "utf8");
    for (const doc of [protocol, role]) {
      expect(doc).toContain("<lph-design");
      expect(doc).not.toMatch(/templates\/design\/design-(options|detail)\.html/);
    }
    expect(protocol).toContain("harness/templates/design/shell/");
    expect(protocol).toContain("--bundle");
    expect(protocol).toContain("reused");
    // 자체 확인: Playwright CLI는 file://을 기본으로 막으므로 플러그인 설정(파일 접근만 허용)으로 열고, 프레임만 찍는다.
    const cfg = path.join(repoRoot, "harness", "templates", "design", "playwright-cli.json");
    expect(JSON.parse(fs.readFileSync(cfg, "utf8"))).toEqual({ allowUnrestrictedFileAccess: true });
    expect(protocol).toContain('--config "${CLAUDE_PLUGIN_ROOT}/harness/templates/design/playwright-cli.json"');
    expect(protocol).toContain("#capture");
    expect(protocol).toContain('".lph-fit >> nth=<i>"');
    expect(read("detail.js")).toContain("location.hash === '#capture'");
  });
});

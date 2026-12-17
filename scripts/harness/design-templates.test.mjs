import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// adr-helper 디자인 결정 레인 템플릿(3.5a 골격 design-options, 3.5b 디자인 각 design-detail)의 구조 계약.
// 프로토콜·역할 문서가 "cp 후 채우기 구역만 Edit"을 지시하므로, 문서가 가리키는 채우기 구역과
// 요약→복사 루프, 자기완결(외부 참조 없음)이 템플릿에 실제로 있어야 한다.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const designDir = path.join(repoRoot, "harness", "templates", "design");
const read = (name) => fs.readFileSync(path.join(designDir, name), "utf8");

function expectSelfContained(html) {
  // 외부 CSS/JS/폰트/이미지 참조가 없어야 사용자가 로컬 파일을 그대로 연다.
  expect(html).not.toMatch(/<link\b/i);
  expect(html).not.toMatch(/<script\b[^>]*\bsrc=/i);
  expect(html).not.toMatch(/@import\b/i);
  expect(html).not.toMatch(/url\(\s*['"]?(https?:)?\/\//i);
  expect(html).not.toMatch(/\b(?:src|href)=["']https?:/i);
}

function expectNoRawControlBytes(name) {
  const bytes = fs.readFileSync(path.join(designDir, name));
  expect(bytes.some((b) => b < 0x09 || (b > 0x0d && b < 0x20))).toBe(false);
}

describe("design templates (adr-helper Phase 3.5)", () => {
  it("design-options.html is the skeleton-stage comparison with its fill zones and copy loop", () => {
    const html = read("design-options.html");
    expectSelfContained(html);
    expectNoRawControlBytes("design-options.html");
    expect(html).toContain("골격");
    expect(html).toContain("{제목}");
    expect((html.match(/<section class="option"/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('class="mockup"');
    expect(html).toContain('name="base"');
    for (const id of ['id="gen"', 'id="copy"', 'id="summary"', 'id="overall"']) expect(html).toContain(id);
  });

  it("design-detail.html carries the detail-stage fill zones, viewport frames, and copy loop", () => {
    const html = read("design-detail.html");
    expectSelfContained(html);
    expectNoRawControlBytes("design-detail.html");
    expect(html).toContain("{제목}");
    // 채우기 구역 ①: 프로젝트 디자인 재료(인라인 style)
    expect(html).toMatch(/<template id="lph-project-style">\s*<style>/);
    // 채우기 구역 ②: 화면 섹션 — 실제 뷰포트 폭 프레임과 목업 템플릿
    const screens = html.match(/<section class="lph-screen" id="[^"]+" data-label="[^"]+" data-frame="\d+">/g) ?? [];
    expect(screens.length).toBeGreaterThanOrEqual(1);
    expect(html).toContain('<template class="lph-mockup">');
    expect(html).toContain('class="lph-variant"');
    // 탭은 섹션에서 자동 생성되고, 요약→복사 루프가 있다.
    expect(html).toContain('id="lph-tabs"');
    for (const id of ['id="lph-gen"', 'id="lph-copy"', 'id="lph-summary"', 'id="lph-overall"']) expect(html).toContain(id);
    // 바깥 스크립트는 하나이고, srcdoc 목업에는 스크립트를 넣지 않는다.
    const scripts = html.match(/<script>[\s\S]*?<\/script>/g) ?? [];
    expect(scripts).toHaveLength(1);
    // 프레임은 뷰포트 크기(data-frame × data-frame-height)로 고정한다. 내용 높이(scrollHeight)에 맞춰
    // 늘리면 프로젝트 CSS의 100vh 규칙과 맞물려 높이가 무한히 커지므로, 그 경로가 없어야 한다.
    expect(html).toContain("data-frame-height");
    expect(scripts[0]).not.toMatch(/scrollHeight|ResizeObserver|postMessage/);
    // 좁은 창에서는 프레임을 통째로 축소하는 토글이 있다.
    expect(html).toContain('id="lph-fit"');
  });

  it("protocol and role point at both templates", () => {
    const protocol = fs.readFileSync(path.join(repoRoot, "harness", "protocols", "adr-helper.md"), "utf8");
    const role = fs.readFileSync(path.join(repoRoot, "harness", "roles", "designer.md"), "utf8");
    for (const doc of [protocol, role]) {
      expect(doc).toContain("harness/templates/design/design-options.html");
      expect(doc).toContain("harness/templates/design/design-detail.html");
    }
  });
});

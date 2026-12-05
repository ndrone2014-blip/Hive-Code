import { describe, expect, it } from "vitest";
import { lintHtml } from "@/features/workspace/diagnostics";

describe("lintHtml", () => {
  it("accepts a valid page", () => {
    const html = `<!DOCTYPE html><html><head><title>x</title></head><body><main><h1>Hi</h1><img src="a.png" alt="a"></main></body></html>`;
    expect(lintHtml(html)).toEqual([]);
  });

  it("flags a closing tag without an opening tag", () => {
    const d = lintHtml("<div>\n</span>\n</div>");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ line: 2, severity: "error" });
    expect(d[0].message).toContain("</span>");
  });

  it("warns about elements that are never closed", () => {
    const d = lintHtml("<section>\n  <div>\n</section>");
    expect(d.some((x) => x.message.includes("<div> is never closed") && x.line === 2)).toBe(true);
  });

  it("ignores tags inside scripts and comments", () => {
    expect(lintHtml(`<div><script>const s = "</span>";</script><!-- <b> --></div>`)).toEqual([]);
  });

  it("suggests alt text for images", () => {
    const d = lintHtml(`<img src="cat.png">`);
    expect(d[0]).toMatchObject({ severity: "info" });
  });
});

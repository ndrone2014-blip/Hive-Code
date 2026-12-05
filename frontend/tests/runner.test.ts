import { describe, expect, it } from "vitest";
import { BROWSER_RUNNABLE, buildPreview } from "@/features/workspace/runner";
import { commentInstruction } from "@/features/workspace/monacoSetup";

describe("buildPreview", () => {
  const files = {
    "index.html": `<html><head><link rel="stylesheet" href="style.css"></head><body><script src="./js/app.js"></script></body></html>`,
    "style.css": "body { color: red }",
    "js/app.js": `console.log("</script>")`,
  };

  it("inlines local CSS and JS files", () => {
    const out = buildPreview("index.html", files);
    expect(out).toContain("body { color: red }");
    expect(out).toContain('data-file="js/app.js"');
    expect(out).not.toContain('href="style.css"');
  });

  it("escapes closing script tags inside inlined code", () => {
    expect(buildPreview("index.html", files)).toContain("<\\/script>");
  });

  it("keeps remote assets untouched and adds the console bridge", () => {
    const out = buildPreview("a.html", { "a.html": `<head></head><script src="https://cdn.example.com/x.js"></script>` });
    expect(out).toContain('src="https://cdn.example.com/x.js"');
    expect(out).toContain("__hive");
  });
});

describe("BROWSER_RUNNABLE", () => {
  it("matches files the browser runner supports", () => {
    expect(BROWSER_RUNNABLE.test("main.py")).toBe(true);
    expect(BROWSER_RUNNABLE.test("index.ts")).toBe(true);
    expect(BROWSER_RUNNABLE.test("main.lua")).toBe(false);
  });
});

describe("commentInstruction", () => {
  it("reads instructions from comments in many languages", () => {
    expect(commentInstruction("# hive: print the total")).toBe("print the total");
    expect(commentInstruction("  // sort the list by age")).toBe("sort the list by age");
    expect(commentInstruction("-- spawn a part")).toBe("spawn a part");
    expect(commentInstruction("<!-- add a navbar -->")).toBe("add a navbar");
  });

  it("ignores code and tiny comments", () => {
    expect(commentInstruction("x = 1")).toBeNull();
    expect(commentInstruction("# a")).toBeNull();
  });
});

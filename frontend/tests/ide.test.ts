import { describe, expect, it } from "vitest";
import { fuzzy } from "@/features/workspace/CommandPalette";
import { readEditorPrefs } from "@/features/workspace/EditorSettings";

describe("command palette fuzzy match", () => {
  it("needs every character in order", () => {
    expect(fuzzy("spl", "Split editor right")).toBeGreaterThan(0);
    expect(fuzzy("xyz", "Split editor right")).toBe(0);
    expect(fuzzy("tis", "Split")).toBe(0);
  });
  it("ranks contiguous and word-start matches higher", () => {
    expect(fuzzy("run", "Run tests")).toBeGreaterThan(fuzzy("run", "Return values"));
    expect(fuzzy("main", "src/main.py")).toBeGreaterThan(fuzzy("main", "src/m_a_i_n.py"));
  });
});

describe("editor preferences", () => {
  it("uses safe defaults", () => {
    const p = readEditorPrefs({});
    expect(p).toMatchObject({ fontSize: 14, tabSize: 4, wordWrap: false, autoSave: true, formatOnSave: false, lineNumbers: "on" });
  });
  it("clamps and validates stored values", () => {
    const p = readEditorPrefs({ fontSize: 99, tabSize: 3, lineNumbers: "weird", wordWrap: true });
    expect(p.fontSize).toBe(28);
    expect(p.tabSize).toBe(4);
    expect(p.lineNumbers).toBe("on");
    expect(p.wordWrap).toBe(true);
  });
});

import type * as Monaco from "monaco-editor";
import { post } from "@/lib/api";
import type { Diagnostic } from "@/lib/types";

type MonacoNS = typeof Monaco;

// Languages checked by the backend (Python AST + pyflakes, JSON, bracket/structure checks).
export const SERVER_LINT = new Set(["python", "json", "lua", "java", "c", "cpp", "csharp", "go", "rust", "swift", "php", "kotlin", "ruby", "sql"]);

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr", "!doctype"]);

/** Small HTML checker: unclosed / mismatched tags and a few classic mistakes. */
export function lintHtml(code: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const stack: { tag: string; line: number; col: number }[] = [];
  const stripped = code.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => m.replace(/[^\n]/g, " "));
  const re = /<\/?([a-zA-Z][\w-]*|!doctype)\b[^>]*?(\/?)>/gi;
  let m: RegExpExecArray | null;
  const pos = (idx: number) => {
    const before = stripped.slice(0, idx);
    const line = before.split("\n").length;
    return { line, col: idx - before.lastIndexOf("\n") };
  };
  while ((m = re.exec(stripped))) {
    const tag = m[1].toLowerCase();
    const closing = m[0].startsWith("</");
    const selfClosing = m[2] === "/" || VOID.has(tag);
    const p = pos(m.index);
    if (closing) {
      if (VOID.has(tag)) continue;
      const idx = stack.map((s) => s.tag).lastIndexOf(tag);
      if (idx === -1) {
        out.push({ line: p.line, column: p.col, end_line: p.line, end_column: p.col + m[0].length, severity: "error", message: `Closing </${tag}> has no matching opening <${tag}>.`, hint: "Remove it or add the opening tag.", source: "hive" });
      } else {
        for (const s of stack.splice(idx).slice(1)) {
          if (["p", "li", "td", "tr", "th", "option"].includes(s.tag)) continue; // optional end tags
          out.push({ line: s.line, column: s.col, end_line: s.line, end_column: s.col + s.tag.length + 1, severity: "warning", message: `<${s.tag}> is never closed.`, hint: `Add </${s.tag}> where the element should end.`, source: "hive" });
        }
      }
    } else if (!selfClosing) {
      stack.push({ tag, line: p.line, col: p.col });
    }
  }
  for (const s of stack) {
    if (["p", "li", "td", "tr", "th", "option", "html", "head", "body"].includes(s.tag)) continue;
    out.push({ line: s.line, column: s.col, end_line: s.line, end_column: s.col + s.tag.length + 1, severity: "warning", message: `<${s.tag}> is never closed.`, hint: `Add </${s.tag}>.`, source: "hive" });
  }
  // Classic mistakes
  code.split("\n").forEach((l, i) => {
    const img = /<img\b(?![^>]*\balt=)[^>]*>/i.exec(l);
    if (img) out.push({ line: i + 1, column: img.index + 1, end_line: i + 1, end_column: img.index + img[0].length + 1, severity: "info", message: "Image has no alt text.", hint: "Add alt=\"…\" describing the image for screen readers.", source: "hive" });
  });
  return out.slice(0, 50);
}

export async function computeDiagnostics(language: string, code: string): Promise<Diagnostic[]> {
  if (language === "html") return lintHtml(code);
  if (!SERVER_LINT.has(language)) return [];
  const r = await post<{ diagnostics: Diagnostic[] }>("/lint", { language, code });
  return r.diagnostics;
}

export function toMarkers(monaco: MonacoNS, diags: Diagnostic[]): Monaco.editor.IMarkerData[] {
  const sev = { error: monaco.MarkerSeverity.Error, warning: monaco.MarkerSeverity.Warning, info: monaco.MarkerSeverity.Info };
  return diags.map((d) => ({
    startLineNumber: d.line,
    startColumn: Math.max(1, d.column),
    endLineNumber: d.end_line || d.line,
    endColumn: Math.max((d.end_column || d.column + 1), d.column + 1),
    severity: sev[d.severity] ?? monaco.MarkerSeverity.Warning,
    message: d.hint ? `${d.message}\nHint: ${d.hint}` : d.message,
    source: d.source === "hive-ai" ? "Hive Guard AI" : d.source === "hive" ? "Hive Guard" : d.source,
  }));
}

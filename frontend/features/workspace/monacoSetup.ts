import type * as Monaco from "monaco-editor";
import { emmetCSS, emmetHTML, emmetJSX } from "emmet-monaco-es";
import { post } from "@/lib/api";
import { SNIPPETS } from "./snippets";

type MonacoNS = typeof Monaco;

/** Callbacks the workspace plugs in (global commands can't close over React state). */
export const hiveHandlers: {
  quickFix?: (args: { uri: string; line: number; message: string }) => void;
  explain?: (args: { uri: string; line: number; message: string; hint?: string }) => void;
  autocompleteEnabled: () => boolean;
  snippetsEnabled: () => boolean;
  onCompletionError?: (msg: string) => void;
} = { autocompleteEnabled: () => true, snippetsEnabled: () => true };

let done = false;

export function setupMonaco(monaco: MonacoNS) {
  if (done) return;
  done = true;
  // Monaco measures glyphs once; measure again after the web font has loaded.
  if (typeof document !== "undefined" && document.fonts) document.fonts.ready.then(() => monaco.editor.remeasureFonts()).catch(() => undefined);

  // "Hive Ink": warm ink background, ivory text and Drone Hive honey for keywords and the cursor.
  monaco.editor.defineTheme("hive-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "", foreground: "e8e4d8" },
      { token: "comment", foreground: "6c695f", fontStyle: "italic" },
      { token: "keyword", foreground: "e9a83a" },
      { token: "keyword.control", foreground: "e9a83a" },
      { token: "storage", foreground: "e9a83a" },
      { token: "string", foreground: "a9c68a" },
      { token: "string.escape", foreground: "d6c38f" },
      { token: "number", foreground: "e48a62" },
      { token: "regexp", foreground: "d6a2c9" },
      { token: "type", foreground: "8fc1c4" },
      { token: "type.identifier", foreground: "8fc1c4" },
      { token: "function", foreground: "f2d48f" },
      { token: "identifier", foreground: "e8e4d8" },
      { token: "delimiter", foreground: "a29e92" },
      { token: "tag", foreground: "e9a83a" },
      { token: "attribute.name", foreground: "f2d48f" },
      { token: "attribute.value", foreground: "a9c68a" },
      { token: "variable", foreground: "e8e4d8" },
      { token: "constant", foreground: "e48a62" },
    ],
    colors: {
      "editor.background": "#0f0f0e",
      "editor.foreground": "#e8e4d8",
      "editorLineNumber.foreground": "#3d3b35",
      "editorLineNumber.activeForeground": "#b8b3a6",
      "editor.lineHighlightBackground": "#171715",
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": "#d38e0b38",
      "editor.inactiveSelectionBackground": "#d38e0b1f",
      "editor.selectionHighlightBackground": "#d38e0b1a",
      "editor.wordHighlightBackground": "#f2f0e912",
      "editor.findMatchBackground": "#d38e0b55",
      "editor.findMatchHighlightBackground": "#d38e0b26",
      "editorCursor.foreground": "#e9a83a",
      "editorBracketMatch.background": "#d38e0b22",
      "editorBracketMatch.border": "#d38e0b80",
      "editorIndentGuide.background1": "#1f1e1b",
      "editorIndentGuide.activeBackground1": "#3a3832",
      "editorWhitespace.foreground": "#2e2c28",
      "editorRuler.foreground": "#1f1e1b",
      "editorGutter.background": "#0f0f0e",
      "editorWidget.background": "#181816",
      "editorWidget.border": "#3a3832",
      "editorHoverWidget.background": "#181816",
      "editorHoverWidget.border": "#3a3832",
      "editorSuggestWidget.background": "#181816",
      "editorSuggestWidget.border": "#3a3832",
      "editorSuggestWidget.selectedBackground": "#2a2925",
      "editorSuggestWidget.highlightForeground": "#e9b44c",
      "editorSuggestWidget.focusHighlightForeground": "#e9b44c",
      "list.hoverBackground": "#22211e",
      "list.activeSelectionBackground": "#2a2925",
      "list.highlightForeground": "#e9b44c",
      "quickInput.background": "#181816",
      "input.background": "#0b0b0a",
      "input.border": "#3a3832",
      "focusBorder": "#d38e0b",
      "editorGhostText.foreground": "#77736a",
      "editorError.foreground": "#e5564c",
      "editorWarning.foreground": "#e0823d",
      "editorInfo.foreground": "#c9c4b6",
      "editorOverviewRuler.border": "#00000000",
      "scrollbarSlider.background": "#f2f0e914",
      "scrollbarSlider.hoverBackground": "#f2f0e924",
      "scrollbarSlider.activeBackground": "#d38e0b55",
      "minimap.background": "#0f0f0e",
      "minimapSlider.background": "#f2f0e90f",
      "diffEditor.insertedTextBackground": "#5bb38124",
      "diffEditor.removedTextBackground": "#e5564c24",
      "diffEditor.insertedLineBackground": "#5bb38114",
      "diffEditor.removedLineBackground": "#e5564c14",
      "peekView.border": "#d38e0b",
      "stickyScroll.background": "#121211",
      "editorStickyScrollHover.background": "#1e1d1a",
    },
  });

  // --- Stronger JS/TS diagnostics: undefined names, wrong calls, etc.
  // Monaco 0.55+ moved this to a top-level `typescript` namespace; older builds keep it under languages.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyMonaco = monaco as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ts: any = anyMonaco.typescript?.javascriptDefaults ? anyMonaco.typescript : anyMonaco.languages?.typescript;
  if (ts?.javascriptDefaults) {
    const compilerOptions = {
      target: ts.ScriptTarget.ES2020,
      allowJs: true,
      checkJs: true,
      allowNonTsExtensions: true,
      jsx: ts.JsxEmit.React,
      lib: ["es2020", "dom"],
      moduleResolution: ts.ModuleResolutionKind.NodeJs,
      module: ts.ModuleKind.ESNext,
    };
    ts.javascriptDefaults.setCompilerOptions(compilerOptions);
    ts.typescriptDefaults.setCompilerOptions({ ...compilerOptions, strict: false });
    const diag = { noSemanticValidation: false, noSyntaxValidation: false, diagnosticCodesToIgnore: [2307, 7016, 80001, 80004, 2580, 2792] };
    ts.javascriptDefaults.setDiagnosticsOptions(diag);
    ts.typescriptDefaults.setDiagnosticsOptions(diag);
    // Minimal Node globals so `require`/`module` in .js files aren't flagged.
    ts.javascriptDefaults.addExtraLib(
      "declare var require: (id: string) => any; declare var module: { exports: any }; declare var exports: any; declare var process: any; declare var __dirname: string;",
      "file:///hive-node-globals.d.ts",
    );
  }

  // --- Emmet: type `ul>li*3` then Tab in HTML/CSS/JSX
  try {
    emmetHTML(monaco as never, ["html"]);
    emmetCSS(monaco as never, ["css", "scss"]);
    emmetJSX(monaco as never, ["javascript", "typescript"]);
  } catch {
    /* emmet is a nice-to-have */
  }

  // --- Snippets for every language
  for (const [lang, list] of Object.entries(SNIPPETS)) {
    monaco.languages.registerCompletionItemProvider(lang, {
      provideCompletionItems(model, position) {
        if (!hiveHandlers.snippetsEnabled()) return { suggestions: [] };
        const word = model.getWordUntilPosition(position);
        const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        return {
          suggestions: list.map((s) => ({
            label: { label: s.prefix, description: s.label },
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: s.body,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            documentation: { value: "```\n" + s.body.replace(/\$\{\d+:?([^}]*)\}/g, "$1").replace(/\$\d/g, "") + "\n```" },
            detail: "Hive snippet",
            range,
            sortText: "0" + s.prefix,
          })),
        };
      },
    });
  }

  // --- AI ghost-text autocomplete (Tab to accept)
  const inlineProvider: Monaco.languages.InlineCompletionsProvider = {
    async provideInlineCompletions(model, position, context, token) {
      if (!hiveHandlers.autocompleteEnabled()) return { items: [] };
      const line = model.getLineContent(position.lineNumber);
      const before = line.slice(0, position.column - 1);
      const after = line.slice(position.column - 1);
      // Only complete at the end of a line (or before closing brackets) and not on blank files.
      if (after.trim() && !/^[\s)\]}'"`;,]*$/.test(after)) return { items: [] };
      if (model.getValueLength() < 3) return { items: [] };
      if (context.triggerKind === monaco.languages.InlineCompletionTriggerKind.Automatic) {
        await new Promise((r) => setTimeout(r, 450)); // debounce while typing
        if (token.isCancellationRequested) return { items: [] };
        if (!before.trim() && position.lineNumber > 1 && !model.getLineContent(position.lineNumber - 1).trim()) return { items: [] };
      }
      const full = model.getValue();
      const offset = model.getOffsetAt(position);
      try {
        const r = await post<{ completion: string }>("/ai/complete", {
          language: model.getLanguageId(),
          path: model.uri.path,
          prefix: full.slice(Math.max(0, offset - 6000), offset),
          suffix: full.slice(offset, offset + 1500),
        });
        if (token.isCancellationRequested || !r.completion) return { items: [] };
        return { items: [{ insertText: r.completion, range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column) }] };
      } catch (e) {
        hiveHandlers.onCompletionError?.((e as Error).message);
        return { items: [] };
      }
    },
    disposeInlineCompletions() {},
  };
  monaco.languages.registerInlineCompletionsProvider({ pattern: "**" }, inlineProvider);

  // --- "Fix with Hive AI" and "Explain" on every problem (lightbulb / Ctrl+.)
  monaco.editor.registerCommand("hive.quickFix", (_a, args) => hiveHandlers.quickFix?.(args));
  monaco.editor.registerCommand("hive.explain", (_a, args) => hiveHandlers.explain?.(args));
  monaco.languages.registerCodeActionProvider({ pattern: "**" }, {
    provideCodeActions(model, _range, context) {
      const actions: Monaco.languages.CodeAction[] = [];
      for (const m of context.markers.slice(0, 3)) {
        const args = { uri: model.uri.toString(), line: m.startLineNumber, message: m.message };
        actions.push({
          title: `Fix with Hive AI: ${m.message.slice(0, 60)}`,
          kind: "quickfix",
          diagnostics: [m],
          isPreferred: true,
          command: { id: "hive.quickFix", title: "Fix with Hive AI", arguments: [args] },
        });
        actions.push({
          title: "Explain this problem",
          kind: "quickfix",
          diagnostics: [m],
          command: { id: "hive.explain", title: "Explain", arguments: [{ ...args, hint: (m as { hint?: string }).hint }] },
        });
      }
      return { actions, dispose() {} };
    },
  });
}

export const COMMENT_PREFIXES = ["//", "#", "--", "/*", "<!--", "*"];

/** If the line is a comment, return the instruction it contains. */
export function commentInstruction(line: string): string | null {
  const t = line.trim();
  const p = COMMENT_PREFIXES.find((x) => t.startsWith(x));
  if (!p) return null;
  let text = t.slice(p.length).replace(/(\*\/|-->)\s*$/, "").trim();
  text = text.replace(/^hive:\s*/i, "");
  return text.length >= 3 ? text : null;
}

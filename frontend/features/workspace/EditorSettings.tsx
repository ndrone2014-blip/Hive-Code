"use client";

import clsx from "clsx";
import { Modal } from "@/components/ui";

export type EditorPrefs = {
  fontSize: number;
  tabSize: number;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: "on" | "off" | "relative";
  renderWhitespace: "none" | "selection" | "all";
  fontLigatures: boolean;
  formatOnSave: boolean;
  autoSave: boolean;
  stickyScroll: boolean;
};

/** Read editor preferences from the user's saved preferences, with defaults. */
export function readEditorPrefs(p: Record<string, unknown>): EditorPrefs {
  const b = (k: string, d: boolean) => (p[k] === undefined ? d : Boolean(p[k]));
  const pick = <T extends string>(k: string, allowed: readonly T[], d: T): T => (allowed.includes(p[k] as T) ? (p[k] as T) : d);
  return {
    fontSize: Math.min(Math.max(Number(p.fontSize || 14), 10), 28),
    tabSize: [2, 4, 8].includes(Number(p.tabSize)) ? Number(p.tabSize) : 4,
    wordWrap: b("wordWrap", false),
    minimap: b("minimap", false),
    lineNumbers: pick("lineNumbers", ["on", "off", "relative"] as const, "on"),
    renderWhitespace: pick("renderWhitespace", ["none", "selection", "all"] as const, "selection"),
    fontLigatures: b("fontLigatures", true),
    formatOnSave: b("formatOnSave", false),
    autoSave: b("autoSave", true),
    stickyScroll: b("stickyScroll", true),
  };
}

export function EditorSettings({ open, onClose, prefs, onChange }: {
  open: boolean;
  onClose: () => void;
  prefs: EditorPrefs;
  onChange: (patch: Partial<EditorPrefs>) => void;
}) {
  const toggle = (k: keyof EditorPrefs, label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 hover:bg-card2">
      <input type="checkbox" className="mt-0.5" checked={Boolean(prefs[k])} onChange={(e) => onChange({ [k]: e.target.checked })} />
      <span><span className="block text-sm">{label}</span><span className="block text-xs text-mute">{hint}</span></span>
    </label>
  );
  const choice = <K extends keyof EditorPrefs>(k: K, label: string, options: [EditorPrefs[K], string][]) => (
    <div className="flex items-center justify-between gap-3 px-2 py-1.5">
      <span className="text-sm">{label}</span>
      <div className="flex rounded-md border border-line text-xs" role="group" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={String(v)} className={clsx("px-2 py-1 first:rounded-l-md last:rounded-r-md", prefs[k] === v ? "bg-card2 text-ink" : "text-mute hover:text-ink")}
            onClick={() => onChange({ [k]: v } as Partial<EditorPrefs>)} aria-pressed={prefs[k] === v}>{l}</button>
        ))}
      </div>
    </div>
  );
  return (
    <Modal open={open} onClose={onClose} title="Editor settings">
      <p className="mb-2 text-xs text-mute">Saved to your account, so they follow you to any device.</p>
      {choice("fontSize", "Font size", [[12, "12"], [13, "13"], [14, "14"], [16, "16"], [18, "18"]])}
      {choice("tabSize", "Tab size", [[2, "2"], [4, "4"], [8, "8"]])}
      {choice("lineNumbers", "Line numbers", [["on", "On"], ["relative", "Relative"], ["off", "Off"]])}
      {choice("renderWhitespace", "Show whitespace", [["none", "None"], ["selection", "Selection"], ["all", "All"]])}
      <div className="mt-2 space-y-0.5">
        {toggle("wordWrap", "Word wrap", "Wrap long lines to the window width (Alt+Z).")}
        {toggle("minimap", "Minimap", "Zoomed-out overview of the file beside the scrollbar.")}
        {toggle("stickyScroll", "Sticky scroll", "Keep the current function or class header pinned at the top.")}
        {toggle("fontLigatures", "Font ligatures", "Draw => and != as single symbols.")}
        {toggle("autoSave", "Auto save", "Save 1.5 seconds after you stop typing.")}
        {toggle("formatOnSave", "Format on save", "Run the language formatter before saving (JSON, HTML, CSS, JavaScript, TypeScript).")}
      </div>
    </Modal>
  );
}

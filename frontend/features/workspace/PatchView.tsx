"use client";

import clsx from "clsx";

/** Renders a unified diff (git diff / git show output) with added and removed lines coloured. */
export function PatchView({ patch, className }: { patch: string; className?: string }) {
  if (!patch.trim()) return <p className="p-3 text-sm text-mute">No differences.</p>;
  const lines = patch.split("\n");
  return (
    <pre className={clsx("overflow-auto rounded-lg border border-line bg-[#0e1118] p-2 font-mono text-[12px] leading-5", className)}>
      {lines.map((l, i) => (
        <div key={i} className={clsx(
          "whitespace-pre-wrap break-all px-1",
          l.startsWith("+++") || l.startsWith("---") ? "font-semibold text-ink" :
          l.startsWith("+") ? "bg-ok/10 text-ok" :
          l.startsWith("-") ? "bg-bad/10 text-bad" :
          l.startsWith("@@") ? "text-accent2" :
          l.startsWith("diff --git") ? "mt-2 border-t border-line pt-2 font-semibold text-ink" : "text-mute",
        )}>{l || " "}</div>
      ))}
    </pre>
  );
}

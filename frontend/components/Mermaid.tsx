"use client";

import { useEffect, useId, useRef, useState } from "react";

/** Renders a Mermaid diagram (securityLevel "strict": labels are escaped, no scripts or HTML). */
export function Mermaid({ code, className }: { code: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = "m" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({ startOnLoad: false, theme: "base", securityLevel: "strict", fontFamily: (getComputedStyle(document.documentElement).getPropertyValue("--font-geist-sans").trim() || "system-ui") + ", sans-serif", themeVariables: { darkMode: true, primaryColor: "#1e1d1a", primaryTextColor: "#f2f0e9", primaryBorderColor: "#d38e0b", lineColor: "#9a968b", secondaryColor: "#161614", tertiaryColor: "#111110", background: "#0f0f0e", mainBkg: "#1e1d1a", nodeBorder: "#d38e0b", clusterBkg: "#161614", clusterBorder: "#3a3832", edgeLabelBackground: "#161614" }, maxTextSize: 200000 });
        const { svg } = await mermaid.render(id, code);
        if (!cancelled && ref.current) {
          ref.current.innerHTML = svg;
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message?.split("\n")[0] || "Could not draw this diagram.");
        document.getElementById("d" + id)?.remove();
      }
    })();
    return () => { cancelled = true; };
  }, [code, id]);

  return (
    <div className={className}>
      <div ref={ref} className="overflow-auto [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full" role="img" aria-label="Diagram" />
      {error && (
        <div className="text-xs text-mute">
          <p className="text-warn">Diagram error: {error}</p>
          <pre className="mt-1 max-h-40 overflow-auto rounded border border-line bg-bg p-2 font-mono text-[10.5px]">{code}</pre>
        </div>
      )}
    </div>
  );
}

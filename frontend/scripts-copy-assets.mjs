// Copies the Monaco editor and the Pyodide (Python-in-the-browser) runtime into
// public/ so the site serves them itself: no third-party CDN needed at runtime.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const copies = [
  ["node_modules/monaco-editor/min/vs", "public/monaco/vs"],
  ["node_modules/pyodide", "public/pyodide"],
];
for (const [from, to] of copies) {
  const src = join(root, from);
  const dst = join(root, to);
  if (!existsSync(src)) {
    console.warn(`[copy-assets] missing ${from}; run npm install`);
    continue;
  }
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, { recursive: true, filter: (p) => !p.endsWith(".map") && !p.endsWith(".d.ts") && !p.endsWith(".html") });
  console.log(`[copy-assets] ${from} -> ${to}`);
}

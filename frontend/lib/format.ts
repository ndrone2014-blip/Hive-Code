export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").getTime();
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(t).toLocaleDateString();
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const EXT_LANG: Record<string, string> = {
  py: "python", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript",
  html: "html", htm: "html", css: "css", scss: "scss", json: "json", md: "markdown", java: "java", c: "c", h: "c",
  cpp: "cpp", cc: "cpp", hpp: "cpp", cs: "csharp", lua: "lua", sql: "sql", php: "php", go: "go", rs: "rust",
  rb: "ruby", swift: "swift", kt: "kotlin", yml: "yaml", yaml: "yaml", xml: "xml", sh: "shell", toml: "ini", txt: "plaintext",
};

export function languageFor(path: string): string {
  const name = path.split("/").pop() || "";
  if (name === "Dockerfile") return "dockerfile";
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return EXT_LANG[ext] || "plaintext";
}

export const LANGUAGES = [
  "python", "javascript", "typescript", "html", "css", "java", "cpp", "csharp", "lua", "sql", "php", "go", "rust", "ruby", "swift",
];

export const LANGUAGE_LABEL: Record<string, string> = {
  python: "Python", javascript: "JavaScript", typescript: "TypeScript", html: "HTML", css: "CSS", java: "Java", cpp: "C++",
  csharp: "C#", lua: "Lua", sql: "SQL", php: "PHP", go: "Go", rust: "Rust", ruby: "Ruby", swift: "Swift", text: "Text", c: "C",
};

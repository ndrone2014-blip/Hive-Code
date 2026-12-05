// In-browser code runner. Code runs in a Web Worker on the user's own machine,
// isolated from the page (no DOM, no cookies) and killed after a timeout.
// Python uses Pyodide (CPython compiled to WebAssembly), served from /pyodide.

import { transform } from "sucrase";

export type RunEvent = { stream: "stdout" | "stderr" | "system"; text: string };
export type RunResult = { exitCode: number; timedOut: boolean; durationMs: number };

/** One recorded execution step of the time-travel debugger (Python, in the browser). */
export type TraceStep = { f: string; l: number; fn: string; e: "line" | "return" | "exception"; v: Record<string, string>; o: number; d: number; r?: string; x?: string };
export type TraceResult = { steps: TraceStep[]; output: string; truncated: boolean; error: string | null };

const JS_WORKER = `
const files = {};
const cache = {};
function send(stream, args) {
  const text = args.map(a => {
    if (typeof a === "string") return a;
    try { return JSON.stringify(a, null, 2); } catch { return String(a); }
  }).join(" ");
  postMessage({ type: "out", stream, text: text + "\\n" });
}
self.console = {
  log: (...a) => send("stdout", a), info: (...a) => send("stdout", a), debug: (...a) => send("stdout", a),
  warn: (...a) => send("stderr", a), error: (...a) => send("stderr", a), table: (...a) => send("stdout", a),
};
function resolve(from, req) {
  if (!req.startsWith(".")) throw new Error("Cannot find module '" + req + "' (npm packages aren't available in the browser runner)");
  const base = from.split("/").slice(0, -1);
  for (const part of req.split("/")) { if (part === "..") base.pop(); else if (part !== ".") base.push(part); }
  const p = base.join("/");
  for (const c of [p, p + ".js", p + ".ts", p + ".json", p + "/index.js"]) if (c in files) return c;
  throw new Error("Cannot find module '" + req + "'");
}
function load(path) {
  if (path in cache) return cache[path].exports;
  const module = { exports: {} };
  cache[path] = module;
  if (path.endsWith(".json")) { module.exports = JSON.parse(files[path]); return module.exports; }
  const require = (r) => {
    if (r === "node:test" || r === "node:assert" || r === "assert") throw new Error("'" + r + "' is only available with the server runner (Run on: Server)");
    return load(resolve(path, r));
  };
  new Function("require", "module", "exports", files[path] + "\\n//# sourceURL=" + path)(require, module, module.exports);
  return module.exports;
}
onmessage = async (e) => {
  Object.assign(files, e.data.files);
  try { load(e.data.entry); postMessage({ type: "done", code: 0 }); }
  catch (err) { postMessage({ type: "out", stream: "stderr", text: (err && err.stack ? err.stack.split("\\n").slice(0, 4).join("\\n") : String(err)) + "\\n" }); postMessage({ type: "done", code: 1 }); }
};
`;

const PY_WORKER = `
let pyodide = null;
async function init() {
  // Pyodide 0.28+ only supports module workers, so load its ES module build.
  const { loadPyodide } = await import("__ORIGIN__/pyodide/pyodide.mjs");
  pyodide = await loadPyodide({ indexURL: "__ORIGIN__/pyodide/", packageBaseUrl: "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/" });
}
onmessage = async (e) => {
  const { files, entry, stdin, mode } = e.data;  // mode: run | test | trace
  try {
    if (!pyodide) { postMessage({ type: "out", stream: "system", text: "Loading Python (first run only)…\\n" }); await init(); }
    postMessage({ type: "ready" });
    const lines = (stdin || "").split("\\n");
    let i = 0;
    pyodide.setStdin({ stdin: () => (i < lines.length && (lines[i] !== "" || i < lines.length - 1) ? lines[i++] : null), autoEOF: true });
    pyodide.setStdout({ batched: (t) => postMessage({ type: "out", stream: "stdout", text: t + "\\n" }) });
    pyodide.setStderr({ batched: (t) => postMessage({ type: "out", stream: "stderr", text: t + "\\n" }) });
    const root = "/home/pyodide/project";
    pyodide.FS.mkdirTree(root);
    for (const [p, c] of Object.entries(files)) {
      const dir = (root + "/" + p).split("/").slice(0, -1).join("/");
      pyodide.FS.mkdirTree(dir);
      pyodide.FS.writeFile(root + "/" + p, c);
    }
    pyodide.globals.set("__hive_entry", entry);
    if (mode === "test") {
      await pyodide.loadPackage("micropip");
      postMessage({ type: "out", stream: "system", text: "Installing pytest in your browser…\\n" });
      await pyodide.runPythonAsync("import micropip\\nawait micropip.install('pytest')");
      const code = await pyodide.runPythonAsync("import os, sys, pytest\\nos.chdir('" + root + "')\\nsys.path.insert(0, '" + root + "')\\nint(pytest.main(['-q', '-p', 'no:cacheprovider']))");
      postMessage({ type: "done", code });
      return;
    }
    if (mode === "trace") {
      pyodide.globals.set("__hive_max", e.data.maxSteps || 4000);
      await pyodide.runPythonAsync(\`
import os, sys, runpy, json, reprlib, inspect, types
os.chdir("\${root}")
if "\${root}" not in sys.path: sys.path.insert(0, "\${root}")
for _m in [m for m in list(sys.modules) if str(getattr(sys.modules[m], "__file__", "") or "").startswith("\${root}")]:
    del sys.modules[_m]
_R = reprlib.Repr(); _R.maxstring = 80; _R.maxother = 80; _R.maxlist = 8; _R.maxdict = 8; _R.maxlevel = 3
_steps, _out, _depth, _err = [], [], [0], [None]
class _Cap:
    def __init__(self, real): self.real = real
    def write(self, s): _out.append(s); return self.real.write(s)
    def flush(self): return self.real.flush()
class _Stop(Exception): pass
def _vars(f):
    out = {}
    for k, v in list(f.f_locals.items())[:40]:
        if k.startswith("__") or inspect.ismodule(v) or inspect.isfunction(v) or inspect.isclass(v) or inspect.isbuiltin(v):
            continue
        try: out[k] = _R.repr(v)
        except Exception: out[k] = "<unrepresentable>"
    return out
def _tr(frame, event, arg):
    fn = frame.f_code.co_filename
    if not fn.startswith("\${root}/"): return None
    if event == "call": _depth[0] += 1
    if event in ("line", "return", "exception"):
        if len(_steps) >= __hive_max:
            sys.settrace(None); raise _Stop()
        st = {"f": fn[len("\${root}/"):], "l": frame.f_lineno, "fn": frame.f_code.co_name, "e": event, "v": _vars(frame), "o": sum(map(len, _out)), "d": _depth[0]}
        if event == "return": st["r"] = _R.repr(arg)
        if event == "exception": st["x"] = arg[0].__name__ + ": " + str(arg[1])[:200]
        _steps.append(st)
    if event == "return": _depth[0] -= 1
    return _tr
_real = sys.stdout
sys.stdout = _Cap(_real)
_truncated = False
try:
    sys.settrace(_tr)
    runpy.run_path(os.path.join("\${root}", __hive_entry), run_name="__main__")
except _Stop:
    _truncated = True
except SystemExit:
    pass
except BaseException as _e:
    _err[0] = type(_e).__name__ + ": " + str(_e)
finally:
    sys.settrace(None)
    sys.stdout = _real
_hive_trace = json.dumps({"steps": _steps, "output": "".join(_out), "truncated": _truncated, "error": _err[0]})
\`);
      postMessage({ type: "trace", json: pyodide.globals.get("_hive_trace") });
      postMessage({ type: "done", code: 0 });
      return;
    }
    await pyodide.runPythonAsync(\`
import os, sys, runpy
os.chdir("\${root}")
if "\${root}" not in sys.path: sys.path.insert(0, "\${root}")
for _m in [m for m in list(sys.modules) if getattr(sys.modules[m], "__file__", "") and str(getattr(sys.modules[m], "__file__", "")).startswith("\${root}")]:
    del sys.modules[_m]
try:
    runpy.run_path(__hive_entry, run_name="__main__")
except SystemExit as _e:
    if _e.code not in (None, 0): raise
\`);
    postMessage({ type: "done", code: 0 });
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    const clean = msg.includes("Traceback") ? msg.slice(msg.indexOf("Traceback")).split("\\n").filter(l => !l.includes("/lib/python") && !l.includes("_pyodide") && !l.includes("runpy")).join("\\n") : msg;
    postMessage({ type: "out", stream: "stderr", text: clean + "\\n" });
    if (msg.includes("EOF when reading a line")) postMessage({ type: "out", stream: "system", text: "Tip: your program asked for input(). Type the answers (one per line) in the Program input box, then run again.\\n" });
    postMessage({ type: "done", code: 1 });
  }
};
`;

let pyWorker: Worker | null = null;

function makeWorker(src: string, module = false) {
  // Blob workers have no base URL, so asset paths must be absolute.
  src = src.split("__ORIGIN__").join(self.location.origin);
  return new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })), module ? { type: "module" } : undefined);
}

export const BROWSER_RUNNABLE = /\.(py|js|mjs|cjs|ts)$/i;

export function runInBrowser(
  entry: string,
  files: Record<string, string>,
  onEvent: (e: RunEvent) => void,
  opts: { stdin?: string; timeoutMs?: number; mode?: "run" | "test" | "trace"; maxSteps?: number; onTrace?: (t: TraceResult) => void } = {},
): { promise: Promise<RunResult>; cancel: () => void } {
  const started = performance.now();
  const timeoutMs = opts.timeoutMs ?? 15000;
  const isPy = entry.endsWith(".py");
  let worker: Worker;
  if (isPy) {
    pyWorker = pyWorker || makeWorker(PY_WORKER, true);
    worker = pyWorker;
  } else {
    worker = makeWorker(JS_WORKER);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish: (r: RunResult) => void = () => {};
  const kill = (timedOut: boolean) => {
    worker.terminate();
    if (isPy) pyWorker = null; // a fresh interpreter next time
    finish({ exitCode: 137, timedOut, durationMs: performance.now() - started });
  };
  const promise = new Promise<RunResult>((resolve) => {
    finish = (r) => {
      clearTimeout(timer);
      resolve(r);
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        onEvent({ stream: "system", text: `\n⏱ Stopped after ${timeoutMs / 1000}s. Is there an infinite loop?\n` });
        kill(true);
      }, timeoutMs);
    };
    if (!isPy) arm();
    worker.onmessage = (e) => {
      const d = e.data;
      if (d.type === "ready") arm();
      else if (d.type === "out") onEvent({ stream: d.stream, text: d.text });
      else if (d.type === "trace") opts.onTrace?.(JSON.parse(d.json));
      else if (d.type === "done") {
        if (!isPy) worker.terminate();
        finish({ exitCode: d.code, timedOut: false, durationMs: performance.now() - started });
      }
    };
    worker.onerror = (e) => {
      onEvent({ stream: "stderr", text: `${e.message}\n` });
      kill(false);
    };
    let payload = files;
    if (!isPy) {
      // TypeScript / ES modules → plain CommonJS JavaScript for the worker
      payload = {};
      for (const [p, c] of Object.entries(files)) {
        if (/\.(js|mjs|cjs|ts)$/.test(p)) {
          try {
            payload[p] = transform(c, { transforms: p.endsWith(".ts") ? ["typescript", "imports"] : ["imports"], filePath: p }).code;
          } catch (err) {
            if (p === entry) {
              onEvent({ stream: "stderr", text: `SyntaxError: ${(err as Error).message}\n` });
              finish({ exitCode: 1, timedOut: false, durationMs: 0 });
              return;
            }
            payload[p] = c;
          }
        } else if (p.endsWith(".json")) payload[p] = c;
      }
    }
    worker.postMessage({ files: payload, entry, stdin: opts.stdin, mode: opts.mode, maxSteps: opts.maxSteps });
  });
  return { promise, cancel: () => kill(false) };
}

/** Build a self-contained page for the live preview from the project's files. */
export function buildPreview(entry: string, files: Record<string, string>): string {
  let html = files[entry] ?? "<p>No HTML file</p>";
  const dir = entry.split("/").slice(0, -1);
  const resolve = (ref: string) => {
    if (/^(https?:)?\/\//.test(ref) || ref.startsWith("data:")) return null;
    const parts = [...dir];
    for (const seg of ref.split("?")[0].split("/")) {
      if (seg === "..") parts.pop();
      else if (seg && seg !== ".") parts.push(seg);
    }
    return parts.join("/");
  };
  const esc = (s: string) => s.replace(/<\/(script)/gi, "<\\/$1");
  html = html.replace(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi, (tag) => {
    const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
    const p = href && resolve(href);
    return p && files[p] !== undefined ? `<style data-file="${p}">\n${files[p]}\n</style>` : tag;
  });
  html = html.replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, a, src, b) => {
    const p = resolve(src);
    return p && files[p] !== undefined ? `<script${a}${b} data-file="${p}">\n${esc(files[p])}\n</script>` : tag;
  });
  const bridge = `<script>(function(){var send=function(level,args){try{parent.postMessage({__hive:1,level:level,text:Array.prototype.map.call(args,function(a){try{return typeof a==="string"?a:JSON.stringify(a)}catch(e){return String(a)}}).join(" ")},"*")}catch(e){}};["log","info","warn","error"].forEach(function(k){var o=console[k];console[k]=function(){send(k,arguments);o.apply(console,arguments)}});window.addEventListener("error",function(e){send("error",[e.message+" (line "+e.lineno+")"])});})();</script>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + bridge) : bridge + html;
}

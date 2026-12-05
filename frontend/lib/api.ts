// Thin client for the Hive Code API. Every request goes to /api/* on the same
// origin (Next.js proxies it to FastAPI), so cookies stay first-party.

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)hive_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function parseError(res: Response): Promise<ApiError> {
  let msg = `Request failed (${res.status})`;
  try {
    const data = await res.json();
    if (typeof data?.detail === "string") msg = data.detail;
    else if (Array.isArray(data?.detail)) msg = data.detail.map((d: { msg?: string }) => d.msg).join(", ");
  } catch {
    if (res.status === 502 || res.status === 504) msg = "The Hive Code server is waking up or unreachable. Try again in a moment.";
  }
  return new ApiError(res.status, msg);
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const method = (init.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") headers.set("X-CSRF-Token", csrfToken());
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`/api${path}`, { ...init, method, headers, body, credentials: "same-origin" });
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  const type = res.headers.get("content-type") || "";
  return (type.includes("application/json") ? res.json() : res.text()) as Promise<T>;
}

export const get = <T>(p: string) => api<T>(p);
export const post = <T>(p: string, json?: unknown) => api<T>(p, { method: "POST", json: json ?? {} });
export const put = <T>(p: string, json?: unknown) => api<T>(p, { method: "PUT", json });
export const patch = <T>(p: string, json?: unknown) => api<T>(p, { method: "PATCH", json });
export const del = <T>(p: string) => api<T>(p, { method: "DELETE" });

export async function upload<T>(path: string, file: File): Promise<T> {
  const fd = new FormData();
  fd.append("file", file);
  return api<T>(path, { method: "POST", body: fd });
}

export type StreamHandlers = {
  onMeta?: (d: { provider: string; provider_label: string; model: string; source: string; context_files?: string[] }) => void;
  onDelta: (text: string) => void;
  onError?: (message: string) => void;
  onDone?: (d: { tokens_in: number; tokens_out: number }) => void;
};

/** POST and read a Server-Sent Events stream (used for streaming AI answers). */
export async function stream(path: string, json: unknown, h: StreamHandlers, signal?: AbortSignal) {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken() },
    body: JSON.stringify(json),
    credentials: "same-origin",
    signal,
  });
  if (!res.ok || !res.body) throw await parseError(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = /^event: (.*)$/m.exec(block)?.[1];
      const dataLine = /^data: (.*)$/m.exec(block)?.[1];
      if (!ev || !dataLine) continue;
      const data = JSON.parse(dataLine);
      if (ev === "meta") h.onMeta?.(data);
      else if (ev === "delta") h.onDelta(data.text);
      else if (ev === "error") h.onError?.(data.message);
      else if (ev === "done") h.onDone?.(data);
    }
  }
}

/** Open a live WebSocket for a channel ("project:<id>" or "agent:<id>"). */
export async function openSocket(channel: string, onEvent: (ev: Record<string, unknown>) => void): Promise<() => void> {
  const { ticket } = await post<{ ticket: string }>("/ws-ticket", { channel });
  const [kind, id] = channel.split(":");
  const base =
    process.env.NEXT_PUBLIC_WS_URL ||
    (typeof window !== "undefined"
      ? `${location.protocol === "https:" ? "wss" : "ws"}://${location.hostname}:${process.env.NEXT_PUBLIC_BACKEND_PORT || "8000"}`
      : "");
  let closed = false;
  let ws: WebSocket | null = null;
  const connect = (attempt = 0) => {
    ws = new WebSocket(`${base}/ws/${kind}/${id}?ticket=${encodeURIComponent(ticket)}`);
    ws.onmessage = (m) => {
      try {
        onEvent(JSON.parse(m.data));
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onclose = (e) => {
      if (!closed && e.code !== 4401 && e.code !== 4403 && attempt < 3) {
        setTimeout(() => {
          // tickets are short-lived, so reconnects fetch a fresh one
          openSocket(channel, onEvent).then((c) => (cleanup = c)).catch(() => undefined);
        }, 1500 * (attempt + 1));
      }
    };
  };
  let cleanup = () => {
    closed = true;
    ws?.close();
  };
  connect();
  return () => cleanup();
}

// Netlify Edge Function: forwards /api/* to the FastAPI backend (Render) and streams the answer back.
//
// Why not a plain Netlify proxy rewrite? Those time out after 26 seconds and can buffer streamed
// responses, which breaks streamed AI answers. An edge function only has to send the response
// headers within 40 seconds, and it can then stream for as long as the backend keeps sending.
//
// The browser only ever talks to the Netlify domain, so the session cookie stays first-party,
// exactly as with Next.js rewrites in local development.
//
// Set BACKEND_URL in Netlify → Site configuration → Environment variables,
// e.g. https://hive-code-api.onrender.com (no trailing slash).

type NetlifyContext = { ip?: string };
declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;

// Hop-by-hop headers must not be forwarded by a proxy.
const HOP_BY_HOP = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host"];

function backendUrl(): string | undefined {
  const fromNetlify = typeof Netlify !== "undefined" ? Netlify.env.get("BACKEND_URL") : undefined;
  return (fromNetlify || (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.BACKEND_URL)?.replace(/\/+$/, "");
}

export default async function apiProxy(request: Request, context: NetlifyContext): Promise<Response> {
  const backend = backendUrl();
  if (!backend) {
    return Response.json({ detail: "The site isn't connected to its backend yet: set BACKEND_URL in the Netlify environment variables and redeploy." }, { status: 503 });
  }
  const incoming = new URL(request.url);
  const target = backend + incoming.pathname + incoming.search;

  const headers = new Headers(request.headers);
  for (const h of HOP_BY_HOP) headers.delete(h);
  // Ask for an uncompressed answer: it streams sooner, and fetch would decode it anyway.
  headers.delete("accept-encoding");
  // Replace (not append) so a visitor can't spoof their IP for the backend's rate limits.
  if (context?.ip) headers.set("x-forwarded-for", context.ip);
  headers.set("x-forwarded-host", incoming.host);
  headers.set("x-forwarded-proto", incoming.protocol.replace(":", ""));

  const hasBody = !["GET", "HEAD"].includes(request.method);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: "manual", // pass redirects (Google / GitHub sign-in) straight to the browser
      // Required by fetch when streaming a request body.
      ...(hasBody ? { duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    return Response.json(
      { detail: "The backend didn't answer. If it's on Render's free plan it may be waking up; try again in a minute." },
      { status: 502 },
    );
  }

  const out = new Headers(upstream.headers);
  for (const h of HOP_BY_HOP) out.delete(h);
  // fetch already decoded the body, so these no longer describe it.
  out.delete("content-encoding");
  out.delete("content-length");
  // Keep streamed AI answers flowing token by token.
  out.set("cache-control", upstream.headers.get("cache-control") || "no-store");
  out.set("x-accel-buffering", "no");
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

// The route (/api/*) is declared in netlify.toml.

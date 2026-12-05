import type { NextConfig } from "next";

// All /api/* requests are proxied to the FastAPI backend, so the browser only ever
// talks to one origin: session cookies stay first-party and CSRF stays simple.
const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:8000";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Netlify builds with its own Next.js adapter; the Docker image uses the standalone server.
  output: process.env.NETLIFY ? undefined : "standalone",
  poweredByHeader: false,
  transpilePackages: ["geist"],
  reactStrictMode: true,
  compress: false, // keeps streamed AI responses flowing token by token through the proxy
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;

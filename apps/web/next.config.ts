import path from "node:path";
import type { NextConfig } from "next";

// The browser only talks to this server, so the session cookie is first-party and no CORS is needed.
// Render's private-network address is host:port. Local and public URLs already include a scheme.
function apiUrl(): string {
  const raw = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
  return /^https?:\/\//.test(raw) ? raw : `http://${raw}`;
}

const API_URL = apiUrl();

const isDev = process.env.NODE_ENV !== "production";

// Document and model text is untrusted: with no other origin allowed, hostile markup has nowhere to send data.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'self' blob:",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  // Trace from the repository root so the standalone build includes the workspace package.
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  transpilePackages: ["@grounded/shared"],
  poweredByHeader: false,
  experimental: {
    // Answers can take longer than the 30s default before the first byte.
    proxyTimeout: 180_000,
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;

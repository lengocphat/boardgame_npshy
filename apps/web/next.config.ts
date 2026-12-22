import { config as loadEnv } from "dotenv";
import type { NextConfig } from "next";

// Next only reads .env files from its own directory, but the monorepo keeps a
// single .env at the root. Load it here and re-expose the public values below,
// so there is still exactly one file to edit when moving to a VPS.
loadEnv({ path: "../../.env" });

const nextConfig: NextConfig = {
  // @party/shared is published as TypeScript source, not a compiled bundle.
  transpilePackages: ['@party/shared'],
  /**
   * `next dev` blocks cross-origin requests to dev-only endpoints, and rejects
   * the HMR WebSocket with a bare "Unauthorized" that is not even valid HTTP —
   * which a tunnel reports as "malformed HTTP response". Serving the dev server
   * through a tunnel therefore needs the tunnel hostname listed here.
   *
   * Only affects `next dev`; a production build has no such check.
   */
  allowedDevOrigins: [
    '*.trycloudflare.com',
    ...(process.env.ALLOWED_DEV_ORIGINS?.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean) ?? []),
  ],
  env: {
    NEXT_PUBLIC_SERVER_URL: process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:4000",
  },
  // NOTE: do not try to proxy the game server with `rewrites()`. HTTP routes
  // forward fine, but a WebSocket upgrade through a Next rewrite never
  // completes — the socket sits in CONNECTING with no error. Path routing to
  // :4000 belongs to cloudflared or Nginx, which handle Upgrade properly.
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

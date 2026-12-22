import { config as loadEnv } from "dotenv";
import type { NextConfig } from "next";

// Next only reads .env files from its own directory, but the monorepo keeps a
// single .env at the root. Load it here and re-expose the public values below,
// so there is still exactly one file to edit when moving to a VPS.
loadEnv({ path: "../../.env" });

const nextConfig: NextConfig = {
  // @party/shared is published as TypeScript source, not a compiled bundle.
  transpilePackages: ['@party/shared'],
  env: {
    NEXT_PUBLIC_SERVER_URL: process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:4000",
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
    NEXT_PUBLIC_ICE_SERVERS: process.env.NEXT_PUBLIC_ICE_SERVERS ?? "",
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

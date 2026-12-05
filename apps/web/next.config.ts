import type { NextConfig } from "next";

// The browser only talks to the Next.js origin; /api/* is proxied to the Express API.
// The session cookie is therefore first-party and CORS is not needed.
const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const config: NextConfig = {
  transpilePackages: ["@procureai/shared"],
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
};

export default config;

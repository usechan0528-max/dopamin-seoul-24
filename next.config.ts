import type { NextConfig } from "next";

const endpoint = process.env.CLOUDFLARE_API_ORIGIN;
if (process.env.VERCEL && !endpoint)
  throw new Error(
    "Set CLOUDFLARE_API_ORIGIN to the deployed Worker origin before building on Vercel.",
  );
const origin = new URL(endpoint || "http://127.0.0.1:8787");
if (
  !["http:", "https:"].includes(origin.protocol) ||
  origin.href !== origin.origin + "/" ||
  (process.env.VERCEL && origin.protocol !== "https:")
)
  throw new Error("Invalid CLOUDFLARE_API_ORIGIN");

const config: NextConfig = {
  devIndicators: false,
  distDir: process.env.NIGHTMATE_NEXT_DIST || ".next",
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/api/:path*", destination: origin.origin + "/api/:path*" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};
export default config;

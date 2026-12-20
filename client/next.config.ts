import type { NextConfig } from "next";

// Where the KindBridge API lives during development. Production has no proxy:
// the root vercel.json routes /api/* to the "api" service on the same origin.
const API_PROXY_TARGET = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:5000";

const nextConfig: NextConfig = {
  // Socket.IO's handshake always ends in a slash (`/api/socket/?EIO=4`), and
  // Next would otherwise 308 it, killing the WebSocket upgrade. One flag keeps
  // the handshake intact for the /api rewrite below.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    // In production the API is the "api" service in the root vercel.json and
    // /api/* is routed to it before Next runs, so there is nothing to proxy.
    // (Vercel sets VERCEL in every build.) Locally the proxy below stands in
    // for that routing.
    if (process.env.VERCEL || process.env.NEXT_PUBLIC_API_URL) return [];
    return [
      {
        source: '/api/:path*',
        destination: `${API_PROXY_TARGET}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;

import type { NextConfig } from "next";

// Where the KindBridge API lives during development.
// In production, point the browser straight at the deployed API through
// NEXT_PUBLIC_API_URL instead of proxying (see REVIEW.md §4).
const API_PROXY_TARGET = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:5000";

const nextConfig: NextConfig = {
  // Keep `/socket.io/` intact: Next would otherwise 308 it to `/socket.io`,
  // which breaks the Engine.IO handshake (and any WebSocket upgrade).
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${API_PROXY_TARGET}/api/:path*`,
      },
      // Socket.IO's polling endpoint always ends in a slash (`/socket.io/?EIO=4`).
      // Next normalises that to `/socket.io`, which the wildcard below does not
      // match, so both forms need an explicit rule or the handshake 308s.
      {
        source: '/socket.io',
        destination: `${API_PROXY_TARGET}/socket.io/`,
      },
      {
        source: '/socket.io/:path*',
        destination: `${API_PROXY_TARGET}/socket.io/:path*`,
      },
    ];
  },
};

export default nextConfig;

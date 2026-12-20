import type { NextConfig } from "next";

// Where the KindBridge API lives during development.
// In production, point the browser straight at the deployed API through
// NEXT_PUBLIC_API_URL instead of proxying (see REVIEW.md §4).
const API_PROXY_TARGET = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:5000";

const nextConfig: NextConfig = {
  // Socket.IO's handshake always ends in a slash (`/api/socket/?EIO=4`), and
  // Next would otherwise 308 it, killing the WebSocket upgrade. One flag keeps
  // the handshake intact for the /api rewrite below.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    // With NEXT_PUBLIC_API_URL set the browser talks to the API directly, so a
    // proxy here would only shadow it with a dead 127.0.0.1 target.
    if (process.env.NEXT_PUBLIC_API_URL) return [];
    return [
      {
        source: '/api/:path*',
        destination: `${API_PROXY_TARGET}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;

import { Server } from 'socket.io';
import { config } from './config.js';
import { verifyToken } from './middleware/auth.js';

let io = null;

const ROOMS = {
  user: (id) => `user:${id}`,
  role: (role) => `role:${role}`,
};

/**
 * Socket.IO server.
 *
 * Identity comes from the JWT in the handshake (`auth.token`), never from the
 * `join` payload: a client must not be able to subscribe to somebody else's
 * notifications by guessing an id. The legacy `join` / `joinRole` events the
 * web client emits are still accepted, but they only ever place the socket in
 * the rooms its own token already grants.
 */
export function attachSocket(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: config.corsOrigins.length ? config.corsOrigins : true,
      credentials: true,
    },
  });

  io.on('connection', (socket) => {
    const token = socket.handshake.auth?.token;
    let identity = null;

    if (token) {
      try {
        identity = verifyToken(token);
      } catch {
        identity = null;
      }
    }

    if (identity) {
      socket.join(ROOMS.user(identity.sub));
      socket.join(ROOMS.role(identity.role));
    } else {
      console.warn('[socket] connection without a valid token — notifications will not be delivered');
    }

    // Kept for compatibility with the existing client; no-op when unauthenticated.
    socket.on('join', () => {});
    socket.on('joinRole', () => {});
  });

  return io;
}

export function emitToUser(userId, event, payload) {
  io?.to(ROOMS.user(String(userId))).emit(event, payload);
}

export function getSocketServer() {
  return io;
}

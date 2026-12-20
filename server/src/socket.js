import { Server } from 'socket.io';
import { Server as EngineServer } from 'engine.io';
import { config } from './config.js';
import { verifyToken } from './middleware/auth.js';

let io = null;

const ROOMS = {
  user: (id) => `user:${id}`,
  role: (role) => `role:${role}`,
};

/**
 * Socket.IO options, shared by both hosts.
 *
 * `path` is /api/socket rather than the default /socket.io so that a serverless
 * deployment needs no rewrite rules: Vercel routes /api/* to the functions, and
 * the Next dev proxy already forwards /api/* to the Express server.
 *
 * `addTrailingSlash: false` matters because the client always requests
 * `/api/socket/?EIO=4...` and a 308 redirect would kill the upgrade handshake.
 */
function socketOptions() {
  return {
    path: config.socketPath,
    addTrailingSlash: false,
    serveClient: false,
    cors: {
      origin: config.corsOrigins.length ? config.corsOrigins : true,
      credentials: true,
    },
  };
}

/**
 * Identity comes from the JWT in the handshake (`auth.token`), never from the
 * `join` payload: a client must not be able to subscribe to somebody else's
 * notifications by guessing an id. The legacy `join` / `joinRole` events the
 * web client emits are still accepted, but they only ever place the socket in
 * the rooms its own token already grants.
 */
function registerConnectionHandlers(server) {
  server.on('connection', (socket) => {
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

  return server;
}

/**
 * Long-lived host (Express, `npm start`, Render, a VM).
 *
 * Eager: it runs at boot, before any client asks for it, so a notification
 * emitted a second after startup is not dropped.
 */
export function attachSocket(httpServer) {
  io = registerConnectionHandlers(new Server(httpServer, socketOptions()));
  return io;
}

/**
 * Serverless host (Vercel Functions).
 *
 * There is no HTTP server to attach to: the runtime hands us a single upgraded
 * socket and we feed it straight to engine.io. Built lazily, once per instance,
 * so a cold start only pays for it when a client actually connects.
 *
 * Note that the in-memory rooms above are per instance. A socket and the
 * request that emits to it can land on different instances, so serverless push
 * is best-effort: the web client also polls (see SocketProvider) and treats a
 * missed event as "notification arrives a few seconds later".
 */
export function createSocketServer() {
  if (io) return io;

  const engine = new EngineServer(socketOptions());
  io = registerConnectionHandlers(new Server());
  io.bind(engine);

  return io;
}

/** Hand a raw `{ req, socket, head }` upgrade to the serverless Socket.IO. */
export function handleUpgrade(req, socket, head) {
  return createSocketServer().engine.handleUpgrade(req, socket, head);
}

export function emitToUser(userId, event, payload) {
  io?.to(ROOMS.user(String(userId))).emit(event, payload);
}

export function getSocketServer() {
  return io;
}

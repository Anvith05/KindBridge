/**
 * Vercel Functions entry point for the Socket.IO upgrade.
 *
 * Vercel Functions accept WebSocket connections when Fluid compute is on, but
 * the runtime hands one over through a request-context bridge rather than an
 * `http.Server` 'upgrade' event — `@vercel/functions` wraps that in
 * `upgradeWebSocket()`, which assumes a `ws`-style server. Socket.IO needs the
 * raw tuple instead, because engine.io does its own handshake, so this reads
 * the same bridge directly and passes `{ req, socket, head }` to Socket.IO.
 *
 * If the runtime does not expose the bridge (older region, a host without
 * upgrade support), every path still works: the client falls back to polling
 * notifications and the API is unaffected.
 */
import { ready, redact } from '../src/serverless.js';
import { handleUpgrade } from '../src/socket.js';

export const config = { maxDuration: 60 };

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

function upgradeBridge() {
  const context = globalThis[REQUEST_CONTEXT]?.get?.() ?? {};
  return typeof context.upgradeWebSocket === 'function' ? context.upgradeWebSocket : null;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function GET() {
  const upgrade = upgradeBridge();

  if (!upgrade) {
    return json(501, {
      error: 'WebSocket upgrades are unavailable in this runtime',
      hint: 'The web client falls back to polling notifications.',
    });
  }

  try {
    // Warm the app first: a socket that connects before the repo exists can
    // receive a notification nobody persists.
    await ready();
  } catch (error) {
    console.error('[socket] boot failed:', redact(error?.stack ?? error?.message ?? error));
    return json(503, { error: 'The API could not reach its database. Check MONGODB_URI.' });
  }

  try {
    const { req, socket, head } = upgrade();
    handleUpgrade(req, socket, head);
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error('[socket] upgrade failed:', redact(error?.message ?? error));
    return json(500, { error: 'WebSocket upgrade failed' });
  }
}

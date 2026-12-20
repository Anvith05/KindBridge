/**
 * The Vercel deployment shape, exercised locally.
 *
 * A single Node http server stands in for the platform: 'request' goes to
 * api/[...path].js exactly as Vercel calls it, and 'upgrade' goes to the same
 * entry api/socket.js uses. If these pass, the only thing left that can differ
 * in production is the runtime bridge itself.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { io as ioClient } from 'socket.io-client';

import restHandler from '../api/[...path].js';
import { normalizeApiUrl } from '../src/serverless.js';
import { handleUpgrade, emitToUser } from '../src/socket.js';

function startServer() {
  const server = http.createServer((req, res) => restHandler(req, res));
  server.on('upgrade', (req, socket, head) => handleUpgrade(req, socket, head));
  return server;
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('normalizeApiUrl accepts every path shape the platform may pass', () => {
  assert.equal(normalizeApiUrl('/api/health'), '/api/health');
  assert.equal(normalizeApiUrl('/api/auth/login?x=1'), '/api/auth/login?x=1');
  // Prefix stripped by a rewrite.
  assert.equal(normalizeApiUrl('/auth/login'), '/api/auth/login');
  assert.equal(normalizeApiUrl('auth/login'), '/api/auth/login');
  // Rewritten to the function file itself; the query must survive.
  assert.equal(normalizeApiUrl('/api/index?EIO=4'), '/api?EIO=4');
  assert.equal(normalizeApiUrl('/api/index.js'), '/api');
  // Root.
  assert.equal(normalizeApiUrl('/'), '/api/');
  assert.equal(normalizeApiUrl(undefined), '/api/');
});

test('REST requests are served through the serverless entry point', async (t) => {
  const server = startServer();
  const port = await listen(server);
  t.after(() => server.close());

  const health = await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');

  // The app boots and seeds on first request, so demo accounts exist.
  const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'donor@kindbridge.test', password: 'Donor@123' }),
  });
  assert.equal(login.status, 200);
  const body = await login.json();
  assert.equal(body.role, 'donor');
  assert.match(body.token, /^ey/);

  const unauthorized = await fetch(`http://127.0.0.1:${port}/api/donations`);
  assert.equal(unauthorized.status, 401);
});

test('a raw upgrade drives a working Socket.IO connection', async (t) => {
  const server = startServer();
  const port = await listen(server);
  t.after(() => server.close());

  const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'donor@kindbridge.test', password: 'Donor@123' }),
  });
  const { _id, token } = await login.json();

  const client = ioClient(`http://127.0.0.1:${port}`, {
    path: '/api/socket',
    transports: ['websocket'],
    auth: { token },
    reconnection: false,
  });
  t.after(() => client.close());
  await once(client, 'connect');

  // The client is in its own room because the handshake carried the JWT.
  const received = once(client, 'donation:accepted');
  emitToUser(_id, 'donation:accepted', { message: 'A volunteer accepted your donation' });
  const [payload] = await received;
  assert.equal(payload.message, 'A volunteer accepted your donation');
});

test('an unauthenticated socket connects but receives nothing', async (t) => {
  const server = startServer();
  const port = await listen(server);
  t.after(() => server.close());

  const client = ioClient(`http://127.0.0.1:${port}`, {
    path: '/api/socket',
    transports: ['websocket'],
    reconnection: false,
  });
  t.after(() => client.close());
  await once(client, 'connect');

  let leaked = false;
  client.on('donation:accepted', () => {
    leaked = true;
  });

  emitToUser('some-other-user', 'donation:accepted', { message: 'should not arrive' });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(leaked, false);
});

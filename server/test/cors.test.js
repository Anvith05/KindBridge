import test from 'node:test';
import assert from 'node:assert/strict';
import { isOriginAllowed, matchesOrigin } from '../src/lib/cors.js';

const patterns = ['https://kind-bridge-two.vercel.app', 'https://*.vercel.app'];

test('exact origins match, case-insensitively', () => {
  assert.equal(matchesOrigin('https://kind-bridge-two.vercel.app', patterns[0]), true);
  assert.equal(matchesOrigin('https://KIND-BRIDGE-TWO.vercel.app', patterns[0]), true);
  assert.equal(matchesOrigin('https://kind-bridge-two.vercel.app.evil.com', patterns[0]), false);
  assert.equal(matchesOrigin('http://kind-bridge-two.vercel.app', patterns[0]), false);
});

test('glob entries cover preview deployment URLs', () => {
  const preview = 'https://kind-bridge-ia4fmfi89-anvith05s-projects.vercel.app';
  assert.equal(matchesOrigin(preview, patterns[1]), true);
  assert.equal(matchesOrigin(preview, 'https://*.vercel.app'), true);
  // A pattern must not bleed outside its own suffix.
  assert.equal(matchesOrigin('https://vercel.app.evil.com', patterns[1]), false);
  assert.equal(matchesOrigin('https://evil-vercel.app', patterns[1]), false);
});

test('dots in patterns are escaped, not treated as wildcards', () => {
  assert.equal(matchesOrigin('https://my-vercelXapp', 'https://*.vercel.app'), false);
});

test('allow-list decisions', () => {
  assert.equal(isOriginAllowed(undefined, { patterns }), true, 'no Origin header (curl) is allowed');
  assert.equal(isOriginAllowed('https://kind-bridge-two.vercel.app', { patterns }), true);
  assert.equal(isOriginAllowed('https://random-preview-abc.vercel.app', { patterns }), true);
  assert.equal(isOriginAllowed('https://evil.example.com', { patterns }), false);
  assert.equal(isOriginAllowed('https://evil.example.com', { patterns: [] }), false);
  assert.equal(isOriginAllowed('https://anything.example.com', { patterns: [], allowAll: true }), true);
});

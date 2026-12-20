/**
 * One-time boot shared by the serverless entry points.
 *
 * `src/index.js` starts an HTTP server and listens; a Vercel Function must not
 * do that. Everything below it — the storage adapter, the seed, the Express
 * app — is identical, so both hosts run the exact same routes.
 *
 * The boot promise is cached in module scope. Vercel keeps an instance warm
 * between invocations, so a burst of requests shares one Supabase client and
 * one Express app, and a cold start pays the cost once.
 */
import { createApp } from './app.js';
import { createRepo } from './db/index.js';
import { seedDemoData } from './seed.js';
import { config } from './config.js';

let booting = null;

/** Strip credentials before an error reaches a log line or an HTTP response. */
export function redact(value) {
  return String(value ?? '')
    .replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb://<redacted>')
    .replace(/sb_secret_[A-Za-z0-9_-]+/g, 'sb_secret_<redacted>')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, '<jwt redacted>');
}

async function boot() {
  const { repo, kind } = await createRepo();

  if (config.demoData) {
    try {
      await seedDemoData(repo, { quiet: kind === 'memory' });
    } catch (error) {
      // Two instances cold-starting at once can race the seed. One wins the
      // unique email index, the other gets the duplicate-key error (E11000 on
      // Mongo, 23505 on Postgres) — that is still success.
      if (error?.code !== 11000 && error?.code !== '23505') throw error;
      console.warn('[seed] another instance seeded first (duplicate key), continuing');
    }
  }

  return { repo, kind, app: createApp({ repo, kind }) };
}

/**
 * Resolve once the API is usable. Throws (and clears the cache so the next
 * request retries) if the database cannot be reached.
 */
export function ready() {
  if (!booting) {
    booting = boot().catch((error) => {
      booting = null;
      throw error;
    });
  }
  return booting;
}

/**
 * Express routes are mounted under /api. Depending on how the platform routes
 * the request, `req.url` can arrive as the original path (`/api/auth/login`),
 * with the /api prefix stripped (`/auth/login`), or as the rewritten function
 * path (`/api/index?...`). Normalise all three before handing it to Express.
 */
export function normalizeApiUrl(raw = '/') {
  const queryIndex = raw.indexOf('?');
  let pathname = queryIndex === -1 ? raw : raw.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : raw.slice(queryIndex);

  if (pathname === '/api/index' || pathname === '/api/index.js') {
    pathname = '/api';
  } else if (pathname !== '/api' && !pathname.startsWith('/api/')) {
    pathname = `/api${pathname.startsWith('/') ? '' : '/'}${pathname}`;
  }

  return pathname + query;
}

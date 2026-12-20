/**
 * Vercel Functions entry point for the REST API.
 *
 * Catch-all: /api/health, /api/auth/login, /api/donations/... all land here and
 * are handed to the same Express app the long-lived server runs. Express sees a
 * normal IncomingMessage/ServerResponse pair, so middleware, routing and error
 * handling behave exactly as they do under `npm start`.
 */
import { ready, normalizeApiUrl, redact } from '../src/serverless.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  let app;

  try {
    ({ app } = await ready());
  } catch (error) {
    // A database that cannot be reached is the overwhelmingly likely cause, and
    // a 503 with the reason beats a generic 500 the client cannot act on.
    console.error('[api] boot failed:', redact(error?.stack ?? error?.message ?? error));
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({ error: 'The API could not reach its database. Check SUPABASE_URL and SUPABASE_SERVICE_KEY.' })
    );
    return;
  }

  req.url = normalizeApiUrl(req.url);
  app(req, res);
}

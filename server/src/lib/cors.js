/**
 * Origin allow-list matching for CORS.
 *
 * Entries are exact origins (`https://kind-bridge-two.vercel.app`) or glob
 * patterns (`https://*.vercel.app`) so preview deployments work without editing
 * environment variables for every new hash.
 *
 * Kept separate from Express so the rules can be unit tested directly.
 */

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Does one allow-list entry match this origin? */
export function matchesOrigin(origin, pattern) {
  if (typeof origin !== 'string' || typeof pattern !== 'string') return false;
  if (!pattern.includes('*')) return origin.toLowerCase() === pattern.toLowerCase();

  const source = `^${pattern.split('*').map(escapeRegExp).join('.*')}$`;
  return new RegExp(source, 'i').test(origin);
}

/**
 * @param {string | undefined} origin  the request's Origin header
 * @param {{ patterns: string[], allowAll?: boolean }} rules
 */
export function isOriginAllowed(origin, { patterns = [], allowAll = false } = {}) {
  // No Origin header: curl, server-to-server, same-origin requests.
  if (!origin) return true;
  if (allowAll) return true;
  return patterns.some((pattern) => matchesOrigin(origin, pattern));
}

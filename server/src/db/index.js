import { config } from '../config.js';
import { MemoryRepo } from './memory.js';
import { SupabaseRepo } from './supabase.js';

/**
 * Pick a storage adapter.
 *   SUPABASE_URL + SUPABASE_SERVICE_KEY set -> Supabase (Postgres)
 *   either empty                           -> in-memory (resets on restart)
 *
 * The in-memory store is not just a test double: it is what lets the API boot
 * with no credentials at all, so a fresh clone runs before any database exists.
 */
export async function createRepo() {
  if (!config.supabase.url || !config.supabase.key) {
    console.warn(
      '[db] SUPABASE_URL / SUPABASE_SERVICE_KEY are empty — using the in-memory store. Data will be lost on restart.'
    );
    return { repo: new MemoryRepo(), kind: 'memory' };
  }

  const repo = new SupabaseRepo({ url: config.supabase.url, key: config.supabase.key });

  // Fail loudly at boot instead of on the first user request, and say which
  // capability is missing (connection, permissions, or the embedded selects).
  const ping = await repo.ping();
  if (!ping.ok) {
    const reason = ping.error ?? ping.joinError ?? 'unknown error';
    throw new Error(`[db] Supabase is not usable: ${reason}`);
  }

  console.log(`[db] connected to Supabase (${config.supabase.url}) — ${ping.users} users`);
  return { repo, kind: 'supabase' };
}

export { MemoryRepo, SupabaseRepo };

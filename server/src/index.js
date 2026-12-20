import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { createRepo } from './db/index.js';
import { attachSocket } from './socket.js';
import { seedDemoData } from './seed.js';

async function main() {
  const { repo, kind } = await createRepo();

  // Seeds on first boot only; seedDemoData() is a no-op once the admin exists.
  // Runs against Supabase too when SEED_DEMO_DATA=true, so a fresh deployment is
  // immediately usable with the demo accounts in seed.js.
  if (config.demoData) {
    if (kind !== 'memory') {
      console.warn('[seed] SEED_DEMO_DATA=true — demo accounts with published passwords will exist. Set it to false once you have real users.');
    }
    await seedDemoData(repo, { quiet: kind === 'memory' });
  }

  const app = createApp({ repo, kind });
  const server = http.createServer(app);
  attachSocket(server);

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`[api] KindBridge API listening on http://0.0.0.0:${config.port}`);
    console.log(`[api] storage: ${kind}${kind === 'memory' ? ' (demo data seeded, resets on restart)' : ''}`);
  });

  const shutdown = (signal) => {
    console.log(`\n[api] ${signal} received, shutting down`);
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[api] failed to start:', error);
  process.exit(1);
});

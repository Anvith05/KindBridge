import 'dotenv/config';

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';

function list(value, fallback) {
  return (value ?? fallback)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const jwtSecret = process.env.JWT_SECRET ?? 'kindbridge-dev-secret-do-not-use-in-production';

if (isProd && !process.env.JWT_SECRET) {
  throw new Error(
    'JWT_SECRET is required in production. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"'
  );
}

export const config = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT ?? 5000),
  // The service key, not the anon key: RLS is on with no policies, so only the
  // service role can read or write. Never expose this to the browser.
  supabase: {
    url: (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
    key: (process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_KEY ?? '').trim(),
  },
  jwt: {
    secret: jwtSecret,
    expiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  },
  corsOrigins: list(
    process.env.CORS_ORIGINS,
    isProd ? '' : 'http://localhost:3000,http://127.0.0.1:3000'
  ),
  searchRadiusKm: Number(process.env.SEARCH_RADIUS_KM ?? 15),
  ads: {
    rewardRupees: Number(process.env.AD_REWARD_RUPEES ?? 2),
    dailyLimit: Number(process.env.AD_DAILY_LIMIT ?? 20),
    slots: ['slot-1', 'slot-2', 'slot-3'],
  },
  demoData: (process.env.SEED_DEMO_DATA ?? 'true') === 'true',
  // One path for both worlds: the Express server and the Vercel function serve
  // Socket.IO on /api/socket, which the Next rewrite already forwards locally.
  socketPath: '/api/socket',
  upload: {
    // Vercel rejects function request bodies over 4.5 MB, so deployments there
    // set UPLOAD_MAX_MB=4. A long-lived host (Render, a VM) can keep 5.
    maxBytes: Number(process.env.UPLOAD_MAX_MB ?? 5) * 1024 * 1024,
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
  },
};

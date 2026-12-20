import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config.js';
import { HttpError, asyncHandler } from './lib/http.js';
import { isOriginAllowed } from './lib/cors.js';
import authRoutes from './routes/auth.js';
import donationRoutes from './routes/donations.js';
import requestRoutes from './routes/requests.js';
import deliveryRoutes from './routes/deliveries.js';
import volunteerRoutes from './routes/volunteers.js';
import adminRoutes from './routes/admin.js';
import notificationRoutes from './routes/notifications.js';
import adWatchRoutes from './routes/adWatch.js';
import locationRoutes from './routes/locations.js';

export function createApp({ repo, kind = 'memory' }) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));

  if (config.isProd && config.corsOrigins.length === 0) {
    console.warn('[cors] CORS_ORIGINS is empty — browser requests from your front end will be blocked.');
  }

  app.use(
    cors({
      origin(origin, callback) {
        // Entries may be exact origins or globs, e.g. https://*.vercel.app
        const allowed = isOriginAllowed(origin, {
          patterns: config.corsOrigins,
          // Local dev with an unexpected port, or a sandbox preview URL.
          allowAll: !config.isProd,
        });
        return allowed ? callback(null, true) : callback(new Error('Not allowed by CORS'));
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));
  if (!config.isProd) app.use(morgan('dev'));

  // Public on purpose: this is what a deployment is checked with. `repo.ping`
  // reports what actually failed (connect / permission / embedded select)
  // instead of a generic 503, and exposes only counts.
  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const db = typeof repo.ping === 'function' ? await repo.ping() : { ok: true };
      if (db.ok !== false && typeof repo.selfCheck === 'function') {
        db.checks = await repo.selfCheck();
      }
      const failed = Object.entries(db.checks ?? {}).filter(([, value]) => value !== true);
      const healthy = db.ok !== false && failed.length === 0;
      res.status(healthy ? 200 : 503).json({
        status: healthy ? 'ok' : 'degraded',
        storage: kind,
        db,
      });
    })
  );

  app.use('/api/auth', authRoutes(repo));
  app.use('/api/donations', donationRoutes(repo));
  app.use('/api/requests', requestRoutes(repo));
  app.use('/api/deliveries', deliveryRoutes(repo));
  app.use('/api/volunteers', volunteerRoutes(repo));
  app.use('/api/admin', adminRoutes(repo));
  app.use('/api/notifications', notificationRoutes(repo));
  app.use('/api/ad-watch', adWatchRoutes(repo));
  app.use('/api/locations', locationRoutes());

  app.use((req, res) => {
    res.status(404).json({ error: `Cannot ${req.method} ${req.originalUrl}` });
  });

  // eslint-disable-next-line no-unused-vars -- Express needs the 4-arg signature
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, details: err.details });
    }

    if (err?.name === 'MulterError') {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `Image is too large (max ${Math.round(config.upload.maxBytes / 1024 / 1024)} MB)`
          : 'Upload failed, please try a different image';
      return res.status(status).json({ error: message });
    }

    if (err?.name === 'ValidationError') {
      return res.status(400).json({ error: err.message });
    }

    if (err?.code === 11000) {
      return res.status(409).json({ error: 'That email is already registered' });
    }

    if (err?.message === 'Not allowed by CORS') {
      return res.status(403).json({ error: 'Origin not allowed' });
    }

    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Malformed JSON body' });
    }

    console.error('[error]', err);
    return res
      .status(500)
      .json({ error: config.isProd ? 'Something went wrong' : String(err?.message ?? err) });
  });

  return app;
}

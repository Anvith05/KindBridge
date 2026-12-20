import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { HttpError, asyncHandler, parse } from '../lib/http.js';
import { requireAuth } from '../middleware/auth.js';

const watchSchema = z.object({
  adSlotId: z.enum(config.ads.slots, {
    errorMap: () => ({ message: 'Unknown ad slot' }),
  }),
});

const today = () => new Date().toISOString().slice(0, 10);

export default function adWatchRoutes(repo) {
  const router = Router();
  router.use(requireAuth(repo));

  router.get(
    '/stats',
    asyncHandler(async (req, res) => {
      res.json(await repo.userWatchStats(String(req.user._id)));
    })
  );

  router.get(
    '/global',
    asyncHandler(async (_req, res) => {
      res.json(await repo.globalWatchStats());
    })
  );

  router.get(
    '/leaderboard',
    asyncHandler(async (req, res) => {
      const weekly = req.query.period !== 'all-time';
      const since = weekly ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) : null;
      res.json(await repo.adLeaderboard({ since }));
    })
  );

  /**
   * Records a completed view. The reward is decided here, never by the client:
   * the UI's countdown is cosmetic and anyone can call this endpoint directly,
   * so the daily cap lives on the server.
   */
  router.post(
    '/watch',
    asyncHandler(async (req, res) => {
      const input = parse(watchSchema, req.body);
      const userId = String(req.user._id);
      const day = today();

      const watchedToday = await repo.watchesOnDay(userId, day);
      if (watchedToday >= config.ads.dailyLimit) {
        throw new HttpError(
          429,
          `Daily limit reached — you can watch ${config.ads.dailyLimit} ads per day`
        );
      }

      await repo.recordWatch({
        userId,
        adSlotId: input.adSlotId,
        amount: config.ads.rewardRupees,
        day,
      });

      const stats = await repo.userWatchStats(userId);

      res.status(201).json({
        ...stats,
        awarded: config.ads.rewardRupees,
        remainingToday: config.ads.dailyLimit - watchedToday - 1,
        message: `You earned ₹${config.ads.rewardRupees} for the KindBridge fund`,
      });
    })
  );

  return router;
}

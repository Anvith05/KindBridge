import { Router } from 'express';
import { asyncHandler } from '../lib/http.js';
import { requireAuth } from '../middleware/auth.js';

export default function notificationRoutes(repo) {
  const router = Router();
  router.use(requireAuth(repo));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      res.json(await repo.listNotifications(String(req.user._id), 50));
    })
  );

  router.get(
    '/unread-count',
    asyncHandler(async (req, res) => {
      res.json({ count: await repo.unreadCount(String(req.user._id)) });
    })
  );

  router.patch(
    '/read-all',
    asyncHandler(async (req, res) => {
      const updated = await repo.markAllNotificationsRead(String(req.user._id));
      res.json({ updated });
    })
  );

  router.patch(
    '/:id/read',
    asyncHandler(async (req, res) => {
      await repo.markNotificationRead(req.params.id, String(req.user._id));
      res.json({ updated: true });
    })
  );

  return router;
}

import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler, parse } from '../lib/http.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { notify } from '../services/notify.js';

const verifySchema = z.object({
  status: z.enum(['approved', 'rejected'], {
    errorMap: () => ({ message: 'Status must be approved or rejected' }),
  }),
});

const TYPE_TO_ROLE = { volunteers: 'volunteer', ngos: 'ngo' };

export default function adminRoutes(repo) {
  const router = Router();
  router.use(requireAuth(repo), requireRole('admin'));

  router.get(
    '/analytics',
    asyncHandler(async (_req, res) => {
      res.json(await repo.analytics());
    })
  );

  for (const [type, role] of Object.entries(TYPE_TO_ROLE)) {
    router.get(
      `/${type}`,
      asyncHandler(async (_req, res) => {
        res.json(await repo.listUsers({ role }));
      })
    );

    router.get(
      `/${type}/pending`,
      asyncHandler(async (_req, res) => {
        res.json(await repo.listUsers({ role, verificationStatus: 'pending' }));
      })
    );

    router.patch(
      `/${type}/:id/verify`,
      asyncHandler(async (req, res) => {
        const input = parse(verifySchema, req.body);

        const user = await repo.getUserById(req.params.id);
        if (!user) throw new HttpError(404, 'User not found');
        if (user.role !== role) {
          throw new HttpError(400, `That account is not an ${role === 'ngo' ? 'NGO' : 'volunteer'}`);
        }

        const updated = await repo.updateUser(user._id, { verificationStatus: input.status });

        await notify(repo, {
          userId: user._id,
          role,
          type: 'verification:update',
          message:
            input.status === 'approved'
              ? 'Your account has been verified — you can start now.'
              : 'Your verification was rejected. Please contact the KindBridge team.',
          data: { status: input.status },
          event: 'verification:update',
        });

        res.json({
          _id: String(updated._id),
          name: updated.name,
          role: updated.role,
          verificationStatus: updated.verificationStatus,
        });
      })
    );
  }

  return router;
}

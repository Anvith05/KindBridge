import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler, parse } from '../lib/http.js';
import { assertApproved, requireAuth, requireRole } from '../middleware/auth.js';
import { notify } from '../services/notify.js';
import { CATEGORIES } from './donations.js';

const createSchema = z.object({
  itemName: z.string().trim().min(2, 'What do you need?').max(120),
  category: z.enum(CATEGORIES, {
    errorMap: () => ({ message: `Category must be one of: ${CATEGORIES.join(', ')}` }),
  }),
  quantityNeeded: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(100_000),
  urgency: z.enum(['low', 'medium', 'high', 'critical']).optional().default('medium'),
  deadline: z.string().trim().optional(),
});

export default function requestRoutes(repo) {
  const router = Router();
  router.use(requireAuth(repo));

  /** Active requests from every NGO, plus the caller's own (any status). */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const viewerId = req.user.role === 'ngo' ? String(req.user._id) : null;
      res.json(await repo.listRequests({ viewerId }));
    })
  );

  router.post(
    '/',
    requireRole('ngo'),
    asyncHandler(async (req, res) => {
      assertApproved(req.user);
      const input = parse(createSchema, req.body);

      const request = await repo.createRequest({
        ngoId: String(req.user._id),
        itemName: input.itemName,
        category: input.category,
        quantityNeeded: input.quantityNeeded,
        urgency: input.urgency,
        deadline: input.deadline ? new Date(input.deadline) : undefined,
      });

      res.status(201).json(request);
    })
  );

  /** A donor pledges to fulfil a request. */
  router.post(
    '/:id/accept',
    requireRole('donor'),
    asyncHandler(async (req, res) => {
      const request = await repo.getRequest(req.params.id);
      if (!request) throw new HttpError(404, 'Request not found');
      if (request.status !== 'active') {
        throw new HttpError(400, 'This request has already been pledged or closed');
      }

      const updated = await repo.updateRequest(req.params.id, {
        status: 'pledged',
        pledgedBy: String(req.user._id),
      });

      await notify(repo, {
        userId: request.ngoId,
        role: 'ngo',
        type: 'request:pledged',
        message: `${req.user.name} has pledged to fulfil "${request.itemName}"`,
        data: { requestId: String(request._id) },
      });

      res.json(updated);
    })
  );

  /** The pledging donor marks it done. */
  router.patch(
    '/:id/fulfill',
    requireRole('donor'),
    asyncHandler(async (req, res) => {
      const request = await repo.getRequest(req.params.id);
      if (!request) throw new HttpError(404, 'Request not found');
      if (String(request.pledgedBy) !== String(req.user._id)) {
        throw new HttpError(403, 'Only the donor who pledged this request can fulfil it');
      }
      if (request.status === 'fulfilled') {
        throw new HttpError(400, 'This request is already fulfilled');
      }

      const updated = await repo.updateRequest(req.params.id, {
        status: 'fulfilled',
        fulfilledAt: new Date().toISOString(),
      });

      await notify(repo, {
        userId: request.ngoId,
        role: 'ngo',
        type: 'request:fulfilled',
        message: `"${request.itemName}" was marked fulfilled by ${req.user.name}`,
        data: { requestId: String(request._id) },
      });

      res.json(updated);
    })
  );

  router.delete(
    '/:id',
    requireRole('ngo', 'admin'),
    asyncHandler(async (req, res) => {
      const request = await repo.getRequest(req.params.id);
      if (!request) throw new HttpError(404, 'Request not found');
      if (req.user.role !== 'admin' && String(request.ngoId) !== String(req.user._id)) {
        throw new HttpError(403, 'You can only delete your own requests');
      }

      await repo.deleteRequest(req.params.id);

      if (request.pledgedBy) {
        await notify(repo, {
          userId: request.pledgedBy,
          role: 'donor',
          type: 'request:cancelled',
          message: `The NGO cancelled the request "${request.itemName}"`,
          data: { requestId: String(request._id) },
        });
      }

      res.json({ message: 'Request deleted' });
    })
  );

  return router;
}

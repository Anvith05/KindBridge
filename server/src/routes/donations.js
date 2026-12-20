import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler, parse } from '../lib/http.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { coordsForArea, point } from '../lib/location.js';

export const CATEGORIES = [
  'Clothing',
  'Food',
  'Books',
  'Furniture',
  'Electronics',
  'Toys',
  'Medical',
  'Other',
];

const createSchema = z.object({
  title: z.string().trim().min(3, 'Give the item a short title').max(120),
  category: z.enum(CATEGORIES, {
    errorMap: () => ({ message: `Category must be one of: ${CATEGORIES.join(', ')}` }),
  }),
  description: z.string().trim().max(1000).optional().default(''),
  // The web form still offers "heavily_used", so accept both spellings.
  condition: z.enum(['new', 'like_new', 'gently_used', 'heavily_used', 'used']).optional().default('gently_used'),
  pickupAddress: z.string().trim().min(5, 'Enter a pickup address').max(300),
  availabilityFrom: z.string().trim().optional(),
  availabilityTo: z.string().trim().optional(),
});

export default function donationRoutes(repo) {
  const router = Router();
  router.use(requireAuth(repo));

  /** Donor posts an item. */
  router.post(
    '/',
    requireRole('donor'),
    asyncHandler(async (req, res) => {
      const input = parse(createSchema, req.body);

      const area = coordsForArea(req.user.city, req.user.state);

      const donation = await repo.createDonation({
        donorId: String(req.user._id),
        title: input.title,
        category: input.category,
        description: input.description,
        condition: input.condition,
        pickupAddress: input.pickupAddress,
        availabilityFrom: input.availabilityFrom ? new Date(input.availabilityFrom) : undefined,
        availabilityTo: input.availabilityTo ? new Date(input.availabilityTo) : undefined,
        location: area ? point(area.lat, area.lng) : undefined,
      });

      res.status(201).json(donation);
    })
  );

  /** The donor's own items, including the pickup code once a volunteer is assigned. */
  router.get(
    '/my',
    requireRole('donor'),
    asyncHandler(async (req, res) => {
      res.json(await repo.listDonationsForDonor(String(req.user._id)));
    })
  );

  /** NGOs see available items plus anything already routed to them; admins see everything. */
  router.get(
    '/',
    requireRole('ngo', 'admin'),
    asyncHandler(async (req, res) => {
      const donations =
        req.user.role === 'admin'
          ? await repo.listDonationsForAdmin()
          : await repo.listDonationsForNgo(String(req.user._id));
      res.json(donations);
    })
  );

  router.delete(
    '/:id',
    requireRole('donor'),
    asyncHandler(async (req, res) => {
      const donation = await repo.getDonation(req.params.id);
      if (!donation) throw new HttpError(404, 'Donation not found');
      if (String(donation.donorId) !== String(req.user._id)) {
        throw new HttpError(403, 'You can only delete your own donations');
      }
      if (donation.status !== 'available') {
        throw new HttpError(400, 'Only donations that are still available can be deleted');
      }

      await repo.deleteDonation(req.params.id);
      res.json({ message: 'Donation deleted' });
    })
  );

  return router;
}

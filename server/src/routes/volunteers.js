import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { HttpError, asyncHandler, parse, publicUser } from '../lib/http.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { coordsForArea, coordsOf, findCity, formatAddress, point, statewide } from '../lib/location.js';

const locationSchema = z.object({
  city: z.string().trim().min(2, 'Choose your city').max(80),
  state: z.string().trim().min(2, 'Choose your state').max(80),
  locality: z.string().trim().max(160).optional().default(''),
});

export default function volunteerRoutes(repo) {
  const router = Router();
  router.use(requireAuth(repo));

  router.get(
    '/me',
    requireRole('volunteer'),
    asyncHandler(async (req, res) => {
      res.json(publicUser(req.user));
    })
  );

  /**
   * Save the volunteer's service area. The city is resolved to coordinates from
   * the bundled dataset so "nearby donations" works without a geocoding key.
   */
  router.patch(
    '/location',
    requireRole('volunteer'),
    asyncHandler(async (req, res) => {
      const input = parse(locationSchema, req.body);

      const hit = findCity(input.city, input.state);
      if (!hit) {
        const state = statewide(input.state);
        if (!state) throw new HttpError(400, 'Unknown state, please pick one from the list');
        if (!state.cities.some(([city]) => city.toLowerCase() === input.city.toLowerCase())) {
          throw new HttpError(400, `We do not have "${input.city}" in ${state.name} yet`);
        }
      }

      const area = coordsForArea(input.city, input.state);
      if (!area) throw new HttpError(400, 'Could not resolve that city');

      const presentAddress = formatAddress({
        locality: input.locality,
        city: area.city,
        state: area.state,
      });

      const updated = await repo.updateUser(req.user._id, {
        city: area.city,
        state: area.state,
        presentAddress,
        location: point(area.lat, area.lng),
      });

      res.json(publicUser(updated));
    })
  );

  /** Available donations within the configured radius of the volunteer. */
  router.get(
    '/nearby-donations',
    requireRole('volunteer'),
    asyncHandler(async (req, res) => {
      const origin = coordsOf(req.user.location);
      if (!origin) {
        res.json({ donations: [], radiusKm: config.searchRadiusKm, presentAddress: '' });
        return;
      }

      const donations = await repo.listNearbyDonations({
        origin,
        radiusKm: config.searchRadiusKm,
      });

      res.json({
        donations,
        radiusKm: config.searchRadiusKm,
        presentAddress: req.user.presentAddress ?? '',
      });
    })
  );

  router.get(
    '/leaderboard',
    requireRole('donor', 'volunteer', 'ngo', 'admin'),
    asyncHandler(async (req, res) => {
      res.json(await repo.topVolunteers(20));
    })
  );

  return router;
}

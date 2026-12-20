import { Router } from 'express';
import { citiesInState, searchCities, stateNames } from '../lib/location.js';

/**
 * Public reference data for the location picker. No auth: the picker is used
 * before an account exists (registration) as well.
 */
export default function locationRoutes() {
  const router = Router();

  router.get('/states', (_req, res) => {
    res.json(stateNames());
  });

  router.get('/cities', (req, res) => {
    res.json(citiesInState(req.query.state));
  });

  router.get('/search', (req, res) => {
    res.json(searchCities(req.query.q, 10));
  });

  return router;
}

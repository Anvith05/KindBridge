import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { HttpError, asyncHandler, parse, publicUser } from '../lib/http.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { coordsForArea, formatAddress, point } from '../lib/location.js';

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  phone: z.string().trim().min(8, 'Enter a valid phone number').max(20),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  city: z.string().trim().min(2, 'Enter your city').max(80),
  state: z.string().trim().max(80).optional(),
  role: z.enum(['donor', 'volunteer', 'ngo'], {
    errorMap: () => ({ message: 'Choose donor, volunteer or NGO' }),
  }),
  orgName: z.string().trim().max(120).optional(),
  address: z.string().trim().max(300).optional(),
  idType: z.string().trim().max(40).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});

const authPayload = (user) => ({
  _id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role,
  verificationStatus: user.verificationStatus,
  token: signToken(user),
});

export default function authRoutes(repo) {
  const router = Router();

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const input = parse(registerSchema, req.body);

      if (input.role === 'ngo' && (!input.orgName || !input.address)) {
        throw new HttpError(400, 'NGOs must provide an organisation name and address');
      }
      if (input.role === 'volunteer' && !input.idType) {
        throw new HttpError(400, 'Volunteers must provide an ID document type');
      }

      const existing = await repo.getUserByEmail(input.email);
      if (existing) throw new HttpError(409, 'An account with this email already exists');

      const area = coordsForArea(input.city, input.state);
      const passwordHash = await bcrypt.hash(input.password, 10);

      const user = await repo.createUser({
        name: input.name,
        email: input.email,
        phone: input.phone,
        passwordHash,
        role: input.role,
        city: area?.city || input.city,
        state: area?.state || input.state || '',
        address: input.address ?? '',
        orgName: input.orgName ?? '',
        idType: input.idType ?? '',
        location: area ? point(area.lat, area.lng) : undefined,
        presentAddress: formatAddress({
          city: area?.city || input.city,
          state: area?.state || input.state,
        }),
      });

      res.status(201).json(authPayload(user));
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const input = parse(loginSchema, req.body);

      const user = await repo.getUserByEmail(input.email);
      // Same message for "no such user" and "wrong password" on purpose.
      if (!user) throw new HttpError(401, 'Invalid email or password');

      const ok = await bcrypt.compare(input.password, user.passwordHash);
      if (!ok) throw new HttpError(401, 'Invalid email or password');

      res.json(authPayload(user));
    })
  );

  router.get(
    '/me',
    requireAuth(repo),
    asyncHandler(async (req, res) => {
      res.json(publicUser(req.user));
    })
  );

  return router;
}

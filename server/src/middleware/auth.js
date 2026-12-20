import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError, asyncHandler } from '../lib/http.js';

export function signToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn,
  });
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwt.secret);
}

/**
 * Populates req.user from the Bearer token.
 * The token only carries the id + role; the user is re-read on every request so
 * a deleted account or a role change takes effect immediately.
 */
export function requireAuth(repo) {
  return asyncHandler(async (req, _res, next) => {
    const [scheme, token] = String(req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new HttpError(401, 'Please sign in to continue');
    }

    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      throw new HttpError(401, 'Your session has expired, please sign in again');
    }

    const user = await repo.getUserById(payload.sub);
    if (!user) throw new HttpError(401, 'Your session has expired, please sign in again');

    req.user = user;
    next();
  });
}

export const requireRole = (...roles) =>
  asyncHandler(async (req, _res, next) => {
    if (!req.user) throw new HttpError(401, 'Please sign in to continue');
    if (!roles.includes(req.user.role)) {
      throw new HttpError(403, 'You do not have access to this resource');
    }
    next();
  });

/** Volunteers and NGOs must be approved by an admin before they can act. */
export function assertApproved(user) {
  if (user.role === 'donor' || user.role === 'admin') return;
  if (user.verificationStatus !== 'approved') {
    const who = user.role === 'ngo' ? 'NGO' : 'volunteer';
    throw new HttpError(
      403,
      `Your ${who} account is still awaiting admin approval. Try again once an admin verifies you.`
    );
  }
}

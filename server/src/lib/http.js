/** Small HTTP helpers shared by every route. */

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

/** Wrap an async route so rejected promises reach the error middleware. */
export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/**
 * Validate a payload with a zod schema and return the parsed value.
 * Zod errors become a 400 with a single readable message.
 */
export function parse(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
    throw new HttpError(400, `${where}${first?.message ?? 'Invalid request body'}`);
  }
  return result.data;
}

/** Build the public-facing shape of a user document (never leaks the hash). */
export function publicUser(user) {
  if (!user) return null;
  return {
    _id: String(user._id),
    name: user.name,
    email: user.email,
    phone: user.phone ?? '',
    role: user.role,
    city: user.city ?? '',
    state: user.state ?? '',
    address: user.address ?? '',
    orgName: user.orgName ?? '',
    idType: user.idType ?? '',
    verificationStatus: user.verificationStatus,
    rating: user.rating ?? 0,
    deliveryCount: user.deliveryCount ?? 0,
    points: user.points ?? 0,
    badge: user.badge ?? 'Newcomer',
    presentAddress: user.presentAddress ?? '',
    location: user.location?.coordinates?.length === 2 ? user.location : null,
    createdAt: user.createdAt,
  };
}

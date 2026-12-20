import crypto from 'node:crypto';

/** Four-digit hand-off code, matching the client's `maxLength={4}` inputs. */
export function newOtp() {
  return String(crypto.randomInt(0, 10_000)).padStart(4, '0');
}

/** Constant-time comparison so a wrong code cannot be brute-forced by timing. */
export function otpMatches(expected, received) {
  if (typeof expected !== 'string' || typeof received !== 'string') return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function badgeFor(deliveryCount) {
  if (deliveryCount >= 50) return 'Platinum';
  if (deliveryCount >= 25) return 'Gold';
  if (deliveryCount >= 10) return 'Silver';
  if (deliveryCount >= 3) return 'Bronze';
  return 'Newcomer';
}

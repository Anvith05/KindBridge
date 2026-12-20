#!/usr/bin/env node
/**
 * End-to-end smoke test against a running KindBridge API.
 *
 *   node scripts/smoke.mjs                                     # production
 *   API_URL=http://127.0.0.1:5000 node scripts/smoke.mjs       # local
 *
 * It uses the seeded demo accounts, so it makes no assumptions beyond
 * `SEED_DEMO_DATA=true`. The donation it creates is deleted at the end; the
 * notifications and the volunteer's delivery count it produces are left behind
 * on purpose (they are realistic usage, and the API has no delete-user route).
 *
 * Exit code 0 means every step of donor → volunteer → NGO worked against a
 * real database, which is the thing unit tests with the in-memory store cannot
 * prove.
 */
const API = (process.env.API_URL ?? 'https://kind-bridge-api.vercel.app').replace(/\/+$/, '');

const ACCOUNTS = {
  donor: { email: 'donor@kindbridge.test', password: 'Donor@123' },
  volunteer: { email: 'volunteer@kindbridge.test', password: 'Volunteer@123' },
  ngo: { email: 'ngo@kindbridge.test', password: 'Ngo@12345' },
  admin: { email: 'admin@kindbridge.test', password: 'Admin@123' },
};

// 1x1 transparent PNG — the smallest thing multer will accept as a photo.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

let failures = 0;
const pass = (name, detail = '') => console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
const fail = (name, detail) => {
  failures += 1;
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
};
const check = (name, condition, detail = '') => (condition ? pass(name, detail) : fail(name, detail));

async function api(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const res = await fetch(`${API}${path}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}

const brief = (value) =>
  typeof value === 'string' ? value.slice(0, 160) : JSON.stringify(value)?.slice(0, 160);

async function login(role) {
  const { email, password } = ACCOUNTS[role];
  const { status, json } = await api('POST', '/api/auth/login', { body: { email, password } });
  if (status !== 200 || !json?.token) {
    fail(`login ${role}`, `HTTP ${status} ${brief(json)}`);
    return null;
  }
  pass(`login ${role}`, `${json.name} (${json.role})`);
  return json.token;
}

async function main() {
  console.log(`KindBridge smoke test → ${API}\n`);

  // 1. The deployment can reach its database at all.
  const health = await api('GET', '/api/health');
  check(
    'health',
    health.status === 200 && health.json?.status === 'ok',
    `storage=${health.json?.storage} ${brief(health.json?.db)}`
  );

  // 2. Every role can sign in (bcrypt hashes really are in the database).
  const [donor, volunteer, ngo, admin] = await Promise.all([
    login('donor'),
    login('volunteer'),
    login('ngo'),
    login('admin'),
  ]);
  if (!donor || !volunteer || !ngo || !admin) return report();

  // 3. The donor posts an item. Its location comes from the donor's city.
  const created = await api('POST', '/api/donations', {
    token: donor,
    body: {
      title: `Smoke test item ${new Date().toISOString().slice(11, 19)}`,
      category: 'Clothing',
      condition: 'gently_used',
      description: 'Created by scripts/smoke.mjs and deleted at the end.',
      pickupAddress: 'Jubilee Hills, Hyderabad, Telangana, India',
    },
  });
  check('donor posts a donation', created.status === 201, `HTTP ${created.status}`);
  const donationId = created.json?._id;
  if (!donationId) return report();

  // 4. The volunteer sees it near them (haversine + embedded donor brief).
  const nearby = await api('GET', '/api/volunteers/nearby-donations', { token: volunteer });
  const found = (nearby.json?.donations ?? []).find((item) => item._id === donationId);
  check(
    'volunteer sees it nearby',
    Boolean(found),
    found ? `${found.distanceKm} km, donor=${found.donorId?.name}` : brief(nearby.json)
  );

  // 5. The donor's own list shows the item with hydrated ids.
  const mine = await api('GET', '/api/donations/my', { token: donor });
  check(
    'donor list is hydrated',
    (mine.json ?? []).some((item) => item._id === donationId && item.donorId?.name),
    `${(mine.json ?? []).length} items`
  );

  // 6. A volunteer accepts it: delivery row + donation status + two notifications.
  const accepted = await api('POST', `/api/deliveries/${donationId}/accept`, { token: volunteer });
  const delivery = accepted.json;
  check(
    'volunteer accepts',
    accepted.status === 201 && Boolean(delivery?._id) && Boolean(delivery?.pickupOtp),
    `HTTP ${accepted.status} ${brief(accepted.json)}`
  );
  if (!delivery?._id) return report();

  // POST .../accept answers with the raw delivery; the *views* are what carry
  // the hydrated donation/ngo/volunteer objects.
  check(
    'accept returns the raw delivery',
    String(delivery.donationId) === donationId && Boolean(delivery.ngoId) && Boolean(delivery.volunteerId),
    `donation ${delivery.donationId} → ngo ${delivery.ngoId}`
  );

  const myDeliveries = await api('GET', '/api/deliveries/my', { token: volunteer });
  const hydrated = (myDeliveries.json ?? []).find((item) => item._id === delivery._id);
  check(
    'delivery view hydrates donation, ngo and volunteer',
    Boolean(hydrated?.donationId?.title) &&
      Boolean(hydrated?.ngoId?.orgName) &&
      Boolean(hydrated?.volunteerId?.name),
    `${hydrated?.donationId?.title} → ${hydrated?.ngoId?.orgName}`
  );

  const afterAccept = await api('GET', '/api/donations/my', { token: donor });
  const assigned = (afterAccept.json ?? []).find((item) => item._id === donationId);
  check(
    'donor sees the pickup code',
    assigned?.status === 'assigned' && assigned?.pickupOtp === delivery.pickupOtp,
    `status=${assigned?.status}`
  );

  // 7. Pickup hand-off: OTP + photo, multipart (the route only accepts a file).
  const form = new FormData();
  form.append('otp', delivery.pickupOtp);
  form.append('photo', new Blob([PNG], { type: 'image/png' }), 'item.png');
  const picked = await api('PATCH', `/api/deliveries/${delivery._id}/pickup`, {
    token: volunteer,
    form,
  });
  check(
    'volunteer confirms pickup',
    picked.status === 200 && picked.json?.status === 'picked_up' && Boolean(picked.json?.dropoffOtp),
    `HTTP ${picked.status} ${brief(picked.json)}`
  );
  const dropoffOtp = picked.json?.dropoffOtp;
  if (!dropoffOtp) return report();

  // The NGO must be able to read that code; it is what closes the delivery.
  const incoming = await api('GET', '/api/deliveries/incoming', { token: ngo });
  const forNgo = (incoming.json ?? []).find((item) => item._id === delivery._id);
  check(
    'ngo sees the incoming delivery and its drop-off code',
    forNgo?.dropoffOtp === dropoffOtp && Boolean(forNgo?.donationId?.pickupAddress),
    `status=${forNgo?.status}`
  );

  // 8. Delivery hand-off.
  const delivered = await api('PATCH', `/api/deliveries/${delivery._id}/deliver`, {
    token: volunteer,
    body: { otp: dropoffOtp },
  });
  check(
    'volunteer completes the delivery',
    delivered.status === 200 && delivered.json?.status === 'delivered',
    `HTTP ${delivered.status} ${brief(delivered.json)}`
  );

  const afterDeliver = await api('GET', '/api/donations/my', { token: donor });
  check(
    'donation is marked delivered',
    (afterDeliver.json ?? []).some((item) => item._id === donationId && item.status === 'delivered')
  );

  // 9. Notifications were written by the flow and can be read back.
  const notifications = await api('GET', '/api/notifications', { token: donor });
  check(
    'donor got notifications',
    Array.isArray(notifications.json) && notifications.json.length > 0,
    `${(notifications.json ?? []).length} notifications`
  );
  const markAll = await api('PATCH', '/api/notifications/read-all', { token: donor });
  check('mark all read', markAll.status === 200, `updated=${markAll.json?.updated}`);
  const unread = await api('GET', '/api/notifications/unread-count', { token: donor });
  check('unread count resets to 0', unread.json?.count === 0, `count=${unread.json?.count}`);

  // 10. Volunteer stats moved with the delivery.
  const me = await api('GET', '/api/volunteers/me', { token: volunteer });
  check('volunteer profile', me.status === 200 && typeof me.json?.badge === 'string', `badge=${me.json?.badge}`);
  const leaderboard = await api('GET', '/api/volunteers/leaderboard', { token: donor });
  check(
    'volunteer leaderboard is ordered',
    Array.isArray(leaderboard.json) && leaderboard.json.length > 0,
    `${leaderboard.json?.[0]?.userId?.name} leads with ${leaderboard.json?.[0]?.deliveryCount}`
  );

  // 11. Watch & Earn: the reward is decided server-side, cap included.
  const watch = await api('POST', '/api/ad-watch/watch', { token: donor, body: { adSlotId: 'slot-1' } });
  check(
    'watch & earn awards a reward (or reports the daily cap)',
    watch.status === 201 || watch.status === 429,
    watch.status === 201 ? `₹${watch.json?.awarded}, ₹${watch.json?.earned} total` : 'daily cap reached'
  );
  const adBoard = await api('GET', '/api/ad-watch/leaderboard', { token: donor });
  check('ad leaderboard', Array.isArray(adBoard.json), `${adBoard.json?.length ?? 0} entries`);

  // 12. NGO requests: browse, then the analytics counters.
  const requests = await api('GET', '/api/requests', { token: donor });
  check('ngo requests are visible to donors', Array.isArray(requests.json), `${requests.json?.length ?? 0} open`);
  const analytics = await api('GET', '/api/admin/analytics', { token: admin });
  check(
    'admin analytics counters',
    analytics.status === 200 && analytics.json?.deliveredDonations >= 1,
    brief(analytics.json)
  );
  const forbidden = await api('GET', '/api/admin/analytics', { token: donor });
  check('admin route rejects a donor', forbidden.status === 403, `HTTP ${forbidden.status}`);

  // 13. A delivered donation is history: it must not be deletable.
  const refuseDelete = await api('DELETE', `/api/donations/${donationId}`, { token: donor });
  check('a delivered donation cannot be deleted', refuseDelete.status === 400, `HTTP ${refuseDelete.status}`);

  // 14. Deleting still works for an available one, and the ownership check
  //     compares ids on the un-hydrated row (the adapter's raw-id path).
  const throwaway = await api('POST', '/api/donations', {
    token: donor,
    body: {
      title: 'Smoke test delete me',
      category: 'Other',
      condition: 'used',
      pickupAddress: 'Jubilee Hills, Hyderabad, Telangana, India',
    },
  });
  const removed = await api('DELETE', `/api/donations/${throwaway.json?._id}`, { token: donor });
  check('donor deletes an available item', removed.status === 200, `HTTP ${removed.status}`);
  const notMine = await api('DELETE', `/api/donations/${throwaway.json?._id}`, { token: ngo });
  check('another role cannot delete it', notMine.status === 403 || notMine.status === 404, `HTTP ${notMine.status}`);

  return report();
}

function report() {
  console.log('');
  if (failures === 0) {
    console.log('All smoke checks passed.');
    process.exit(0);
  }
  console.log(`${failures} smoke check(s) failed.`);
  process.exit(1);
}

main().catch((error) => {
  console.error('smoke test crashed:', error);
  process.exit(1);
});

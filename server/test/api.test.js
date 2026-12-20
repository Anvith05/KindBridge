import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { MemoryRepo } from '../src/db/memory.js';
import { createApp } from '../src/app.js';
import { seedDemoData } from '../src/seed.js';

const repo = new MemoryRepo();
await seedDemoData(repo, { quiet: true });
const app = createApp({ repo });

async function login(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(res.status, 200, `login failed for ${email}: ${JSON.stringify(res.body)}`);
  return { token: res.body.token, user: res.body };
}

const auth = (token) => ({ Authorization: `Bearer ${token}` });

test('health check reports the storage adapter', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('registration, duplicate email and login failures', async () => {
  const payload = {
    name: 'Test Donor',
    email: 'new-donor@example.com',
    phone: '+91 90000 00009',
    password: 'Secret123',
    city: 'Hyderabad',
    role: 'donor',
  };

  const created = await request(app).post('/api/auth/register').send(payload);
  assert.equal(created.status, 201);
  assert.ok(created.body.token);
  assert.equal(created.body.role, 'donor');

  const duplicate = await request(app).post('/api/auth/register').send(payload);
  assert.equal(duplicate.status, 409);

  const badPassword = await request(app)
    .post('/api/auth/login')
    .send({ email: payload.email, password: 'wrong' });
  assert.equal(badPassword.status, 401);

  const unknown = await request(app)
    .post('/api/auth/login')
    .send({ email: 'nobody@example.com', password: 'Secret123' });
  assert.equal(unknown.status, 401, 'unknown email must not leak that the account is missing');
});

test('registration validates the role specific fields', async () => {
  const ngoWithoutOrg = await request(app).post('/api/auth/register').send({
    name: 'Bad NGO',
    email: 'bad-ngo@example.com',
    phone: '+91 90000 00010',
    password: 'Secret123',
    city: 'Hyderabad',
    role: 'ngo',
  });
  assert.equal(ngoWithoutOrg.status, 400);

  const badPassword = await request(app).post('/api/auth/register').send({
    name: 'Short Pass',
    email: 'short@example.com',
    phone: '+91 90000 00011',
    password: '123',
    city: 'Hyderabad',
    role: 'donor',
  });
  assert.equal(badPassword.status, 400);
});

test('/api/auth/me requires a token', async () => {
  assert.equal((await request(app).get('/api/auth/me')).status, 401);

  const { token, user } = await login('donor@kindbridge.test', 'Donor@123');
  const me = await request(app).get('/api/auth/me').set(auth(token));
  assert.equal(me.status, 200);
  assert.equal(me.body._id, user._id);
  assert.equal(me.body.passwordHash, undefined, 'never leak the password hash');
});

test('a donation cannot be posted with an invalid category', async () => {
  const { token } = await login('donor@kindbridge.test', 'Donor@123');
  const res = await request(app)
    .post('/api/donations')
    .set(auth(token))
    .send({ title: 'Old sofa', category: 'Spaceships', pickupAddress: 'Jubilee Hills' });
  assert.equal(res.status, 400);
});

test('location catalogue serves states, cities and search', async () => {
  const states = await request(app).get('/api/locations/states');
  assert.equal(states.status, 200);
  assert.ok(states.body.includes('Telangana'));

  const cities = await request(app).get('/api/locations/cities').query({ state: 'Kerala' });
  assert.ok(cities.body.some((c) => c.city === 'Kochi'));

  const search = await request(app).get('/api/locations/search').query({ q: 'hyder' });
  assert.equal(search.body[0].city, 'Hyderabad');
  assert.equal(search.body[0].state, 'Telangana');
});

test('full donation → pickup → delivery hand-off', async () => {
  const donor = await login('donor@kindbridge.test', 'Donor@123');
  const volunteer = await login('volunteer@kindbridge.test', 'Volunteer@123');
  const ngo = await login('ngo@kindbridge.test', 'Ngo@12345');

  // Donor posts an item.
  const created = await request(app)
    .post('/api/donations')
    .set(auth(donor.token))
    .send({
      title: 'Cycle for a student',
      category: 'Other',
      condition: 'gently_used',
      pickupAddress: 'Jubilee Hills, Hyderabad',
    });
  assert.equal(created.status, 201);
  const donationId = created.body._id;

  // Volunteer only sees it once their service area is set.
  await request(app)
    .patch('/api/volunteers/location')
    .set(auth(volunteer.token))
    .send({ city: 'Hyderabad', state: 'Telangana', locality: 'Banjara Hills' })
    .expect(200);

  const nearby = await request(app)
    .get('/api/volunteers/nearby-donations')
    .set(auth(volunteer.token));
  assert.equal(nearby.status, 200);
  assert.ok(
    nearby.body.donations.some((d) => d._id === donationId),
    'the new donation should be within the radius'
  );

  // Volunteer accepts.
  const accepted = await request(app)
    .post(`/api/deliveries/${donationId}/accept`)
    .set(auth(volunteer.token));
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  const deliveryId = accepted.body._id;

  // A second volunteer cannot take the same item.
  const volunteers = await request(app)
    .post('/api/auth/login')
    .send({ email: 'volunteer2@kindbridge.test', password: 'Volunteer@123' });
  const second = await request(app)
    .post(`/api/deliveries/${donationId}/accept`)
    .set(auth(volunteers.body.token));
  assert.equal(second.status, 409);

  // The donor can see the pickup code.
  const mine = await request(app).get('/api/donations/my').set(auth(donor.token));
  const mineDonation = mine.body.find((d) => d._id === donationId);
  assert.equal(mineDonation.status, 'assigned');
  assert.match(mineDonation.pickupOtp, /^\d{4}$/);

  // Wrong code is rejected, and a photo is mandatory.
  const wrongOtp = await request(app)
    .patch(`/api/deliveries/${deliveryId}/pickup`)
    .set(auth(volunteer.token))
    .field('otp', mineDonation.pickupOtp === '0000' ? '1111' : '0000')
    .attach('photo', Buffer.from('not-a-real-png'), {
      filename: 'item.png',
      contentType: 'image/png',
    });
  assert.equal(wrongOtp.status, 400);

  const noPhoto = await request(app)
    .patch(`/api/deliveries/${deliveryId}/pickup`)
    .set(auth(volunteer.token))
    .field('otp', mineDonation.pickupOtp);
  assert.equal(noPhoto.status, 400);

  // Correct code + photo.
  const picked = await request(app)
    .patch(`/api/deliveries/${deliveryId}/pickup`)
    .set(auth(volunteer.token))
    .field('otp', mineDonation.pickupOtp)
    .attach('photo', Buffer.from('fake-image-bytes'), {
      filename: 'item.png',
      contentType: 'image/png',
    });
  assert.equal(picked.status, 200, JSON.stringify(picked.body));
  assert.match(picked.body.dropoffOtp, /^\d{4}$/);

  // The NGO receives the item and sees its own drop-off code.
  const incoming = await request(app).get('/api/deliveries/incoming').set(auth(ngo.token));
  const incomingDelivery = incoming.body.find((d) => d._id === deliveryId);
  assert.ok(incomingDelivery, 'the NGO should see the incoming delivery');
  assert.equal(incomingDelivery.dropoffOtp, picked.body.dropoffOtp);
  assert.match(incomingDelivery.pickupPhoto, /^data:image\/png;base64,/);

  // Delivering without pickup is impossible; with a wrong code it fails.
  const wrongDropoff = await request(app)
    .patch(`/api/deliveries/${deliveryId}/deliver`)
    .set(auth(volunteer.token))
    .send({ otp: picked.body.dropoffOtp === '0000' ? '1111' : '0000' });
  assert.equal(wrongDropoff.status, 400);

  const delivered = await request(app)
    .patch(`/api/deliveries/${deliveryId}/deliver`)
    .set(auth(volunteer.token))
    .send({ otp: picked.body.dropoffOtp });
  assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
  assert.equal(delivered.body.status, 'delivered');

  // The item is no longer available and the volunteer is credited once.
  const mineAfter = await request(app).get('/api/donations/my').set(auth(donor.token));
  assert.equal(mineAfter.body.find((d) => d._id === donationId).status, 'delivered');

  const profile = await request(app).get('/api/volunteers/me').set(auth(volunteer.token));
  assert.equal(profile.body.deliveryCount, 10, 'seeded 9 deliveries + this one');
  assert.equal(profile.body.badge, 'Silver');

  // A duplicate accept is impossible now.
  const replay = await request(app)
    .post(`/api/deliveries/${donationId}/accept`)
    .set(auth(volunteer.token));
  assert.equal(replay.status, 409);
});

test('unverified volunteers are blocked until an admin approves them', async () => {
  const pending = await login('pending-volunteer@kindbridge.test', 'Volunteer@123');
  const admin = await login('admin@kindbridge.test', 'Admin@123');

  const blocked = await request(app)
    .post('/api/deliveries/anything/accept')
    .set(auth(pending.token));
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /awaiting admin approval/);

  const queue = await request(app)
    .get('/api/admin/volunteers/pending')
    .set(auth(admin.token));
  assert.equal(queue.status, 200);
  assert.ok(queue.body.some((u) => u.email === 'pending-volunteer@kindbridge.test'));

  const target = queue.body.find((u) => u.email === 'pending-volunteer@kindbridge.test');
  const approved = await request(app)
    .patch(`/api/admin/volunteers/${target._id}/verify`)
    .set(auth(admin.token))
    .send({ status: 'approved' });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.verificationStatus, 'approved');

  const afterApproval = await request(app)
    .post('/api/deliveries/does-not-exist/accept')
    .set(auth(pending.token));
  assert.equal(afterApproval.status, 404, 'verification no longer blocks them');
});

test('NGO request lifecycle', async () => {
  const ngo = await login('ngo@kindbridge.test', 'Ngo@12345');
  const donor = await login('donor@kindbridge.test', 'Donor@123');

  const created = await request(app)
    .post('/api/requests')
    .set(auth(ngo.token))
    .send({ itemName: 'Sanitary pads', category: 'Medical', quantityNeeded: 200, urgency: 'high' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const requestId = created.body._id;

  const pledged = await request(app)
    .post(`/api/requests/${requestId}/accept`)
    .set(auth(donor.token));
  assert.equal(pledged.status, 200);
  assert.equal(pledged.body.status, 'pledged');

  // Only the pledging donor may fulfil it.
  const otherDonor = await login('new-donor@example.com', 'Secret123');
  const notYours = await request(app)
    .patch(`/api/requests/${requestId}/fulfill`)
    .set(auth(otherDonor.token));
  assert.equal(notYours.status, 403);

  const fulfilled = await request(app)
    .patch(`/api/requests/${requestId}/fulfill`)
    .set(auth(donor.token));
  assert.equal(fulfilled.status, 200);
  assert.equal(fulfilled.body.status, 'fulfilled');
});

test('admin analytics and role protection', async () => {
  const admin = await login('admin@kindbridge.test', 'Admin@123');
  const donor = await login('donor@kindbridge.test', 'Donor@123');

  const analytics = await request(app).get('/api/admin/analytics').set(auth(admin.token));
  assert.equal(analytics.status, 200);
  assert.ok(analytics.body.totalUsers >= 6);
  assert.ok(analytics.body.deliveredDonations >= 1);

  const forbidden = await request(app).get('/api/admin/analytics').set(auth(donor.token));
  assert.equal(forbidden.status, 403);
});

test('watch & earn rewards, caps and leaderboard', async () => {
  const donor = await login('donor@kindbridge.test', 'Donor@123');

  const before = await request(app).get('/api/ad-watch/stats').set(auth(donor.token));
  assert.equal(before.status, 200);

  const watch = await request(app)
    .post('/api/ad-watch/watch')
    .set(auth(donor.token))
    .send({ adSlotId: 'slot-1' });
  assert.equal(watch.status, 201);
  assert.equal(watch.body.awarded, 2);
  assert.equal(watch.body.views, before.body.views + 1);

  const badSlot = await request(app)
    .post('/api/ad-watch/watch')
    .set(auth(donor.token))
    .send({ adSlotId: 'slot-999' });
  assert.equal(badSlot.status, 400);

  const leaderboard = await request(app)
    .get('/api/ad-watch/leaderboard')
    .query({ period: 'all-time' })
    .set(auth(donor.token));
  assert.equal(leaderboard.status, 200);
  assert.ok(leaderboard.body.length > 0);
  assert.ok('totalEarned' in leaderboard.body[0]);
  assert.ok('name' in leaderboard.body[0]);
});

test('the daily ad cap is enforced server-side', async () => {
  const fresh = await request(app).post('/api/auth/register').send({
    name: 'Ad Addict',
    email: 'ads@example.com',
    phone: '+91 90000 00012',
    password: 'Secret123',
    city: 'Pune',
    role: 'donor',
  });
  const token = fresh.body.token;

  let lastStatus = 0;
  for (let i = 0; i < 21; i += 1) {
    const res = await request(app)
      .post('/api/ad-watch/watch')
      .set(auth(token))
      .send({ adSlotId: 'slot-2' });
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429, 'the 21st watch of the day must be refused');
});

test('notifications are created for the donor and can be marked read', async () => {
  const donor = await login('donor@kindbridge.test', 'Donor@123');

  const list = await request(app).get('/api/notifications').set(auth(donor.token));
  assert.equal(list.status, 200);
  assert.ok(list.body.length > 0);

  const unread = await request(app)
    .get('/api/notifications/unread-count')
    .set(auth(donor.token));
  assert.ok(unread.body.count > 0);

  const first = list.body.find((n) => !n.isRead) ?? list.body[0];
  await request(app).patch(`/api/notifications/${first._id}/read`).set(auth(donor.token)).expect(200);

  await request(app).patch('/api/notifications/read-all').set(auth(donor.token)).expect(200);

  const after = await request(app).get('/api/notifications/unread-count').set(auth(donor.token));
  assert.equal(after.body.count, 0);
});

test('unknown routes return JSON 404, not HTML', async () => {
  const res = await request(app).get('/api/nope');
  assert.equal(res.status, 404);
  assert.ok(res.body.error);
});

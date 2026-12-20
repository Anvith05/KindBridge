/**
 * Supabase adapter tests.
 *
 * The mapper tests are pure — they run on every `npm test` with no credentials.
 * The live block at the bottom is skipped unless SUPABASE_URL and
 * SUPABASE_SERVICE_KEY are set, which is how the adapter is exercised against
 * a real project:
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node --test test/supabase.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseRepo, __internals as i } from '../src/db/supabase.js';

const row = {
  id: '0b7d1c1e-1111-4222-8333-444455556666',
  name: 'Asha Rao',
  email: 'asha@example.test',
  phone: '9876543210',
  password_hash: '$2a$10$hash',
  role: 'donor',
  city: 'Pune',
  state: 'Maharashtra',
  address: 'Kothrud',
  org_name: null,
  id_type: null,
  verification_status: 'approved',
  rating: '5.00',
  delivery_count: 0,
  points: 0,
  badge: 'Seedling',
  present_address: null,
  lat: 18.5074,
  lng: 73.8077,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

test('toUser turns a row into the camelCase user shape', () => {
  const user = i.toUser(row);
  assert.equal(user._id, row.id);
  assert.equal(user.passwordHash, '$2a$10$hash');
  assert.equal(user.rating, 5, 'numeric columns arrive as strings, the API uses numbers');
  assert.equal(user.deliveryCount, 0);
  assert.equal(user.verificationStatus, 'approved');
  assert.equal(user.createdAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(user.location, { type: 'Point', coordinates: [73.8077, 18.5074] });
  assert.equal(user.lat, undefined, 'lat/lng are folded into location');
});

test('toUser leaves location off when the row has no coordinates', () => {
  const user = i.toUser({ ...row, lat: null, lng: null });
  assert.equal(user.location, undefined);
});

const donationRow = {
  id: 'aaaaaaaa-1111-4222-8333-444455556666',
  donor_id: '0b7d1c1e-1111-4222-8333-444455556666',
  donor: { id: '0b7d1c1e-1111-4222-8333-444455556666', name: 'Asha Rao', phone: '9876543210' },
  ngo: null,
  title: 'Winter jacket',
  category: 'clothing',
  description: 'Warm',
  condition: 'gently_used',
  pickup_address: 'Kothrud, Pune',
  availability_from: '2026-01-02T04:00:00Z',
  availability_to: '2026-01-03T04:00:00Z',
  status: 'available',
  volunteer_id: null,
  ngo_id: null,
  drop_address: null,
  drop_ngo_name: null,
  pickup_otp: '4821',
  lat: 18.5074,
  lng: 73.8077,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

test('toDonation builds the embedded donor/ngo briefs', () => {
  const donation = i.toDonation(donationRow);
  assert.equal(donation._id, donationRow.id);
  assert.deepEqual(donation.donorId, {
    _id: row.id,
    name: 'Asha Rao',
    phone: '9876543210',
  });
  assert.equal(donation.ngoId, null);
  assert.equal(donation.pickupOtp, '4821');
  assert.deepEqual(donation.location, { type: 'Point', coordinates: [73.8077, 18.5074] });
});

test('toDonation keeps raw ids when not hydrated', () => {
  const donation = i.toDonation(donationRow, { hydrated: false });
  assert.equal(donation.donorId, donationRow.donor_id, 'ownership checks compare ids');
  assert.equal(donation.ngoId, null);
});

test('toDelivery hydrates donation, ngo and volunteer', () => {
  const delivery = i.toDelivery(
    {
      id: 'bbbbbbbb-1111-4222-8333-444455556666',
      donation_id: donationRow.id,
      donation: { ...donationRow, donor: donationRow.donor },
      volunteer: { id: 'cccccccc-1111-4222-8333-444455556666', name: 'Ravi', phone: '9000000000' },
      ngo: { id: 'dddddddd-1111-4222-8333-444455556666', org_name: 'Helping Hands', address: 'MG Road' },
      donor_id: donationRow.donor_id,
      ngo_id: 'dddddddd-1111-4222-8333-444455556666',
      volunteer_id: 'cccccccc-1111-4222-8333-444455556666',
      status: 'accepted',
      pickup_otp: '4821',
      dropoff_otp: '9911',
      pickup_photo: null,
      accepted_at: '2026-01-01T00:00:00Z',
      picked_up_at: null,
      delivered_at: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    { hydrated: true }
  );

  assert.deepEqual(delivery.donationId, {
    _id: donationRow.id,
    title: 'Winter jacket',
    category: 'clothing',
    condition: 'gently_used',
    pickupAddress: 'Kothrud, Pune',
    donorId: { _id: row.id, name: 'Asha Rao', phone: '9876543210' },
  });
  assert.equal(delivery.ngoId.orgName, 'Helping Hand' + 's');
  assert.equal(delivery.volunteerId.name, 'Ravi');
  assert.equal(delivery.dropoffOtp, '9911');
});

test('toRequest embeds the NGO summary the browse screen renders', () => {
  const request = i.toRequest({
    id: 'eeeeeeee-1111-4222-8333-444455556666',
    ngo_id: 'dddddddd-1111-4222-8333-444455556666',
    ngo: { id: 'dddddddd-1111-4222-8333-444455556666', org_name: 'Helping Hands', city: 'Pune' },
    item_name: 'Blankets',
    category: 'blankets',
    quantity_needed: 10,
    urgency: 'high',
    deadline: null,
    status: 'active',
    pledged_by: null,
    fulfilled_at: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });
  assert.deepEqual(request.ngoId, {
    _id: 'dddddddd-1111-4222-8333-444455556666',
    orgName: 'Helping Hands',
    city: 'Pune',
  });
  assert.equal(request.quantityNeeded, 10);
});

test('columns maps camelCase patches and folds location into lat/lng', () => {
  assert.deepEqual(
    i.columns(i.USER_PATCH, {
      verificationStatus: 'approved',
      presentAddress: 'Pune',
      location: { type: 'Point', coordinates: [73.8, 18.5] },
      _id: 'ignored',
      id: 'ignored-too',
    }),
    { verification_status: 'approved', present_address: 'Pune', lat: 18.5, lng: 73.8 }
  );
  assert.deepEqual(i.columns(i.USER_PATCH, { location: null }), { lat: null, lng: null });
  assert.deepEqual(i.columns(i.USER_PATCH, {}), {});
});

test('isUuid guards the cast, so a bad id is a 404 rather than a 500', () => {
  assert.equal(i.isUuid(row.id), true);
  assert.equal(i.isUuid('nope'), false);
  assert.equal(i.isUuid(undefined), false);
});

test('inserts reject a missing foreign key before ever hitting the network', async () => {
  // Regression: donor_id/ngo_id used to be dropped from the insert payload,
  // which surfaced as a Postgres not-null violation mid-seed.
  const repo = new SupabaseRepo({ url: 'https://example.supabase.co', key: 'unused' });
  await assert.rejects(() => repo.createDonation({ title: 'No donor' }), /donorId/);
  await assert.rejects(() => repo.createRequest({ itemName: 'No NGO' }), /ngoId/);
  await assert.rejects(() => repo.createDelivery({ donationId: 'x' }), /donationId/);
  await assert.rejects(() => repo.createNotification({ message: 'x' }), /userId/);
  await assert.rejects(() => repo.recordWatch({ amount: 2 }), /userId/);
});

/* ---------------------------------------------------------------- live run */

const live = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);

test(
  'live: donation → accept → pickup → deliver, plus notifications and watch rewards',
  { skip: live ? false : 'set SUPABASE_URL and SUPABASE_SERVICE_KEY to run against the real project' },
  async () => {
    const repo = new SupabaseRepo({
      url: process.env.SUPABASE_URL,
      key: process.env.SUPABASE_SERVICE_KEY,
    });
    const stamp = Date.now();
    const origin = { lat: 18.5204, lng: 73.8567 };

    const donor = await repo.createUser({
      name: 'Live Donor',
      email: `live-donor-${stamp}@kindbridge.test`,
      phone: `9${String(stamp).slice(-9)}`,
      passwordHash: 'x',
      role: 'donor',
      city: 'Pune',
      state: 'Maharashtra',
      address: 'Kothrud',
      location: { type: 'Point', coordinates: [origin.lng, origin.lat] },
    });
    assert.equal(donor.verificationStatus, 'approved');
    assert.equal(donor.rating, 5);

    const ngo = await repo.createUser({
      name: 'Live NGO Admin',
      email: `live-ngo-${stamp}@kindbridge.test`,
      phone: `8${String(stamp).slice(-9)}`,
      passwordHash: 'x',
      role: 'ngo',
      orgName: 'Live NGO',
      city: 'Pune',
      verificationStatus: 'pending',
    });
    assert.equal(ngo.verificationStatus, 'pending', 'NGOs start unverified');

    const volunteer = await repo.createUser({
      name: 'Live Volunteer',
      email: `live-vol-${stamp}@kindbridge.test`,
      phone: `7${String(stamp).slice(-9)}`,
      passwordHash: 'x',
      role: 'volunteer',
      city: 'Pune',
    });
    await repo.updateUser(volunteer._id, { verificationStatus: 'approved' });

    const donation = await repo.createDonation({
      donorId: donor._id,
      title: 'Live test jacket',
      category: 'clothing',
      condition: 'gently_used',
      pickupAddress: 'Kothrud, Pune',
      availabilityFrom: new Date().toISOString(),
      location: { type: 'Point', coordinates: [origin.lng, origin.lat] },
    });
    assert.equal(donation.status, 'available');

    const nearby = await repo.listNearbyDonations({ origin, radiusKm: 15 });
    const found = nearby.find((item) => item._id === donation._id);
    assert.ok(found, 'the donation is discoverable near its pickup point');
    assert.equal(found.distanceKm, 0);

    await repo.updateDonation(donation._id, { ngoId: ngo._id, status: 'accepted' });

    const delivery = await repo.createDelivery({
      donationId: donation._id,
      volunteerId: volunteer._id,
      donorId: donor._id,
      ngoId: ngo._id,
      pickupOtp: '4821',
    });
    assert.equal(delivery.status, 'accepted');

    const active = await repo.getActiveDeliveryForDonation(donation._id);
    assert.equal(active._id, delivery._id);

    await repo.updateDelivery(delivery._id, { status: 'picked_up', pickedUpAt: new Date().toISOString() });
    await repo.updateDelivery(delivery._id, {
      status: 'delivered',
      deliveredAt: new Date().toISOString(),
    });
    const view = await repo.getDeliveryView(delivery._id);
    assert.equal(view.status, 'delivered');
    assert.equal(view.donationId.title, 'Live test jacket');
    assert.equal(view.volunteerId.name, 'Live Volunteer');
    assert.equal(view.ngoId.orgName, 'Live NGO');

    const mine = await repo.listVolunteerDeliveries(volunteer._id);
    assert.equal(mine.length, 1);
    const ngoList = await repo.listNgoDeliveries(ngo._id);
    assert.ok(ngoList.some((item) => item._id === delivery._id));

    const notification = await repo.createNotification({
      userId: volunteer._id,
      role: 'volunteer',
      type: 'delivery',
      message: 'Pickup confirmed',
      data: { donationId: donation._id },
    });
    assert.equal(await repo.unreadCount(volunteer._id), 1);
    assert.equal((await repo.listNotifications(volunteer._id)).length, 1);
    assert.equal(await repo.markNotificationRead(notification._id, donor._id), false, 'not yours');
    assert.equal(await repo.markAllNotificationsRead(volunteer._id), 1);
    assert.equal(await repo.unreadCount(volunteer._id), 0);

    const day = new Date().toISOString().slice(0, 10);
    await repo.recordWatch({ userId: volunteer._id, adSlotId: 'slot-1', amount: 2, day });
    assert.equal(await repo.watchesOnDay(volunteer._id, day), 1);
    const stats = await repo.userWatchStats(volunteer._id);
    assert.equal(stats.views, 1);
    assert.equal(stats.earned, 2);
    assert.ok((await repo.globalWatchStats()).globalViews >= 1);
    const leaderboard = await repo.adLeaderboard({});
    assert.ok(leaderboard.some((entry) => entry.userId === volunteer._id));

    const counters = await repo.analytics();
    assert.ok(counters.totalUsers >= 3);
    assert.ok(counters.deliveredDonations >= 1);

    assert.ok((await repo.topVolunteers(5)).some((entry) => entry._id === volunteer._id));

    assert.equal((await repo.listUsers({ role: 'donor' })).some((u) => u.passwordHash), false);

    // Deleting the donation cascades to the delivery.
    assert.equal(await repo.deleteDonation(donation._id), true);
    assert.equal(await repo.getDeliveryView(delivery._id), null);
  }
);

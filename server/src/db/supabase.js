/**
 * Supabase (Postgres) store.
 *
 * Implements exactly the same interface as ./memory.js, so no route, no seed and
 * no test had to change when MongoDB was replaced.
 *
 * Access goes through PostgREST with the service key rather than a Postgres
 * connection string: the direct host is IPv6-only for new Supabase projects and
 * the pooler hostname varies by region, both of which are avoidable failure
 * modes from a serverless function. RLS is enabled on every table with no
 * policies, so the service key is the only thing that can read or write.
 *
 * Shapes: rows are snake_case with uuid ids, the API speaks camelCase with
 * `_id`. The mappers below are the only place that translation happens, and
 * they also turn `lat`/`lng` columns back into the GeoJSON `location` the rest
 * of the code expects.
 */
import { createClient } from '@supabase/supabase-js';
import { coordsOf, haversineKm, point } from '../lib/location.js';
import { badgeFor } from '../lib/otp.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === 'string' && UUID.test(value);
const iso = (value) => (value == null ? value : new Date(value).toISOString());

function requireId(value, field) {
  if (!isUuid(value)) throw new Error(`Supabase insert is missing a valid '${field}'`);
}
const num = (value) => (value == null ? value : Number(value));

/** PostgREST returns { data, error } — turn the error into a thrown one. */
function unwrap({ data, error }) {
  if (error) {
    const wrapped = new Error(error.message ?? 'Supabase request failed');
    wrapped.code = error.code;
    wrapped.details = error.details;
    throw wrapped;
  }
  return data;
}

const USER_COLUMNS =
  'id,name,email,phone,password_hash,role,city,state,address,org_name,id_type,' +
  'verification_status,rating,delivery_count,points,badge,present_address,lat,lng,created_at,updated_at';

// `donor:users!donations_donor_id_fkey` disambiguates the three FKs to users.
const DONATION_SELECT = `*,donor:users!donations_donor_id_fkey(id,name,phone),ngo:users!donations_ngo_id_fkey(id,org_name,address)`;
const DELIVERY_SELECT =
  '*,donation:donations!deliveries_donation_id_fkey(*,donor:users!donations_donor_id_fkey(id,name,phone)),' +
  'ngo:users!deliveries_ngo_id_fkey(id,org_name,address),' +
  'volunteer:users!deliveries_volunteer_id_fkey(id,name,phone)';
const REQUEST_SELECT = '*,ngo:users!requests_ngo_id_fkey(id,org_name,city)';

/* ------------------------------------------------------------------ mappers */

function toUser(row) {
  if (!row) return null;
  const user = {
    _id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    city: row.city,
    state: row.state,
    address: row.address,
    orgName: row.org_name,
    idType: row.id_type,
    verificationStatus: row.verification_status,
    rating: num(row.rating),
    deliveryCount: row.delivery_count,
    points: row.points,
    badge: row.badge,
    presentAddress: row.present_address,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
  if (row.password_hash) user.passwordHash = row.password_hash;
  if (row.lat != null && row.lng != null) user.location = point(row.lat, row.lng);
  return user;
}

const donorBrief = (donor) =>
  donor ? { _id: donor.id, name: donor.name, phone: donor.phone } : null;

const ngoBrief = (ngo) =>
  ngo ? { _id: ngo.id, orgName: ngo.org_name, address: ngo.address } : null;

/**
 * `hydrated` controls whether `donorId`/`ngoId` become objects or stay ids.
 * Routes that only need an id (picking an NGO, checking ownership) get the raw
 * value, exactly like the Mongo adapter's un-populated reads.
 */
function toDonation(row, { hydrated = true } = {}) {
  if (!row) return null;
  const donation = {
    _id: row.id,
    donorId: hydrated ? donorBrief(row.donor) : row.donor_id,
    title: row.title,
    category: row.category,
    description: row.description,
    condition: row.condition,
    pickupAddress: row.pickup_address,
    availabilityFrom: iso(row.availability_from),
    availabilityTo: iso(row.availability_to),
    status: row.status,
    volunteerId: row.volunteer_id,
    ngoId: hydrated ? ngoBrief(row.ngo) : row.ngo_id,
    dropAddress: row.drop_address,
    dropNgoName: row.drop_ngo_name,
    pickupOtp: row.pickup_otp ?? null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
  if (row.lat != null && row.lng != null) donation.location = point(row.lat, row.lng);
  return donation;
}

function toDelivery(row, { hydrated = false } = {}) {
  if (!row) return null;
  const delivery = {
    _id: row.id,
    donationId: hydrated ? null : row.donation_id,
    volunteerId: hydrated ? row.volunteer : row.volunteer_id,
    donorId: row.donor_id,
    ngoId: hydrated ? row.ngo : row.ngo_id,
    status: row.status,
    pickupOtp: row.pickup_otp,
    dropoffOtp: row.dropoff_otp ?? null,
    pickupPhoto: row.pickup_photo ?? null,
    acceptedAt: iso(row.accepted_at),
    pickedUpAt: iso(row.picked_up_at),
    deliveredAt: iso(row.delivered_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };

  if (hydrated && row.donation) {
    delivery.donationId = {
      _id: row.donation.id,
      title: row.donation.title,
      category: row.donation.category,
      condition: row.donation.condition,
      pickupAddress: row.donation.pickup_address,
      donorId: donorBrief(row.donation.donor),
    };
  }
  if (hydrated) {
    delivery.ngoId = ngoBrief(row.ngo);
    delivery.volunteerId = row.volunteer
      ? { _id: row.volunteer.id, name: row.volunteer.name, phone: row.volunteer.phone }
      : null;
  }

  return delivery;
}

function toRequest(row, { hydrated = true } = {}) {
  if (!row) return null;
  return {
    _id: row.id,
    ngoId: hydrated && row.ngo ? { _id: row.ngo.id, orgName: row.ngo.org_name, city: row.ngo.city } : row.ngo_id,
    itemName: row.item_name,
    category: row.category,
    quantityNeeded: row.quantity_needed,
    urgency: row.urgency,
    deadline: iso(row.deadline),
    status: row.status,
    pledgedBy: row.pledged_by,
    fulfilledAt: iso(row.fulfilled_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function toNotification(row) {
  if (!row) return null;
  return {
    _id: row.id,
    userId: row.user_id,
    role: row.role,
    type: row.type,
    message: row.message,
    data: row.data ?? {},
    isRead: row.is_read,
    createdAt: iso(row.created_at),
  };
}

/* ------------------------------------------------------- patch translation */

const USER_PATCH = {
  name: 'name',
  email: 'email',
  phone: 'phone',
  role: 'role',
  city: 'city',
  state: 'state',
  address: 'address',
  orgName: 'org_name',
  idType: 'id_type',
  verificationStatus: 'verification_status',
  rating: 'rating',
  deliveryCount: 'delivery_count',
  points: 'points',
  badge: 'badge',
  presentAddress: 'present_address',
  passwordHash: 'password_hash',
};

const DONATION_PATCH = {
  title: 'title',
  category: 'category',
  description: 'description',
  condition: 'condition',
  pickupAddress: 'pickup_address',
  availabilityFrom: 'availability_from',
  availabilityTo: 'availability_to',
  status: 'status',
  volunteerId: 'volunteer_id',
  ngoId: 'ngo_id',
  dropAddress: 'drop_address',
  dropNgoName: 'drop_ngo_name',
  pickupOtp: 'pickup_otp',
};

const DELIVERY_PATCH = {
  status: 'status',
  dropoffOtp: 'dropoff_otp',
  pickupPhoto: 'pickup_photo',
  pickedUpAt: 'picked_up_at',
  deliveredAt: 'delivered_at',
};

const REQUEST_PATCH = {
  itemName: 'item_name',
  category: 'category',
  quantityNeeded: 'quantity_needed',
  urgency: 'urgency',
  deadline: 'deadline',
  status: 'status',
  pledgedBy: 'pledged_by',
  fulfilledAt: 'fulfilled_at',
};

/** Map a camelCase patch onto columns, ignoring unknown keys. */
function columns(dictionary, patch = {}) {
  const out = {};
  for (const [key, column] of Object.entries(dictionary)) {
    if (patch[key] !== undefined) out[column] = patch[key];
  }
  if (patch.location !== undefined) {
    const coords = coordsOf(patch.location);
    out.lat = coords?.lat ?? null;
    out.lng = coords?.lng ?? null;
  }
  return out;
}

/** Insert payload: crypto ids become columns, everything else is explicit. */
function userColumns(data) {
  const out = columns(USER_PATCH, data);
  out.email = String(data.email).toLowerCase();
  return out;
}

/* ------------------------------------------------------------------- repo */

export class SupabaseRepo {
  constructor({ url, key }) {
    this.client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  /**
   * Cheap capability check used by /api/health and by boot.
   *
   * Never throws: it reports what failed, so a misconfigured deployment says
   * "permission denied for table users" instead of "something went wrong".
   */
  async ping() {
    const out = { ok: false };
    try {
      const { count, error } = await this.client
        .from('users')
        .select('id', { count: 'exact', head: true });
      if (error) throw error;
      out.users = count ?? 0;

      // Embeds are the one PostgREST feature the whole app depends on, so the
      // health check exercises one rather than assuming it parses.
      const { error: joinError } = await this.client
        .from('donations')
        .select('id,donor:users!donations_donor_id_fkey(id,name)')
        .limit(1);
      if (joinError) {
        out.joinError = joinError.message;
        return out;
      }

      out.joins = true;
      out.ok = true;
      return out;
    } catch (error) {
      out.error = error.message;
      return out;
    }
  }

  /**
   * Read-only sweep of every PostgREST feature the routes depend on, so a
   * broken join or filter shows up in /api/health instead of on a user's
   * screen. One representative query per feature, each capped at a few rows.
   */
  async selfCheck() {
    // A well-formed uuid that matches nothing: it exercises the filters without
    // depending on which rows exist.
    const nowhere = '00000000-0000-4000-8000-000000000000';
    const checks = {};
    const run = async (name, fn) => {
      try {
        await fn();
        checks[name] = true;
      } catch (error) {
        checks[name] = error.message ?? String(error);
      }
    };

    await run('donations.list', () => this.listDonationsForAdmin());
    await run('donations.nearby', () =>
      this.listNearbyDonations({ origin: { lat: 17.39, lng: 78.49 }, radiusKm: 15 })
    );
    await run('donations.forNgo', () => this.listDonationsForNgo(nowhere));
    await run('requests.list', () => this.listRequests({ viewerId: nowhere }));
    await run('deliveries.list', () => this.listNgoDeliveries(nowhere));
    await run('users.leaderboard', () => this.topVolunteers(3));
    await run('analytics.rpc', () => this.analytics());
    await run('ad.leaderboard', () => this.adLeaderboard({}));

    return checks;
  }

  /* ---------------------------------------------------------------- users */

  async createUser(data) {
    const role = data.role;
    const payload = userColumns(data);
    payload.role = role;
    // Mirrors the other adapters: donors and admins are usable immediately,
    // volunteers and NGOs wait for an admin to approve them.
    payload.verification_status =
      role === 'volunteer' || role === 'ngo' ? 'pending' : 'approved';
    payload.badge = badgeFor(0);

    const row = unwrap(await this.client.from('users').insert(payload).select(USER_COLUMNS).single());
    return toUser(row);
  }

  async getUserById(id) {
    if (!isUuid(id)) return null;
    const { data, error } = await this.client
      .from('users')
      .select(USER_COLUMNS)
      .eq('id', id)
      .maybeSingle();
    if (error) unwrap({ error });
    return toUser(data);
  }

  async getUserByEmail(email) {
    const { data, error } = await this.client
      .from('users')
      .select(USER_COLUMNS)
      .eq('email', String(email).toLowerCase())
      .maybeSingle();
    if (error) unwrap({ error });
    return toUser(data);
  }

  async updateUser(id, patch) {
    if (!isUuid(id)) return null;
    const row = unwrap(
      await this.client
        .from('users')
        .update({ ...columns(USER_PATCH, patch), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select(USER_COLUMNS)
        .maybeSingle()
    );
    return toUser(row);
  }

  async listUsers({ role, verificationStatus } = {}) {
    let query = this.client
      .from('users')
      .select(USER_COLUMNS.replace('password_hash,', ''))
      .order('created_at', { ascending: false });
    if (role) query = query.eq('role', role);
    if (verificationStatus) query = query.eq('verification_status', verificationStatus);
    const rows = unwrap(await query);
    return rows.map(toUser);
  }

  async topVolunteers(limit = 20) {
    const rows = unwrap(
      await this.client
        .from('users')
        .select('id,name,delivery_count,rating,badge')
        .eq('role', 'volunteer')
        .order('delivery_count', { ascending: false })
        .order('rating', { ascending: false })
        .limit(limit)
    );
    return rows.map((row) => ({
      _id: row.id,
      userId: { _id: row.id, name: row.name },
      deliveryCount: row.delivery_count ?? 0,
      badge: row.badge ?? badgeFor(row.delivery_count ?? 0),
      rating: num(row.rating) ?? 0,
    }));
  }

  async analytics() {
    const data = unwrap(await this.client.rpc('kb_analytics'));
    return data ?? {};
  }

  /* ------------------------------------------------------------ donations */

  async createDonation(data) {
    requireId(data.donorId, 'donorId');
    const payload = columns(DONATION_PATCH, data);
    payload.donor_id = data.donorId;
    payload.status = 'available';
    const row = unwrap(
      await this.client.from('donations').insert(payload).select(DONATION_SELECT).single()
    );
    return toDonation(row);
  }

  async getDonation(id) {
    if (!isUuid(id)) return null;
    const { data, error } = await this.client
      .from('donations')
      .select(DONATION_SELECT)
      .eq('id', id)
      .maybeSingle();
    if (error) unwrap({ error });
    return toDonation(data, { hydrated: false });
  }

  async updateDonation(id, patch) {
    if (!isUuid(id)) return null;
    const row = unwrap(
      await this.client
        .from('donations')
        .update({ ...columns(DONATION_PATCH, patch), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select(DONATION_SELECT)
        .maybeSingle()
    );
    return toDonation(row, { hydrated: false });
  }

  async deleteDonation(id) {
    if (!isUuid(id)) return false;
    const rows = unwrap(await this.client.from('donations').delete().eq('id', id).select('id'));
    return rows.length > 0;
  }

  async listDonationsForDonor(donorId) {
    if (!isUuid(donorId)) return [];
    const rows = unwrap(
      await this.client
        .from('donations')
        .select(DONATION_SELECT)
        .eq('donor_id', donorId)
        .order('created_at', { ascending: false })
    );
    return rows.map((row) => toDonation(row));
  }

  async listDonationsForAdmin() {
    const rows = unwrap(
      await this.client.from('donations').select(DONATION_SELECT).order('created_at', { ascending: false })
    );
    return rows.map((row) => toDonation(row));
  }

  async listDonationsForNgo(ngoId) {
    let query = this.client.from('donations').select(DONATION_SELECT).order('created_at', { ascending: false });
    query = isUuid(ngoId)
      ? query.or(`status.eq.available,ngo_id.eq.${ngoId}`)
      : query.eq('status', 'available');
    const rows = unwrap(await query);
    return rows.map((row) => toDonation(row));
  }

  /**
   * Available donations within `radiusKm` of `origin`.
   *
   * PostgREST cannot do haversine, and PostGIS is not enabled on this project,
   * so a bounding fetch plus the shared haversine helper is both simpler and
   * accurate. The candidate set is capped; the UI only ever shows 50.
   */
  async listNearbyDonations({ origin, radiusKm }) {
    const rows = unwrap(
      await this.client
        .from('donations')
        .select(DONATION_SELECT)
        .eq('status', 'available')
        .not('lat', 'is', null)
        .not('lng', 'is', null)
        .limit(500)
    );

    return rows
      .map((row) => ({ row, distance: haversineKm(origin, { lat: row.lat, lng: row.lng }) }))
      .filter(({ distance }) => distance <= radiusKm)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 50)
      .map(({ row, distance }) => ({
        ...toDonation(row),
        distanceKm: Number(distance.toFixed(1)),
      }));
  }

  /* ----------------------------------------------------------- deliveries */

  async createDelivery(data) {
    for (const field of ['donationId', 'volunteerId', 'donorId', 'ngoId']) {
      requireId(data[field], field);
    }
    const row = unwrap(
      await this.client
        .from('deliveries')
        .insert({
          donation_id: data.donationId,
          volunteer_id: data.volunteerId,
          donor_id: data.donorId,
          ngo_id: data.ngoId,
          pickup_otp: data.pickupOtp,
        })
        .select(DELIVERY_SELECT)
        .single()
    );
    return toDelivery(row);
  }

  async updateDelivery(id, patch) {
    if (!isUuid(id)) return null;
    const row = unwrap(
      await this.client
        .from('deliveries')
        .update({ ...columns(DELIVERY_PATCH, patch), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select(DELIVERY_SELECT)
        .maybeSingle()
    );
    return toDelivery(row);
  }

  async getDeliveryView(id) {
    if (!isUuid(id)) return null;
    const { data, error } = await this.client
      .from('deliveries')
      .select(DELIVERY_SELECT)
      .eq('id', id)
      .maybeSingle();
    if (error) unwrap({ error });
    return toDelivery(data, { hydrated: true });
  }

  async getActiveDeliveryForDonation(donationId) {
    if (!isUuid(donationId)) return null;
    const { data, error } = await this.client
      .from('deliveries')
      .select(DELIVERY_SELECT)
      .eq('donation_id', donationId)
      .in('status', ['accepted', 'picked_up'])
      .limit(1)
      .maybeSingle();
    if (error) unwrap({ error });
    return toDelivery(data);
  }

  async listVolunteerDeliveries(volunteerId) {
    if (!isUuid(volunteerId)) return [];
    const rows = unwrap(
      await this.client
        .from('deliveries')
        .select(DELIVERY_SELECT)
        .eq('volunteer_id', volunteerId)
        .order('created_at', { ascending: false })
    );
    return rows.map((row) => toDelivery(row, { hydrated: true }));
  }

  async listNgoDeliveries(ngoId) {
    if (!isUuid(ngoId)) return [];
    const rows = unwrap(
      await this.client
        .from('deliveries')
        .select(DELIVERY_SELECT)
        .eq('ngo_id', ngoId)
        .in('status', ['accepted', 'picked_up', 'delivered'])
        .order('created_at', { ascending: false })
        .limit(50)
    );
    return rows.map((row) => toDelivery(row, { hydrated: true }));
  }

  /* ------------------------------------------------------------- requests */

  async createRequest(data) {
    requireId(data.ngoId, 'ngoId');
    const payload = columns(REQUEST_PATCH, data);
    payload.ngo_id = data.ngoId;
    payload.status = 'active';
    const row = unwrap(
      await this.client.from('requests').insert(payload).select(REQUEST_SELECT).single()
    );
    return toRequest(row, { hydrated: false });
  }

  async getRequest(id) {
    if (!isUuid(id)) return null;
    const { data, error } = await this.client
      .from('requests')
      .select(REQUEST_SELECT)
      .eq('id', id)
      .maybeSingle();
    if (error) unwrap({ error });
    return toRequest(data, { hydrated: false });
  }

  async updateRequest(id, patch) {
    if (!isUuid(id)) return null;
    const row = unwrap(
      await this.client
        .from('requests')
        .update({ ...columns(REQUEST_PATCH, patch), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select(REQUEST_SELECT)
        .maybeSingle()
    );
    return toRequest(row, { hydrated: false });
  }

  async deleteRequest(id) {
    if (!isUuid(id)) return false;
    const rows = unwrap(await this.client.from('requests').delete().eq('id', id).select('id'));
    return rows.length > 0;
  }

  async listRequests({ viewerId } = {}) {
    let query = this.client.from('requests').select(REQUEST_SELECT).order('created_at', { ascending: false });
    query = isUuid(viewerId)
      ? query.or(`status.eq.active,ngo_id.eq.${viewerId}`)
      : query.eq('status', 'active');
    const rows = unwrap(await query);
    return rows.map((row) => toRequest(row));
  }

  /* -------------------------------------------------------- notifications */

  async createNotification(data) {
    requireId(data.userId, 'userId');
    const row = unwrap(
      await this.client
        .from('notifications')
        .insert({
          user_id: data.userId,
          role: data.role ?? '',
          type: data.type,
          message: data.message,
          data: data.data ?? {},
        })
        .select('*')
        .single()
    );
    return toNotification(row);
  }

  async listNotifications(userId, limit = 50) {
    if (!isUuid(userId)) return [];
    const rows = unwrap(
      await this.client
        .from('notifications')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit)
    );
    return rows.map(toNotification);
  }

  async unreadCount(userId) {
    if (!isUuid(userId)) return 0;
    const { count, error } = await this.client
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('is_read', false);
    if (error) unwrap({ error });
    return count ?? 0;
  }

  async markNotificationRead(id, userId) {
    if (!isUuid(id) || !isUuid(userId)) return false;
    const rows = unwrap(
      await this.client
        .from('notifications')
        .update({ is_read: true, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .select('id')
    );
    return rows.length > 0;
  }

  async markAllNotificationsRead(userId) {
    if (!isUuid(userId)) return 0;
    const rows = unwrap(
      await this.client
        .from('notifications')
        .update({ is_read: true, updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('is_read', false)
        .select('id')
    );
    return rows.length;
  }

  /* ------------------------------------------------------------- ad watch */

  async recordWatch(data) {
    requireId(data.userId, 'userId');
    const row = unwrap(
      await this.client
        .from('ad_watches')
        .insert({
          user_id: data.userId,
          ad_slot_id: data.adSlotId,
          amount: data.amount,
          day: data.day,
        })
        .select('*')
        .single()
    );
    return {
      _id: row.id,
      userId: row.user_id,
      adSlotId: row.ad_slot_id,
      amount: num(row.amount),
      day: row.day,
      createdAt: iso(row.created_at),
    };
  }

  async watchesOnDay(userId, day) {
    if (!isUuid(userId)) return 0;
    const { count, error } = await this.client
      .from('ad_watches')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('day', day);
    if (error) unwrap({ error });
    return count ?? 0;
  }

  async userWatchStats(userId) {
    const data = unwrap(await this.client.rpc('kb_watch_stats', { p_user: isUuid(userId) ? userId : null }));
    return { earned: num(data?.earned) ?? 0, views: num(data?.views) ?? 0 };
  }

  async globalWatchStats() {
    const data = unwrap(await this.client.rpc('kb_watch_stats', { p_user: null }));
    return { globalEarned: num(data?.globalEarned) ?? 0, globalViews: num(data?.globalViews) ?? 0 };
  }

  async adLeaderboard({ since } = {}) {
    const rows = unwrap(
      await this.client.rpc('kb_ad_leaderboard', {
        p_since: since ? new Date(since).toISOString() : null,
        p_limit: 10,
      })
    );
    return rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      totalEarned: num(row.total_earned) ?? 0,
      totalViews: num(row.total_views) ?? 0,
    }));
  }
}

/** Row/column helpers, exported for the mapper unit tests (no network). */
export const __internals = {
  isUuid,
  columns,
  toUser,
  toDonation,
  toDelivery,
  toRequest,
  USER_PATCH,
  DONATION_PATCH,
  DELIVERY_PATCH,
  REQUEST_PATCH,
  USER_COLUMNS,
};

/**
 * In-memory store.
 *
 * Used when MONGODB_URI is empty. It exists so the API (and therefore the whole
 * UI) can be demoed with zero infrastructure — handy for local development and
 * for reviewers who just want to click around. Data disappears on restart, so
 * production must use MongoDB.
 *
 * It implements exactly the same interface as ./supabase.js.
 */
import crypto from 'node:crypto';
import { coordsOf, haversineKm } from '../lib/location.js';
import { badgeFor } from '../lib/otp.js';

const clone = (value) => (value == null ? value : structuredClone(value));
const now = () => new Date().toISOString();
const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt));

export class MemoryRepo {
  constructor() {
    this.users = [];
    this.donations = [];
    this.deliveries = [];
    this.requests = [];
    this.notifications = [];
    this.watches = [];
  }

  newId(prefix) {
    return `${prefix}_${crypto.randomBytes(9).toString('hex')}`;
  }

  /* ---------------------------------------------------------------- users */

  async createUser(data) {
    const user = {
      _id: this.newId('usr'),
      rating: 5,
      deliveryCount: 0,
      points: 0,
      badge: badgeFor(0),
      verificationStatus: data.role === 'volunteer' || data.role === 'ngo' ? 'pending' : 'approved',
      createdAt: now(),
      updatedAt: now(),
      ...data,
    };
    this.users.push(user);
    return clone(user);
  }

  async getUserById(id) {
    return clone(this.users.find((u) => u._id === id) ?? null);
  }

  async getUserByEmail(email) {
    const needle = String(email).toLowerCase();
    return clone(this.users.find((u) => u.email.toLowerCase() === needle) ?? null);
  }

  async updateUser(id, patch) {
    const user = this.users.find((u) => u._id === id);
    if (!user) return null;
    Object.assign(user, patch, { updatedAt: now() });
    return clone(user);
  }

  async listUsers({ role, verificationStatus } = {}) {
    return clone(
      this.users
        .filter((u) => (role ? u.role === role : true))
        .filter((u) => (verificationStatus ? u.verificationStatus === verificationStatus : true))
        .sort(byNewest)
        .map(({ passwordHash, ...rest }) => rest)
    );
  }

  async topVolunteers(limit = 20) {
    return this.users
      .filter((u) => u.role === 'volunteer')
      .sort((a, b) => b.deliveryCount - a.deliveryCount || b.rating - a.rating)
      .slice(0, limit)
      .map((u) => ({
        _id: u._id,
        userId: { _id: u._id, name: u.name },
        deliveryCount: u.deliveryCount,
        badge: u.badge,
        rating: u.rating,
      }));
  }

  /** Counters powering the admin dashboard. */
  async analytics() {
    const count = (list, fn) => list.filter(fn).length;
    return {
      totalUsers: this.users.length,
      totalDonors: count(this.users, (u) => u.role === 'donor'),
      totalVolunteers: count(this.users, (u) => u.role === 'volunteer'),
      totalNGOs: count(this.users, (u) => u.role === 'ngo'),
      pendingVolunteers: count(this.users, (u) => u.role === 'volunteer' && u.verificationStatus === 'pending'),
      pendingNGOs: count(this.users, (u) => u.role === 'ngo' && u.verificationStatus === 'pending'),
      totalDonations: this.donations.length,
      deliveredDonations: count(this.donations, (d) => d.status === 'delivered'),
      totalRequests: this.requests.length,
    };
  }

  /* ------------------------------------------------------------ donations */

  async createDonation(data) {
    const donation = {
      _id: this.newId('don'),
      status: 'available',
      createdAt: now(),
      updatedAt: now(),
      ...data,
    };
    this.donations.push(donation);
    return clone(donation);
  }

  async getDonation(id) {
    return clone(this.donations.find((d) => d._id === id) ?? null);
  }

  async updateDonation(id, patch) {
    const donation = this.donations.find((d) => d._id === id);
    if (!donation) return null;
    Object.assign(donation, patch, { updatedAt: now() });
    return clone(donation);
  }

  async deleteDonation(id) {
    const index = this.donations.findIndex((d) => d._id === id);
    if (index === -1) return false;
    this.donations.splice(index, 1);
    return true;
  }

  _donorBrief(id) {
    const user = this.users.find((u) => u._id === id);
    return user ? { _id: user._id, name: user.name, phone: user.phone } : null;
  }

  _ngoBrief(id) {
    const user = this.users.find((u) => u._id === id);
    return user ? { _id: user._id, orgName: user.orgName, address: user.address } : null;
  }

  _donationView(d) {
    return {
      ...clone(d),
      donorId: this._donorBrief(d.donorId),
      ngoId: d.ngoId ? this._ngoBrief(d.ngoId) : null,
    };
  }

  async listDonationsForDonor(donorId) {
    return this.donations
      .filter((d) => d.donorId === donorId)
      .sort(byNewest)
      .map((d) => ({ ...this._donationView(d), pickupOtp: d.pickupOtp ?? null }));
  }

  async listDonationsForAdmin() {
    return this.donations.sort(byNewest).map((d) => this._donationView(d));
  }

  async listDonationsForNgo(ngoId) {
    return this.donations
      .filter((d) => d.status === 'available' || d.ngoId === ngoId)
      .sort(byNewest)
      .map((d) => this._donationView(d));
  }

  async listNearbyDonations({ origin, radiusKm }) {
    const found = [];
    for (const donation of this.donations) {
      if (donation.status !== 'available') continue;
      const coords = coordsOf(donation.location);
      if (!coords) continue;
      const distanceKm = haversineKm(origin, coords);
      if (distanceKm > radiusKm) continue;
      found.push({
        ...this._donationView(donation),
        distanceKm: Number(distanceKm.toFixed(1)),
      });
    }
    return found.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, 50);
  }

  /* ----------------------------------------------------------- deliveries */

  async createDelivery(data) {
    const delivery = {
      _id: this.newId('del'),
      status: 'accepted',
      acceptedAt: now(),
      createdAt: now(),
      updatedAt: now(),
      ...data,
    };
    this.deliveries.push(delivery);
    return clone(delivery);
  }

  async updateDelivery(id, patch) {
    const delivery = this.deliveries.find((d) => d._id === id);
    if (!delivery) return null;
    Object.assign(delivery, patch, { updatedAt: now() });
    return clone(delivery);
  }

  _deliveryView(delivery) {
    const donation = this.donations.find((d) => d._id === delivery.donationId);
    return {
      ...clone(delivery),
      donationId: donation
        ? {
            _id: donation._id,
            title: donation.title,
            category: donation.category,
            condition: donation.condition,
            pickupAddress: donation.pickupAddress,
            donorId: this._donorBrief(donation.donorId),
          }
        : null,
      ngoId: delivery.ngoId ? this._ngoBrief(delivery.ngoId) : null,
      volunteerId: (() => {
        const user = this.users.find((u) => u._id === delivery.volunteerId);
        return user ? { _id: user._id, name: user.name, phone: user.phone } : null;
      })(),
    };
  }

  async getDeliveryView(id) {
    const delivery = this.deliveries.find((d) => d._id === id);
    return delivery ? this._deliveryView(delivery) : null;
  }

  async getActiveDeliveryForDonation(donationId) {
    return clone(
      this.deliveries.find(
        (d) => d.donationId === donationId && ['accepted', 'picked_up'].includes(d.status)
      ) ?? null
    );
  }

  async listVolunteerDeliveries(volunteerId) {
    return this.deliveries
      .filter((d) => d.volunteerId === volunteerId)
      .sort(byNewest)
      .map((d) => this._deliveryView(d));
  }

  async listNgoDeliveries(ngoId) {
    return this.deliveries
      .filter((d) => d.ngoId === ngoId && ['accepted', 'picked_up', 'delivered'].includes(d.status))
      .sort(byNewest)
      .slice(0, 50)
      .map((d) => this._deliveryView(d));
  }

  /* ------------------------------------------------------------- requests */

  async createRequest(data) {
    const request = {
      _id: this.newId('req'),
      status: 'active',
      createdAt: now(),
      updatedAt: now(),
      ...data,
    };
    this.requests.push(request);
    return clone(request);
  }

  async getRequest(id) {
    return clone(this.requests.find((r) => r._id === id) ?? null);
  }

  async updateRequest(id, patch) {
    const request = this.requests.find((r) => r._id === id);
    if (!request) return null;
    Object.assign(request, patch, { updatedAt: now() });
    return clone(request);
  }

  async deleteRequest(id) {
    const index = this.requests.findIndex((r) => r._id === id);
    if (index === -1) return false;
    this.requests.splice(index, 1);
    return true;
  }

  async listRequests({ viewerId } = {}) {
    return this.requests
      .filter((r) => r.status === 'active' || (viewerId ? r.ngoId === viewerId : false))
      .sort(byNewest)
      .map((r) => {
        const ngo = this.users.find((u) => u._id === r.ngoId);
        return {
          ...clone(r),
          ngoId: ngo ? { _id: ngo._id, orgName: ngo.orgName, city: ngo.city } : r.ngoId,
        };
      });
  }

  /* -------------------------------------------------------- notifications */

  async createNotification(data) {
    const notification = {
      _id: this.newId('ntf'),
      isRead: false,
      createdAt: now(),
      ...data,
    };
    this.notifications.push(notification);
    return clone(notification);
  }

  async listNotifications(userId, limit = 50) {
    return clone(
      this.notifications
        .filter((n) => n.userId === userId)
        .sort(byNewest)
        .slice(0, limit)
    );
  }

  async unreadCount(userId) {
    return this.notifications.filter((n) => n.userId === userId && !n.isRead).length;
  }

  async markNotificationRead(id, userId) {
    const notification = this.notifications.find((n) => n._id === id && n.userId === userId);
    if (!notification) return false;
    notification.isRead = true;
    return true;
  }

  async markAllNotificationsRead(userId) {
    let changed = 0;
    for (const notification of this.notifications) {
      if (notification.userId === userId && !notification.isRead) {
        notification.isRead = true;
        changed += 1;
      }
    }
    return changed;
  }

  /* ------------------------------------------------------------- ad watch */

  async recordWatch(data) {
    const watch = { _id: this.newId('adw'), createdAt: now(), ...data };
    this.watches.push(watch);
    return clone(watch);
  }

  async watchesOnDay(userId, day) {
    return this.watches.filter((w) => w.userId === userId && w.day === day).length;
  }

  async userWatchStats(userId) {
    const mine = this.watches.filter((w) => w.userId === userId);
    return {
      earned: mine.reduce((sum, w) => sum + w.amount, 0),
      views: mine.length,
    };
  }

  async globalWatchStats() {
    return {
      globalEarned: this.watches.reduce((sum, w) => sum + w.amount, 0),
      globalViews: this.watches.length,
    };
  }

  async adLeaderboard({ since }) {
    const totals = new Map();
    for (const watch of this.watches) {
      if (since && new Date(watch.createdAt) < since) continue;
      const current = totals.get(watch.userId) ?? { totalEarned: 0, totalViews: 0 };
      current.totalEarned += watch.amount;
      current.totalViews += 1;
      totals.set(watch.userId, current);
    }
    return [...totals.entries()]
      .map(([userId, stats]) => {
        const user = this.users.find((u) => u._id === userId);
        return { userId, name: user?.name ?? 'Supporter', ...stats };
      })
      .sort((a, b) => b.totalEarned - a.totalEarned)
      .slice(0, 10);
  }
}

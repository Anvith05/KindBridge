/**
 * MongoDB store (Mongoose). Used whenever MONGODB_URI is set.
 *
 * Implements exactly the same interface as ./memory.js, so routes never know
 * which one they are talking to.
 */
import mongoose from 'mongoose';
import { coordsOf, haversineKm } from '../lib/location.js';
import { badgeFor } from '../lib/otp.js';

const { Schema, model, models } = mongoose;

const pointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], default: undefined },
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    phone: { type: String, default: '' },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['donor', 'volunteer', 'ngo', 'admin'], required: true },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    address: { type: String, default: '' },
    orgName: { type: String, default: '' },
    idType: { type: String, default: '' },
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    rating: { type: Number, default: 5 },
    deliveryCount: { type: Number, default: 0 },
    points: { type: Number, default: 0 },
    badge: { type: String, default: 'Newcomer' },
    presentAddress: { type: String, default: '' },
    location: { type: pointSchema, default: undefined },
  },
  { timestamps: true }
);

userSchema.index({ location: '2dsphere' });

const donationSchema = new Schema(
  {
    donorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true },
    category: { type: String, required: true },
    description: { type: String, default: '' },
    condition: { type: String, default: 'gently_used' },
    pickupAddress: { type: String, required: true },
    availabilityFrom: { type: Date },
    availabilityTo: { type: Date },
    status: {
      type: String,
      enum: ['available', 'assigned', 'picked_up', 'delivered', 'cancelled'],
      default: 'available',
      index: true,
    },
    volunteerId: { type: Schema.Types.ObjectId, ref: 'User' },
    ngoId: { type: Schema.Types.ObjectId, ref: 'User' },
    dropAddress: { type: String, default: '' },
    dropNgoName: { type: String, default: '' },
    pickupOtp: { type: String, default: null },
    location: { type: pointSchema, default: undefined },
  },
  { timestamps: true }
);

const deliverySchema = new Schema(
  {
    donationId: { type: Schema.Types.ObjectId, ref: 'Donation', required: true, index: true },
    volunteerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    donorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    ngoId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: {
      type: String,
      enum: ['accepted', 'picked_up', 'delivered', 'cancelled'],
      default: 'accepted',
      index: true,
    },
    pickupOtp: { type: String, required: true },
    dropoffOtp: { type: String, default: null },
    pickupPhoto: { type: String, default: null },
    acceptedAt: { type: Date, default: Date.now },
    pickedUpAt: { type: Date },
    deliveredAt: { type: Date },
  },
  { timestamps: true }
);

const requestSchema = new Schema(
  {
    ngoId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    itemName: { type: String, required: true, trim: true },
    category: { type: String, required: true },
    quantityNeeded: { type: Number, required: true, min: 1 },
    urgency: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
    deadline: { type: Date },
    status: {
      type: String,
      enum: ['active', 'pledged', 'fulfilled', 'cancelled', 'expired'],
      default: 'active',
      index: true,
    },
    pledgedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    fulfilledAt: { type: Date },
  },
  { timestamps: true }
);

const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, default: '' },
    type: { type: String, required: true },
    message: { type: String, required: true },
    data: { type: Schema.Types.Mixed, default: {} },
    isRead: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const adWatchSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    adSlotId: { type: String, required: true },
    amount: { type: Number, required: true },
    day: { type: String, required: true, index: true },
  },
  { timestamps: true }
);

const User = models.User ?? model('User', userSchema);
const Donation = models.Donation ?? model('Donation', donationSchema);
const Delivery = models.Delivery ?? model('Delivery', deliverySchema);
const Request = models.Request ?? model('Request', requestSchema);
const Notification = models.Notification ?? model('Notification', notificationSchema);
const AdWatch = models.AdWatch ?? model('AdWatch', adWatchSchema);

const DONOR_FIELDS = 'name phone email';
const NGO_FIELDS = 'orgName address city phone email';

export class MongoRepo {
  /* ---------------------------------------------------------------- users */

  async createUser(data) {
    const verificationStatus =
      data.role === 'volunteer' || data.role === 'ngo' ? 'pending' : 'approved';
    return (await User.create({ ...data, verificationStatus })).toObject();
  }

  async getUserById(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    return User.findById(id).lean();
  }

  async getUserByEmail(email) {
    return User.findOne({ email: String(email).toLowerCase() }).lean();
  }

  async updateUser(id, patch) {
    return User.findByIdAndUpdate(id, patch, { new: true }).lean();
  }

  async listUsers({ role, verificationStatus } = {}) {
    const filter = {};
    if (role) filter.role = role;
    if (verificationStatus) filter.verificationStatus = verificationStatus;
    return User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).lean();
  }

  async topVolunteers(limit = 20) {
    const rows = await User.find({ role: 'volunteer' })
      .sort({ deliveryCount: -1, rating: -1 })
      .limit(limit)
      .lean();
    return rows.map((u) => ({
      _id: u._id,
      userId: { _id: u._id, name: u.name },
      deliveryCount: u.deliveryCount ?? 0,
      badge: u.badge ?? badgeFor(u.deliveryCount ?? 0),
      rating: u.rating ?? 0,
    }));
  }

  async analytics() {
    const [byRole, pendingVolunteers, pendingNGOs, totalDonations, deliveredDonations, totalRequests] =
      await Promise.all([
        User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
        User.countDocuments({ role: 'volunteer', verificationStatus: 'pending' }),
        User.countDocuments({ role: 'ngo', verificationStatus: 'pending' }),
        Donation.countDocuments({}),
        Donation.countDocuments({ status: 'delivered' }),
        Request.countDocuments({}),
      ]);

    const counts = Object.fromEntries(byRole.map((r) => [r._id, r.count]));
    return {
      totalUsers: byRole.reduce((sum, r) => sum + r.count, 0),
      totalDonors: counts.donor ?? 0,
      totalVolunteers: counts.volunteer ?? 0,
      totalNGOs: counts.ngo ?? 0,
      pendingVolunteers,
      pendingNGOs,
      totalDonations,
      deliveredDonations,
      totalRequests,
    };
  }

  /* ------------------------------------------------------------ donations */

  async createDonation(data) {
    return (await Donation.create(data)).toObject();
  }

  async getDonation(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    return Donation.findById(id).lean();
  }

  async updateDonation(id, patch) {
    return Donation.findByIdAndUpdate(id, patch, { new: true }).lean();
  }

  async deleteDonation(id) {
    const result = await Donation.deleteOne({ _id: id });
    return result.deletedCount > 0;
  }

  async listDonationsForDonor(donorId) {
    return Donation.find({ donorId }).populate('donorId', DONOR_FIELDS).sort({ createdAt: -1 }).lean();
  }

  async listDonationsForAdmin() {
    return Donation.find({}).populate('donorId', DONOR_FIELDS).populate('ngoId', NGO_FIELDS).sort({ createdAt: -1 }).lean();
  }

  async listDonationsForNgo(ngoId) {
    return Donation.find({ $or: [{ status: 'available' }, { ngoId }] })
      .populate('donorId', DONOR_FIELDS)
      .sort({ createdAt: -1 })
      .lean();
  }

  async listNearbyDonations({ origin, radiusKm }) {
    const rows = await Donation.find({ status: 'available', 'location.coordinates': { $exists: true } })
      .populate('donorId', DONOR_FIELDS)
      .populate('ngoId', NGO_FIELDS)
      .lean();

    return rows
      .map((donation) => {
        const coords = coordsOf(donation.location);
        const distanceKm = haversineKm(origin, coords);
        return { ...donation, distanceKm: Number(distanceKm.toFixed(1)) };
      })
      .filter((donation) => donation.distanceKm <= radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 50);
  }

  /* ----------------------------------------------------------- deliveries */

  async createDelivery(data) {
    return (await Delivery.create(data)).toObject();
  }

  async updateDelivery(id, patch) {
    return Delivery.findByIdAndUpdate(id, patch, { new: true }).lean();
  }

  _deliveryQuery(filter) {
    return Delivery.find(filter)
      .populate({
        path: 'donationId',
        select: 'title category condition pickupAddress donorId',
        populate: { path: 'donorId', select: DONOR_FIELDS },
      })
      .populate('ngoId', NGO_FIELDS)
      .populate('volunteerId', DONOR_FIELDS)
      .sort({ createdAt: -1 })
      .lean();
  }

  async getDeliveryView(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    const [delivery] = await this._deliveryQuery({ _id: id }).limit(1);
    return delivery ?? null;
  }

  async getActiveDeliveryForDonation(donationId) {
    return Delivery.findOne({
      donationId,
      status: { $in: ['accepted', 'picked_up'] },
    }).lean();
  }

  async listVolunteerDeliveries(volunteerId) {
    return this._deliveryQuery({ volunteerId });
  }

  async listNgoDeliveries(ngoId) {
    return this._deliveryQuery({
      ngoId,
      status: { $in: ['accepted', 'picked_up', 'delivered'] },
    }).limit(50);
  }

  /* ------------------------------------------------------------- requests */

  async createRequest(data) {
    return (await Request.create(data)).toObject();
  }

  async getRequest(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    return Request.findById(id).lean();
  }

  async updateRequest(id, patch) {
    return Request.findByIdAndUpdate(id, patch, { new: true }).lean();
  }

  async deleteRequest(id) {
    const result = await Request.deleteOne({ _id: id });
    return result.deletedCount > 0;
  }

  async listRequests({ viewerId } = {}) {
    const filter = viewerId
      ? { $or: [{ status: 'active' }, { ngoId: viewerId }] }
      : { status: 'active' };
    return Request.find(filter).populate('ngoId', NGO_FIELDS).sort({ createdAt: -1 }).lean();
  }

  /* -------------------------------------------------------- notifications */

  async createNotification(data) {
    return (await Notification.create(data)).toObject();
  }

  async listNotifications(userId, limit = 50) {
    return Notification.find({ userId }).sort({ createdAt: -1 }).limit(limit).lean();
  }

  async unreadCount(userId) {
    return Notification.countDocuments({ userId, isRead: false });
  }

  async markNotificationRead(id, userId) {
    if (!mongoose.isValidObjectId(id)) return false;
    const result = await Notification.updateOne({ _id: id, userId }, { isRead: true });
    return result.modifiedCount > 0 || result.matchedCount > 0;
  }

  async markAllNotificationsRead(userId) {
    const result = await Notification.updateMany({ userId, isRead: false }, { isRead: true });
    return result.modifiedCount;
  }

  /* ------------------------------------------------------------- ad watch */

  async recordWatch(data) {
    return (await AdWatch.create(data)).toObject();
  }

  async watchesOnDay(userId, day) {
    return AdWatch.countDocuments({ userId, day });
  }

  async userWatchStats(userId) {
    const [row] = await AdWatch.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(String(userId)) } },
      { $group: { _id: null, earned: { $sum: '$amount' }, views: { $sum: 1 } } },
    ]);
    return { earned: row?.earned ?? 0, views: row?.views ?? 0 };
  }

  async globalWatchStats() {
    const [row] = await AdWatch.aggregate([
      { $group: { _id: null, earned: { $sum: '$amount' }, views: { $sum: 1 } } },
    ]);
    return { globalEarned: row?.earned ?? 0, globalViews: row?.views ?? 0 };
  }

  async adLeaderboard({ since }) {
    const match = since ? { createdAt: { $gte: since } } : {};
    const rows = await AdWatch.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$userId',
          totalEarned: { $sum: '$amount' },
          totalViews: { $sum: 1 },
        },
      },
      { $sort: { totalEarned: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: User.collection.name,
          localField: '_id',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
    ]);

    return rows.map((row) => ({
      userId: row._id,
      name: row.user?.name ?? 'Supporter',
      totalEarned: row.totalEarned,
      totalViews: row.totalViews,
    }));
  }
}

/**
 * Connect once per process.
 *
 * On serverless hosts (Vercel) the module scope survives between invocations of
 * the same instance, so caching the promise here is what stops every request
 * from opening a new pool. On a long-lived host it is equally harmless: the
 * first call connects, every later call returns the same connection.
 */
let connecting = null;

export async function connectMongo(uri) {
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  if (!connecting) {
    mongoose.set('strictQuery', true);

    connecting = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 8_000,
        maxPoolSize: 10,
        // Lets the driver drop sockets a frozen function stopped using, instead
        // of holding Atlas connections open until they time out server-side.
        maxIdleTimeMS: 60_000,
      })
      .then(async () => {
        // `attachDatabasePool` is a no-op outside Vercel Functions; on Vercel it
        // tells the runtime to reap this pool once the instance is suspended.
        try {
          const { attachDatabasePool } = await import('@vercel/functions');
          attachDatabasePool(mongoose.connection.getClient());
        } catch {
          /* not running on Vercel, or the helper rejected this pool shape */
        }
        return mongoose.connection;
      })
      .catch((error) => {
        // A failed connect must not poison the cache: the next request retries.
        connecting = null;
        throw error;
      });
  }

  return connecting;
}

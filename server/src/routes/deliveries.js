import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { HttpError, asyncHandler } from '../lib/http.js';
import { assertApproved, requireAuth, requireRole } from '../middleware/auth.js';
import { badgeFor, newOtp, otpMatches } from '../lib/otp.js';
import { coordsOf, haversineKm } from '../lib/location.js';
import { notify } from '../services/notify.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!config.upload.mimeTypes.includes(file.mimetype)) {
      cb(new HttpError(400, 'Please upload a JPEG, PNG or WebP image'));
      return;
    }
    cb(null, true);
  },
});

/** Nearest approved NGO to the donation, falling back to any approved NGO. */
async function pickNgo(repo, donation) {
  const ngos = await repo.listUsers({ role: 'ngo', verificationStatus: 'approved' });
  if (ngos.length === 0) return null;

  if (donation.ngoId) {
    const preferred = ngos.find((ngo) => String(ngo._id) === String(donation.ngoId));
    if (preferred) return preferred;
  }

  const origin = coordsOf(donation.location);
  if (!origin) return ngos[0];

  return ngos
    .map((ngo) => ({ ngo, distance: haversineKm(origin, coordsOf(ngo.location) ?? undefined) }))
    .sort((a, b) => a.distance - b.distance)[0].ngo;
}

export default function deliveryRoutes(repo) {
  const router = Router();
  router.use(requireAuth(repo));

  /** Volunteer accepts a donation. */
  router.post(
    '/:donationId/accept',
    requireRole('volunteer'),
    asyncHandler(async (req, res) => {
      assertApproved(req.user);

      const donation = await repo.getDonation(req.params.donationId);
      if (!donation) throw new HttpError(404, 'Donation not found');
      if (donation.status !== 'available') {
        throw new HttpError(409, 'This donation is no longer available');
      }

      const existing = await repo.getActiveDeliveryForDonation(donation._id);
      if (existing) throw new HttpError(409, 'Another volunteer already accepted this delivery');

      const ngo = await pickNgo(repo, donation);
      if (!ngo) {
        throw new HttpError(
          400,
          'No verified NGO is registered yet, so there is nowhere to deliver this item'
        );
      }

      const volunteerId = String(req.user._id);
      const pickupOtp = newOtp();

      const delivery = await repo.createDelivery({
        donationId: String(donation._id),
        volunteerId,
        donorId: String(donation.donorId),
        ngoId: String(ngo._id),
        pickupOtp,
      });

      await repo.updateDonation(donation._id, {
        status: 'assigned',
        volunteerId,
        ngoId: String(ngo._id),
        pickupOtp,
        dropAddress: ngo.address || ngo.city || '',
        dropNgoName: ngo.orgName || ngo.name,
      });

      await notify(repo, {
        userId: donation.donorId,
        role: 'donor',
        type: 'donation:accepted',
        message: `${req.user.name} will pick up "${donation.title}". Pickup code: ${pickupOtp}`,
        data: { donationId: String(donation._id), deliveryId: String(delivery._id) },
        event: 'donation:accepted',
      });

      await notify(repo, {
        userId: ngo._id,
        role: 'ngo',
        type: 'delivery:new',
        message: `An item is on its way: "${donation.title}"`,
        data: { donationId: String(donation._id), deliveryId: String(delivery._id) },
        event: 'delivery:new',
      });

      res.status(201).json(delivery);
    })
  );

  /** The volunteer's own deliveries. */
  router.get(
    '/my',
    requireRole('volunteer'),
    asyncHandler(async (req, res) => {
      res.json(await repo.listVolunteerDeliveries(String(req.user._id)));
    })
  );

  /** Incoming deliveries for the NGO, including its drop-off code. */
  router.get(
    '/incoming',
    requireRole('ngo'),
    asyncHandler(async (req, res) => {
      res.json(await repo.listNgoDeliveries(String(req.user._id)));
    })
  );

  /** Pickup hand-off: OTP + a photo of the item. */
  router.patch(
    '/:id/pickup',
    requireRole('volunteer'),
    upload.single('photo'),
    asyncHandler(async (req, res) => {
      const delivery = await repo.getDeliveryView(req.params.id);
      if (!delivery) throw new HttpError(404, 'Delivery not found');
      if (String(delivery.volunteerId?._id ?? delivery.volunteerId) !== String(req.user._id)) {
        throw new HttpError(403, 'This delivery is assigned to another volunteer');
      }
      if (delivery.status !== 'accepted') {
        throw new HttpError(400, `This delivery is already ${delivery.status.replace('_', ' ')}`);
      }

      if (!otpMatches(delivery.pickupOtp, String(req.body?.otp ?? '').trim())) {
        throw new HttpError(400, 'That pickup code is not correct');
      }
      if (!req.file) throw new HttpError(400, 'Please attach a photo of the item');

      const dropoffOtp = newOtp();
      const pickupPhoto = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;

      await repo.updateDelivery(req.params.id, {
        status: 'picked_up',
        dropoffOtp,
        pickupPhoto,
        pickedUpAt: new Date().toISOString(),
      });
      await repo.updateDonation(delivery.donationId?._id ?? delivery.donationId, {
        status: 'picked_up',
      });

      await notify(repo, {
        userId: delivery.donationId?.donorId?._id ?? delivery.donationId?.donorId,
        role: 'donor',
        type: 'donation:pickedUp',
        message: `"${delivery.donationId?.title ?? 'Your donation'}" was picked up`,
        data: { deliveryId: String(delivery._id) },
        event: 'donation:pickedUp',
      });

      await notify(repo, {
        userId: delivery.ngoId?._id ?? delivery.ngoId,
        role: 'ngo',
        type: 'donation:pickedUp',
        message: `A volunteer picked up "${delivery.donationId?.title ?? 'an item'}" for you. Drop-off code: ${dropoffOtp}`,
        data: { deliveryId: String(delivery._id) },
        event: 'donation:pickedUp',
      });

      res.json({ ...(await repo.getDeliveryView(req.params.id)), dropoffOtp });
    })
  );

  /** Delivery hand-off: the NGO's drop-off OTP completes it. */
  router.patch(
    '/:id/deliver',
    requireRole('volunteer'),
    asyncHandler(async (req, res) => {
      const delivery = await repo.getDeliveryView(req.params.id);
      if (!delivery) throw new HttpError(404, 'Delivery not found');
      if (String(delivery.volunteerId?._id ?? delivery.volunteerId) !== String(req.user._id)) {
        throw new HttpError(403, 'This delivery is assigned to another volunteer');
      }
      if (delivery.status !== 'picked_up') {
        throw new HttpError(400, 'Confirm the pickup before marking this delivered');
      }
      if (!otpMatches(delivery.dropoffOtp, String(req.body?.otp ?? '').trim())) {
        throw new HttpError(400, 'That drop-off code is not correct');
      }

      const deliveredAt = new Date().toISOString();
      await repo.updateDelivery(req.params.id, { status: 'delivered', deliveredAt });

      const donationId = delivery.donationId?._id ?? delivery.donationId;
      await repo.updateDonation(donationId, { status: 'delivered', deliveredAt });

      const deliveryCount = (req.user.deliveryCount ?? 0) + 1;
      await repo.updateUser(req.user._id, {
        deliveryCount,
        points: (req.user.points ?? 0) + 10,
        badge: badgeFor(deliveryCount),
      });

      await notify(repo, {
        userId: delivery.donationId?.donorId?._id ?? delivery.donationId?.donorId,
        role: 'donor',
        type: 'donation:delivered',
        message: `"${delivery.donationId?.title ?? 'Your donation'}" was delivered. Thank you!`,
        data: { deliveryId: String(delivery._id) },
        event: 'donation:delivered',
      });

      await notify(repo, {
        userId: delivery.ngoId?._id ?? delivery.ngoId,
        role: 'ngo',
        type: 'donation:delivered',
        message: `"${delivery.donationId?.title ?? 'An item'}" was delivered to you`,
        data: { deliveryId: String(delivery._id) },
        event: 'donation:delivered',
      });

      await notify(repo, {
        userId: req.user._id,
        role: 'volunteer',
        type: 'volunteer:delivered',
        message: `Delivery complete — you are now at ${deliveryCount} deliveries (${badgeFor(deliveryCount)})`,
        data: { deliveryId: String(delivery._id) },
      });

      res.json(await repo.getDeliveryView(req.params.id));
    })
  );

  return router;
}

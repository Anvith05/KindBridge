/**
 * Demo data.
 *
 * Runs automatically on boot when the in-memory store is used (SEED_DEMO_DATA),
 * and manually with `npm run seed` against Supabase.
 *
 * Every password is printed once at the end so you can sign in immediately.
 */
import bcrypt from 'bcryptjs';
import { point } from './lib/location.js';

const PASSWORD = {
  admin: 'Admin@123',
  donor: 'Donor@123',
  volunteer: 'Volunteer@123',
  ngo: 'Ngo@12345',
};

export const DEMO_ACCOUNTS = [
  { email: 'admin@kindbridge.test', password: PASSWORD.admin, role: 'admin' },
  { email: 'donor@kindbridge.test', password: PASSWORD.donor, role: 'donor' },
  { email: 'volunteer@kindbridge.test', password: PASSWORD.volunteer, role: 'volunteer' },
  { email: 'ngo@kindbridge.test', password: PASSWORD.ngo, role: 'ngo' },
];

async function ensureUser(repo, { password, extra = {}, ...data }) {
  const existing = await repo.getUserByEmail(data.email);
  if (existing) return existing;

  const user = await repo.createUser({
    ...data,
    passwordHash: await bcrypt.hash(password, 10),
    ...extra,
  });

  const patch = {
    verificationStatus: 'approved',
    ...extra,
  };
  return repo.updateUser(user._id, patch);
}

export async function seedDemoData(repo, { quiet = false } = {}) {
  // Each section below is guarded on its own, so a run that dies halfway (a
  // cold start timing out mid-seed, say) is completed by the next boot instead
  // of being skipped because the admin already exists.
  const alreadySeeded = await repo.getUserByEmail('admin@kindbridge.test');
  if (alreadySeeded && (await repo.listDonationsForAdmin()).length > 0) {
    if (!quiet) console.log('[seed] demo data already present, nothing to do');
    return;
  }

  const admin = await ensureUser(repo, {
    password: PASSWORD.admin,
    name: 'Ananya Rao',
    email: 'admin@kindbridge.test',
    phone: '+91 90000 00001',
    role: 'admin',
    city: 'Hyderabad',
    state: 'Telangana',
  });

  const donor = await ensureUser(repo, {
    password: PASSWORD.donor,
    name: 'Rahul Verma',
    email: 'donor@kindbridge.test',
    phone: '+91 90000 00002',
    role: 'donor',
    city: 'Hyderabad',
    state: 'Telangana',
    extra: { location: point(17.39, 78.49) },
  });

  const volunteer = await ensureUser(repo, {
    password: PASSWORD.volunteer,
    name: 'Sneha Kulkarni',
    email: 'volunteer@kindbridge.test',
    phone: '+91 90000 00003',
    role: 'volunteer',
    city: 'Hyderabad',
    state: 'Telangana',
    idType: 'Aadhaar',
    extra: {
      location: point(17.4, 78.5),
      presentAddress: 'Banjara Hills, Hyderabad, Telangana, India',
      deliveryCount: 9,
      points: 90,
      rating: 4.8,
      badge: 'Bronze',
    },
  });

  await ensureUser(repo, {
    password: PASSWORD.volunteer,
    name: 'Imran Sheikh',
    email: 'volunteer2@kindbridge.test',
    phone: '+91 90000 00004',
    role: 'volunteer',
    city: 'Bengaluru',
    state: 'Karnataka',
    idType: 'Driving License',
    extra: {
      location: point(12.97, 77.59),
      presentAddress: 'Indiranagar, Bengaluru, Karnataka, India',
      deliveryCount: 14,
      points: 140,
      rating: 4.9,
      badge: 'Silver',
    },
  });

  // Left pending on purpose so the admin Verification tab has something in it.
  await ensureUser(repo, {
    password: PASSWORD.volunteer,
    name: 'Divya Nair',
    email: 'pending-volunteer@kindbridge.test',
    phone: '+91 90000 00005',
    role: 'volunteer',
    city: 'Kochi',
    state: 'Kerala',
    idType: 'PAN',
    extra: { verificationStatus: 'pending', location: point(9.93, 76.27) },
  });

  const ngo = await repo.createUser({
    name: 'Priya Menon',
    email: 'ngo@kindbridge.test',
    phone: '+91 90000 00006',
    passwordHash: await bcrypt.hash(PASSWORD.ngo, 10),
    role: 'ngo',
    orgName: 'Aashray Foundation',
    address: '12-2-417, Mehdipatnam, Hyderabad, Telangana, India',
    city: 'Hyderabad',
    state: 'Telangana',
    verificationStatus: 'pending',
    location: point(17.4, 78.44),
  });
  await repo.updateUser(ngo._id, { verificationStatus: 'approved' });

  const donations = [
    {
      title: 'Winter jackets (3)',
      category: 'Clothing',
      condition: 'gently_used',
      description: 'Washed and folded, sizes M and L. Warm enough for December nights.',
      pickupAddress: 'Flat 402, Jubilee Hills, Hyderabad',
      location: point(17.43, 78.41),
    },
    {
      title: 'School textbooks — Class 6 to 8',
      category: 'Books',
      condition: 'like_new',
      description: 'Complete CBSE set, no missing pages.',
      pickupAddress: 'Banjara Hills Road No. 12, Hyderabad',
      location: point(17.41, 78.44),
    },
    {
      title: 'Rice and dal (10 kg)',
      category: 'Food',
      condition: 'new',
      description: 'Unopened 5 kg bags, best before 2027.',
      pickupAddress: 'Kukatpally, Hyderabad',
      location: point(17.49, 78.4),
    },
    {
      title: 'Study table',
      category: 'Furniture',
      condition: 'used',
      description: 'Solid wood, small scratch on one leg. Needs two people to move.',
      pickupAddress: 'Secunderabad, Hyderabad',
      location: point(17.44, 78.5),
    },
  ];

  if ((await repo.listDonationsForAdmin()).length === 0) {
    for (const donation of donations) {
      await repo.createDonation({ ...donation, donorId: String(donor._id) });
    }
  }

  if ((await repo.listRequests({})).length === 0) {
    await repo.createRequest({
      ngoId: String(ngo._id),
      itemName: 'Blankets',
      category: 'Clothing',
      quantityNeeded: 40,
      urgency: 'critical',
      status: 'active',
    });

    await repo.createRequest({
      ngoId: String(ngo._id),
      itemName: 'Notebooks and pens',
      category: 'Books',
      quantityNeeded: 120,
      urgency: 'medium',
      status: 'active',
    });
  }

  // A little Watch & Earn history so the leaderboards are not empty.
  const day = new Date().toISOString().slice(0, 10);
  if ((await repo.watchesOnDay(donor._id, day)) === 0) {
    for (const [user, views] of [
      [donor, 6],
      [volunteer, 3],
      [admin, 2],
    ]) {
      for (let i = 0; i < views; i += 1) {
        await repo.recordWatch({
          userId: String(user._id),
          adSlotId: ['slot-1', 'slot-2', 'slot-3'][i % 3],
          amount: 2,
          day,
        });
      }
    }
  }

  if ((await repo.listNotifications(donor._id)).length === 0) {
    await repo.createNotification({
      userId: String(donor._id),
      role: 'donor',
      type: 'welcome',
      message: 'Welcome to KindBridge! Post your first donation to get started.',
      data: {},
    });
  }

  if (!quiet) {
    console.log('[seed] demo accounts created:');
    for (const account of DEMO_ACCOUNTS) {
      console.log(`  ${account.role.padEnd(10)} ${account.email} / ${account.password}`);
    }
    console.log('  (plus volunteer2@kindbridge.test and pending-volunteer@kindbridge.test / Volunteer@123)');
  }
}

export { PASSWORD as DEMO_PASSWORDS };

// `npm run seed`
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const { createRepo } = await import('./db/index.js');
  const { repo } = await createRepo();
  await seedDemoData(repo);
  console.log('[seed] done');
  process.exit(0);
}

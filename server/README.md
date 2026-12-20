# KindBridge API

The Express + Socket.IO backend for the KindBridge web app in `../client`.

It was missing from the repository (the `server` folder was a broken git
submodule pointer), which is why the deployed site could never log anyone in.
This is a full implementation of every endpoint the client calls, plus tests.

## Quick start

```bash
cd server
npm install
cp .env.example .env      # defaults work with no edits
npm run dev               # http://localhost:5000
```

The client already proxies `/api/*` and `/socket.io/*` to `http://127.0.0.1:5000`
(see `client/next.config.ts`), so in another terminal:

```bash
cd client
npm install
npm run dev               # http://localhost:3000
```

### Demo accounts

With no `MONGODB_URI` the API runs an in-memory store and seeds these accounts
on boot:

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@kindbridge.test` | `Admin@123` |
| Donor | `donor@kindbridge.test` | `Donor@123` |
| Volunteer (approved) | `volunteer@kindbridge.test` | `Volunteer@123` |
| Volunteer (second, Bengaluru) | `volunteer2@kindbridge.test` | `Volunteer@123` |
| Volunteer (pending verification) | `pending-volunteer@kindbridge.test` | `Volunteer@123` |
| NGO (approved) | `ngo@kindbridge.test` | `Ngo@12345` |

The seed also creates four available donations around Hyderabad and two NGO
requests, so every dashboard has something in it on first load.

## Storage

| `MONGODB_URI` | Behaviour |
| --- | --- |
| empty | In-memory store. Zero setup, resets on restart. Used for demos and the test suite. |
| set | MongoDB via Mongoose. Use Atlas (or any MongoDB) in production. |

Both adapters live behind the same interface (`src/db/memory.js`,
`src/db/mongo.js`), so routes never branch on which one is active:

```bash
MONGODB_URI="mongodb+srv://..." npm run seed   # demo data into Mongo
```

## API surface

39 endpoints across nine route modules. All authenticated routes expect
`Authorization: Bearer <jwt>`; errors are always `{ "error": "message" }`.

| Area | Endpoints |
| --- | --- |
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` |
| Donations | `POST /api/donations`, `GET /api/donations/my`, `GET /api/donations`, `DELETE /api/donations/:id` |
| NGO requests | `GET /api/requests`, `POST /api/requests`, `POST /api/requests/:id/accept`, `PATCH /api/requests/:id/fulfill`, `DELETE /api/requests/:id` |
| Deliveries | `POST /api/deliveries/:donationId/accept`, `GET /api/deliveries/my`, `GET /api/deliveries/incoming`, `PATCH /api/deliveries/:id/pickup`, `PATCH /api/deliveries/:id/deliver` |
| Volunteers | `GET /api/volunteers/me`, `PATCH /api/volunteers/location`, `GET /api/volunteers/nearby-donations`, `GET /api/volunteers/leaderboard` |
| Admin | `GET /api/admin/analytics`, `GET /api/admin/{volunteers,ngos}`, `GET /api/admin/{volunteers,ngos}/pending`, `PATCH /api/admin/{volunteers,ngos}/:id/verify` |
| Notifications | `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all` |
| Watch & Earn | `GET /api/ad-watch/stats`, `GET /api/ad-watch/global`, `GET /api/ad-watch/leaderboard`, `POST /api/ad-watch/watch` |
| Locations | `GET /api/locations/states`, `GET /api/locations/cities`, `GET /api/locations/search` |
| Ops | `GET /api/health` |

## The delivery lifecycle

```
donor posts        →  donation { status: available }
volunteer accepts  →  delivery  { status: accepted,  pickupOtp }   donation → assigned
pickup (OTP+photo) →  delivery  { status: picked_up, dropoffOtp }  donation → picked_up
deliver (OTP)      →  delivery  { status: delivered }              donation → delivered
```

- The **pickup code** is shown to the donor (`GET /api/donations/my`); the
  volunteer types it in to prove they collected the item.
- The **drop-off code** is created at pickup and shown to the NGO
  (`GET /api/deliveries/incoming`); the volunteer types it in to close the trip.
- Codes are compared in constant time and the volunteer must attach a photo of
  the item (max 5 MB, stored as a data URL so no filesystem is required).

## Business rules worth knowing

- Volunteers and NGOs register as `verificationStatus: pending`. They can browse
  but cannot accept deliveries / post requests until an admin approves them in
  the Verification tab. Donors are approved immediately.
- "Nearby donations" uses the volunteer's saved city, resolved to coordinates
  from the bundled dataset (`src/data/india.js`), and a 15 km radius
  (`SEARCH_RADIUS_KM`). No geocoding API key needed.
- The Watch & Earn reward is decided **server-side** (`AD_REWARD_RUPEES`, max
  `AD_DAILY_LIMIT` per day). The client's 15-second countdown is cosmetic.
- Notification rooms are derived from the JWT in the socket handshake, so a
  client cannot subscribe to another user's notifications.
- CORS is strict in production: only origins matching `CORS_ORIGINS` (exact or
  glob, e.g. `https://*.vercel.app`) may call the API. Development allows all
  origins so a sandbox preview on any port just works.

## Tests

```bash
npm test
```

22 integration tests (`node:test` + `supertest`) exercise the whole product
against the in-memory adapter: registration and duplicate/invalid input, login
failures, the complete donation → pickup → delivery hand-off including wrong
OTP and missing photo, double-accept, verification gating, the NGO request
lifecycle, admin analytics and role protection, the daily ad cap, and
notification read state. Four more cover the Vercel shape: URL normalisation,
REST through `api/[...path].js`, and a Socket.IO connection driven by a raw
upgrade tuple.

## Deploying

One Vercel project, two **services** (Vercel Services, beta, all plans). The root
`vercel.json` builds the Next.js app and this Express app separately and routes
them on one domain:

```json
{
  "services": {
    "web": { "root": "client/", "framework": "nextjs" },
    "api": { "root": "server/" }
  },
  "rewrites": [
    { "source": "/api/(.*)", "destination": { "service": "api" } },
    { "source": "/(.*)", "destination": { "service": "web" } }
  ]
}
```

The browser therefore talks to `/api/...` and `/api/socket` on its own origin:
no CORS, no `NEXT_PUBLIC_API_URL`, no second domain.

The project must have its **Root Directory** empty (repo root) and its
**Framework Preset** set to *Services*. Vercel then runs `npm start` for the
`api` service, which is a real Node process — `attachSocket()` holds the
WebSocket connections.

Environment variables (project level, so both services see them):

| Variable | Value |
| --- | --- |
| `MONGODB_URI` | Atlas connection string, **with a database name**: `…/kindbridge` |
| `JWT_SECRET` | 48 random bytes, hex |
| `NODE_ENV` | `production` |
| `UPLOAD_MAX_MB` | `4` — Vercel Functions reject request bodies over 4.5 MB |
| `SEED_DEMO_DATA` | `true` for a demo, `false` once real users exist |
| `CORS_ORIGINS` | optional here (same origin); keep it for any absolute-URL client |

In Atlas, set Network Access to `0.0.0.0/0`: Vercel's egress IPs are dynamic.

### The serverless fallback

`api/[...path].js` and `api/socket.js` are kept working, so this folder can also
be deployed as its own Vercel project of plain Functions — that path needs
`NEXT_PUBLIC_API_URL` on the client, `CORS_ORIGINS`, and accepts weaker realtime
guarantees: rooms are per instance, and a Hobby function's socket lives 300 s
before the client reconnects. Prefer the service above.

## Layout

```
src/
  index.js            boot for a long-lived host: listen + attachSocket
  serverless.js       boot for Vercel: cached app + repo, URL normalisation
  app.js              app factory (exported for tests)
  config.js           env parsing + validation
  socket.js           rooms, JWT handshake, emitters
  seed.js             demo accounts/data
  db/                 memory.js, mongo.js (same interface), index.js
  lib/                http helpers, OTP, geo + India dataset helpers
  data/india.js       states/UTs with major cities and coordinates
  middleware/auth.js  requireAuth, requireRole, assertApproved, JWT signing
  routes/             one module per area
  services/notify.js  persist + push a notification
api/
  [...path].js        Vercel entry: every REST route
  socket.js           Vercel entry: Socket.IO over the raw upgrade bridge
test/api.test.js      integration tests
test/serverless.test.js  the Vercel shape, exercised locally
```

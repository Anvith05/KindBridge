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

With no database configured the API runs an in-memory store and seeds these
accounts on boot; with Supabase configured it seeds them into Postgres instead
(the seed is a no-op once the admin account exists):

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

| `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` | Behaviour |
| --- | --- |
| either empty | In-memory store. Zero setup, resets on restart. Used for demos and the test suite. |
| both set | Supabase (Postgres) over PostgREST. This is the production store. |

Both adapters live behind the same interface (`src/db/memory.js`,
`src/db/supabase.js`), so routes never branch on which one is active:

```bash
SUPABASE_URL="https://<ref>.supabase.co" SUPABASE_SERVICE_KEY="..." npm run seed
```

### The Supabase schema

Two migrations created it, both re-runnable (everything is `if not exists` /
`create or replace`):

1. `kindbridge_schema` — tables `users`, `donations`, `deliveries`, `requests`,
   `notifications`, `ad_watches`; uuid primary keys, CHECK constraints mirroring
   the old Mongoose enums, foreign keys (deleting a donation cascades to its
   delivery), and `lat`/`lng` columns instead of GeoJSON.
2. `kindbridge_aggregate_functions` — `kb_analytics()`, `kb_watch_stats(user)`
   and `kb_ad_leaderboard(since, limit)`. PostgREST cannot do `count(*)` /
   `sum()` / `group by`, so those three aggregates are SQL functions the API
   calls with `rpc()`.

Things worth knowing:

- **Row Level Security is on for every table with no policies.** Only the
  service key can read or write, which is why the server uses it. Never ship
  `SUPABASE_SERVICE_KEY` to the browser — the anon/publishable key sees nothing.
- **The direct Postgres host is IPv6-only** for new projects and the pooler
  hostname differs by region, so the app does not use a connection string at
  all; it talks to PostgREST with `@supabase/supabase-js`.
- **"Nearby donations"** is computed with the same haversine helper the
  in-memory store uses (PostGIS is not enabled), over a capped candidate set.
- `GET /api/health` pings the database and reports what failed — connection,
  permissions, or an embedded select — instead of a bare 503.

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

Two Vercel projects in the same account:

| Project | Root directory | Framework | What it serves |
| --- | --- | --- | --- |
| `kind-bridge` | `client` | Next.js | the app |
| `kind-bridge-api` | `server` | none | every `/api/*` route + the Socket.IO upgrade |

Vercel picks up `api/[...path].js` (all REST) and `api/socket.js` (the upgrade)
automatically — there is no build step.

**Keep `vercel.json`.** Without it Vercel derives the catch-all route itself and
matches only one path segment: `/api/requests` works while `/api/auth/login`,
`/api/donations/my` and `/api/admin/analytics` are answered by Vercel's own 404
page, so nobody can sign in. The rewrite fixes the depth; `/api/socket` is listed
first so the WebSocket entry keeps its own route.

### API project

Environment variables:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | the **service_role** (secret) key — not the anon/publishable one |
| `JWT_SECRET` | 48 random bytes, hex |
| `NODE_ENV` | `production` |
| `CORS_ORIGINS` | `https://your-client.vercel.app,https://*.vercel.app` |
| `UPLOAD_MAX_MB` | `4` — Vercel rejects function request bodies over 4.5 MB |
| `SEED_DEMO_DATA` | `true` for a demo, `false` once real users exist |

`SUPABASE_SERVICE_KEY` bypasses RLS by design. Keep it in the deployment's env
vars only; it must never appear in client code or a `NEXT_PUBLIC_*` variable.
The key can be rotated in the dashboard (Project Settings → API keys) — the API
picks up the new value on the next deployment.

### Client project

`NEXT_PUBLIC_API_URL=https://kind-bridge-api.vercel.app` for production, preview
and development, then redeploy — `NEXT_PUBLIC_*` values are inlined at build
time, so changing the variable alone does nothing until the next build.

### What changes in realtime

Same code path, weaker guarantees:

- The client connects with `transports: ['websocket']` to `/api/socket`.
  Long-polling is deliberately off: its handshake needs sticky sessions, and
  serverless routing will not give them to you.
- Rooms are in instance memory. A socket and the request that emits to it can
  land on different instances, so a push can be missed. The web client polls
  notifications every 15 s (60 s while the socket is up) as a safety net.
- A Hobby function lives 300 s, so every socket reconnects every five minutes;
  `socket.io-client` does that on its own.

### Checking a deployment

```bash
curl -s https://your-api.vercel.app/api/health | jq     # storage + per-feature checks
node scripts/smoke.mjs                                  # full donor → volunteer → NGO run
API_URL=http://127.0.0.1:5000 node scripts/smoke.mjs    # same script, local API
```

`/api/health` is not just "am I alive": it pings the database and then runs one
read-only query per PostgREST feature the routes use (donation lists, the nearby
haversine path, the `.or()` filters, the three-level delivery embed, both RPCs,
the leaderboards), reporting pass/fail per feature. A broken join therefore names
itself instead of turning into a mysterious 500 on someone's dashboard.

`scripts/smoke.mjs` signs in with the demo accounts and walks the whole journey:
post → see it nearby → accept → pickup code + photo → NGO drop-off code →
delivered → notifications → watch reward → admin analytics → delete. It exits
non-zero on the first failure, so it can run in CI. It expects
`SEED_DEMO_DATA=true`.

### The single-project alternative

Vercel Services (beta, all plans) can build both halves in one project on one
domain — no CORS, no `NEXT_PUBLIC_API_URL`:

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

It needs the project's **Root Directory** empty and its **Framework Preset** set
to *Services* — a dashboard change, and the `api` service then runs `npm start`
as a real process (`attachSocket()`), which gives stronger realtime guarantees
than the functions path above.

Need guaranteed realtime without Services? Run this folder as a process
(`npm start`) on Render, Railway, Fly.io or a VM and point `NEXT_PUBLIC_API_URL`
at it — same code, same client.

## Layout

```
src/
  index.js            boot for a long-lived host: listen + attachSocket
  serverless.js       boot for Vercel: cached app + repo, URL normalisation
  app.js              app factory (exported for tests)
  config.js           env parsing + validation
  socket.js           rooms, JWT handshake, emitters
  seed.js             demo accounts/data
  db/                 memory.js, supabase.js (same interface), index.js
  lib/                http helpers, OTP, geo + India dataset helpers
  data/india.js       states/UTs with major cities and coordinates
  middleware/auth.js  requireAuth, requireRole, assertApproved, JWT signing
  routes/             one module per area
  services/notify.js  persist + push a notification
api/
  [...path].js        Vercel entry: every REST route
  socket.js           Vercel entry: Socket.IO over the raw upgrade bridge
vercel.json           the rewrite that sends all of /api/* to the function
test/api.test.js      integration tests (in-memory store)
test/supabase.test.js mapper tests + an opt-in live run
test/serverless.test.js  the Vercel shape, exercised locally
```

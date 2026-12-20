# KindBridge

**Connect. Donate. Impact.** — a donation-matching platform that links people with
unused goods to the volunteers who can collect them and the NGOs that need them.

<p>
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-16-black?logo=next.js&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white">
  <img alt="Express" src="https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white">
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-Postgres-3ECF8E?logo=supabase&logoColor=white">
  <img alt="Vercel" src="https://img.shields.io/badge/Deployed%20on-Vercel-000000?logo=vercel&logoColor=white">
</p>

| | |
| --- | --- |
| **Web app** | https://kind-bridge-two.vercel.app |
| **API** | https://kind-bridge-api.vercel.app/api |
| **Health check** | https://kind-bridge-api.vercel.app/api/health |

---

## Overview

Most donation platforms stop at a listing. KindBridge carries an item all the way
from the person giving it away to the NGO that receives it, with a verified
hand-off at both ends:

1. A **donor** posts an item (category, condition, pickup address).
2. A **volunteer** sees available items near them, accepts one, and collects it —
   confirming the hand-off with a **pickup code** and a **photo of the item**.
3. The **NGO** receives it, giving the volunteer the **drop-off code** that closes
   the delivery.
4. The donor, volunteer and NGO are notified at every step, and the volunteer
   earns points and a badge for each completed delivery.

An **admin** verifies volunteers and NGOs, and sees platform-wide analytics.

## Features

- **Four role-based dashboards** — donor, volunteer, NGO, admin, each with its own
  data and permissions enforced on the server, not in the UI.
- **Proximity matching** — available donations within a configurable radius of the
  volunteer, sorted by great-circle distance.
- **Two-step OTP hand-off** — a pickup code plus a photo at collection, a drop-off
  code revealed only to the NGO. Codes are compared in constant time and never
  trusted from the client.
- **NGO wishlists** — NGOs post items they need; donors can pledge to fulfil them.
- **Watch & Earn** — supporters watch a sponsored slot and earn ₹2 for the fund.
  The reward and the daily cap are decided by the API; the on-screen countdown is
  cosmetic.
- **Realtime notifications** over Socket.IO, with polling fallback when a
  WebSocket cannot be held (serverless).
- **Admin verification queue** and platform analytics (users by role, pending
  approvals, donations delivered, open requests).

## Tech stack

| Layer | Choice |
| --- | --- |
| Web | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Zustand, React Hook Form + Zod, Leaflet |
| API | Node.js 20+, Express 4, Socket.IO 4, Zod validation, JWT auth, bcrypt, Multer uploads |
| Data | Supabase (PostgreSQL 17) via PostgREST, Row Level Security on every table |
| Hosting | Vercel — one project per half (static/SSR app + serverless API) |

## Architecture

```
Browser ──► Vercel project "kind-bridge"        Next.js app, root: client/
                │  NEXT_PUBLIC_API_URL
                ▼
           Vercel project "kind-bridge-api"     Express + Socket.IO, root: server/
                │  SUPABASE_URL, SUPABASE_SERVICE_KEY (HTTPS / PostgREST)
                ▼
           Supabase Postgres                    tables + aggregate SQL functions
```

One Express application serves every route, whether it runs as a long-lived
process (`npm start`) or as a Vercel Function (`server/api/[...path].js`). Storage
sits behind a single interface with two adapters — Supabase in production, an
in-memory store when no credentials are present — so the app boots and the test
suite runs with zero infrastructure.

## Quick start

Prerequisites: **Node.js 20.9+**. No database is required to try it — with no
Supabase credentials the API uses an in-memory store and seeds demo data on boot.

```bash
# terminal 1 — API on http://localhost:5000
cd server
npm install
cp .env.example .env          # optional: leave Supabase blank for in-memory
npm start

# terminal 2 — web app on http://localhost:3000
cd client
npm install
npm run dev
```

Open http://localhost:3000 and sign in with any account below. The Next.js dev
server proxies `/api/*` to the API automatically, so no `NEXT_PUBLIC_API_URL` is
needed locally.

## Demo accounts

Seeded on first boot (`SEED_DEMO_DATA=true`), together with four available
donations around Hyderabad and two NGO requests.

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@kindbridge.test` | `Admin@123` |
| Donor | `donor@kindbridge.test` | `Donor@123` |
| Volunteer (approved) | `volunteer@kindbridge.test` | `Volunteer@123` |
| Volunteer (Bengaluru) | `volunteer2@kindbridge.test` | `Volunteer@123` |
| Volunteer (pending) | `pending-volunteer@kindbridge.test` | `Volunteer@123` |
| NGO (approved) | `ngo@kindbridge.test` | `Ngo@12345` |

> These are published demo credentials. Set `SEED_DEMO_DATA=false` and use real
> accounts before exposing a deployment that matters.

## Configuration

**API** (`server/.env`)

| Variable | Required | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | production | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | production | **service_role / secret** key — server-side only |
| `JWT_SECRET` | production | Long random string; the server refuses to boot in production without it |
| `JWT_EXPIRES_IN` | – | Default `7d` |
| `CORS_ORIGINS` | production | Comma-separated origins or globs, e.g. `https://app.example.com,https://*.vercel.app` |
| `SEARCH_RADIUS_KM` | – | Default `15` |
| `AD_REWARD_RUPEES` / `AD_DAILY_LIMIT` | – | Default `2` / `20` |
| `UPLOAD_MAX_MB` | – | Default `5`; set `4` on Vercel (4.5 MB body limit) |
| `SEED_DEMO_DATA` | – | Default `true`; turn off once real users exist |
| `PORT` | – | Default `5000` |

Leaving the two Supabase values empty selects the in-memory store.

**Web** (`client/.env.local`)

| Variable | Notes |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | Public base URL of the API. Inlined at build time — redeploy after changing it. Unset locally, where Next.js proxies `/api/*` to `localhost:5000`. |

Never put a Supabase key in a `NEXT_PUBLIC_*` variable.

## Testing

```bash
cd server && npm test                        # 32 tests: routes, CORS, serverless entry, DB adapter
node scripts/smoke.mjs                       # end-to-end against the deployed API
API_URL=http://127.0.0.1:5000 node scripts/smoke.mjs   # …or against a local one
```

- `npm test` runs the full route suite against the in-memory store (no network),
  plus mapper tests for the Supabase adapter. One additional opt-in test drives the
  whole lifecycle against a real project
  (`SUPABASE_URL=… SUPABASE_SERVICE_KEY=… npm test`).
- `scripts/smoke.mjs` signs in with the demo accounts and walks post → nearby →
  accept → pickup → NGO drop-off → delivered → notifications → rewards → delete,
  exiting non-zero on the first failure.
- `GET /api/health` reports the active store and runs one read-only query per
  database feature the routes depend on, so a broken query names itself.

## Deployment

Two Vercel projects, both from this repository:

| Project | Root directory | Environment |
| --- | --- | --- |
| `kind-bridge` | `client` | `NEXT_PUBLIC_API_URL` |
| `kind-bridge-api` | `server` | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `JWT_SECRET`, `CORS_ORIGINS`, `UPLOAD_MAX_MB=4`, `SEED_DEMO_DATA` |

`server/vercel.json` contains the rewrite that sends every `/api/*` path to the
serverless function, with `/api/socket` routed separately for the WebSocket entry
point. **Keep it.** Without that rewrite Vercel derives its own catch-all that
matches only one path segment, so `/api/auth/login` and other nested routes are
answered by Vercel's 404 page while shallow routes keep working — a failure mode
that looks like a frontend bug.

The database is provisioned with two migrations (tables with constraints and
foreign keys, then the aggregate SQL functions used for analytics, watch stats and
leaderboards). Row Level Security is enabled on every table with no policies, so
only the server-side service key can read or write; the publishable/anon key sees
nothing. Details in [`server/README.md`](server/README.md).

## Project structure

```
client/              Next.js app
  src/app/           routes: /, /auth, /donor, /volunteer, /ngo, /admin
  src/components/    notification bell, location picker, watch & earn
  src/providers/     app providers + Socket.IO connection with JWT handshake
  src/store/         Zustand auth store
  src/lib/           axios API client, helpers
server/              Express + Socket.IO API
  src/routes/        auth, donations, deliveries, requests, volunteers, admin,
                     notifications, ad-watch, locations
  src/db/            memory.js and supabase.js (identical interface), index.js
  src/services/      notification fan-out
  src/lib/           geo helpers, OTP, HTTP helpers, India dataset
  api/               Vercel entry points (REST catch-all + WebSocket)
  test/              node:test suites
  vercel.json        /api/* rewrite (see Deployment)
scripts/smoke.mjs    end-to-end HTTP smoke test
REVIEW.md            engineering review: what was broken, what changed, what's next
```

## Documentation

- [`REVIEW.md`](REVIEW.md) — the review that drove this rewrite: defects found,
  fixes applied, verification performed, remaining improvements.
- [`server/README.md`](server/README.md) — API surface, storage adapters, schema,
  deployment and realtime caveats.
- [`client/README.md`](client/README.md) — running the web app and how it talks
  to the API.

# KindBridge — review & improvement plan

Reviewed on branch `arena/c6895405-kindbridge` (base `13b3ae3`).
Everything below was verified by running the code, not by reading it alone.

---

## TL;DR

| Question | Answer |
| --- | --- |
| Why doesn't `kind-bridge-two.vercel.app` open? | The hostname has **no deployment attached** (`DEPLOYMENT_NOT_FOUND`), and the project's real deployments are **behind Vercel Authentication**, so even they show a login wall. Both are dashboard settings, not code. See §2. |
| Why could nobody log in even if it did open? | **There was no backend in the repo.** `server/` was a git submodule pointer (`160000 a919923`) with no `.gitmodules` and a commit that does not exist in this repository. Every `/api/*` call had nothing to talk to. |
| What is fixed now? | A complete Express + Socket.IO backend (`server/`, 39 endpoints, 14 integration tests, demo seed), the broken submodule removed, and three client defects that made the OTP hand-off impossible. See §3. |
| What is still yours to do? | Deploy the API, point the client at it, and flip two Vercel settings. Plus the items in §4. |

---

## 1. What was actually wrong

Three independent failures stacked on top of each other:

1. **Deployment state** (Vercel dashboard) — the public hostname is orphaned and
   the project has deployment protection on.
2. **Missing backend** (repository) — 41 client calls to ~39 endpoints with no
   implementation, and a localhost proxy with nothing listening.
3. **Dependency on Google Fonts at build time** (code) — `next build` fails
   outright on any machine that cannot reach `fonts.googleapis.com`.

Only #2 and #3 were fixable from the repository, and both are now addressed.

---

## 2. Why the link is dead (and the 60-second fix)

Evidence gathered through the GitHub deployments API for this repo:

| Deployment | Commit | Result |
| --- | --- | --- |
| `4786296564` | `13b3ae3` (current `main`) | **success** — 2026-05-22 17:16 UTC |
| `4786186367` | `624ddc2` | success — 17:05 UTC |
| `4785794703` | `a919923` | **failure** — 16:27 UTC |

So Vercel did build the current commit. Two things then went wrong:

1. **The hostname is orphaned.** `kind-bridge-two.vercel.app` (still set as the
   repository's *homepage URL*) answers `404 DEPLOYMENT_NOT_FOUND`. That is
   Vercel saying "no deployment exists behind this host", not "the app crashed".
   The deployments actually live on `kind-bridge-<hash>-anvith05s-projects.vercel.app`.
2. **Deployment Protection is on.** Requesting the real deployment URL returns a
   *"Protected Deployment — Log in to Vercel"* page instead of the app, i.e.
   Vercel Authentication is enabled for production deployments.

**Fix, in the Vercel dashboard (this cannot be done from the repo):**

1. Project → **Settings → Deployment Protection** → *Vercel Authentication* →
   **Disabled** (or "Standard Protection", which protects only previews).
2. Project → **Settings → Domains** → either re-add
   `kind-bridge-two.vercel.app`, or use the `.vercel.app` domain Vercel assigns.
3. **Settings → General → Root Directory** must stay **`client`**. There is no
   root `package.json`; that setting is the only reason builds have worked.
4. **Deployments → ⋯ → Redeploy** on `13b3ae3`.
5. Set **`NEXT_PUBLIC_API_URL`** to the deployed API (see §3.4) once the API is
   hosted — without it the browser will try to call its own localhost.

---

## 3. What this branch changed

### 3.1 `server/` — the missing backend (new)

Express 4 + Socket.IO 4 + Supabase (Postgres), plain ESM JavaScript (no build step).

- **39 endpoints** covering every call the client makes, with zod validation at
  every edge and `{ error }` responses the client already knows how to display.
- **Two storage adapters behind one interface**: Supabase when `SUPABASE_URL` +
  `SUPABASE_SERVICE_KEY` are set, an in-memory store otherwise. The in-memory
  mode is what makes the app demoable with zero infrastructure; it also powers
  most of the test suite.
- **The real OTP hand-off**: pickup code + photo at collection, drop-off code
  revealed to the NGO, constant-time comparison, no client-side trust.
- **Server-side rewards**: the Watch & Earn ₹2 is decided by the API with a daily
  cap — the client's countdown is cosmetic.
- **Socket rooms derived from the JWT handshake**, so a client cannot subscribe
  to another user's notifications (this was also a latent security hole in the
  client's `socket.emit("join", user._id)` design).
- **Strict, glob-aware CORS** in production (`https://*.vercel.app` covers every
  preview deployment), open in development.
- **32 tests** (`node:test` + `supertest`) covering registration,
  duplicate email, login failure, the full donation → pickup → delivery flow
  including wrong OTP and missing photo, double-accept, verification gating, NGO
  requests, admin analytics/role protection, the ad cap and notifications.
  Ten of them are pure mapper tests for the Supabase adapter; one more is an
  opt-in live run (`SUPABASE_URL=… SUPABASE_SERVICE_KEY=… npm test`) that drives
  donation → accept → pickup → deliver, notifications and watch rewards against
  a real project.
- **`scripts/smoke.mjs`**: the same journey over HTTP against any base URL, so a
  deployment can be checked without a test runner (`node scripts/smoke.mjs`).
- Demo accounts and sample data (`src/seed.js`) so every dashboard is populated
  on first run. See `server/README.md`.

`server` is no longer a submodule pointer — the code is committed in-tree.

### 3.2 Client defects that blocked the core flow

| File | Change | Why it mattered |
| --- | --- | --- |
| `client/src/providers/SocketProvider.tsx` | Default to same-origin instead of `http://localhost:5005`, send the JWT in the handshake `auth`, stop reading a ref during render | The old default port (5005) disagreed with the proxy (5000), and in production it pointed at the *visitor's own machine*. ESLint flagged two `react-hooks/refs` errors; consumers received a permanently stale `null` socket. |
| `client/src/app/donor/page.tsx` | Show the pickup code in the donation detail modal | The donor had no way to see the code the volunteer must type. The flow could never complete. |
| `client/src/app/ngo/page.tsx` | New "Incoming deliveries" panel with the drop-off code | The NGO had no UI for the code it is supposed to hand over, so no delivery could ever be closed. |
| `client/next.config.ts` | Proxy the socket through `API_PROXY_TARGET`, add an explicit `/socket.io` rule and `skipTrailingSlashRedirect` | Engine.IO's polling endpoint is `/socket.io/?EIO=4`. Next normalised that to `/socket.io` with a **308**, which the `/socket.io/:path*` rewrite did not match — so notifications could never connect in the browser even with a healthy API. Verified before/after. |

### 3.3 The routing bug that kept the deployment 404-ing

The API passed its tests and worked under `npm start`, but in production every
route deeper than one segment was answered by Vercel's own `NOT_FOUND` page:

| Request | Before | Cause |
| --- | --- | --- |
| `GET /api/requests` | `401 {"error":"Please sign in to continue"}` | reached Express |
| `GET /api/donations/my` | Vercel `NOT_FOUND` | never reached Express |
| `POST /api/auth/login` | Vercel `NOT_FOUND` | never reached Express |

Vercel had generated `^/api/([^/]+)$` → `/api/[...path]` for the catch-all
function, i.e. exactly one path segment. So `/api/auth/login`, `/api/donations/my`,
`/api/deliveries/:id/pickup` and `/api/admin/analytics` were unreachable, and
nobody could sign in on the deployed site — while the same code was fine locally.

`server/vercel.json` now states the rewrite explicitly:

```json
{ "rewrites": [
  { "source": "/api/socket", "destination": "/api/socket" },
  { "source": "/api/(.*)", "destination": "/api/[...path]" }
] }
```

which compiles to `^/api(?:/(.*))$`. `/api/socket` is listed first so the
WebSocket entry point keeps its own route. Prefer rewrites over renaming the
entry to `api/index.js`: the original path has to survive into `req.url`, which
is what `normalizeApiUrl()` then normalises.

### 3.4 What deployment now looks like

```
Browser ──► Vercel project "kind-bridge"      (root: client)
                │  NEXT_PUBLIC_API_URL
                ▼
           Vercel project "kind-bridge-api"   (root: server, Functions)
                │  SUPABASE_URL + service key (PostgREST)
                ▼
           Supabase Postgres (Mumbai, ap-south-1)
```

The database is Supabase, chosen over MongoDB Atlas because it needs no IP
allowlist and no connection string: the API talks to PostgREST over HTTPS with a
service key, so a serverless function with a dynamic egress IP just works. The
schema is two migrations (tables + three aggregate SQL functions); RLS is on
everywhere with no policies, so only the server-side service key can read or
write. `REVIEW.md` §3.1 and `server/README.md` describe the details.

Earlier revisions of this document said the API could not run on Vercel because
it holds Socket.IO connections. That was true until **20 Oct 2026**, when
WebSocket support in Vercel Functions reached general availability (all plans,
Fluid compute required). `api/[...path].js` serves the REST routes and
`api/socket.js` hands the raw upgrade to Socket.IO, so one account covers both.

What is weaker than a long-lived process, and worth knowing:

- **Rooms are per instance.** A socket and the request that emits to it can land
  on different instances, so a push can be lost. The client polls notifications
  every 15 s (60 s while the socket is up) as a safety net.
- **Hobby functions live 300 s**, so sockets reconnect every five minutes.
  `socket.io-client` does this itself; the ring buffer is lost, the session is not.
- **4.5 MB request body limit**, hence `UPLOAD_MAX_MB=4` on that deployment.

For guaranteed push (delivery updates that must never be missed), run
`server/` as a process on Render/Railway/Fly instead — `attachSocket()` serves
the same routes and the same client without a code change.

---

## 4. Remaining improvements, highest value first

### P0 — blocks a working public deployment

1. ~~**The `/api` proxy is development-only.**~~ **Fixed.** The rewrites are
   now skipped entirely when `NEXT_PUBLIC_API_URL` is set, so production traffic
   goes straight to the API and never touches the dead `127.0.0.1:5000` target.

2. **No root `package.json`, `README.md`, `.env.example` or `.gitignore`.**
   A root `.gitignore` is the riskier half: only `client/.gitignore` exists, so a
   root `.env` or `server/node_modules` would be committed by `git add .`.
   The missing README is why this question had to be asked at all.

3. **`client/src/app/layout.tsx:2` — `next/font/google` breaks offline builds.**
   Verified: `next build` **fails** with `Failed to fetch Inter` when Google Fonts
   is unreachable; removing the import makes the same build pass in ~11 s and
   prerender all 9 routes. `globals.css:41` already sets the same font stack.
   *Fix:* drop `next/font` or self-host the woff2.

4. **`client/src/lib/api.ts` — no 401 handling, plus four `catch { /* ignore */ }`
   blocks** (`donor:56`, `volunteer:90`, `ngo:47`, `admin:58`, `SocketProvider:53/61/69`).
   A dead API currently renders as "no donations yet", indistinguishable from an
   empty account. Add a response interceptor: 401 → logout + redirect to `/auth`,
   everything else → toast. This single change would have made the outage obvious.

### P1 — correctness, security, maintainability

5. **`client/src/components/WatchAndEarn.tsx:45-107`** — the ₹2 toast and payout
   are applied optimistically regardless of the server response, the
   `setInterval` is never cleared on unmount, a double-click starts a second
   timer, and state objects are mutated in place (`next[idx].remaining = …`).
   Now that the API decides the reward, display *its* returned amount instead.

6. **`client/src/store/useAuthStore.ts`** — the JWT is persisted in
   `localStorage` under `auth-storage`, readable by any XSS, and `next.config.ts`
   sets no security headers. Move to httpOnly cookies, add CSP/HSTS and
   `poweredByHeader: false`.

7. **Role gating is inconsistent.** `donor`/`volunteer` re-verify with
   `/api/auth/me`; `ngo`/`admin` trust the client store (`ngo:34`, `admin:35`).
   No `middleware.ts`, so every dashboard flashes before redirecting. Extract one
   `useRequireRole()` hook and add `middleware.ts`.

8. **61 lint problems** (`38 × no-explicit-any`, `15 × unused vars`,
   `4 × unescaped entities`, `2 × exhaustive-deps`, `1 × react-hooks/purity`
   at `NotificationBell.tsx:24`, `1 × set-state-in-effect` at
   `SocketProvider.tsx:118`). Two genuine `react-hooks/refs` errors were fixed in
   this branch. Either fix the rest, or relax `no-explicit-any` to a warning and
   introduce shared API types (`donation`, `delivery`, `request`, `user`) under
   `src/types/`.

9. **No CI.** `actions/workflows` → `total_count: 0`. A 15-line workflow running
   `npm ci && npm run lint && npx tsc --noEmit && npm run build` (client) and
   `npm ci && npm test` (server) would have caught the font failure, the lint
   debt and every regression in the delivery flow.

10. **`server/src/data/india.js`** is a curated ~190-city subset. It is accurate
    enough for a 15 km radius but is not a postal database. Swap in a full
    dataset or a geocoder when you need pincode precision — the interface is one
    file.

### P2 — polish and developer experience

11. **Six unused dependencies** in `client/package.json`: `leaflet`,
    `react-leaflet`, `@types/leaflet`, `date-fns`, `zod`, `react-hook-form`,
    `@hookform/resolvers` are imported nowhere; `src/lib/utils.ts` (`cn`) is
    unused too. Leaflet is the loud one — the landing page promises "live maps"
    and no map component exists.
12. **Duplication**: `ROLE_HOME` copied in `donor:18` and `volunteer:19`;
    `statusColor`/`urgencyColors` copy-pasted across four dashboards, so one API
    enum change silently breaks three pages. Centralise in `src/lib/constants.ts`.
13. **Accessibility**: icon-only logout buttons in all four dashboards have no
    `aria-label`; the notification panel is not keyboard-trapped; destructive
    actions use blocking `confirm()` (`donor:115,136`, `ngo:66`).
14. **`IndiaLocationPicker.tsx:78-96`** — debounced search has no abort/sequence
    guard, so out-of-order responses can overwrite fresher results, and
    state/city fetch failures collapse into silently empty dropdowns.
15. **Landing page honesty**: the stats (`10K+ items`, `500+ volunteers`,
    `120+ NGOs`) at `page.tsx:61-74` are hardcoded, and the copy promises photo
    uploads that the donation form does not have.
16. **`client/package.json`** declares `"name": "client"` and no `engines`; pin
    Node `>=22` so a future build failure is explicit rather than mysterious.
17. **Short-lived secrets**: OTPs are stored in plaintext (they must be readable
    by the donor/NGO). Acceptable for a 4-digit hand-off code, but they should
    expire (e.g. 24 h) once deliveries can be abandoned — a `cancelled` path for
    a delivery does not exist yet, so a lost volunteer leaves an item stuck in
    `assigned` forever.

---

## 5. How to run everything locally

```bash
# terminal 1 — API (in-memory store, demo data seeded)
cd server && npm install && npm run dev          # http://localhost:5000

# terminal 2 — web app
cd client && npm install && npm run dev          # http://localhost:3000
```

Sign in with `donor@kindbridge.test` / `Donor@123` (or `ngo@kindbridge.test` /
`Ngo@12345`, `volunteer@kindbridge.test` / `Volunteer@123`,
`admin@kindbridge.test` / `Admin@123`).

---

## 6. Verification performed

**Against the live deployment** (`kind-bridge-api.vercel.app` + Supabase), driven
over HTTP from the project's own Postgres via `pg_net` so the requests are real
network requests, not simulations:

- `GET /api/health` → `200`, `storage: "supabase"`, `db.ok: true`, and every
  feature check true: `donations.list`, `donations.nearby`, `donations.forNgo`,
  `requests.list`, `deliveries.list`, `users.leaderboard`, `analytics.rpc`,
  `ad.leaderboard`.
- `POST /api/auth/login` for **donor, volunteer, NGO and admin** → `200` with a
  token each. That is a bcrypt comparison against hashes in Postgres, so the
  users, the adapter and the auth path are all proven together.
- Donor posts an item → `201`, hydrated `donorId` brief, `location` back as
  GeoJSON. Volunteer `/api/volunteers/nearby-donations` → the item at `1.5 km`.
  Volunteer accepts → `201`, delivery created, donation `assigned`, the same
  pickup code on both rows, nearest approved NGO chosen.
- `/api/deliveries/incoming` (NGO) and `/api/deliveries/my` (volunteer) → the
  three-level embed resolves: donation → donor brief, NGO brief, volunteer brief.
- Notifications carry the real message ("Sneha Kulkarni will pick up … Pickup
  code: 0682"); `/api/admin/analytics` counters match the tables;
  `/api/ad-watch/stats` → `{"earned":14,"views":7}` from the SQL aggregate;
  leaderboard ordered by deliveries; `/api/requests` embeds the NGO.
- `DELETE /api/donations/:id` → `200` for an available item and `400` ("Only
  donations that are still available can be deleted") for one in flight.
- CORS: `Origin: https://kind-bridge-two.vercel.app` is echoed, `https://evil.example`
  gets `403 {"error":"Origin not allowed"}`.
- The owner's own sign-up through the deployed site landed in `users` (donor),
  which is the browser → API → Postgres path end to end.

Not verified in production, and why: the `PATCH` routes (`/deliver`,
`/notifications/read-all`, `/volunteers/location`) — `pg_net` has no PATCH verb,
so they are covered by the local end-to-end run instead, and every database call
they make was exercised in production through another route; and the WebSocket
upgrade, which needs a real browser handshake (the client polls notifications as
a fallback, so the product works either way).

**Locally:**

- `server: npm test` → **31 pass, 1 skipped** (the skipped one is the opt-in live
  run against a real Supabase project).
- Full stack through the Next.js proxy: `GET /api/health`, login, `/auth/me`,
  `/donations/my`, `/requests` all return correct data at
  `http://127.0.0.1:3000/api/...`.
- Full product flow through the proxy, exactly as the browser does it: donor
  posts → volunteer sets area → sees 5 nearby items → accepts → donor reads the
  pickup code → volunteer confirms with code + photo → NGO sees the drop-off
  code → volunteer closes the delivery → item and notifications all update.
- Socket.IO: connected with a donor JWT (direct **and** through the Next proxy),
  had a volunteer accept a donation, received `donation:accepted` with the pickup
  code in the payload. Before the `next.config.ts` fix, the proxied handshake
  failed with `308` / `xhr poll error`.
- `client: npx tsc --noEmit` → clean. `npx eslint` → 61 problems, none of them
  new correctness errors (two `react-hooks/refs` errors were removed).
- All six routes (`/`, `/auth`, `/donor`, `/volunteer`, `/ngo`, `/admin`) render
  with HTTP 200 against the live API.
- `client: next build` passes once `next/font` is removed; with it, the build
  fails on machines without access to Google Fonts (reproduced here).
- Serverless shape exercised locally: `api/[...path].js` served `/api/health`,
  `/api/auth/login` and a 401 through a plain Node http server, and a Socket.IO
  client connected over a raw `{ req, socket, head }` upgrade with a JWT in the
  handshake — the two things `api/socket.js` does on Vercel.
- Local dev re-verified after moving Socket.IO to `/api/socket`: login, health
  and a WebSocket connection all work through the Next rewrite on port 3000.

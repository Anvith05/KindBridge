# KindBridge — web app

The Next.js 16 (App Router) front end: a landing page, authentication, and one
dashboard per role (`/donor`, `/volunteer`, `/ngo`, `/admin`).

## Running it

```bash
npm install
npm run dev        # http://localhost:3000
```

It needs the API from `../server`. With `NEXT_PUBLIC_API_URL` unset, the dev
server proxies `/api/*` — including the Socket.IO handshake — to
`http://127.0.0.1:5000`, so start the API first and no configuration is needed.

## Configuration

| Variable | Notes |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | Public base URL of the API, e.g. `https://kind-bridge-api.vercel.app`. Inlined at build time, so redeploy after changing it. Leave empty to use the dev proxy. |

Never place a Supabase key in a `NEXT_PUBLIC_*` variable: the browser only ever
talks to this project's API.

## Talking to the API

- `src/lib/api.ts` — a single axios instance with the base URL above; the JWT is
  attached per request from the auth store.
- `src/providers/SocketProvider.tsx` — connects to the API's `/api/socket` with the
  JWT in the handshake `auth` payload and forces `transports: ['websocket']`
  (serverless hosting has no sticky sessions for long-polling). If the socket
  cannot be held open, notifications fall back to polling.
- `src/store/useAuthStore.ts` — persisted session (user + token).

## Scripts

```bash
npm run dev     # development server
npm run build   # production build
npm start       # serve the production build
npm run lint    # eslint
```

Deployment notes and the full architecture are in the [root README](../README.md).

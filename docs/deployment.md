# LogiTrack Deployment Guide (Render, Vercel, MongoDB Atlas)

Verified on 2026-12-11 against last commit be326d5 (the commit hash refers to the last commit; the working tree contained uncommitted changes when verified).

This guide covers deploying the LogiTrack monorepo with **Render** (`/backend`), **Vercel** (`/frontend`), and **MongoDB Atlas** (`M0` free tier) using dedicated production/test accounts and strict separation from local `.env` files.

---

## 1. Deployment Topology

- **Frontend**: Next.js `15.5.29` (App Router) hosted on **Vercel** (`Root Directory: frontend`, Node `22.x`).
- **Backend**: Express `5.3.0` + Mongoose `9.13.2` API hosted on **Render** (`Root Directory: backend`, Node `22`).
- **Database**: **MongoDB Atlas** free `M0` cluster.
- **External SaaS**: Cloudinary (product images & KYC documents), Brevo SMTP (`smtp-relay.brevo.com:2525` for OTPs & KYC emails), Geoapify (optional primary geocoding with OSM Nominatim fallback), OpenStreetMap Nominatim/tiles, and OSRM (`router.project-osrm.org`).

---

## 2. MongoDB Atlas Setup

1. **Create a Dedicated Free (`M0`) Cluster** in your own MongoDB Atlas project (never share local development databases or third-party credentials).
2. **Create a Database User** under **Database Access**:
   - Use Password authentication with a newly generated strong random password.
   - Grant least-privilege **`readWrite`** access on the application database (or `readWriteAnyDatabase` if needed for database initialization).
   - Store the `mongodb+srv://` connection string only in Render environment variables. Never commit it to Git or print it in logs.
3. **Configure Network Access (`0.0.0.0/0`) — and Why**:
   - Under **Network Access**, add `0.0.0.0/0` (allow access from anywhere) when hosting the backend on Render's free tier.
   - **Why**: Render free-tier web services run on shared infrastructure with dynamic outbound IP addresses rather than static egress IPs. Restricting Atlas to a single IP breaks database connectivity whenever Render rotates containers.
   - **Compensating controls**: Enforce TLS (`mongodb+srv://`), a strong unique database user password, strict secret storage in Render env vars, and application-layer JWT + role authorization + CORS allowlisting + rate limiting.

---

## 3. Backend Deployment on Render (`/backend`)

Create a new **Web Service** connected to your repository with these exact settings:

| Setting | Value | Notes |
| :--- | :--- | :--- |
| **Root Directory** | `backend` | Matches monorepo subfolder (`backend/package.json` declares `"engines": { "node": "22.x" }`). |
| **Environment / Runtime** | `Node` | Set environment variable `NODE_VERSION=22` explicitly on Render (no `.nvmrc` file is used). |
| **Build Command** | `npm ci` | Clean deterministic install from `backend/package-lock.json`. |
| **Start Command** | `npm start` | Executes `node src/server.js` (runs startup env validation, connects to MongoDB, binds `0.0.0.0:$PORT`, attaches `SIGTERM`/`SIGINT` shutdown handlers). |
| **Health Check Path** | `/health` | Unauthenticated, exempt from rate limiting; returns `200 { status: "ok", db: "connected", uptime }` when connected or `503 { status: "degraded", db: "disconnected" }` otherwise. |

### Render Required Runtime Configuration Notes

- **`NODE_ENV=production` (REQUIRED)**: Set `NODE_ENV` to `production` on Render. CORS origin allowlisting (blocking `localhost` origins), strict startup environment validation in `backend/src/config/env.js`, and suppression of plaintext `devOtp` in `deliveryOtpService.js` JSON responses all depend on `NODE_ENV === "production"`.
- **`PORT`**: Dynamically injected by Render (`server.js` reads `Number(process.env.PORT || 5000)` and binds `0.0.0.0`). You do not need to hardcode `PORT` on Render.
- **`TRUST_PROXY=1`**: Recommended on Render because Render terminates TLS at a single reverse proxy hop ahead of Express. Without `TRUST_PROXY=1`, `req.ip` resolves to the proxy address and IP-based `express-rate-limit` buckets become shared across users (`src/config/env.js` warns at startup if unset in production).
- **Fail-Fast Startup Env Validation (`backend/src/config/env.js`)**: Before `connectDB()` runs, `src/server.js` validates required production variables (accepting either `MONGO_URI` or `MONGODB_URI`, and requiring `JWT_SECRET` length >= `32` and non-placeholder) and exits non-zero printing only missing variable **names** (never values).

---

## 4. Frontend Deployment on Vercel (`/frontend`)

Import the repository into **Vercel** with these exact settings:

| Setting | Value | Notes |
| :--- | :--- | :--- |
| **Root Directory** | `frontend` | Matches monorepo subfolder (`frontend/package.json` declares `"engines": { "node": "22.x" }`). |
| **Framework Preset** | `Next.js` | Next.js `15.5.29` App Router. |
| **Node.js Version** | `22.x` | Configured in Vercel Project Settings and `frontend/package.json` `engines`. |
| **Build Command** | `npm run build` | Runs `next build --no-lint` (`typescript.ignoreBuildErrors: false` fails the build on any TypeScript error). |

### Critical `NEXT_PUBLIC_API_URL` Build-Time Note

- **`NEXT_PUBLIC_` variables are baked into the JavaScript bundle at build time.** You **must** configure `NEXT_PUBLIC_API_URL` in Vercel **before** triggering a build (set it to your Render backend HTTPS origin without a trailing slash, e.g. `https://your-service.onrender.com`, though `frontend/lib/api.ts` also strips trailing slashes).
- Changing `NEXT_PUBLIC_API_URL` in Vercel requires triggering a **new build / redeploy** so client bundles embed the updated URL.
- `frontend/next.config.mjs` throws immediately during a Vercel build (`process.env.VERCEL === "1"`) if `NEXT_PUBLIC_API_URL` is missing or blank. In the browser, `getApiBaseUrl()` (`frontend/lib/api.ts`) throws lazily only when called on a non-localhost production origin without a configured URL (never at module import, avoiding blank initial page crashes).

---

## 5. Complete Environment Variable Reference

*(Names, hosts, and purposes only — never commit real values or credentials.)*

### Render (Backend Web Service)

| Variable | Required in Production | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | **REQUIRED** (`production`) | CORS origin allowlist, startup env validation, and `devOtp` suppression all depend on it. |
| `NODE_VERSION` | **REQUIRED** (`22`) | Pins Render Node runtime to `22.x` (matching `backend/package.json` engines). |
| `MONGO_URI` or `MONGODB_URI` | **REQUIRED** | MongoDB Atlas `mongodb+srv://` connection string (`db.js` and `env.js` accept either variable name). |
| `JWT_SECRET` | **REQUIRED** | HS256 JWT signing/verification secret; must be a strong random string of at least `32` non-placeholder characters. |
| `FRONTEND_URL` | **REQUIRED** | Primary deployed Vercel frontend origin added to the `corsConfig.js` allowlist (`https://...`). |
| `BREVO_USER` | **REQUIRED** | Brevo SMTP username (`smtp-relay.brevo.com:2525`) for registration OTP, Admin OTP, KYC emails, and primary delivery OTPs. |
| `BREVO_PASS` | **REQUIRED** | Brevo SMTP API key / password. |
| `MAIL_FROM` | **REQUIRED** | Verified sender address in your Brevo account (e.g., `"LogiTrack <verified-sender@your-domain.example>"`). |
| `CLOUDINARY_CLOUD_NAME` | **REQUIRED** | Cloudinary cloud name for product images and KYC documents. |
| `CLOUDINARY_API_KEY` | **REQUIRED** | Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | **REQUIRED** | Cloudinary API secret. |
| `TRUST_PROXY` | Recommended (`1`) | Configures Express `trust proxy` (`1` behind Render's proxy so rate limiters inspect the client IP). Warns at startup if unset in production. |
| `CORS_ORIGINS` | Optional | Comma-separated additional allowed browser origins (e.g., Vercel preview/custom domain origins; `*` is ignored). |
| `GEOAPIFY_API_KEY` | Optional | Primary server-side geocoding key (`geocodingService.js`); falls back to OpenStreetMap Nominatim when unset. Warns at startup if unset. |
| `PORT` | Injected by Render | HTTP listen port (`0.0.0.0:$PORT`; falls back to `5000` locally if unset). |
| `ADMIN_SESSION_TTL` | Optional | Admin JWT expiry duration (defaults to `"24h"`). |
| `REGISTRATION_TOKEN_SECRET` | Optional | Secret for short-lived OTP verification tokens (falls back to `JWT_SECRET`). |
| `REGISTRATION_TOKEN_TTL` | Optional | Registration verification token TTL (defaults to `"15m"`). |
| `REGISTRATION_OTP_EXPIRY_MINUTES` | Optional | Registration/Admin OTP lifetime in minutes (default `5`). |
| `REGISTRATION_OTP_RESEND_COOLDOWN_SECONDS` | Optional | Resend cooldown seconds (default `60`). |
| `REGISTRATION_OTP_MAX_RESENDS` | Optional | Max OTP resends per window (default `5`). |
| `REGISTRATION_OTP_RESEND_WINDOW_MINUTES` | Optional | OTP resend window minutes (default `15`). |
| `REGISTRATION_OTP_MAX_ATTEMPTS` | Optional | Max wrong OTP attempts before lock (default `5`). |
| `DELIVERY_OTP_EXPIRY_MINUTES` | Optional | Customer delivery handover OTP lifetime in minutes (default `10`). |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Optional Fallback | Secondary Gmail SMTP fallback transport used only by `deliveryOtpService.js`. |
| `EMAIL_USER`, `EMAIL_PASS` | Optional Fallback | Third-level generic Gmail SMTP fallback used only by `deliveryOtpService.js`. |
| `RATE_LIMIT_*`, `UPLOAD_*` | Optional | Rate limiter and Multer upload tuning overrides (see `README.md` / `backend/.env.example`). |

### Vercel (Frontend Next.js Project)

| Variable | Required in Production | Purpose |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | **REQUIRED** | Public HTTPS URL of the Render backend service (e.g., `https://your-service.onrender.com`). Must be set **before** build time because `NEXT_PUBLIC_` variables are statically inlined by Next.js. |

---

## 6. First-Admin Account Provisioning

Admin accounts cannot sign in with a password (`POST /api/auth/login` intentionally rejects `Admin` with `400 "Invalid Credentials"`). Instead, Admins authenticate strictly via Brevo Gmail OTP on `/register`:

1. Ensure the deployed backend has `BREVO_USER`, `BREVO_PASS`, and a verified `MAIL_FROM` working cleanly.
2. Open your deployed frontend at `/register`, choose any standard non-Admin registration (e.g., `Customer`), enter your designated Admin `@gmail.com` address, request and verify the emailed 6-digit OTP, and complete registration so a `User` document is created in MongoDB Atlas.
3. Open **MongoDB Atlas -> Browse Collections -> `users`**, find that document by `email`, and update:
   - `role`: `"Admin"`
   - `status`: `"approved"`
   - `isActive`: `true`
4. Visit `/register` again, enter the same Gmail address, request and verify the emailed OTP, and confirm redirection to `/admin`.

---

## 7. Post-Deploy Smoke-Test Checklist

Run these checks immediately after Render and Vercel both report healthy deployments (using test accounts only):

1. **Startup Missing-Variable Guard**: Confirm locally (never against Atlas data) that running `src/config/env.js` with `NODE_ENV=production` and missing required keys fails fast listing variable **names** only (never values).
2. **`GET /health`**: Visit `<backend>/health` -> expect HTTP `200` and `{ "status": "ok", "db": "connected", "uptime": ... }`. (If DB connectivity is intentionally paused, `/health` returns `503` `{ "status": "degraded", "db": "disconnected" }`.)
3. **Unauthenticated API Isolation**:
   - `GET /api/customer/products` -> `200`
   - `GET /api/customer/orders` -> `401`
   - `GET /api/deliveries` -> `401`
   - `GET /api/products` -> `401`
   - `GET /api/auth/me` -> `401`
4. **CORS Allowlist Verification (Browser DevTools)**:
   - Requests from your deployed Vercel origin receive `Access-Control-Allow-Origin: <your-vercel-origin>`.
   - Requests from an unlisted origin (or `http://localhost:3000` when `NODE_ENV=production` unless explicitly added to `CORS_ORIGINS`) receive **no** `Access-Control-Allow-Origin` header (`callback(null, false)`), blocked cleanly by the browser without triggering HTTP `500`.
5. **Auth & Onboarding**:
   - Register a test Business Owner and test Delivery Agent, confirm they reach `/awaiting_approval` and poll `GET /api/auth/me` while blocked (`403`) from dashboard APIs.
   - Sign in as Admin via `/register` OTP, verify `/admin/pending`, approve documents + location + account, and verify the owner/driver email arrives via `MAIL_FROM`.
6. **Marketplace & Owner Catalog**:
   - Browse `/customer/products` and `/customer/products/[id]` (unauthenticated & Customer); test owner search on `/owner/products` with special regex characters such as `(Pro)[v2]+*?` -> clean `200`, no `500`.
7. **Driver Bulk-Claim Flow**:
   - Claim a pending anchor order on `/delivery/deliveries`, select nearby unclaimed candidate(s) in `NearbyBulkModal`, confirm `"Confirm Bulk Delivery"` -> succeeds cleanly with contiguous sequence order and accurate toast count.

---

## 8. Free-Tier Caveats

- **Render Spin-Down / Cold Starts**: Render free web services sleep after ~15 minutes without inbound traffic. The first request after sleep can take **30–60 seconds** while the container boots and reconnects to MongoDB Atlas.
- **In-Memory Rate Limiters & Locks**: All 12 `express-rate-limit` limiters (`backend/src/middleware/rateLimiter.js`) use the default in-memory `MemoryStore`, and `bulkClaimLocks` (`deliveryController.js`) is an in-process `Map`. Rate counters and locks reset on restart/spin-down and do not synchronize across multiple horizontal instances.
- **Ephemeral Container Disk**: Render free-tier disk is ephemeral and resets on every deploy or restart. Product images and KYC documents are already streamed directly to Cloudinary via `multer.memoryStorage()`, so container restarts do not lose uploaded media.
- **External Geocoding / Routing**: OSRM public demo API (`router.project-osrm.org`) and OpenStreetMap Nominatim are public rate-limited community services (code falls back to Haversine sequencing and Nominatim fallback cleanly).

---

## 9. Rollback Notes

- **Frontend (Vercel)**: In Vercel **Deployments**, click **Promote to Production** / **Instant Rollback** on the last known working deployment. Remember that `NEXT_PUBLIC_API_URL` is embedded at build time — if the backend URL changed, trigger a fresh rebuild rather than promoting a stale URL build.
- **Backend (Render)**: In Render **Deploys / Events**, redeploy the previous working commit or previous build image. Note whether any additive schema/API expectations exist in a newer Vercel deployment before rolling back the backend alone.
- **Database (Atlas)**: Avoid destructive manual collection edits during rollback; review recent indexes (`ProductSchema` 4 marketplace indexes) and keep test accounts separated from any real data.

# LogiTrack

Verified on 2026-12-11 against last commit be326d5 (the commit hash refers to the last commit; the working tree contained uncommitted changes when verified).

> **Student Project Disclaimer:** LogiTrack is a student project built for learning and demonstration. Do not upload real government ID documents or real payment details.

LogiTrack is a full-stack supply chain, inventory, order fulfillment, and last-mile delivery tracking platform built with Next.js 15 (App Router, React 19, TypeScript) and Node.js / Express 5 / MongoDB (Mongoose 9). It provides role-based workspaces for Customers, Business Owners, Delivery Agents, and Admins.

---

## Roles and Features

| Role | Entry Route | Implemented Capabilities |
| :--- | :--- | :--- |
| **Customer** | `/customer` | View dashboard KPIs (`Total Spent` from delivered/completed orders, `Total Orders`, `In Progress`, `Delivered`), focus-refresh & clickable featured products, search/filter/sort/paginate the marketplace (`/customer/products`) with Quick View modal (`ProductQuickViewModal`), inspect product pages with related items (`/customer/products/[id]`), manage stock-clamped cart (`/customer/cart`), place orders (`/customer/cart/checkout`), cancel own `pending` / `UNCLAIMED` orders (`/customer/orders`), track deliveries (`/customer/tracking`), view analytics (`/customer/analytics`), manage profile & notifications (`/customer/profile`). |
| **Business Owner** | `/owner` | Manage product catalog (`/owner/products`, `/owner/products/add`, `/owner/products/[id]/edit`) with Cloudinary image uploads and SKU generation, manage stock via atomic `/restock` & `/adjust` dialogs with audit history (`/owner/inventory`), review incoming orders (`/owner/orders`), monitor delivery dispatches & field couriers (`/owner/delivery`), view revenue & stock analytics (`/owner/analytics`). |
| **Delivery Agent** | `/delivery/dashboard` | Browse & claim individual pending orders (`claimOrder`, GPS-gated) or nearby batchable orders up to `BATCH_CAP = 10` (`bulkClaimOrders` with OSRM/Haversine stop sequencing, `/delivery/deliveries`), stream browser GPS telemetry & advance two-stage fulfillment (`TO_WAREHOUSE` -> `TO_CUSTOMER` -> `AT_CUSTOMER` -> `OTP_REQUESTED` -> `DELIVERED`, `/delivery/tracking`), verify 6-digit customer handover OTP, view completed history (`/delivery/history`) and calculated earnings (`/delivery/earnings`). |
| **Admin** | `/admin` | OTP-only login via `/register` using a Gmail account with `role: "Admin"` and `status: "approved"` in MongoDB. View Business Owner and Delivery Agent metrics (`/admin`), inspect side-by-side GSTIN format/check-digit indicators, warehouse pin, and KYC documents (`/admin/pending`), approve/reject individual documents, warehouse locations, and accounts (`/admin/approved`, `/admin/rejected`). Customers are auto-approved and excluded from admin KYC queues. |

*(Planned / partial items such as forgot-password backend recovery, online payment processing, server-side Next.js route middleware, and real-time WebSocket streaming are documented under Limitations and Roadmap below.)*

---

## Architecture Overview

- **Frontend (`/frontend`)**: Next.js 15.5.29 App Router SPA communicating with the backend REST API through a single fetch client (`frontend/lib/api.ts`, `apiRequest`) using `Authorization: Bearer <token>` JWT headers stored in browser `localStorage`. Interactive maps use Leaflet (`react-leaflet`) dynamically imported (`next/dynamic` with `ssr: false`) via `*Inner.tsx` components.
- **Backend (`/backend`)**: Express `app` constructed in `backend/src/app.js` (CORS allowlist, Helmet, `1mb` JSON/urlencoded body parsers, 12 `express-rate-limit` tiers, request logger without query strings, 13 `/api/*` route groups + `/health` readiness + `/`, 404 handler, and centralized JSON error handler) and booted by `backend/src/server.js` (`dotenv`, startup `validateEnv` in `src/config/env.js`, MongoDB connection, `app.listen`, and graceful `SIGTERM`/`SIGINT` shutdown).
- **External Integrations**: MongoDB / Atlas (persistence), Cloudinary (KYC documents & product media), Brevo SMTP (`smtp-relay.brevo.com:2525` for registration/admin OTPs, KYC approval/rejection emails, and delivery handover OTPs, with Gmail/generic SMTP fallback only in `deliveryOtpService.js`), Geoapify & OpenStreetMap Nominatim (geocoding), OpenStreetMap tiles (maps), and OSRM (road-distance route sequencing with Haversine fallback).

Detailed documentation:
- [Deployment Guide (Render, Vercel, Atlas)](docs/deployment.md)
- [Architecture and Mermaid Diagrams](docs/architecture.md)
- [REST API Reference (67 Endpoints)](docs/api.md)
- [Business Rules and State Transitions](docs/business-rules.md)
- [Security Posture, Audit History, and Limitations](docs/security.md)
- [Developer Guide and Fragile Areas](docs/dev-guide.md)

---

## Tech Stack

| Layer | Technologies (from `package.json`) |
| :--- | :--- |
| Frontend | Next.js `15.5.29`, React `^19`, TypeScript `^5.7.3`, Tailwind CSS `^4.2.0`, `@radix-ui/react-*` primitives, `lucide-react` `^0.564.0`, `react-hot-toast` `^2.6.0`, `recharts` `^3.8.1`, `leaflet` `^1.9.4`, `react-leaflet` `^5.0.0`, `next-themes` `^0.4.6` (`engines.node: "22.x"`) |
| Backend | Node.js `22.x` (`engines.node: "22.x"`, verified `v22.20.0`), Express `^5.3.0`, Mongoose `^9.13.2`, Multer `^2.5.0`, Helmet `^8.3.0`, CORS `^2.8.6`, `express-rate-limit` `^8.7.4`, `jsonwebtoken` `^9.0.3`, `bcryptjs` `^3.0.3`, `cloudinary` `^2.10.0`, `nodemailer` `^10.6.3`, `dotenv` `^17.4.2` |
| Testing | Jest `^30.0.0` (`--runInBand`), Supertest `^7.3.2`, `mongodb-memory-server` `^11.4.0` |

---

## Folder Structure

```text
LogiTrack/
├── README.md
├── docs/
│   ├── api.md                     # Complete 67-endpoint API reference
│   ├── architecture.md            # System context, lifecycle, sequence Mermaid diagrams
│   ├── business-rules.md          # Order lifecycle, claiming, stock, KYC, rate limits
│   ├── deployment.md              # Render, Vercel, MongoDB Atlas deployment & rollback guide
│   ├── dev-guide.md               # Conventions, testing, fragile areas
│   └── security.md                # Audit history, fixes, trust boundaries, limitations
├── backend/
│   ├── .env.example               # Backend environment variable placeholders
│   ├── README.md                  # Backend architecture, routes, models, middleware
│   ├── jest.config.js             # Jest node test runner configuration
│   ├── package.json
│   ├── server.js                  # Root entry wrapper requiring src/server.js
│   ├── src/
│   │   ├── app.js                 # Express app definition (testable without DB/listen)
│   │   ├── server.js              # Validates env, connects MongoDB, binds HTTP port, handles shutdown
│   │   ├── config/                # db.js, env.js, cloudinary.js, multer.js
│   │   ├── controllers/           # auth, admin, order, customer*, product, inventory, delivery*, analytics, notification
│   │   ├── middleware/            # authenticateToken, authenticateAdmin, corsConfig, rateLimiter, validateUpload, errorHandler, requestLogger
│   │   ├── models/                # User, Order, product, RegistrationOtp, Notification, LocationUpdate, InventoryHistory
│   │   ├── routes/                # 13 Express router modules
│   │   ├── services/              # registrationOtpService, deliveryOtpService, notificationService, geocodingService
│   │   └── utils/                 # constants, geo, gstin, inventory, uploadToCloudinary
│   └── tests/                     # Jest + Supertest + MongoMemoryServer test suites
└── frontend/
    ├── .env.example               # Frontend environment variable placeholder
    ├── README.md                  # Frontend role structure, api client, maps, scripts
    ├── next.config.mjs
    ├── eslint.config.mjs
    ├── package.json
    ├── app/                       # Next.js App Router pages (/admin, /owner, /customer, /delivery, auth & legal)
    ├── components/                # Role components, common components, kept ui primitives
    ├── lib/                       # api.ts, cart.ts, orderCode.ts, gstin.ts, inventory.ts, logout.ts, passwordValidation.ts, session.ts, utils.ts
    └── public/                    # Static assets (placeholder.svg, placeholder.jpg, logos)
```

---

## Quick Start (Windows)

### Prerequisites
- Node.js `>= 20.0.0` (verified on `v22.20.0`) and npm (`10.x`)
- A MongoDB connection string (local `mongod` or MongoDB Atlas)
- External service credentials as needed (Brevo/Gmail SMTP for OTP emails, Cloudinary for image/KYC uploads, optional Geoapify API key)

### 1. Configure Backend (`backend/.env`)

```powershell
cd C:\Users\Digit\LogiTrack\backend
Copy-Item .env.example .env
```

Edit `backend/.env` with your local/development values (see Environment Variables below). Never commit `.env`. Then install and run:

```powershell
npm install
npm run dev
```

Verify health in another terminal (`PORT` defaults to `8000` in `.env.example`, or `5000` in code if `PORT` is unset):

```powershell
curl.exe http://localhost:8000/health
```

### 2. Configure Frontend (`frontend/.env.local`)

```powershell
cd C:\Users\Digit\LogiTrack\frontend
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`. Note: keep `NEXT_PUBLIC_API_URL` aligned with the backend `PORT` (`http://localhost:8000` when using `backend/.env.example`).

---

## Complete Environment Variable Table

All variables observed in `backend/.env.example`, `frontend/.env.example`, and `process.env.*` lookups across `backend/src/` and `frontend/`:

| Scope | Variable | Default / `.env.example` Value | Required | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| Backend | `PORT` | `5000` in code (`8000` in `.env.example`) | No | HTTP listen port in `src/server.js`. |
| Backend | `MONGO_URI` / `MONGODB_URI` | `mongodb://localhost:27017/devfusion` | Yes | MongoDB connection URI (`src/config/db.js`; either name accepted). |
| Backend | `JWT_SECRET` | `your_jwt_secret_here` | Yes | Signs & verifies auth JWTs (`>= 32` random non-placeholder chars required in prod). |
| Backend | `FRONTEND_URL` | `http://localhost:3000` | Prod Yes | Primary frontend origin added to `corsConfig.js` allowlist. |
| Backend | `CORS_ORIGINS` | empty | No | Optional comma-separated additional allowed browser origins (`corsConfig.js`). |
| Backend / Frontend | `NODE_ENV` | `development` (`.env.example`) | Prod Yes | Controls CORS allowlist, `env.js` startup validation, `devOtp` suppression, and Vercel `<Analytics />`. |
| Backend | `TRUST_PROXY` | `false` | Prod Rec (`1`) | Express `trust proxy` setting (`1` behind Render proxy so rate limiters inspect client IPs). |
| Backend | `ADMIN_SESSION_TTL` | `24h` | No | JWT expiry for Admin OTP sessions (`authController.js`). |
| Backend | `REGISTRATION_TOKEN_SECRET` | Falls back to `JWT_SECRET` | No | Signs short-lived post-OTP registration token. |
| Backend | `REGISTRATION_TOKEN_TTL` | `15m` | No | TTL of registration token (`registrationOtpService.js`). |
| Backend | `REGISTRATION_OTP_EXPIRY_MINUTES` | `5` | No | Registration/Admin OTP lifetime in minutes. |
| Backend | `REGISTRATION_OTP_RESEND_COOLDOWN_SECONDS` | `60` | No | Minimum wait between OTP sends. |
| Backend | `REGISTRATION_OTP_MAX_RESENDS` | `5` | No | Max OTP resends per window. |
| Backend | `REGISTRATION_OTP_RESEND_WINDOW_MINUTES` | `15` | No | Resend counter reset window in minutes. |
| Backend | `REGISTRATION_OTP_MAX_ATTEMPTS` | `5` | No | Wrong OTP verification attempts before lock (`429`). |
| Backend | `DELIVERY_OTP_EXPIRY_MINUTES` | `10` | No | Customer handover OTP expiry in minutes (`deliveryOtpService.js`). |
| Backend | `BREVO_USER`, `BREVO_PASS` | placeholders | For email | Primary Brevo SMTP transport (`smtp-relay.brevo.com:2525` in `registrationOtpService.js`, `adminController.js`, `deliveryOtpService.js`). |
| Backend | `MAIL_FROM` | `LogiTrack <verified-sender@example.com>` | For Brevo mail | Verified Brevo sender address used by `registrationOtpService.js`, `adminController.js`, and Brevo-level `deliveryOtpService.js` (falls back to `GMAIL_USER` only in `deliveryOtpService.js`). |
| Backend | `EMAIL_USER`, `EMAIL_PASS` | none | Fallback | Third-level Gmail SMTP fallback (`service: "gmail"`) used only in `deliveryOtpService.js` for delivery handover OTPs. |
| Backend | `GMAIL_USER`, `GMAIL_APP_PASSWORD` | placeholders | Fallback | Gmail SMTP fallback transport used only in `deliveryOtpService.js` for delivery handover OTPs. |
| Backend | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | placeholders | For uploads | Product image and KYC document uploads (`config/cloudinary.js`). |
| Backend | `GEOAPIFY_API_KEY` | placeholder | No | Primary geocoding in `geocodingService.js`; falls back to OpenStreetMap Nominatim if unset. |
| Backend | `RATE_LIMIT_GLOBAL_MAX` / `_WINDOW_MS` | `1000` / `900000` | No | Global API limiter per JWT user or IP. |
| Backend | `RATE_LIMIT_LOGIN_IP_MAX` / `_ACCOUNT_MAX` / `_WINDOW_MS` | `30` / `10` / `900000` | No | Login brute-force protection (`skipSuccessfulRequests: true`). |
| Backend | `RATE_LIMIT_REQUEST_OTP_IP_MAX` / `_EMAIL_MAX` / `_WINDOW_MS` | `10` / `5` / `900000` | No | OTP request rate limits. |
| Backend | `RATE_LIMIT_VERIFY_OTP_IP_MAX` / `_EMAIL_MAX` / `_WINDOW_MS` | `20` / `10` / `900000` | No | OTP verify rate limits. |
| Backend | `RATE_LIMIT_REGISTER_UPLOADS_MAX` / `_WINDOW_MS` | `5` / `3600000` | No | Registration multipart upload IP rate limit. |
| Backend | `RATE_LIMIT_ACCOUNT_SENSITIVE_MAX` / `_WINDOW_MS` | `10` / `900000` | No | Password update & account deletion limit per verified user. |
| Backend | `RATE_LIMIT_DELIVERY_OTP_GEN_MAX` / `_WINDOW_MS` | `6` / `900000` | No | Delivery OTP generation limit per user + order. |
| Backend | `RATE_LIMIT_DELIVERY_OTP_VERIFY_MAX` / `_WINDOW_MS` | `10` / `900000` | No | Delivery OTP verification limit per user + order. |
| Backend | `UPLOAD_DOC_MAX_FILE_SIZE_BYTES`, `_MAX_FILES`, `_MAX_PARTS` | `5242880` / `4` / `64` | No | KYC document multipart limits (5 MB, 4 files, 64 parts). |
| Backend | `UPLOAD_PRODUCT_MAX_FILE_SIZE_BYTES`, `_MAX_FILES`, `_MAX_PARTS` | `3145728` / `1` / `61` | No | Product image upload limits (3 MB, 1 file, 61 parts). |
| Backend | `UPLOAD_MAX_FIELDS`, `UPLOAD_MAX_FIELD_SIZE_BYTES` | `60` / `102400` | No | Non-file multipart field limits (60 fields, 100 KB each). |
| Frontend | `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Yes | Base URL resolved by `getApiBaseUrl()` in `frontend/lib/api.ts`; **must** be set in Vercel before build time (`NEXT_PUBLIC_` vars are baked into the bundle; throws during Vercel builds when unset). |

---

## Ports and Scripts

- **Default Backend Port**: `8000` (from `backend/.env.example`; code falls back to `5000` if `PORT` is unset)
- **Default Frontend Port**: `3000`

### Backend Scripts (`cd backend`)
- `npm start` — `node src/server.js` (production server with env validation & graceful shutdown)
- `npm run dev` — `nodemon src/server.js` (dev reload server)
- `npm test` — `jest --runInBand` (13 suites / 116 isolated tests using `mongodb-memory-server`)

### Frontend Scripts (`cd frontend`)
- `npm run dev` — `next dev`
- `npm run build` — `next build --no-lint` (`typescript.ignoreBuildErrors: false`; 38 static pages generated across 37 routes: 35 static, 2 dynamic)
- `npm start` — `next start`
- `npm run check:case` — `node scripts/check-import-case.mjs` (import path casing verification)
- `npm run lint` — `eslint .` (ESLint 9 flat config runs cleanly; exits `1` due to `79` errors and `71` warnings across app files)

---

## How to Create the Admin Account

Admins sign in without a password via Gmail OTP on `/register` (password logins are explicitly rejected for `Admin` in `backend/src/controllers/authController.js`). To provision an Admin:
1. Register a Gmail account normally on `/register` (e.g., as a `Customer`, which completes OTP verification and inserts a `User` document).
2. In your MongoDB database (`users` collection), update that user document so `role` is `"Admin"` and `status` is `"approved"` (and `isActive` is `true`).
3. Visit `/register`, enter that Gmail address, verify the OTP emailed via Brevo SMTP, and you will receive an Admin JWT session (`ADMIN_SESSION_TTL`, default `24h`) and be routed to `/admin`.

---

## Testing

- **Backend Integration and Unit Suites** (verified 13/13 suites, 116/116 tests passing against `mongodb-memory-server`; never loads `.env` or touches Atlas):
  ```powershell
  cd C:\Users\Digit\LogiTrack\backend
  npm test
  ```
- **Frontend TypeScript, Case Check, and Production Build** (verified 0 TypeScript errors, 0 case mismatches, and 38/38 generated static pages across 37 routes):
  ```powershell
  cd C:\Users\Digit\LogiTrack\frontend
  npx.cmd tsc --noEmit
  npm.cmd run check:case
  npm.cmd run build
  ```

---

## Security Summary

- **Applied Hardening**: Production CORS allowlisting (`FRONTEND_URL`/`CORS_ORIGINS`), startup env validation (`src/config/env.js`), graceful shutdown (`SIGTERM`/`SIGINT`), secret-free logs (`db.js`, `errorHandler.js`, `requestLogger.js`), Helmet headers, `resolveTrustProxy`, 12 per-IP/per-user rate limiters, 1 MB JSON/urlencoded limits, Multer memory storage + magic-byte signature validation (`validateUpload.js`), strict `authenticateAdmin` gate, constant-time `login` with `authenticateTokenAllowUnapproved` scoped only to `GET /api/auth/me`, field allowlists + regex-escaped `q` on product & profile writes/queries, separated `/api/auth/me` vs. `/api/auth/me/kyc` (409 active-order lock + admin re-review reset), hardened public marketplace filters/bounds & `sellerName` sanitization (`GET /api/customer/products*`), `isBusinessOwner` gate on `GET /api/orders/business`, `KYC_MANAGED_ROLES` gate on `rejectUser`, approved/active driver gate on `assignOrder`, atomic order stock decrement + `rollbackReservedItems`, atomic `deleteOrder` & `cancelOpenOrders`, cancelled-order accounting exclusions & terminal delivery guards, atomic `approveUser` KYC doc + warehouse gate, atomic per-order & anchor-capable `bulkClaimOrders` with per-agent mutex & `BATCH_CAP = 10` enforcement, atomic inventory restock/adjust with `stock <= minStock`, GSTIN format + Luhn mod-36 admin aid, unified `User`-only delivery agent fleet queries, `RoleGuard` + centralized `localStorage` session clearing on `401` (`403` unapproved redirect), `typescript.ignoreBuildErrors: false`, native ESLint 9 flat config, lazy `getApiBaseUrl()`, and `npm audit --omit=dev` clean on backend (`0` vulnerabilities; `2` advisories remain in frontend `next@15.5.29` / nested `postcss@8.4.31`).
- See [docs/security.md](docs/security.md) for full details and [docs/deployment.md](docs/deployment.md) for Render/Vercel/Atlas production instructions.

---

## Limitations and Roadmap (Planned)

### Known Current Limitations
- Nested `postcss@8.4.31` inside `next@15.5.29` (`high`) and a moderate `next@15.5.29` advisory remain in frontend `npm audit --omit=dev` (resolving requires Next 16). Dev-only audit advisories remain in `jest` / `nodemon` / `@typescript-eslint` chains.
- `frontend/next.config.mjs` now enforces `typescript.ignoreBuildErrors: false` and `frontend/eslint.config.mjs` runs natively under ESLint 9, while `next build --no-lint` and `eslint.ignoreDuringBuilds: true` remain active due to `79` errors and `71` warnings in existing app code.
- Next.js has no server-side `middleware.ts`; role guards live on client layouts (`RoleGuard.tsx` and `AdminLayout` reading `frontend/lib/session.ts`), and JWTs reside in `localStorage`.
- `rateLimiter.js` uses in-memory `MemoryStore` and `bulkClaimLocks` is an in-process `Map` (set `TRUST_PROXY=1` on Render); public auth endpoints have no CAPTCHA.
- `frontend/app/forgot-password/page.tsx` is a UI-only placeholder (no backend password-reset endpoint exists).
- Cloudinary KYC URLs are public assets without signed/private access tokens and are not automatically purged on account soft-deletion.

### Planned Roadmap
- **[Planned]** Move auth sessions from `localStorage` to `HttpOnly` cookies with Next.js `middleware.ts` server-side route guards.
- **[Planned]** Add server-side CAPTCHA/bot protection on public auth routes.
- **[Planned]** Backend password reset flow for `/forgot-password` and real payment gateway integration (currently mocked / COD-style pending order flow).
- **[Planned]** Upgrade to Next.js 16 (resolving nested `postcss@8.4.31`), resolve pre-existing ESLint warnings/errors, and remove `ignoreDuringBuilds` / `--no-lint`.
- **[Planned]** Redis-backed distributed rate limiting, signed private Cloudinary URLs for KYC uploads, and multi-document MongoDB replica-set transactions.

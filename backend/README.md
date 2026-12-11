# LogiTrack Backend

Verified on 2026-12-11 against last commit be326d5 (the commit hash refers to the last commit; the working tree contained uncommitted changes when verified).

Node.js `22.x` (`engines.node: "22.x"`, `CommonJS`), Express 5, and Mongoose 9 REST API server powering authentication, OTP registration & admin access, owner catalog & inventory management, customer ordering & tracking, last-mile driver dispatch & OTP handover, analytics, and KYC verification.

---

## Architecture and Entrypoints

- `backend/server.js` — Root entrypoint wrapper loading `dotenv` and requiring `src/server.js`.
- `backend/src/server.js` — Skips startup/signals under `NODE_ENV === "test" || JEST_WORKER_ID`. Outside tests, calls `validateEnv(process.env)` (`src/config/env.js`), resolves `PORT` (`Number(process.env.PORT || 5000)`), connects to MongoDB via `src/config/db.js`, starts HTTP listening on `0.0.0.0`, and handles graceful `SIGTERM`/`SIGINT` shutdown (`10s` force exit) plus secret-free `unhandledRejection` / `uncaughtException` logs.
- `backend/src/app.js` — Pure Express application builder (no `dotenv.config()`, no DB connection, no `app.listen()`) imported by both `src/server.js` and the Jest integration test suite. Configures `app.resolveTrustProxy` (`TRUST_PROXY`), global middleware (`corsConfig`, `helmet()`, `express.json({ limit: "1mb" })`, `express.urlencoded({ extended: true, limit: "1mb" })`, `globalLimiter`, `requestLogger`), `/health` (`200` DB connected / `503` disconnected), `/`, all 13 API routers, a JSON 404 handler, and `errorHandler`.

---

## Route Inventory Summary

67 endpoints are registered in `backend/src/app.js`. See [../docs/api.md](../docs/api.md) for complete per-endpoint request/response schemas and auth rules.

| Mount Prefix | Router Module | Endpoints | Primary Roles |
| :--- | :--- | :--- | :--- |
| `/health`, `/` | `src/app.js` | 2 | Public |
| `/api/auth` | `src/routes/authRoutes.js` | 9 | Public (`register`, `login`, OTP) & Authenticated (`me`, `me/kyc`, `password`, `account`) |
| `/api/customer/products` | `src/routes/customerProductRoutes.js` | 3 | Public (`GET /` search/filter/paginate, `GET /categories`, `GET /:id` detail + related) |
| `/api/customer/orders` | `src/routes/customerOrderRoutes.js` | 2 | Authenticated (scoped by `customerId`) |
| `/api/delivery` | `src/routes/deliveryTrackingRoutes.js` | 1 | Customer, Owner, or Assigned Agent (per-order match; 404 otherwise) |
| `/api/customer/analytics` | `src/routes/customerAnalyticsRoutes.js` | 1 | Authenticated (scoped by `customerId`) |
| `/api/products` | `src/routes/productRoutes.js` | 7 | `Business Owner` (`ownerId`-scoped) |
| `/api/orders` | `src/routes/orderRoutes.js` | 5 | `Customer` (`POST /`, `DELETE /:id`), `Business Owner` (`GET /business`), role-scoped `GET` |
| `/api/inventory` | `src/routes/inventoryRoutes.js` | 5 | `Business Owner` (`ownerId`-scoped; `GET /`, `/low`, `/history`, `POST /:productId/restock`, `POST /:productId/adjust`) |
| `/api/deliveries` | `src/routes/deliveries.js` | 18 | `Delivery Agent` (claim, bulk-claim, telemetry, warehouse/customer milestones, OTP verify, history, earnings) & `Business Owner` (`owner=true`, `assign`) |
| `/api/delivery-agents` | `src/routes/deliveryAgents.js` | 1 | `Business Owner` (`GET /` listing approved, active `Delivery Agent` users) |
| `/api/analytics` | `src/routes/analyticsRoutes.js` | 1 | `Business Owner` |
| `/api/notifications` | `src/routes/notificationRoutes.js` | 3 | Authenticated (filtered by `recipient` + `recipientRole`) |
| `/api/admin` | `src/routes/adminRoutes.js` | 9 | `Admin` (`status: "approved"` required via `authenticateAdmin`) |

---

## Auth and Role Matrix

- **`authenticateToken`** (`src/middleware/authenticateToken.js`): Verifies `Authorization: Bearer <token>` using `JWT_SECRET`, loads active `User` (`isActive !== false`, omitting `password`), enforces `user.status === "approved"`, and sets `req.user` (`req.user.id = user._id.toString()`). Missing/invalid/expired JWT or missing/deleted user returns `401`; unapproved status (`pending`/`rejected`) returns `403`. Variant **`authenticateTokenAllowUnapproved`** skips the `status === "approved"` check and is mounted **only** on `GET /api/auth/me`.
- **`authenticateAdmin`** (`src/middleware/authenticateAdmin.js`): Verifies Bearer JWT, loads active `User`, and strictly requires `user.role === "Admin"` and `user.status === "approved"` (`403` if wrong role/unapproved, `401` if invalid/missing token).
- **Role helpers** (`src/services/deliveryOtpService.js`):
  - `isBusinessOwner(user)`: exact `user.role === "Business Owner"`.
  - `isDeliveryAgent(user)`: checks `"Delivery Agent"` plus delivery/agent variants across `role` / `userType` / `accountType` / `type`, excluding business owner/customer/admin/user.

---

## Mongoose Models (`backend/src/models/`)

| Model | File | Key Fields and Indexes |
| :--- | :--- | :--- |
| `User` | `User.js` | `email` (`unique`), `password`, `role` (`Business Owner`, `Delivery Agent`, `Customer`, `Admin`), `status` (`pending`, `approved`, `rejected`; Customer auto-approved via `pre("save")` hook), `gstNumber`, `warehouseAddress`, `defaultAddress`, `documents` (`aadhaar`, `gstCertificate`, `shopLicense`, `drivingLicense`), `isActive`, `agentStatus`, `deletedAt`. |
| `Order` | `Order.js` | `orderId` (`unique`, `index`), `customerId`, `ownerId`, `items`, `totalPrice`, `pickupAddress`, `deliveryAddress`, `status` (10-state enum), `deliveryStage` (7-stage enum), `assignedAgent`, `claimedBy`, `batchId`, `sequenceOrder`, `agentLocation`, `customerVerified`, `deliveryOtp` (`codeHash`, `expiresAt`, `attempts`), `cancelledAt`, `cancellationReason`. |
| `Product` | `product.js` | Note lowercase filename `product.js`. `ownerId`, `name`, `description`, `price`, `images`, `category`, `sku` (`index`), `stock`, `minStock` (default `5`), `isActive`, `deletedAt`; plus 4 compound marketplace indexes (`isActive`+`deletedAt` with `createdAt`+`stock`, `category`+`createdAt`+`stock`, `price`+`stock`, `name`). |
| `InventoryHistory` | `InventoryHistory.js` | `ownerId`, `productId`, `productName`, `type` (`restock`, `adjustment`, `legacy`), `action`, `quantity`, `previousStock`, `newStock`, `note`, `details`, `timestamp`. |
| `Notification` | `Notification.js` | `recipient`, `recipientRole`, `type`, `title`, `message`, `orderId`, `orderCode`, `metadata`, `isRead`, TTL index `{ createdAt: 1 }` expiring after `86400`s (24h). |
| `RegistrationOtp` | `RegistrationOtp.js` | `email` (`index`), `otp` (bcrypt hash), `expiresAt`, `verified`, `usedAt`, `attempts`, `resendCount`, `lastSentAt`, `resendWindowStart`, `registrationTokenHash`, TTL index `{ expiresAt: 1 }` (`expireAfterSeconds: 0`). |
| `LocationUpdate` | `LocationUpdate.js` | `deliveryId` (`index`), `latitude`, `longitude`, `source`, `displayName`, `formattedAddress`, `city`, `state`, `country`, `postalCode`, `timestamp`. |

*(7 Mongoose models; legacy `DeliveryAgent.js` was removed in Batch 9.1.)*

---

## Services and Utilities

- **Services (`src/services/`)**:
  - `registrationOtpService.js`: Generates 6-digit bcrypt-hashed OTPs (default 5m expiry, 60s resend cooldown, 5 resends per 15m, max 5 attempts), verifies OTPs, signs short-lived `registrationToken`, completes user registration with GSTIN validation (`validateGstinFormat`) for Business Owners, and sends HTML OTP emails via Brevo/Gmail SMTP.
  - `deliveryOtpService.js`: Role helpers (`isBusinessOwner`, `isDeliveryAgent`), generates 6-digit bcrypt-hashed delivery handover OTPs (default `DELIVERY_OTP_EXPIRY_MINUTES = 10`, `OTP_RESEND_COOLDOWN_SECONDS = 30`, `MAX_OTP_ATTEMPTS = 5`; returns `devOtp` outside production), emails OTPs to customer, verifies OTP (`AT_CUSTOMER` / `OTP_REQUESTED`).
  - `notificationService.js`: Creates per-order event notifications (`order-placed`, `order-assigned`, `order-shipped`, `order-claimed`, `customer-verified`, `order-delivered`, `order-completed`, `order-cancelled`) and role notifications (`product-added`, `product-updated`, `product-stock-low`, `delivery-agent-added`).
  - `geocodingService.js`: Queries Geoapify when `GEOAPIFY_API_KEY` is configured and falls back to OpenStreetMap Nominatim.
- **Utilities (`src/utils/`)**:
  - `inventory.js`: Shared `isLowStock(stock, minStock)` helper (`stock <= minStock`) used by `inventoryController.js`, `analyticsController.js`, and `productController.js`.
  - `gstin.js`: Indian GSTIN normalizer, 15-character structural format validator, Luhn mod-36 check-digit calculator (`computeGstinCheckDigit`), and informational checker (`verifyGstinCheckDigit` used only for admin responses).
  - `geo.js`: Haversine distance (`getDistanceFromLatLonInKm`) and road-network sequencing via OSRM (`router.project-osrm.org`, 4s timeout) with Haversine nearest-neighbor fallback (`computeRouteSequenceRoad`).
  - `uploadToCloudinary.js`: Streams buffers or imports HTTPS URLs into Cloudinary folders.

---

## Middleware, Rate Limits, Upload Rules, and Error Format

- **Security & Parsing (`src/app.js`)**: `TRUST_PROXY` (`app.resolveTrustProxy`, defaults to `false`; set `1` behind Render's proxy), `corsConfig.js` (dynamic `FRONTEND_URL` + `CORS_ORIGINS` allowlist; localhost in non-prod only; `callback(null, false)` on denied origins), `helmet()`, `express.json({ limit: "1mb" })`, `express.urlencoded({ extended: true, limit: "1mb" })`, `requestLogger` (`req.path` only, no query strings).
- **Rate Limit Tiers (`src/middleware/rateLimiter.js`, in-memory stores; returns HTTP `429` `{ success: false, message: "Too many requests. Please try again in a few minutes." }`)**:
  - `globalLimiter`: `1000 / 15m` (skips `/health`, keyed by verified JWT user ID else IP).
  - `loginIpLimiter` (`30 / 15m`, `skipSuccessfulRequests: true`), `loginAccountLimiter` (`10 / 15m` per IP+email, `skipSuccessfulRequests: true`).
  - `requestOtpIpLimiter` (`10 / 15m`), `requestOtpEmailLimiter` (`5 / 15m`).
  - `verifyOtpIpLimiter` (`20 / 15m`), `verifyOtpEmailLimiter` (`10 / 15m`).
  - `registerUploadLimiter` (`5 / 1h` per IP on `POST /api/auth/register`), `profileKycUploadLimiter` (`10 / 1h` per verified user ID on `PUT /api/auth/me/kyc`).
  - `accountSensitiveLimiter` (`10 / 15m` per user ID on `PUT /api/auth/me/password`, `DELETE /api/auth/account`).
  - `deliveryOtpGenerateLimiter` (`6 / 15m` per user+order), `deliveryOtpVerifyLimiter` (`10 / 15m` per user+order).
- **Upload Rules (`src/config/multer.js`, `src/middleware/validateUpload.js`)**:
  - Memory storage only (`multer.memoryStorage()`), max `60` non-file fields (`100 KB` each).
  - `documentUpload` (`POST /api/auth/register`): fields `aadhaar`, `drivingLicense`, `gstCertificate`, `shopLicense` (`maxCount: 1` each, max `4` files total, `5 MB` per file, `64` parts). Magic-byte validated (`>= 12` bytes) for JPEG, PNG, WebP, or PDF.
  - `productImageUpload` (`/api/products/*`): `.single("image")` (`3 MB` max, `1` file, `61` parts). Magic-byte validated for JPEG, PNG, or WebP.
- **Error Format (`src/middleware/errorHandler.js`)**:
  - Standard error JSON: `{ "success": false, "message": "<reason>" }` (adds `"details": string[]` on Mongoose `ValidationError`).
  - Status mappings: `LIMIT_FILE_SIZE` / `entity.too.large` -> `413`; other `MulterError` / `entity.parse.failed` / Mongoose `ValidationError` / `CastError` / duplicate key -> `400`; unhandled 5xx -> `500` `"Internal server error"`. *(Note: some controllers return `{ message }` directly via `res.status(...).json(...)` without `success: false`.)*

---

## Environment, Scripts, and Tests

- See [../README.md](../README.md) and `.env.example` for every environment variable. Key mail variables:
  - `BREVO_USER` / `BREVO_PASS` — Brevo SMTP relay credentials (`smtp-relay.brevo.com:2525`).
  - `MAIL_FROM` — Verified Brevo sender address (`LogiTrack <verified-sender@example.com>`), required in production for registration/admin OTPs (`registrationOtpService.js`), KYC approval/rejection notifications (`adminController.js`), and primary Brevo delivery handover OTPs (`deliveryOtpService.js`, which falls back to `GMAIL_USER` when unset). Logs one `console.warn` per process if unset at send time.
  - `GMAIL_USER` / `GMAIL_APP_PASSWORD`, `EMAIL_USER` / `EMAIL_PASS` — Delivery OTP Gmail fallback transports in `deliveryOtpService.js`.
- Scripts (`backend/package.json`):
  - `npm start` — runs `node src/server.js`
  - `npm run dev` — runs `nodemon src/server.js`
  - `npm test` — runs `jest --runInBand`
- Automated Test Suite (`backend/tests/`, `jest.config.js`):
  - Uses `mongodb-memory-server` and `supertest(src/app.js)` with isolated test env vars in `tests/env.js` and `tests/setup.js` — never loads `.env` and never connects to MongoDB Atlas.
  - Suites (13 suites, 116 passing tests): `characterization.test.js`, `fixes.test.js`, `inventory.test.js`, `gstin.test.js`, `batch7.test.js`, `batch8.test.js`, `mailfrom.test.js`, `batch9.test.js`, `case-sensitivity.test.js`, `featureB.test.js`, `featureC.test.js`, `round6.test.js`, and `round7.test.js` (bulk-claim anchor continuation, production CORS allowlist, secret-free logging, `/health` DB readiness, shutdown & startup `env.js` validation, `TRUST_PROXY`, approved/active `assignOrder` gate, and escaped owner product search).

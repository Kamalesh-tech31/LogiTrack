# LogiTrack Developer Guide

Verified on 2026-12-11 against last commit be326d5 (the commit hash refers to the last commit; the working tree contained uncommitted changes when verified).

---

## 1. Monorepo Conventions

### Backend (`backend/`)
- **Module System & Runtime**: CommonJS (`"type": "commonjs"` in `backend/package.json` with `"engines": { "node": "22.x" }`). Use `require(...)` and `module.exports`. Verified runtime is Node.js `v22.20.0`.
- **Framework & ODM**: Express `^5.3.0` and Mongoose `^9.13.2`.
- **Shared Email Sender Helper (`backend/src/utils/emailTemplate.js`)**: Exports `resolveMailFrom()` for `adminController.js` (`const MAIL_FROM = process.env.MAIL_FROM;`) and `registrationOtpService.js`, while `deliveryOtpService.js` reads `process.env.MAIL_FROM` directly at the Brevo transporter level (falling back to `GMAIL_USER`). If `MAIL_FROM` is unset at send time, one `console.warn` per process is logged without throwing or leaking credentials. Always configure `MAIL_FROM` in `backend/.env` to a sender verified in Brevo.
- **Entrypoint Split**:
  - `backend/src/app.js`: Pure Express application builder (no `dotenv.config()`, no `connectDB()`, no `app.listen()`). Configures `app.resolveTrustProxy` (`TRUST_PROXY`), `corsConfig`, `helmet()`, `1mb` body limits, `globalLimiter`, `requestLogger` (`req.path` only, no query strings), `/health` (`200` connected / `503` disconnected), `/`, 13 mounted API routers, a JSON 404 handler, and `errorHandler`.
  - `backend/src/server.js` (wrapped by `backend/server.js`): Skips startup/signals under `NODE_ENV === "test" || JEST_WORKER_ID`. Outside tests, calls `validateEnv(process.env)` (`src/config/env.js`), resolves `PORT` (`Number(process.env.PORT || 5000)`, while `backend/.env.example` sets `PORT=8000`), calls `connectDB()`, binds `app.listen(PORT, "0.0.0.0")`, and installs `SIGTERM` / `SIGINT` graceful shutdown (`10s` `.unref()` forced exit) plus secret-free `unhandledRejection` / `uncaughtException` handlers.
- **Lowercase `product.js` Filename Caution**: The Mongoose Product model lives at `backend/src/models/product.js` (lowercase `p`), unlike `User.js`, `Order.js`, `Notification.js`, `InventoryHistory.js`, `LocationUpdate.js`, and `RegistrationOtp.js`. On Windows NTFS (case-insensitive), `require("../models/Product")` appears to work locally, but on Linux/Vercel/Render containers (case-sensitive), it fails with `MODULE_NOT_FOUND`. Always import `../models/product` with lowercase `p`; `backend/tests/case-sensitivity.test.js` verifies all relative `require()` calls against `fs.readdirSync`.
- **Shared Low-Stock Helper (`backend/src/utils/inventory.js`)**: Exports `isLowStock(stock, minStock)` returning `stock <= minStock` for finite numbers, used consistently across `inventoryController.js`, `analyticsController.js`, and `productController.js`.
- **Shared GSTIN Utility (`backend/src/utils/gstin.js`)**: Exports `GSTIN_FORMAT_REGEX`, `normalizeGstin`, `validateGstinFormat` (enforces 15-character Indian GSTIN structure without blocking registration on check digit), `computeGstinCheckDigit` (GSTN Luhn mod-36), and `verifyGstinCheckDigit` (surfaced as informational `gstFormatValid` / `checkDigitValid` flags in `adminController.js`).

### Frontend (`frontend/`)
- **Framework & Language**: Next.js `15.5.29` App Router, React `^19`, TypeScript `^5.7.3` (`"strict": true` in `frontend/tsconfig.json`), Tailwind CSS `^4.2.0` (`@tailwindcss/postcss`).
- **Notifications / Toasts**: `<Toaster position="top-right" />` from `react-hot-toast` (`^2.6.0`) is mounted once at the root in `frontend/app/layout.tsx`. User-facing mutation and validation feedback uses `toast.success`, `toast.error`, and `toast.loading`.
- **Kept UI Primitives (`frontend/components/ui/`)**: Only the actively used primitives are kept: `button.tsx`, `card.tsx`, `dialog.tsx`, `dropdown-menu.tsx`, `input.tsx`, `label.tsx`, `separator.tsx`, and `TruckLoader.tsx`. Reuse these existing primitives instead of re-scaffolding unused component libraries.
- **Client-Only Leaflet Map Wrappers (`next/dynamic` + `*Inner.tsx`)**: Leaflet accesses `window` at import time and will break Next.js static prerendering if imported directly into pages or non-dynamic client components. All map UIs follow the two-file wrapper pattern using `next/dynamic(() => import("./...Inner"), { ssr: false })`:
  - `frontend/components/admin/PendingUserCard.tsx` dynamically imports `frontend/components/admin/AdminLocationMapInner.tsx`.
  - `frontend/components/common/UniversalLocationPicker.tsx` dynamically imports `frontend/components/common/LeafletMapPickerInner.tsx`.
  - `frontend/components/customer/CheckoutMapPreview.tsx` dynamically imports `frontend/components/customer/CheckoutMapPreviewInner.tsx`.
  - `frontend/components/customer/TwoStageDeliveryMap.tsx` dynamically imports `frontend/components/customer/TwoStageDeliveryMapInner.tsx`.
  - `frontend/components/delivery/BulkTwoStageDeliveryMap.tsx` dynamically imports `frontend/components/delivery/BulkTwoStageDeliveryMapInner.tsx`.
  - `frontend/components/delivery/MapLocationPicker.tsx` dynamically imports `frontend/components/delivery/MapLocationPickerInner.tsx`.
- **Central API Client (`frontend/lib/api.ts`) & Session Helper (`frontend/lib/session.ts`)**: All backend calls resolve the base URL lazily via `getApiBaseUrl()` (which trims trailing slashes from `process.env.NEXT_PUBLIC_API_URL`, falls back to `"http://localhost:8000"` locally / during SSR, and throws only when called on a non-localhost production browser with `NEXT_PUBLIC_API_URL` unset). `apiRequest<T>(path, init, options?)` injects `Authorization: Bearer <token>` from `localStorage.getItem("token")`, skips `Content-Type: application/json` when `init.body` is `FormData`, unwraps `json.data` when `"data" in json` unless `{ unwrapData: false }` is passed (used by `bulkClaimOrders`), throws `Error` (with `.status` attached) from `{ message | error }` on non-2xx responses, delegates HTTP `401` (except `/api/auth/login`, `/api/auth/register`, and its OTP routes) to `handleUnauthorized()` (clearing all 7 session keys and redirecting to `/login` or `/register`), and delegates HTTP `403` `"Account not approved"` to `handleAccountNotApproved()` (redirecting to `/awaiting_approval` without logging out).
- **Role Guards (`frontend/components/common/RoleGuard.tsx`)**: Client-side portal layouts (`customer/layout.tsx`, `owner/layout.tsx`, `delivery/layout.tsx`) wrap children in `<RoleGuard allowedRoles={[...]}>`, showing a loading spinner until verified so protected content never flashes, redirecting missing tokens to `/login` and wrong roles (including `Admin`) to their role home (`/customer`, `/owner`, `/delivery/dashboard`, `/admin`). (`AdminRoleRedirect.tsx` was folded into `RoleGuard.tsx`.)
- **Shared Frontend Domain Helpers**:
  - `frontend/lib/orderCode.ts`: Exports `formatOrderCode(orderId, fallbackId)` which strips `deliv_`, `track_`, and `#` prefixes and formats `#` + uppercase last 6 characters (falling back to `_id`, or `#------` if both are empty).
  - `frontend/lib/gstin.ts`: Exports `GSTIN_FORMAT_REGEX`, `normalizeGstin`, and `validateGstinFormat` matching the backend 15-character structural rules for Business Owner registration.
  - `frontend/lib/inventory.ts`: Exports `isLowStock(stock, minStock)` (`stock <= minStock`) matching `backend/src/utils/inventory.js`.
  - `frontend/lib/cart.ts`: User-scoped `localStorage` cart (`customerCart:<userId>`) with stock clamping helpers.
  - `frontend/lib/passwordValidation.ts`: Client password strength checks matching `authController.js`.

### Repository Line Endings
- Windows CRLF (`\r\n`) line endings are preserved across existing repository files. Keep CRLF intact when editing or adding files on Windows (no bare `\n` or `\r`).

---

## 2. How to Add a Backend Route Safely

Follow this checklist whenever adding or modifying an endpoint:

1. **Implement the controller handler (`backend/src/controllers/`)**:
   - Export CommonJS functions.
   - Validate inputs explicitly at the top of the handler and return deterministic `400` / `404` / `409` JSON responses.
   - Pass unexpected runtime errors to `next(err)` so `backend/src/middleware/errorHandler.js` formats the response safely (never leak stack traces in 500 responses).
   - Never modify `Product` stock or claim/cancel orders with a read-then-save pattern; use conditional atomic `findOneAndUpdate` filters (`stock: { $gte: quantity }`, `assignedAgent: null`, etc.).

2. **Define the route (`backend/src/routes/`)**:
   - Apply authentication (`authenticateToken` or `authenticateAdmin`; never `authenticateTokenAllowUnapproved` outside `GET /api/auth/me`). Do not rely on client-side checks alone.
   - Apply role guards where required (`isBusinessOwner(req.user)`, `isDeliveryAgent(req.user)`, or explicit `req.user.role === "Customer"` / `"Admin"` checks). Note `authenticateToken` now enforces `user.status === "approved"` (`403` otherwise).
   - Enforce per-record ownership in MongoDB queries (`ownerId: req.user.id`, `customerId: req.user.id`, or `assignedAgent: userId`) so users cannot read or mutate other tenants' records by guessing ObjectIds.
   - If the route accepts file uploads, mount the Multer instance (`documentUpload` or `productImageUpload` from `backend/src/config/multer.js`) followed immediately by `validateUploadedFiles(...)` from `backend/src/middleware/validateUpload.js`.
   - If the route is sensitive (OTP, login, account deletion/password change, heavy upload), attach a rate limiter from `backend/src/middleware/rateLimiter.js` *before* upload parsing or *after* `authenticateToken` (depending on whether the limiter keys on IP/email or `req.user`).

3. **Mount the router in `backend/src/app.js`**:
   - Mount `app.use("/api/<prefix>", newRouter)` **before** the catch-all 404 handler (`app.use((req, res) => res.status(404)...)`) and `app.use(errorHandler)`.
   - Keep `backend/src/app.js` free of `dotenv.config()`, `connectDB()`, and `app.listen()`.

4. **Add Jest + Supertest integration tests (`backend/tests/`)**:
   - Create or update a `*.test.js` suite in `backend/tests/` importing `app` from `../src/app` and factories from `./helpers/testData`.
   - Test happy path, unauthenticated (`401`), wrong-role (`403`), cross-owner access isolation (`403`/`404`), and invalid payload/boundary cases (`400`/`409`).

5. **Expose typed wrappers in `frontend/lib/api.ts`** (when consumed by the Next.js frontend):
   - Use `apiRequest<T>` and declare explicit TypeScript interfaces for the request/response shapes.

---

## 3. Running Frontend Checks and ESLint Notes

Run commands inside `C:\Users\Digit\LogiTrack\frontend` (requires Node `22.x`). (On Windows PowerShell where execution policy blocks `.ps1` wrappers, invoke `npx.cmd` / `npm.cmd`.)

- **TypeScript Type Check (Enforced by Next Build Too)**:
  ```powershell
  cd C:\Users\Digit\LogiTrack\frontend
  npx.cmd tsc --noEmit
  ```
  `frontend/next.config.mjs` now sets `typescript: { ignoreBuildErrors: false }`, so TypeScript errors also fail `npm run build`.

- **Production Build**:
  ```powershell
  cd C:\Users\Digit\LogiTrack\frontend
  npm.cmd run build
  ```
  Executes `next build --no-lint` (produces `38/38` static pre-rendered pages across `37` route entries: `35` static routes plus `2` dynamic routes `/customer/products/[id]` and `/owner/products/[id]/edit`, with `eslint: { ignoreDuringBuilds: true }` and `images: { unoptimized: true }`). When `VERCEL=1`, `next.config.mjs` requires `NEXT_PUBLIC_API_URL` at build time and throws if unset (because `NEXT_PUBLIC_` vars are inlined at build time).

- **Import Case-Sensitivity Check (Linux Deploy Safety)**:
  ```powershell
  cd C:\Users\Digit\LogiTrack\frontend
  npm.cmd run check:case
  ```
  Runs `node scripts/check-import-case.mjs` (plain Node, zero dependencies) verifying every relative and `@/` import across `app/`, `components/`, and `lib/` matches exact on-disk casing via `fs.readdirSync`.

- **ESLint 9 Flat Config (`frontend/eslint.config.mjs`)**:
  ```powershell
  cd C:\Users\Digit\LogiTrack\frontend
  npm.cmd run lint
  ```
  `frontend/eslint.config.mjs` uses native ESLint 9 flat config (`eslint/config` + `@next/eslint-plugin-next`, `react`, `react-hooks`, `jsx-a11y`, `import`, `@typescript-eslint`), and legacy `frontend/.eslintignore` was removed in favor of `globalIgnores`. `npm run lint` runs cleanly without crashing and currently reports `79` errors and `71` warnings (`150` problems total), so `next build --no-lint` and `eslint.ignoreDuringBuilds: true` remain enabled. See [deployment.md](deployment.md) for Render/Vercel deployment settings.

---

## 4. Running Backend Tests Safely

Run commands inside `C:\Users\Digit\LogiTrack\backend`:

```powershell
cd C:\Users\Digit\LogiTrack\backend
npm.cmd test
```

- **How `jest.config.js` isolates tests**:
  - `scripts.test` in `backend/package.json` runs `jest --runInBand` (`13` suites, `116` tests passing across `characterization.test.js`, `fixes.test.js`, `inventory.test.js`, `gstin.test.js`, `batch7.test.js`, `batch8.test.js`, `mailfrom.test.js`, `batch9.test.js`, `case-sensitivity.test.js`, `featureB.test.js`, `featureC.test.js`, `round6.test.js`, and `round7.test.js`).
  - `backend/jest.config.js` configures `testEnvironment: "node"`, `testMatch: ["<rootDir>/tests/**/*.test.js"]`, `testTimeout: 30000`, `clearMocks: true`, `setupFiles: ["<rootDir>/tests/env.js"]`, and `setupFilesAfterEnv: ["<rootDir>/tests/setup.js"]`.
  - `tests/env.js` runs before any app/model import: sets `NODE_ENV="test"`, sets an ephemeral `JWT_SECRET`, raises rate-limit max thresholds, sets dummy SMTP vars, and runs `delete process.env.MONGO_URI; delete process.env.MONGODB_URI;`.
  - `tests/setup.js` mocks `nodemailer`, starts an isolated in-memory `MongoMemoryServer`, asserts the connection URI starts with `mongodb://127.0.0.1` or `mongodb://localhost` (and never `mongodb+srv://`), deletes all collection documents in `beforeEach`, and disconnects/stops MongoMemoryServer in `afterAll`.
  - Because `src/app.js` does not load `dotenv` or call `connectDB()`, backend tests **never** load `.env` and **never** touch MongoDB Atlas (`src/server.js` also skips `validateEnv`/`startServer` under `NODE_ENV === "test" || JEST_WORKER_ID`).
  - Also run the `require()` smoke test across every `.js` file under `backend/src/` except `server.js` (`55` modules loaded including `config/env.js`, `0` failures) and `node --check` on modified backend files.

---

## 5. Fragile Areas and Guardrails

Do not modify the components below without full test coverage and end-to-end review:

1. **`deleteOrder` (`backend/src/controllers/orderController.js`)**:
   - Performs an atomic `Order.findOneAndUpdate` gated on `{ _id, customerId, status: "pending", assignedAgent: null, claimedBy: null, deliveryStage: "UNCLAIMED" }` before incrementing product stock.
   - Softening this filter or switching to `findById` + `save` opens a double-stock-restoration race condition (two concurrent `DELETE` requests restoring inventory twice) or lets customers cancel already claimed/in-transit orders. Note also `req.body?.reason` uses optional chaining because `DELETE` calls frequently omit a body.

2. **`createOrder` Stock Deduction & Rollback (`backend/src/controllers/orderController.js`)**:
   - Atomically decrements each item via `Product.findOneAndUpdate({ _id: productId, stock: { $gte: quantity }, isActive: true }, { $inc: { stock: -quantity } })` and tracks every reserved item in `reservedItems`.
   - Wraps everything from the first reservation through `order.save()` in a `try/catch`; on any validation/stock/owner/user/save failure, `rollbackReservedItems` splices `reservedItems` upfront and increments `$inc: { stock: rolledItem.quantity }` at most once per reserved item before passing errors to `next(err)`. Post-save `createOrderEventNotifications` runs in its own `try/catch` (warning log only) so notification errors never trigger stock rollback or fail a `201` order. Also note `ownerId` is derived from the first product in `items`.

3. **`claimOrder` (`backend/src/controllers/deliveryController.js`)**:
   - Requires finite `latitude` and `longitude` coordinates in `req.body`, enforces `BATCH_CAP = 10` across active orders (`assigned`, `shipped`, `out-for-delivery`), and atomically sets assignment (`$or: [{ assignedAgent: null }, { assignedAgent: userId }]`, `status: { $nin: terminalStatuses }`) so two drivers cannot win the same order.
   - Also updates `User.agentStatus = "on-delivery"`, records an initial `LocationUpdate`, and resolves IDs with optional `deliv_` stripping (`_id` or `orderId`). Similarly, `bulkClaimOrders` relies on an in-memory per-agent promise mutex (`bulkClaimLocks`) plus per-order atomic `findOneAndUpdate` and post-claim `BATCH_CAP` rollback/compaction.

4. **`acceptOrder` (`backend/src/controllers/deliveryController.js`)**:
   - Legacy/parallel acceptance path with `BATCH_CAP = 10` and a `5 km` Haversine check (`PROXIMITY_RADIUS_KM = 5`) against the driver's active orders and latest `LocationUpdate`.
   - When the driver already has active orders, returns HTTP `202` (`{ success: true, batchable: true }`) if nearby (signaling the UI to call `addOrderToBatch`) or `403` if outside `5 km`. When no active orders exist, atomically sets `status: "shipped"` directly (unlike `claimOrder`, which sets `status: "assigned"` and `deliveryStage: "TO_WAREHOUSE"`). Changing status or response codes here breaks client batching state machines.

5. **`deliveryOtpService.js` (`backend/src/services/deliveryOtpService.js`)**:
   - Houses `isBusinessOwner` and `isDeliveryAgent`. `isDeliveryAgent` normalizes variant driver role strings while explicitly excluding `businessowner`, `customer`, `admin`, and `user`; weakening this check exposes driver endpoints to other roles.
   - `generateDeliveryOtp` locks `isAssignedAgent` to `deliveryStage === "AT_CUSTOMER"` or `"OTP_REQUESTED"`, enforces a `30s` resend cooldown (`429`), bcrypt-hashes the 6-digit OTP, and includes `devOtp` in the JSON response whenever `NODE_ENV !== "production"` (never deploy without `NODE_ENV=production`).
   - `verifyDeliveryOtp` enforces assigned-agent ownership, non-terminal delivery statuses (`assigned`, `shipped`, `out-for-delivery`), expiry (`DELIVERY_OTP_EXPIRY_MINUTES = 10`), max `5` attempts before nullifying `codeHash` (`429`), single-use consumption (`codeHash = null`), status completion (`delivered` / `DELIVERED`), and dynamic OSRM/Haversine re-sequencing for remaining stops in the same `batchId`.

6. **`rateLimiter.js` Key Generators (`backend/src/middleware/rateLimiter.js`)**:
   - Uses `ipKeyGenerator(req.ip)` from `express-rate-limit` v8 for IPv6-safe IP normalization (raw `req.ip` triggers `express-rate-limit` validation failures).
   - `globalLimiter` calls `jwt.verify` (not `jwt.decode`) before trusting `user:<userId>` so attackers cannot forge arbitrary user buckets.
   - `accountSensitiveLimiter`, `deliveryOtpGenerateLimiter`, and `deliveryOtpVerifyLimiter` rely on `authenticateToken` executing *before* them so `req.user` is verified; mounting them ahead of `authenticateToken` silently falls back to IP keying.
   - All limiters use in-memory stores (per-process), and `TRUST_PROXY` in `app.js` controls whether `req.ip` honors proxy headers.

7. **Admin Email-Code Login (`requestRegistrationOtp` / `verifyRegistrationOtp` in `authController.js` & `registrationOtpService.js`)**:
   - Password login (`POST /api/auth/login`) explicitly blocks `Admin`. Admins authenticate exclusively through the registration OTP endpoints (`/api/auth/register/request-otp` and `/api/auth/register/verify-otp`).
   - `requestRegistrationOtp` contains a dedicated bypass for existing `role === "Admin"` users (whereas existing approved `Customer`/`Business Owner`/`Delivery Agent` accounts are rejected with `400`/`403`).
   - `verifyRegistrationOtp` verifies the OTP, then checks `user.role === "Admin"` and `user.status === "approved"` before issuing an Admin JWT (`ADMIN_SESSION_TTL`, default `24h`) and marking the `RegistrationOtp` record used. Touching the OTP uniqueness, Gmail check (`isGmailAddress`), or Admin branch can lock out Admins or weaken Admin authentication.

8. **`validateUpload.js` (`backend/src/middleware/validateUpload.js`)**:
   - Validates actual file contents via magic bytes (`MIN_MAGIC_BYTES_LENGTH = 12`) for JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`), WebP (`RIFF....WEBP`), and PDF (`%PDF-`) against field allowlists (`DOCUMENT_FIELD_ALLOWED_TYPES`, `PRODUCT_IMAGE_FIELD_ALLOWED_TYPES`).
   - Assumes `file.buffer` exists in memory and intentionally passes through (`next()`) when zero files are attached so product create/update routes can accept JSON URLs alternatively. Switching Multer away from `memoryStorage` breaks magic-byte inspection.

9. **`multer.js` (`backend/src/config/multer.js`)**:
   - Enforces `multer.memoryStorage()` and strict caps (`5 MB` x 4 files, `64` parts for KYC documents; `3 MB` x 1 file, `61` parts for product images; max `60` non-file fields at `100 KB` each).
   - Tightly coupled to `validateUpload.js`, `uploadToCloudinary.js` (`upload_stream` on `file.buffer`), and `errorHandler.js` (`LIMIT_FILE_SIZE` -> `413`). Increasing limits recklessly risks Node heap exhaustion under concurrent uploads; keeping `registerUploadLimiter` *before* `documentUpload` in `authRoutes.js` prevents unauthenticated upload flooding from buffering files into RAM.

10. **`authenticateToken` & `authenticateTokenAllowUnapproved` (`backend/src/middleware/authenticateToken.js`)**:
    - Built from `createAuthenticateMiddleware({ allowUnapproved })`: verifies Bearer JWT signature (`401` `{ message: "Invalid or expired token" }` on invalid/expired/malformed tokens), fetches live `User` omitting `password`, rejects missing/`isActive === false` users (`401`), enforces `user.status === "approved"` when `allowUnapproved === false` (`403` `{ message: "Account not approved", status }`), and populates `req.user` (`req.user.id = user._id.toString()`).
    - **Delicate caveat**: Only `GET /api/auth/me` uses `authenticateTokenAllowUnapproved` (for `/awaiting_approval` status polling); every other non-admin authenticated route uses `authenticateToken` so pending and rejected accounts cannot access protected APIs.

11. **`authenticateAdmin` (`backend/src/middleware/authenticateAdmin.js`)**:
    - Verifies JWT signature, fetches live `User`, rejects `isActive === false` (`401`), and strictly requires `user.role === "Admin"` (`403`) and `user.status === "approved"` (`403`).
    - Must remain applied via `router.use(authenticateAdmin)` at the top of `backend/src/routes/adminRoutes.js`. Never replace it with `authenticateToken` or trust client/JWT role fields without checking the live MongoDB `User` document.

# LogiTrack Security Posture and Audit Report

Verified on 2026-12-07 against commit 85cbd62 (including uncommitted Batches 2-5 working-tree changes across backend controllers, models, services, package manifests, tests, and frontend portals).

> Academic / Demonstration Notice: LogiTrack is a student demonstration project (as disclosed on `/`, `/register`, and `/privacy`). Users are explicitly warned not to upload real government identity documents or real payment details.

---

## 1. Security Audit Findings and Implemented Remediations

### 1.1 Committed Security Hardening (`git log --oneline -25`)

- **Admin OTP Authentication and Isolation (`a079091` - `Role-based admin OTP login with JWT verification and /api/admin`)**:
  - Replaced ad-hoc admin access with Gmail OTP verification via `/api/auth/register/request-otp` and `/api/auth/register/verify-otp` backed by database-persisted `User` records (`role: "Admin"`, `status: "approved"`).
  - Added `authenticateAdmin` (`backend/src/middleware/authenticateAdmin.js`) protecting all `/api/admin/*` routes (`GET /api/admin/me`, user queues, document/location/account decisions, and stats), verifying JWT signature, active user flag (`isActive !== false`), `role === "Admin"`, and `status === "approved"`.
  - Added `AdminRoleRedirect` (`frontend/components/common/AdminRoleRedirect.tsx`) and `AdminLayout` verification against `/api/admin/me`.
- **Platform-Wide Endpoint Authentication and Ownership Scoping (`58fff04` - `Achieved overall authorization for platform enforcing better access control over authenticated data`; `954a52a` - `Authentication and Hardening`; `7b157e4` - `Corrected roles and authorization tokens`)**:
  - Applied `authenticateToken` across customer order/analytics routes, owner product/inventory/analytics/delivery-agent routes, delivery tracking (`/api/delivery/order/:orderId`), and courier dispatch routes (`/api/deliveries/*`).
  - Restricted `deliveryTrackingController.getDeliveryByOrderId` so only the order's `customerId`, `ownerId`, or `assignedAgent` can retrieve tracking telemetry (`404` otherwise).
  - Standardized role helper checks (`isBusinessOwner`, `isDeliveryAgent` in `backend/src/services/deliveryOtpService.js`) across `orderController.js`, `deliveryController.js`, `deliveryAgentController.js`, `productRoutes.js`, `inventoryRoutes.js`, and `analyticsRoutes.js`.
- **Atomic Order Cancellation (`7774e06` - `Introduced atomic order cancellation`)**:
  - Refactored `orderController.deleteOrder` (`DELETE /api/orders/:id`) to use atomic `Order.findOneAndUpdate` matching `customerId`, `status: "pending"`, `assignedAgent: null`, `claimedBy: null`, and `deliveryStage: "UNCLAIMED"`, preventing concurrent double-cancellation and duplicate stock restoration.
- **Rate Limiting, Security Headers, and Payload Caps (`8ab5bce` - `done rate limiting and helmet security headers`)**:
  - Enabled `helmet()` security headers and JSON/URL-encoded request body limits (`1mb`) in Express (`backend/src/app.js`).
  - Added `backend/src/middleware/rateLimiter.js` implementing 11 `express-rate-limit` limiters (global user/IP limiter skipping `/health`, dual IP + email/account limiters on `/login`, `/register/request-otp`, `/register/verify-otp`, upload limiter on `/register`, user-keyed limiter on `/me/password` and `/account`, and per-user+order limiters on delivery OTP generation and verification) with uniform `429` error bodies to prevent user enumeration.
- **Upload Hardening (`754239a` - `Uploads Hardening`)**:
  - Configured `multer.memoryStorage()` (`backend/src/config/multer.js`) with bounded file sizes (`5 MB` for KYC documents, `3 MB` for product images), max file counts (`4` docs / `1` image), field limits (`60` fields, `100 KB` field size), and part limits (`64` docs / `61` product).
  - Added magic-byte inspection (`backend/src/middleware/validateUpload.js`) verifying JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`), WebP (`RIFF....WEBP`), and PDF (`%PDF-`) headers rather than trusting client-supplied MIME types or file extensions, and enforcing per-field allowed type maps (`DOCUMENT_FIELD_ALLOWED_TYPES`, `PRODUCT_IMAGE_FIELD_ALLOWED_TYPES`).
  - Mapped Multer errors to `413`/`400` JSON responses in `backend/src/middleware/errorHandler.js` and switched Cloudinary uploads (`backend/src/utils/uploadToCloudinary.js`) to random `crypto.randomUUID()` `public_id` values.
- **Attack-Surface Pruning and Dependency Upgrades**:
  - Removed unused Mongoose models (`ad21ac3` - `delete unused Mongoose models`), dead controller exports and unmounted routes (`3fadd33`, `dbed256`, `7633aef` - `chore(backend): use returnDocument option and drop unused exports`), unused UI stubs/mock data (`d02f5b1`, `2a2e79d`, `8af9c3d`, `3443307`, `7e53188`), and resolved frontend TypeScript errors (`13750fc`).
  - Removed unused backend packages (`dd2de0e` - `chore(backend): remove unused joi, mongodb, and resend packages`) and upgraded core runtime dependencies: `express` to `5.3.0` (`b78cceb` - `chore(backend): upgrade express and patch body-parser, proxy-addr, and qs`), `mongoose` to `9.13.2` (`fc9a8f7` - `chore(backend): upgrade mongoose to 9.13.2`), `multer` to `2.5.0` (`ebf2358` - `chore(backend): upgrade multer to 2.5.0`), and `nodemailer` to `10.6.3` (`85cbd62` - `chore(backend): upgrade nodemailer to 10.6.3`). Backend production dependencies (`npm audit --omit=dev`) report `0` vulnerabilities.

### 1.2 Uncommitted Batches 2-5 Working-Tree Security & Integrity Fixes

- **Next.js Framework Upgrade**: Upgraded `next` (plus `eslint-config-next` and `@next/eslint-plugin-next`) from `15.3.3` to `15.5.29` in `frontend/package.json` and `frontend/package-lock.json`.
- **F1 Account Deletion Order Atomicity (`backend/src/controllers/authController.js`)**: `cancelOpenOrders` atomically transitions each open order (`pending`, `processing`, `assigned`, `shipped`, `out-for-delivery`) via `Order.findOneAndUpdate(..., { returnDocument: "before" })` and restores product stock at most once, strictly limited to pre-pickup statuses (`pending`, `processing`, `assigned`) while leaving stock untouched for `shipped` and `out-for-delivery` orders.
- **F2 Server-Side KYC Approval Gates (`backend/src/controllers/adminController.js`)**: `approveUser` rejects approval (`400`) unless all required documents (`gstCertificate` and `shopLicense` for Business Owner; `aadhaar` and `drivingLicense` for Delivery Agent) AND `warehouseAddress.status === "approved"` (for Business Owner) are verified, preventing API-level bypass of client UI button states.
- **F3 Bulk-Claim Concurrency & Cap Integrity (`backend/src/controllers/deliveryController.js`)**: `bulkClaimOrders` introduces a per-agent serialization lock (`bulkClaimLocks`), atomic `Order.findOneAndUpdate` matching `{ assignedAgent: null, status: "pending", deliveryStage: "UNCLAIMED" }`, a post-claim `BATCH_CAP = 10` rollback guard, and contiguous `sequenceOrder` compaction (`1..N`).
- **Admin Scoping & Atomic Inventory Controls**:
  - `adminController.js` restricts `/api/admin/pending`, `/approved`, `/rejected`, and `/stats` to `KYC_MANAGED_ROLES = ["Business Owner", "Delivery Agent"]` (`isActive: true`), excluding auto-approved Customers and Admin accounts.
  - `inventoryController.js` adds atomic `$inc` (`POST /api/inventory/:productId/restock`) and `$set` with `returnDocument: "before"` (`POST /api/inventory/:productId/adjust`) scoped to `ownerId: req.user.id` and `isActive: true`.
  - `customerProductController.getProductById` validates MongoDB ObjectId (`404`) and enforces `isActive: true`.
- **GSTIN Validation & Check-Digit Isolation (`backend/src/utils/gstin.js`, `frontend/lib/gstin.ts`, `adminController.js`)**: Enforces 15-character GSTIN format validation at Business Owner registration while exposing informational Luhn mod-36 `checkDigitValid` exclusively on `/api/admin/*` responses (never on `/api/auth/*`).
- **Transparency & Legal Disclosures**: Added explicit student-project warnings and accurate browser-storage / Cloudinary retention disclosures across `frontend/app/page.tsx`, `frontend/app/register/page.tsx`, and `frontend/app/privacy/page.tsx`.

---

## 2. Trust Boundaries

1. **Untrusted Browser Client -> Express 5 Edge (`backend/src/app.js`)**:
   - The Next.js 15 frontend (`frontend/lib/api.ts`) sends Bearer JWTs from `localStorage` to `API_BASE_URL` (default `http://localhost:8000`, server default `5000`).
   - Browser components (`UniversalLocationPicker.tsx`, `TwoStageDeliveryMapInner.tsx`, `BulkTwoStageDeliveryMapInner.tsx`) also communicate directly over HTTPS with OpenStreetMap Nominatim, OSM tile servers, and OSRM (`router.project-osrm.org`).
   - Express edge applies `corsConfig`, `helmet()`, `express.json({ limit: "1mb" })`, `express.urlencoded({ extended: true, limit: "1mb" })`, and `globalLimiter` (`1000 / 15m` keyed by verified JWT user ID or IP).
2. **Express Edge -> Authenticated & Role-Scoped Route Handlers**:
   - Public auth endpoints enforce IP + email rate limits, Gmail-only OTP verification (`RegistrationOtp`), and `registerUploadLimiter` (`5 / hour`) ahead of `documentUpload` + `validateUploadedFiles`.
   - Protected endpoints verify HS256 JWTs (`JWT_SECRET`) against MongoDB `User` records via `authenticateToken` (non-admin routes) or `authenticateAdmin` (strict `/api/admin/*` guard).
   - Route/controller checks enforce role membership (`Customer`, `Business Owner`, `Delivery Agent`, `Admin`) and record ownership (`customerId`, `ownerId`, `assignedAgent`).
3. **Express Backend -> Data Stores & Third-Party APIs**:
   - **MongoDB / MongoDB Atlas (`MONGO_URI` / `MONGODB_URI`)**: Stores `User` (bcrypt password hashes), `RegistrationOtp` (bcrypt OTP & token hashes with TTL), `Order` (bcrypt delivery OTP hashes), `Product`, `InventoryHistory`, `LocationUpdate`, `Notification` (24h TTL), and `DeliveryAgent`.
   - **Cloudinary**: Authenticated via `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`; stores KYC document uploads and product images under UUID public IDs.
   - **SMTP Relay (Brevo / Delivery Gmail Fallback)**: Registration/Admin OTPs (`registrationOtpService.js`) and KYC decision notifications (`adminController.js`) require `BREVO_USER`/`BREVO_PASS` on `smtp-relay.brevo.com:2525`; delivery handover OTPs (`deliveryOtpService.js`) use Brevo first with fallback to `GMAIL_USER`/`GMAIL_APP_PASSWORD` or `EMAIL_USER`/`EMAIL_PASS`.
   - **Geoapify / OSM / OSRM**: `GEOAPIFY_API_KEY` stays server-side in `geocodingService.js` (with Nominatim fallback); `utils/geo.js` queries OSRM driving table API with a 4s timeout and Haversine fallback.

---

## 3. What Remains and Known Limitations

The following gaps and limitations remain in the verified codebase and are documented candidly for prioritization:

1. **Remaining `npm audit` Findings (Frontend Production & Both Dev Trees)**:
   - **`frontend` production (`npm audit --omit=dev`)**: **2** vulnerabilities (`1` moderate, `1` high): `next@15.5.29` (moderate) and nested `node_modules/next/node_modules/postcss@8.4.31` (high, `<=8.5.22`), despite top-level `devDependencies` declaring `postcss@^8.5`.
   - **`frontend` full (`npm audit`)**: **12** vulnerabilities (`8` moderate, `3` high, `1` critical), adding dev-dependency chains under `@tailwindcss/postcss`, `@typescript-eslint/eslint-plugin`, `@typescript-eslint/parser`, `cross-spawn`, `brace-expansion`, `js-yaml`, and `minimatch`.
   - **`backend` production (`npm audit --omit=dev`)**: **0** vulnerabilities (`total: 0`).
   - **`backend` full (`npm audit`)**: **24** vulnerabilities (`20` moderate, `3` high, `1` critical), all confined to `devDependencies` (`jest`, `nodemon`, and transitive packages `cross-spawn`, `brace-expansion`, `browserslist`, `js-yaml`, `glob`, `minimatch`, `baseline-browser-mapping`).
2. **No Next.js Server-Side `middleware.ts` Route Protection**:
   - There is no `frontend/middleware.ts` (or `src/middleware.ts`). Portal shells (`/admin/*`, `/owner/*`, `/customer/*`, `/delivery/*`) are served without server-side session checks and rely on client-side hooks plus backend API authorization.
3. **JWT and Session Metadata Stored in `localStorage`**:
   - `token`, `role`, `userRole`, `userId`, `userName`, and `userEmail` are stored in `localStorage` (`frontend/lib/api.ts`, `login/page.tsx`, `register/page.tsx`), making bearer tokens accessible to any XSS payload in the browser origin rather than isolated inside `HttpOnly`, `Secure`, `SameSite` cookies.
4. **`AdminRoleRedirect` Key Mismatch and Minimal Non-Admin Layout Guards**:
   - `frontend/components/common/AdminRoleRedirect.tsx` reads `localStorage.getItem("role")`, whereas `frontend/app/login/page.tsx` only writes `"userRole"` (only `/register` admin login writes both `"role"` and `"userRole"`).
   - `OwnerLayout`, `CustomerLayout`, and `DeliveryLayout` render `<AdminRoleRedirect />` without enforcing authenticated or matching-role redirects at the layout level (relying on API `401`/`403` errors per page).
5. **`authenticateToken` Status Code (`403`) and Acceptance of `"pending"` Account Tokens**:
   - `backend/src/middleware/authenticateToken.js` returns HTTP `403` (`"Invalid token"`) instead of `401` on malformed/expired JWTs (inconsistent with `authenticateAdmin.js` returning `401`).
   - `authenticateToken` rejects `user.isActive === false` (`401`), but does **not** reject `user.status === "pending"` or `"rejected"`. Because `authController.register` and `authController.login` issue signed 7-day JWTs to `"pending"` Business Owners and Delivery Agents (for `/awaiting_approval` status polling via `GET /api/auth/me`), a pending user token can invoke other `authenticateToken`-guarded endpoints prior to admin approval.
6. **`authController.login` Checks `pending`/`rejected` Status Before Verifying Password**:
   - In `backend/src/controllers/authController.js` (`login`), for non-Customer roles, `user.status === "pending"` (returns `403` **including a fresh signed 7-day `token` and `normalizeUserResponse(user)`**) and `user.status === "rejected"` (`403`) execute **before** `bcrypt.compare(password, user.password)`. Anyone submitting a pending Business Owner or Delivery Agent's email and role without knowing their password receives a signed `pending` JWT and user profile (including KYC document URLs and warehouse address).
7. **`corsConfig` Permissive Development Fallback**:
   - `backend/src/middleware/corsConfig.js` ends its origin callback with `return callback(null, true); // Allow during development` while setting `credentials: true`. Any unauthenticated or credentialed browser origin is permitted unless `corsConfig` is tightened to reject disallowed origins in production.
8. **Unallowlisted Request Body Spread in `updateProduct` (and Profile Updates)**:
   - `productController.updateProduct` (`PUT /api/products/:id`) copies `{ ...req.body }` directly into `Product.findOneAndUpdate`, allowing an authenticated Business Owner to overwrite non-allowlisted fields (`ownerId`, `isActive`, `deletedAt`) or alter `stock` directly outside `restockProduct`/`adjustStock`.
   - Similarly, `authController.updateCurrentUser` (`PUT /api/auth/me`) copies `gstNumber` and `warehouseAddress` from `req.body` without re-validating GSTIN format or resetting `warehouseAddress.status` to `"pending"`.
9. **`GET /api/orders/business` Missing Explicit `isBusinessOwner` Role Check**:
   - `backend/src/routes/orderRoutes.js` applies `authenticateToken`, and `orderController.getBusinessOrders` queries `{ ownerId: req.user.id }` without checking `isBusinessOwner(req.user)`. Non-owner roles receive HTTP `200` with an empty array instead of `403`.
10. **`DeliveryAgent` vs. `User` Model Split**:
    - `GET /api/delivery-agents` (`deliveryAgentController.js`) queries `User.find({ role: "Delivery Agent" })` (without filtering `isActive: true` or `status: "approved"`), while `POST /api/delivery-agents` creates records in the separate `DeliveryAgent` collection (`backend/src/models/DeliveryAgent.js`), which is unused by order assignment (`assignOrder` looks up `User`).
11. **In-Memory Rate Limiters, `TRUST_PROXY` Default, and In-Process Bulk Lock**:
    - All 11 limiters in `rateLimiter.js` use `express-rate-limit`'s default `MemoryStore`, and `bulkClaimLocks` in `deliveryController.js` is an in-process `Map`. Neither shares state across horizontally scaled replicas or persists across restarts. `TRUST_PROXY` defaults to `false` in `app.js`, so behind a reverse proxy without `TRUST_PROXY` configured, IP-based limiters will key on the proxy's IP.
12. **Public Cloudinary Asset URLs and No Purge on Account Deletion**:
    - `uploadToCloudinary.js` uploads KYC documents (`aadhaar`, `drivingLicense`, `gstCertificate`, `shopLicense`) as standard public assets (`res.cloudinary.com` `secure_url`) rather than authenticated/signed private assets, and `deleteAccount` / `softDeleteUser` retains both DB URL references and Cloudinary files.
13. **Disabled Build-Time Type/Lint Gates and ESLint 9 Configuration Failure**:
    - `frontend/next.config.mjs` sets `typescript: { ignoreBuildErrors: true }` and `eslint: { ignoreDuringBuilds: true }`, and `frontend/package.json` uses `next build --no-lint`.
    - Running `npx eslint .` in `frontend/` currently fails under ESLint `9.39.4` with `TypeError: Plugin "next" not found.` in `frontend/eslint.config.mjs` (and logs an `ESLintIgnoreWarning` regarding `.eslintignore`).
14. **`/forgot-password` UI Stub and Non-Production `devOtp` Exposure**:
    - `frontend/app/forgot-password/page.tsx` is a UI-only stub that sets local `submitted` state without calling any backend password-reset API (self-service password reset is **Planned**; currently only authenticated `PUT /api/auth/me/password` exists).
    - `deliveryOtpService.js` returns plaintext `devOtp` in JSON responses whenever `process.env.NODE_ENV !== "production"`; deployments must explicitly set `NODE_ENV=production`.

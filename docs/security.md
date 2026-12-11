# LogiTrack Security Posture and Audit Report

Verified on 2026-12-11 against last commit 63cad61 (the commit hash refers to the last commit; the working tree contained uncommitted changes when verified).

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
  - Added `backend/src/middleware/rateLimiter.js` implementing 12 `express-rate-limit` limiters (global user/IP limiter skipping `/health`, dual IP + email/account limiters on `/login`, `/register/request-otp`, `/register/verify-otp`, upload limiters on `/register` and `/me/kyc`, user-keyed limiter on `/me/password` and `/account`, and per-user+order limiters on delivery OTP generation and verification) with uniform `429` error bodies to prevent user enumeration.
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
- **Transparency & Legal Disclosures**: Preserved academic/demonstration disclosures in developer docs and [README.md](../README.md), replaced customer-facing demo/student framing across `/login`, `/register`, `/forgot-password`, `/terms`, and `/privacy`, and mounted `DisclaimerModal` in `frontend/app/layout.tsx` (links opening `/terms` and `/privacy` in new tabs with `localStorage` acceptance + in-memory fallback). (Static content in `frontend/app/page.tsx` remains untouched per hand-edit lock.)
- **Constant-Time Login & Pending-Token Fix (Batch 7)**: Rewrote `login` (`backend/src/controllers/authController.js`) so `bcrypt.compare` against `user.password` (or `DUMMY_PASSWORD_HASH`) executes before `Admin`, role, `isActive`, or `status` checks. Invalid credentials, wrong role, and password-based `Admin` attempts all return HTTP `400` (`"Invalid Credentials"`), and signed `"pending"` / `"rejected"` status tokens are issued only after password verification succeeds (`403`).
- **Pending-Account Token Confinement & `401`/`403` Semantics (Batch 7)**: Updated `backend/src/middleware/authenticateToken.js` to return HTTP `401` for missing/malformed/expired JWTs and missing or deactivated users, and HTTP `403` (`"Account not approved"`) whenever `user.status !== "approved"`. Scoped `authenticateTokenAllowUnapproved` exclusively to `GET /api/auth/me` (`backend/src/routes/authRoutes.js`) for `/awaiting_approval` status polling.
- **Allowlisted Writes & Explicit Role Gates (Batch 7)**: Replaced `{ ...req.body }` spread writes in `createProduct`/`updateProduct` (`backend/src/controllers/productController.js`) with explicit field allowlists, integer/non-negative checks, Cloudinary/safe image URL validation, and rejection of `stock` mutations via `PUT /api/products/:id`. Enforced `isBusinessOwner(req.user)` (`403`) on `GET /api/orders/business` and restricted `rejectUser` (`backend/src/controllers/adminController.js`) to `KYC_MANAGED_ROLES`.
- **Transactional Stock Rollback, Fleet Model Unification & Client Guards (Batches 8-9)**: Added `rollbackReservedItems` (`$inc`) on reservation/save failure in `createOrder`, unified the single low-stock threshold (`stock <= minStock`) and removed `PUT /api/inventory/:productId`, removed `POST /api/delivery-agents` and `backend/src/models/DeliveryAgent.js` while filtering `GET /api/delivery-agents` to `{ role: "Delivery Agent", status: "approved", isActive: true }`, and added shared session helpers (`frontend/lib/session.ts`) + `RoleGuard` (`frontend/components/common/RoleGuard.tsx`) with `401`-only session clearing.
- **Profile / KYC Separation, Re-Review Gate & Cancelled-Order Integrity (Round 5)**:
  - Split `PUT /api/auth/me` (personal allowlist: `fullName`, optional 10-15 digit `phone`, `businessName`, `defaultAddress` with `latitude: null`/`longitude: null` tolerance, and non-Owner `businessAddress`; `400 "Use /api/auth/me/kyc"` for Owner/Agent KYC keys including `gstin`) from `PUT /api/auth/me/kyc` (`requireKycRole`, `profileKycUploadLimiter`, `documentUpload`, `validateUploadedFiles`, `409` active-order lock before `uploadToCloudinary`, required `fullAddress` on warehouse updates with full field reset, role document upload, and `status = "pending"` admin re-review reset).
  - Updated `frontend/lib/api.ts`, `frontend/lib/session.ts` (`handleAccountNotApproved`), and `checkout/page.tsx` so HTTP `403` `"Account not approved"` redirects to `/awaiting_approval` without clearing tokens or looping on public pages.
  - Enforced `409` terminal-status guards across `reachedWarehouse`, `reachedCustomer`, `assignOrder`, `addOrderToBatch`, and `updateDeliveryStatus` (with `"cancelled"` removed from targets), handled closed orders before standby in `deliveryTrackingController.js`, excluded `cancelled`/`failed`/`returned` from customer analytics volume, and restricted revenue/spending/earnings totals strictly to `delivered`/`completed`.
- **Customer Header Parity, Public Marketplace Hardening & Seller Privacy (Round 6)**:
  - Matched `CustomerHeader` (`frontend/components/customer/header.tsx`) to `Topbar`/`Navbar` (`getInitials`, hydration-safe `logitrack:user-updated` sync, `/customer/profile` avatar link), moved `<ProfileNotificationsCard />` onto `/customer/profile`, and added `min-w-0` to collapsed `AccountDeletionDialog` in `customer/sidebar.tsx`.
  - Hardened `GET /api/customer/products`, `/categories`, and `/:id`: strict query allowlisting, `100`-char capped regex-escaped `q`, `400` rejection of non-numeric/negative/`-0`/Express-5 bracket/operator prices, `1..48` limit & `1..100000` page bounds, `isActive: true` + `deletedAt` null/absent visibility filtering with identical `404` enumeration parity, safe `sellerName` projection stripping raw `ownerId` internals/PII, and 4 explicit ESR indexes on `ProductSchema`.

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
   - **MongoDB / MongoDB Atlas (`MONGO_URI` / `MONGODB_URI`)**: Stores `User` (bcrypt password hashes), `RegistrationOtp` (bcrypt OTP & token hashes with TTL), `Order` (bcrypt delivery OTP hashes), `Product`, `InventoryHistory`, `LocationUpdate`, and `Notification` (24h TTL).
   - **Cloudinary**: Authenticated via `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`; stores KYC document uploads and product images under UUID public IDs.
   - **SMTP Relay (Brevo / Delivery Gmail Fallback)**: Registration/Admin OTPs (`registrationOtpService.js`) and KYC decision notifications (`adminController.js`) require `BREVO_USER`/`BREVO_PASS` on `smtp-relay.brevo.com:2525` plus a Brevo-verified `MAIL_FROM` sender address; delivery handover OTPs (`deliveryOtpService.js`) use Brevo first (`MAIL_FROM`, falling back to `GMAIL_USER`) and then `GMAIL_USER`/`GMAIL_APP_PASSWORD` or `EMAIL_USER`/`EMAIL_PASS`.
   - **Geoapify / OSM / OSRM**: `GEOAPIFY_API_KEY` stays server-side in `geocodingService.js` (with Nominatim fallback); `utils/geo.js` queries OSRM driving table API with a 4s timeout and Haversine fallback.

---

## 3. What Remains and Known Limitations

The following gaps and limitations remain in the verified codebase and are documented candidly for prioritization:

1. **Remaining `npm audit` Findings (Frontend Production & Both Dev Trees)**:
   - **`frontend` production (`npm audit --omit=dev`)**: **2** vulnerabilities (`1` moderate in `next@15.5.29`, and `1` high in nested `node_modules/next/node_modules/postcss@8.4.31` despite top-level `devDependencies` declaring `postcss@^8.5`).
   - **`frontend` full (`npm audit`)**: **12** vulnerabilities (`8` moderate, `3` high, `1` critical), adding development-tool chains under `@tailwindcss/postcss`, `@typescript-eslint/eslint-plugin`, `@typescript-eslint/parser`, `cross-spawn`, `brace-expansion`, `js-yaml`, and `minimatch`.
   - **`backend` production (`npm audit --omit=dev`)**: **0** vulnerabilities (`total: 0`).
   - **`backend` full (`npm audit`)**: **24** vulnerabilities (`20` moderate, `3` high, `1` critical), all confined to development tools (`jest`, `nodemon`, and transitive packages `cross-spawn`, `brace-expansion`, `browserslist`, `js-yaml`, `glob`, `minimatch`, `baseline-browser-mapping`).
2. **JWT and Session Metadata Stored in Browser `localStorage` (Plus No `middleware.ts`)**:
   - `token`, `role`, `userRole`, `user`, `userId`, `userName`, and `userEmail` are stored in browser `localStorage` (`frontend/lib/session.ts`), making bearer tokens accessible to any XSS payload in the browser origin rather than isolated inside `HttpOnly`, `Secure`, `SameSite` cookies.
   - There is no Next.js server-side `frontend/middleware.ts`; `RoleGuard` (`frontend/components/common/RoleGuard.tsx`) and `AdminLayout` enforce client-side route guards, while backend API middleware remains the authoritative security boundary.
3. **Permissive CORS Development Fallback (`corsConfig.js`)**:
   - `backend/src/middleware/corsConfig.js` ends its origin callback with `return callback(null, true); // Allow during development` while setting `credentials: true`. Unrecognized browser origins are permitted unless tightened before production deployment.
4. **In-Memory Rate Limiter, `TRUST_PROXY` Default, and In-Process Bulk Lock**:
   - All 12 limiters in `backend/src/middleware/rateLimiter.js` use `express-rate-limit`'s default `MemoryStore`, and `bulkClaimLocks` in `deliveryController.js` is an in-process `Map`. State does not share across multiple instances or persist across restarts, and `TRUST_PROXY` defaults to `false` in `app.js`.
5. **Public Cloudinary KYC Document Links and No Purge on Account Deletion**:
   - `backend/src/utils/uploadToCloudinary.js` uploads KYC documents (`aadhaar`, `drivingLicense`, `gstCertificate`, `shopLicense`) as standard public Cloudinary assets (`res.cloudinary.com` `secure_url`) rather than private/authenticated signed assets, and `deleteAccount` / `softDeleteUser` retains DB URL references and Cloudinary files.
6. **No CAPTCHA / Bot Challenge on Public Auth Endpoints**:
   - Public registration, OTP request/verify, and login endpoints rely on `express-rate-limit` (IP + email windows) and short OTP TTLs without a CAPTCHA or proof-of-work challenge.
7. **Disabled Build-Time Type/Lint Gates (`typescript.ignoreBuildErrors`) and ESLint 9 Configuration Error**:
   - `frontend/next.config.mjs` sets `typescript: { ignoreBuildErrors: true }` and `eslint: { ignoreDuringBuilds: true }`, and `frontend/package.json` runs `next build --no-lint`.
   - Running `npm run lint` (`eslint .`) in `frontend/` currently fails under ESLint 9 with `TypeError: Plugin "next" not found.` in `frontend/eslint.config.mjs`.
8. **`deliveryController.js` Pre-Existing Query & State Observations**:
   - `deliveryController.getAllDeliveries` (`GET /api/deliveries`) filters Delivery Agents by `assignedAgent: userId | null` without excluding records whose `claimedBy` is another agent (the frontend UI filters by `isClaimable`), and passing `?status=cancelled` overrides the default `$nin: TERMINAL_ORDER_STATUSES` exclusion on unassigned cancelled orders.
   - `updateDeliveryStatus` (`PATCH /api/deliveries/:id/status`) saves an in-memory `Order` copy after `verifyDeliveryOtp` persists its own instance, and `deliveryController.assignOrder` (`POST /api/deliveries/orders/:orderId/assign`) looks up `role: "Delivery Agent"` without checking `status === "approved"` or `isActive: true` (whereas `GET /api/delivery-agents` filters to approved active drivers only).
9. **`approveUser` Non-KYC Role Compatibility (`adminController.js`)**:
   - While `rejectUser` enforces `KYC_MANAGED_ROLES` (`Business Owner`, `Delivery Agent`), `approveUser` (`PATCH /api/admin/approve/:id`) still permits approving other existing user records when called with their ID for backward contract compatibility.
10. **`/forgot-password` UI Stub, Non-Production `devOtp` Exposure, and Marketplace Description Regex Scan**:
    - `frontend/app/forgot-password/page.tsx` is a UI-only stub with no backend password-reset endpoint (only authenticated `PUT /api/auth/me/password` exists).
    - `deliveryOtpService.js` includes plaintext `devOtp` in JSON responses whenever `process.env.NODE_ENV !== "production"`; deployments must explicitly set `NODE_ENV=production`.
    - `GET /api/customer/products` search (`q`, regex-escaped and capped at `100` chars) matches across `description`, `name`, and `category` using an unindexed case-insensitive regex evaluated over the already-filtered active/non-deleted (plus category/price/stock) set so substring search works cleanly without ReDoS.

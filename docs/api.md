# LogiTrack REST API Reference

Verified on 2026-12-07 against commit 85cbd62 (reflects committed history plus uncommitted Batches 2-6 working-tree updates).

Base application builder: `backend/src/app.js` (started by `backend/src/server.js`, default `PORT=8000` in `.env.example` or `5000` fallback in code). All 67 registered Express routes are documented below.

---

## Cross-Cutting Conventions

### Authentication Modes
- **Public**: No `Authorization` header required.
- **`authenticateToken (JWT)`** (`backend/src/middleware/authenticateToken.js`): Requires `Authorization: Bearer <token>` signed with `JWT_SECRET`. Resolves the live `User` document (excluding `password`), rejects soft-deleted accounts (`isActive === false`) with HTTP `401`, and attaches `req.user` (`req.user.id = user._id.toString()`). Missing token / missing user / deleted user returns `401`; invalid or expired JWT signature returns `403`. Does not check `user.status === "approved"`.
- **`authenticateAdmin (JWT + Admin)`** (`backend/src/middleware/authenticateAdmin.js`): Requires `Authorization: Bearer <token>` signed with `JWT_SECRET`, active `User` in MongoDB (`isActive !== false`), `user.role === "Admin"`, and `user.status === "approved"`. Missing/invalid/expired/deleted token returns `401`; wrong role or unapproved Admin returns `403`.

### Global Middleware and Limits
- **Proxy & Headers**: `TRUST_PROXY` defaults to `false` in `backend/src/app.js`; applies `corsConfig.js` and `helmet()`.
- **Body Parsers**: `express.json({ limit: "1mb" })` and `express.urlencoded({ extended: true, limit: "1mb" })` (oversized bodies return `413`; malformed JSON returns `400`).
- **Global Rate Limiter** (`backend/src/middleware/rateLimiter.js`): `globalLimiter` allows `1000` requests per `15` minutes (env-overridable), skips `GET /health`, and keys by verified JWT user ID (`user:<id>`) or falls back to `ipKeyGenerator(req.ip)`. Rate-limit exceedances across all limiters return HTTP `429` with `{ "success": false, "message": "Too many requests. Please try again in a few minutes." }`.
- **Route-Specific Rate Limiters**:
  - `registerUploadLimiter`: `5` / `1h` per IP (`POST /api/auth/register`).
  - `requestOtpIpLimiter` (`10` / `15m` per IP) + `requestOtpEmailLimiter` (`5` / `15m` per normalized email) on `POST /api/auth/register/request-otp`.
  - `verifyOtpIpLimiter` (`20` / `15m` per IP) + `verifyOtpEmailLimiter` (`10` / `15m` per normalized email) on `POST /api/auth/register/verify-otp`.
  - `loginIpLimiter` (`30` / `15m` per IP) + `loginAccountLimiter` (`10` / `15m` per IP+email), both with `skipSuccessfulRequests: true`, on `POST /api/auth/login`.
  - `accountSensitiveLimiter`: `10` / `15m` per verified user ID (`PUT /api/auth/me/password`, `DELETE /api/auth/account`).
  - `deliveryOtpGenerateLimiter` (`6` / `15m` per user ID + `orderId`) on `POST /api/deliveries/orders/:orderId/generate-otp`.
  - `deliveryOtpVerifyLimiter` (`10` / `15m` per user ID + `orderId`) on `POST /api/deliveries/orders/:orderId/verify-customer`.
- **Upload Validation** (`backend/src/config/multer.js`, `backend/src/middleware/validateUpload.js`): Memory storage only (`multer.memoryStorage()`), max `60` non-file fields (`100 KB` max each), and magic-byte header verification (`>= 12` bytes) on every uploaded buffer.
- **Error Format** (`backend/src/middleware/errorHandler.js`): Unhandled errors and Multer/Mongoose errors return `{ "success": false, "message": "<reason>" }` (plus `"details": string[]` on Mongoose `ValidationError`). Status mappings: `LIMIT_FILE_SIZE` / `entity.too.large` -> `413`; other `MulterError` / `entity.parse.failed` / `ValidationError` / `CastError` / duplicate key -> `400`; unhandled 5xx -> `500` `"Internal server error"`. Individual controllers may also return `{ "message": "..." }` directly on early validation/auth failures.

---

## 1. Health and Root (2 Endpoints)

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | `Public` | None | None. Exempt from `globalLimiter`. | `200`: `{ success: true, message: "Server is running", uptime, timestamp, database: "MongoDB" }`. |
| `GET` | `/` | `Public` | None | None. | `200`: Plain-text string `"Backend Running"`. |

---

## 2. Authentication and Account (`/api/auth` - 8 Endpoints)

Router: `backend/src/routes/authRoutes.js` | Controller: `backend/src/controllers/authController.js` | Service: `backend/src/services/registrationOtpService.js`.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | `Public` | None (creates `Customer` with status `approved`, or `Business Owner` / `Delivery Agent` with status `pending`; requires verified `registrationToken`). | `registerUploadLimiter`. `multipart/form-data` or JSON. Multipart fields (`documentUpload.fields`): `aadhaar`, `drivingLicense`, `gstCertificate`, `shopLicense` (`maxCount: 1` each, max `4` files, `5 MB`/file, `64` parts; magic-byte JPEG/PNG/WebP/PDF). Body: `registrationToken`, `fullName`, `email`, `password`, `confirmPassword` (or `confirm_password`), `role`, optional `businessName`, `gstNumber`/`gstin` (required + validated via `validateGstinFormat` for `Business Owner`), `businessAddress`, `warehouseAddress` (object or JSON string), `defaultAddress` (object or JSON string). Password rules: min 8 chars, uppercase, lowercase, digit, special char `[!@#$%^&*]`. | `201`: `{ message: "User Registered Successfully", token, status, user }` (`7d` JWT, `password` stripped). `400`/`403` invalid GSTIN, weak password, missing/mismatched `registrationToken`, or duplicate active user; `413`/`400` Multer/magic-byte failure; `429` rate limit. |
| `POST` | `/api/auth/register/request-otp` | `Public` | None (also initiates passwordless Gmail OTP login for `Admin`; blocks `pending`/`approved` non-Admin existing accounts and purges prior `rejected` non-Admin accounts). | `requestOtpIpLimiter`, `requestOtpEmailLimiter`. JSON body: `{ email }` (must be a valid `@gmail.com` address). | `200`: `{ message: "OTP sent to your Gmail address", email, resendAfterSeconds: 60, expiresAt }`. `400` non-Gmail or existing approved user; `403` existing pending account; `429` `60s` cooldown (`retryAfter`), >5 resends in `15m`, or rate limit. |
| `POST` | `/api/auth/register/verify-otp` | `Public` | None (returns `registrationToken` for signups, or signs Admin JWT if active approved `Admin`). | `verifyOtpIpLimiter`, `verifyOtpEmailLimiter`. JSON body: `{ email, otp }` (`@gmail.com` + 6-digit code). | `200` (signup): `{ message: "Email verified successfully", email, registrationToken }` (`15m` token). `200` (`Admin`): `{ message: "Admin Login Successful", isAdmin: true, token, adminToken, role: "Admin", user }` (`ADMIN_SESSION_TTL`, default `24h`). `400` wrong/expired/used OTP; `403` unapproved Admin; `404` no OTP request; `429` max `5` wrong attempts or rate limit. |
| `POST` | `/api/auth/login` | `Public` | `Customer`, `Business Owner`, or `Delivery Agent` (explicitly rejects `Admin` with `400 "Invalid Credentials"`). | `loginIpLimiter`, `loginAccountLimiter` (`skipSuccessfulRequests: true`). JSON body: `{ email, password, role }`. | `200`: `{ message: "Login Successful", token, user }` (`7d` JWT; auto-heals `Customer` status to `approved`). `400` bad credentials or role mismatch; `403` deleted account, `rejected`, or `pending` non-Customer (note: `pending` returns `token`, `status: "pending"`, and `user` before password check). |
| `GET` | `/api/auth/me` | `authenticateToken (JWT)` | Any active authenticated user (`req.user`). | Bearer JWT. | `200`: `{ success: true, data: user }` (`password` stripped). `401`/`403` invalid/missing/deleted token. |
| `PUT` | `/api/auth/me` | `authenticateToken (JWT)` | Any active authenticated user. | Bearer JWT. JSON body (updatable subset): `{ fullName?, phone?, businessName?, gstNumber?, businessAddress?, defaultAddress?, warehouseAddress? }`. | `200`: `{ success: true, message: "Profile updated successfully", data: user }`. `404` user not found. |
| `PUT` | `/api/auth/me/password` | `authenticateToken (JWT)` | Any active authenticated user. | Bearer JWT; `accountSensitiveLimiter`. JSON body: `{ currentPassword, newPassword, confirmPassword }` (`newPassword` validated against password strength rules). | `200`: `{ success: true, message: "Password updated successfully" }`. `400` missing fields, mismatch, weak password, or wrong `currentPassword`; `404` user not found; `429` rate limit. |
| `DELETE` | `/api/auth/account` | `authenticateToken (JWT)` | Any active authenticated user (soft-deletes user & anonymizes email; deactivates owner products; cancels open orders & restores stock only for `pending`/`processing`/`assigned`; unassigns driver from non-terminal orders). | Bearer JWT; `accountSensitiveLimiter`. JSON body: `{ currentPassword, confirmText }` (`confirmText` must equal `"DELETE MY ACCOUNT"`). | `200`: `{ message: "<role> account deleted successfully", role }`. `400` wrong password or confirmation text; `401` already deleted; `429` rate limit. |

---

## 3. Customer Products, Orders, Tracking, and Analytics (`/api/customer/*`, `/api/delivery/*` - 6 Endpoints)

Routers: `customerProductRoutes.js`, `customerOrderRoutes.js`, `deliveryTrackingRoutes.js`, `customerAnalyticsRoutes.js`.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/customer/products` | `Public` | None | None. | `200`: Array of active in-stock `Product` documents (`isActive: true`, `stock > 0`), sorted by `createdAt` desc. |
| `GET` | `/api/customer/products/:id` | `Public` | None | Path param: `id` (Product Mongo ObjectId). | `200`: `Product` document (`isActive: true`). `404` invalid ObjectId or product not found/inactive. |
| `GET` | `/api/customer/orders` | `authenticateToken (JWT)` | Authenticated user (`customerId = req.user.id` ownership filter). | Bearer JWT. Optional query: `search` (case-insensitive substring match against `customerName` or populated `items.product.name`/`title`). | `200`: `{ success: true, data: Array<{ id, orderId, customer, amount, status, date, items }> }` (maps `"completed"` to `"delivered"`). `401` unauthorized. |
| `GET` | `/api/customer/orders/:id` | `authenticateToken (JWT)` | Authenticated user (`customerId = req.user.id` ownership filter). | Bearer JWT. Path param: `id` (Order `_id`). | `200`: Populated `Order` document (`items.product`). `404` if not found or owned by another user. |
| `GET` | `/api/delivery/order/:orderId` | `authenticateToken (JWT)` | Order `customerId`, `ownerId`, or `assignedAgent` (`404` for all other callers). | Bearer JWT. Path param: `orderId` (Mongo `_id` or `ORD-...`; strips leading `deliv_`, `track_`, `#`). | `200`: Standby payload (`isClaimed: false`, `status: "pending"`, `deliveryStage: "UNCLAIMED"`, `origin: null`, `destination: null`, `waypoints: []`) when unclaimed, or full two-stage payload (`isClaimed: true`, `_id: "deliv_..."`, `deliveryStage`, `customerVerified`, `hasActiveOtp`, `agent`, `agentLocation`, `origin`, `destination`, `currentPosition`, `order`, `estimatedDelivery`, `waypoints`). `404` if missing or caller unrelated. |
| `GET` | `/api/customer/analytics/summary` | `authenticateToken (JWT)` | Authenticated user (`customerId = req.user.id` ownership filter). | Bearer JWT. | `200`: `{ totalOrders, deliveredOrders, completedOrders, pendingOrders, shippedOrders, totalSpending, monthlyStats, orderStatusDistribution }` (6-month `monthlyStats` window). |

---

## 4. Owner Product Management (`/api/products` - 7 Endpoints)

Router: `backend/src/routes/productRoutes.js` | Controller: `backend/src/controllers/productController.js`. Router middleware enforces `authenticateToken` and `isBusinessOwner(req.user)` (`403` otherwise) on all routes.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/products/generate-sku` | `authenticateToken (JWT)` | `Business Owner` | Bearer JWT. Optional queries: `name`, `prefix`. | `200`: `{ success: true, sku }` (owner-unique active SKU formatted `<PREFIX>-<6CHARS>`). |
| `POST` | `/api/products/upload-image` | `authenticateToken (JWT)` | `Business Owner` | Bearer JWT. Either `multipart/form-data` field `image` (`productImageUpload.single("image")`, max `3 MB`, `1` file, `61` parts; magic-byte JPEG/PNG/WebP) OR JSON `{ imageUrl }` (`http://`/`https://`). | `200`: `{ success: true, url }` (Cloudinary secure URL in folder `logitrack/products`). `400` if no valid file or URL; `413` if file > `3 MB`. |
| `POST` | `/api/products` | `authenticateToken (JWT)` | `Business Owner` | Bearer JWT. Optional `multipart/form-data` `image` (`3 MB`, JPEG/PNG/WebP) or JSON: `{ name, price, description?, imageUrl?, image?, images?, category?, sku?, tags?, stock?, minStock? }`. | `201`: `{ success: true, data: product }` (auto-generates unique SKU if omitted, defaults `minStock` to `5`, records `InventoryHistory`, emits `product-added` and optional `product-stock-low` notifications). `400` invalid name/price or duplicate active owner SKU. |
| `GET` | `/api/products` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id`, `isActive: true`). | Bearer JWT. Optional queries: `q` (regex on `name`/`description`), `category`, `minPrice`, `maxPrice`, `inStock` (`"true"`). | `200`: `{ success: true, count, data: products }`. |
| `GET` | `/api/products/:id` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id` scoped). | Bearer JWT. Path param: `id` (Product `_id`). | `200`: `{ success: true, data: product }`. `404` if missing or owned by another user. |
| `PUT` | `/api/products/:id` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id` scoped). | Bearer JWT. Path param: `id`. Optional `multipart/form-data` `image` (`3 MB`, JPEG/PNG/WebP) or JSON product updates (`stock >= 0`, unique active `sku`). | `200`: `{ success: true, data: product }` (logs `InventoryHistory` on numeric `stock` or `name` change; emits `product-updated` and low-stock notification when crossing below `minStock`). `400` negative stock or duplicate SKU; `404` not found. |
| `DELETE` | `/api/products/:id` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id` scoped). | Bearer JWT. Path param: `id` (Product `_id`). | `200`: `{ success: true, message: "Product removed" }` (soft-delete: sets `isActive: false` and logs `InventoryHistory`). `404` not found. |

---

## 5. Orders (`/api/orders` - 5 Endpoints)

Router: `backend/src/routes/orderRoutes.js` | Controller: `backend/src/controllers/orderController.js`.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/orders` | `authenticateToken (JWT)` | `Customer` (`req.user.role === "Customer"`, `403` otherwise). | Bearer JWT. JSON body: `{ items: [{ productId, quantity }], deliveryAddress?, saveAsDefaultAddress?, saveAsHome?, addressLabel? }`. Geocodes `deliveryAddress` if coordinates absent; snapshots owner `warehouseAddress` into `pickupAddress`. | `201`: `{ success: true, data: savedOrder }` (`status: "pending"`, atomically decrements active product stock via `$gte` with rollback if any item fails, creates `order-placed` notifications). `400` empty items, invalid quantity, or insufficient stock; `403` non-Customer; `404` missing product/user. |
| `GET` | `/api/orders` | `authenticateToken (JWT)` | Any authenticated user (scoped by role: `Customer` -> `customerId`, `Business Owner` -> `ownerId`, `Delivery Agent` -> assigned or unassigned, fallback -> any matching relation). | Bearer JWT. | `200`: `{ success: true, count, data: orders }` (populated `items.product` and `customerId`, sorted newest first). |
| `GET` | `/api/orders/business` | `authenticateToken (JWT)` | Authenticated user scoped by `ownerId = req.user.id` (intended for `Business Owner`; note no explicit `isBusinessOwner` check in route/controller). | Bearer JWT. | `200`: `{ success: true, count, data: orders }` (populated `items.product`, `customerId`). |
| `GET` | `/api/orders/:id` | `authenticateToken (JWT)` | Order `customerId`, `ownerId`, `assignedAgent`, or any `Delivery Agent` when order has no `assignedAgent` (`404` otherwise). | Bearer JWT. Path param: `id` (Order `_id`). | `200`: `{ success: true, data: order }`. `404` if missing or caller lacks relationship. |
| `DELETE` | `/api/orders/:id` | `authenticateToken (JWT)` | Order `customerId` (`req.user.id`) when order is `status: "pending"`, `assignedAgent: null`, `claimedBy: null`, `deliveryStage: "UNCLAIMED"`. | Bearer JWT. Path param: `id` (Order `_id`). Optional JSON body: `{ reason? }` (trimmed, max 200 chars, default `"Cancelled by customer"`). | `200`: `{ success: true, message: "Order cancelled and stock restored successfully", data: cancelledOrder }` (atomic cancellation + stock `$inc` restoration + notifications). `404` missing or other customer's order; `409` already cancelled or already claimed/processed. |

---

## 6. Inventory Management (`/api/inventory` - 6 Endpoints)

Router: `backend/src/routes/inventoryRoutes.js` | Controller: `backend/src/controllers/inventoryController.js`. Router middleware enforces `authenticateToken` and `isBusinessOwner(req.user)` (`403` otherwise) on all routes.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/inventory` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id`, `isActive: true`). | Bearer JWT. | `200`: `{ success: true, count, totalItems, data: products }` (fields: `name`, `sku`, `stock`, `minStock`, `price`, `category`). |
| `GET` | `/api/inventory/low` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id`, `isActive: true`, `stock < minStock`). | Bearer JWT. | `200`: `{ success: true, count, data: products }` (fields: `name`, `stock`, `minStock`). |
| `GET` | `/api/inventory/history` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id`). | Bearer JWT. | `200`: `{ success: true, count, data: entries }` (sorted `createdAt` desc; fields: `productId`, `productName`, `type`, `action`, `quantity`, `previousStock`, `newStock`, `note`, `details`, `timestamp`, `createdAt`). |
| `PUT` | `/api/inventory/:productId` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id`). | Bearer JWT. Path param: `productId`. JSON body: `{ set }` (`>= 0`) OR `{ delta }` (`> 0`). | `200`: `{ success: true, data: product }` (creates legacy `InventoryHistory` and low-stock notification if crossing below `minStock`). `400` invalid `set`/`delta`; `404` product not found. |
| `POST` | `/api/inventory/:productId/restock` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id`, `isActive: true`). | Bearer JWT. Path param: `productId` (valid ObjectId). JSON body: `{ quantity, note? }` (`quantity` integer `1..100000`; `note` string up to 200 chars). | `200`: `{ success: true, data: { product, history }, product, history }` (atomic `$inc` + `InventoryHistory` with `type: "restock"`, `previousStock`, `newStock`). `400` invalid `quantity`/`note`; `404` invalid ID, inactive, or unowned product. |
| `POST` | `/api/inventory/:productId/adjust` | `authenticateToken (JWT)` | `Business Owner` (`ownerId = req.user.id`, `isActive: true`). | Bearer JWT. Path param: `productId` (valid ObjectId). JSON body: `{ newStock, reason }` (`newStock` safe integer `>= 0`; `reason` trimmed string `3..200` chars). | `200`: `{ success: true, data: { product, history }, product, history }` (atomic `$set` + `InventoryHistory` with `type: "adjustment"` + low-stock notification if threshold crossed). `400` invalid `newStock`/`reason`; `404` invalid ID, inactive, or unowned product. |

---

## 7. Deliveries, Batching, Telemetry, and Handover OTP (`/api/deliveries` - 18 Endpoints)

Router: `backend/src/routes/deliveries.js` | Controller: `backend/src/controllers/deliveryController.js` | OTP Service: `backend/src/services/deliveryOtpService.js`. Router applies `authenticateToken` to all routes.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/deliveries/dashboard` | `authenticateToken (JWT)` | `Delivery Agent` (assigned/claimed) or `Business Owner` (`ownerId`-scoped); `403` otherwise. | Bearer JWT. | `200`: `{ success: true, data: { activeDeliveries, completedDeliveries, followUps, avgEta, routeUpdates, activeRoutes } }` (`activeRoutes` capped at 20 mapped records). |
| `GET` | `/api/deliveries/earnings` | `authenticateToken (JWT)` | `Delivery Agent` (`403` otherwise). | Bearer JWT. | `200`: `{ success: true, data: { earned, orders, bonus, totalWithBonus, highlights, incentives, meta } }` (`100` base or `200` if `totalPrice > 5000`; `bonus = floor(earned / 1000) * 100`). |
| `GET` | `/api/deliveries/history` | `authenticateToken (JWT)` | `Delivery Agent` (`403` otherwise). | Bearer JWT. | `200`: `{ success: true, count, data: records }` (`completed`/`delivered`/`failed`/`returned` assigned or claimed by agent, sorted `deliveredAt` desc). |
| `GET` | `/api/deliveries` | `authenticateToken (JWT)` | `Delivery Agent` (assigned or unassigned, or `mine=true`) or `Business Owner` (`owner=true` or default for owner); `403` otherwise. | Bearer JWT. Optional queries: `owner=true`, `mine=true`, `status` (if omitted, excludes `completed`, `delivered`, `failed`, `returned`, `cancelled`). | `200`: `{ success: true, count, data: records }` (sorted `sequenceOrder` asc, `createdAt` asc). `403` role mismatch. |
| `GET` | `/api/deliveries/agent/:agentId/availability` | `authenticateToken (JWT)` | `Delivery Agent` (own `agentId` only) or `Business Owner`; `403` otherwise. | Bearer JWT. Path param: `agentId` (User `_id`). | `200`: `{ success: true, data: { agentStatus, activeBatchSize, batchCap: 10, activeOrders } }`. `403` access denied; `404` agent not found. |
| `GET` | `/api/deliveries/orders/:orderId/nearby` | `authenticateToken (JWT)` | `Delivery Agent` (`403` otherwise). | Bearer JWT. Path param: `orderId` (Mongo `_id` or `ORD-...`, optional `deliv_` prefix). | `200`: `{ success: true, data: { totalEligible, within1km, within2km, within3km, allCandidates } }` (unassigned non-terminal orders within `3 km`, sorted `isSameWarehouse` desc then distance). `404` reference order not found. |
| `POST` | `/api/deliveries/bulk-claim` | `authenticateToken (JWT)` | `Delivery Agent` (`403` otherwise). | Bearer JWT. JSON body: `{ orderIds: string[], latitude, longitude, accuracy? }` (finite GPS required; enforces `pending` + `UNCLAIMED` and `BATCH_CAP = 10` under per-agent mutex; sequences stops via OSRM/Haversine). | `200`: `{ success: true, batchId, count, data: records, message }`. `400` missing `orderIds`/GPS or non-pending status; `403` cap reached; `404` no orders found; `409` already claimed. |
| `POST` | `/api/deliveries/orders/:orderId/bulk-claim` | `authenticateToken (JWT)` | `Delivery Agent` (`403` otherwise). | Alias route mounted to `bulkClaimOrders`. Bearer JWT. Path param `orderId` (ignored by handler). Body: `{ orderIds: string[], latitude, longitude, accuracy? }`. | `200`: Identical payload to `POST /api/deliveries/bulk-claim`. |
| `POST` | `/api/deliveries/orders/:orderId/claim` | `authenticateToken (JWT)` | `Delivery Agent` (`403` otherwise). | Bearer JWT. Path param: `orderId` (Mongo `_id` or `ORD-...`, optional `deliv_` prefix). JSON body: `{ latitude, longitude, accuracy? }` (finite GPS required). | `200`: `{ success: true, data: record, message }` (atomic claim to `status: "assigned"`, `deliveryStage: "TO_WAREHOUSE"`, sets `agentStatus: "on-delivery"`, logs `LocationUpdate`). `400` invalid GPS/terminal status; `403` `BATCH_CAP = 10` reached; `404` not found; `409` claimed by another agent. |
| `POST` | `/api/deliveries/orders/:orderId/reached-warehouse` | `authenticateToken (JWT)` | Assigned or claiming `Delivery Agent` (`403` non-agent; `404` if not assigned to caller). | Bearer JWT. Path param: `orderId` (optional `deliv_` prefix). | `200`: `{ success: true, data: record, message }` (moves `deliveryStage` to `"TO_CUSTOMER"`, `status: "shipped"`, snaps `agentLocation` to warehouse, updates batch siblings if `batchId` set; idempotent beyond `TO_CUSTOMER`). |
| `POST` | `/api/deliveries/orders/:orderId/reached-customer` | `authenticateToken (JWT)` | Assigned or claiming `Delivery Agent` (`403` non-agent; `404` if not assigned to caller). | Bearer JWT. Path param: `orderId` (optional `deliv_` prefix). | `200`: `{ success: true, data: record, message }` (moves `deliveryStage` to `"AT_CUSTOMER"`, `status: "out-for-delivery"`, snaps `agentLocation` to customer coords; idempotent beyond `AT_CUSTOMER`). |
| `POST` | `/api/deliveries/orders/:orderId/telemetry` | `authenticateToken (JWT)` | Assigned `Delivery Agent` (`403` non-agent; `404` if not assigned to caller). | Bearer JWT. Path param: `orderId` (Mongo `_id`). JSON body: `{ latitude, longitude, accuracy?, speed?, heading?, addressName? }`. | `200`: `{ success: true, message: "Location updated successfully" }` (updates `order.agentLocation` and inserts `LocationUpdate`). `400` invalid coords; `404` active assigned order not found. |
| `POST` | `/api/deliveries/orders/:orderId/add-to-batch` | `authenticateToken (JWT)` | `Delivery Agent` (unassigned or already assigned to caller; `BATCH_CAP = 10`). | Bearer JWT. Path param: `orderId` (Mongo `_id`). | `200`: `{ success: true, message: "Added to batch successfully!" }` (sets `status: "shipped"`, shared `batchId`, recomputes `sequenceOrder` via OSRM/Haversine). `403` non-agent, wrong agent, or cap reached; `404` not found. |
| `POST` | `/api/deliveries/orders/:orderId/generate-otp` | `authenticateToken (JWT)` | Order `customerId`, `ownerId`, or `assignedAgent` (`assignedAgent` restricted to `deliveryStage` `"AT_CUSTOMER"` or `"OTP_REQUESTED"`). | Bearer JWT; `deliveryOtpGenerateLimiter`. Path param: `orderId` (optional `deliv_` prefix). `30s` resend cooldown enforced. | `200`: `{ success: true, message, orderId, expiresAt, resendAfterSeconds: 30 }` (includes `devOtp` when `NODE_ENV !== "production"`). `400` wrong stage, terminal status, or missing customer email; `403` unauthorized; `404` not found; `429` cooldown or rate limit; `502` SMTP failure. |
| `POST` | `/api/deliveries/orders/:orderId/verify-customer` | `authenticateToken (JWT)` | Assigned `Delivery Agent` (`403` non-agent or different agent). | Bearer JWT; `deliveryOtpVerifyLimiter`. Path param: `orderId` (optional `deliv_` prefix). JSON body: `{ otp }` (`10m` expiry, max `5` wrong attempts before OTP invalidation). | `200`: `{ success: true, message: "Customer delivery OTP verified successfully", orderId, customerVerified: true, verifiedAt }` (sets `delivered` / `DELIVERED`, clears `codeHash`, re-sequences remaining batch stops). `400`/`403`/`404`/`429`. |
| `POST` | `/api/deliveries/orders/:orderId/accept` | `authenticateToken (JWT)` | `Delivery Agent` (`403` otherwise). | Bearer JWT. Path param: `orderId` (optional `deliv_` prefix). Enforces `BATCH_CAP = 10` and `5 km` proximity to active deliveries/locations. | `200`: `{ success: true, data: record }` (`status: "shipped"`). `202`: `{ success: true, batchable: true, message }` if active route exists within `5 km`. `403` outside `5 km` or cap reached; `400`/`404`/`409`. |
| `POST` | `/api/deliveries/orders/:orderId/assign` | `authenticateToken (JWT)` | `Business Owner` owning the order (`order.ownerId === req.user.id`). | Bearer JWT. Path param: `orderId` (Mongo `_id`). JSON body: `{ agentId }` (must be `User` with `role: "Delivery Agent"`). | `200`: `{ success: true, data: record }` (`status: "assigned"`, emits `order-assigned` notification). `400` invalid `agentId`; `403` unauthorized; `404` order not found. |
| `PATCH` | `/api/deliveries/:id/status` | `authenticateToken (JWT)` | Assigned `Delivery Agent` (`403` non-agent; `409` assigned to another agent). | Bearer JWT. Path param: `id` (Order `_id` or `ORD-...`, optional `deliv_` prefix). JSON body: `{ status?, otp?, completionPhoto? }`. Allowed `status`: `pending`, `assigned`, `shipped`, `out-for-delivery`, `completed`, `delivered`, `cancelled`. | `200`: `{ success: true, data: record }` (`completed`/`delivered` requires `customerVerified` or valid `otp`; resets `agentStatus` to `"available"` when 0 active orders remain). `400` unassigned, invalid status, or missing/invalid OTP; `404`/`409`. |

---

## 8. Delivery Agents Directory (`/api/delivery-agents` - 2 Endpoints)

Router: `backend/src/routes/deliveryAgents.js` | Controller: `backend/src/controllers/deliveryAgentController.js`. Router applies `authenticateToken` to all routes; controller checks `isBusinessOwner(req.user)`.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/delivery-agents` | `authenticateToken (JWT)` | `Business Owner` (`403` otherwise). | Bearer JWT. | `200`: `{ success: true, count, data: Array<{ _id, name, contact, isAvailable, vehicle }> }` (queries `User` collection where `role: "Delivery Agent"`). |
| `POST` | `/api/delivery-agents` | `authenticateToken (JWT)` | `Business Owner` (`403` otherwise). | Bearer JWT. JSON body: `{ name, contact, vehicle?, isAvailable? }` (persists to legacy `DeliveryAgent` collection). | `201`: `{ success: true, data: agent }` (emits `delivery-agent-added` notification to owner). `400` missing `name` or `contact`. |

---

## 9. Business Owner Analytics (`/api/analytics` - 1 Endpoint)

Router: `backend/src/routes/analyticsRoutes.js` | Controller: `backend/src/controllers/analyticsController.js`.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/analytics` | `authenticateToken (JWT)` | `Business Owner` (router enforces `isBusinessOwner(req.user)`, `403` otherwise). | Bearer JWT. | `200`: `{ success: true, data: { totalRevenue, totalOrders, totalDeliveredOrders, salesGrowthPercent, lowStockCount, totalProducts, healthyCount, noStockCount, last30Revenue, prev30Revenue, last30Orders, prev30Orders, last30DeliveredOrders, prev30DeliveredOrders } }`. |

---

## 10. Notifications (`/api/notifications` - 3 Endpoints)

Router: `backend/src/routes/notificationRoutes.js` | Controller: `backend/src/controllers/notificationController.js`.

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/notifications` | `authenticateToken (JWT)` | Any active authenticated user (filtered by `recipient`, `recipientRole`, role-allowed `type`, and `createdAt >= now - 24h`). | Bearer JWT. | `200`: `{ success: true, data: { notifications, unreadCount } }` (max 5 most recent; normalizes `order-created` to `order-placed` for `Customer`). |
| `PATCH` | `/api/notifications/read-all` | `authenticateToken (JWT)` | Any active authenticated user (`recipient` + `recipientRole` + role-allowed `type`). | Bearer JWT. | `200`: `{ success: true, data: { unreadCount: 0 } }`. |
| `PATCH` | `/api/notifications/:id/read` | `authenticateToken (JWT)` | Notification owner matching `recipient`, `recipientRole`, and role-allowed `type`. | Bearer JWT. Path param: `id` (Notification `_id`). | `200`: `{ success: true, data: { notification, unreadCount } }`. `404` notification not found or mismatched recipient/role. |

---

## 11. Admin KYC Verification and Stats (`/api/admin` - 9 Endpoints)

Router: `backend/src/routes/adminRoutes.js` | Controller: `backend/src/controllers/adminController.js`. Router middleware enforces `authenticateAdmin` (`role === "Admin"` and `status === "approved"` and `isActive !== false`) on all routes. User listings and mutations exclude `Customer` and `Admin` roles and attach `gstFormatValid` (`boolean | null`) and `checkDigitValid` (`boolean | null`).

| Method | Path | Auth | Role Requirement | Request Summary | Response Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/me` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. | `200`: `{ success: true, data: { id, _id, email, role, fullName } }`. |
| `GET` | `/api/admin/pending` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. | `200`: Array of active `pending` `Business Owner` / `Delivery Agent` users (`password` stripped, augmented with `gstFormatValid` and `checkDigitValid`). |
| `GET` | `/api/admin/approved` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. | `200`: Array of active `approved` `Business Owner` / `Delivery Agent` users with `gstFormatValid` and `checkDigitValid`. |
| `GET` | `/api/admin/rejected` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. | `200`: Array of active `rejected` `Business Owner` / `Delivery Agent` users with `gstFormatValid` and `checkDigitValid`. |
| `PATCH` | `/api/admin/approve/:id` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. Path param: `id` (User `_id`). Requires `gstCertificate` + `shopLicense` + `warehouseAddress` approved for `Business Owner`, or `aadhaar` + `drivingLicense` approved for `Delivery Agent`. | `200`: `{ message: "User approved successfully", user }` (sends approval email via Brevo SMTP). `400` unapproved KYC documents or warehouse location; `404` user not found. |
| `PATCH` | `/api/admin/reject/:id` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. Path param: `id` (User `_id`). JSON body: `{ rejectionReason }` (required; all role-required docs must be `approved` or `rejected` before rejecting). | `200`: `{ message: "User rejected successfully", user }` (sends rejection email via Brevo SMTP). `400` unreviewed docs or missing reason; `404` user not found. |
| `PATCH` | `/api/admin/:id/document` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. Path param: `id` (User `_id`). JSON body: `{ documentName, status, rejectionReason? }` (`documentName` in `aadhaar`, `gstCertificate`, `shopLicense`, `drivingLicense`; `status` in `approved`, `rejected`; `rejectionReason` required if `rejected`). | `200`: `{ message: "<documentName> <status>", user }`. `400` invalid doc name, missing upload path, invalid status, or missing reason; `404` user not found. |
| `PATCH` | `/api/admin/:id/location` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. Path param: `id` (User `_id`). JSON body: `{ status, rejectionReason? }` (`status` in `approved`, `rejected`; `rejectionReason` required if `rejected`). | `200`: `{ message: "Business location marked as <status>", user }` (updates `warehouseAddress.status`, `isVerified`, `verifiedAt`). `400` missing location record, invalid status, or missing reason; `404` user not found. |
| `GET` | `/api/admin/stats` | `authenticateAdmin (JWT + Admin)` | `Admin` (`status: "approved"`) | Bearer Admin JWT. | `200`: `{ totalUsers, pendingUsers, approvedUsers, rejectedUsers }` (counts active `Business Owner` and `Delivery Agent` accounts only). |

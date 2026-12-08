# LogiTrack Business Rules Specification

Verified on 2026-12-07 against commit 85cbd62 (including uncommitted Batches 2-5 working-tree changes across backend controllers, models, services, tests, and frontend portals).

---

## 1. Order Lifecycle and State Machine

### 1.1 Schema Enums (`backend/src/models/Order.js`)

- **`Order.status`** (default: `"pending"`):
  - `pending`
  - `processing`
  - `assigned`
  - `shipped`
  - `out-for-delivery`
  - `completed`
  - `delivered`
  - `failed`
  - `returned`
  - `cancelled`
- **`Order.deliveryStage`** (default: `"UNCLAIMED"`):
  - `UNCLAIMED`
  - `TO_WAREHOUSE`
  - `AT_WAREHOUSE` (present in schema enum and mapped in `deliveryTrackingController.js`; current courier endpoint `reachedWarehouse` transitions directly to `TO_CUSTOMER`)
  - `TO_CUSTOMER`
  - `AT_CUSTOMER`
  - `OTP_REQUESTED`
  - `DELIVERED`

### 1.2 Terminal vs. Open Statuses

- **Terminal statuses** used by delivery endpoints (`deliveryController.js`):
  `["completed", "delivered", "failed", "returned", "cancelled"]`.
- **Open statuses** used by account deletion (`authController.js` `OPEN_STATUSES`):
  `["pending", "processing", "assigned", "shipped", "out-for-delivery"]`.
- **Analytics revenue-excluded statuses** (`analyticsController.js` `activeOrderStatusFilter`):
  `{ $nin: ["cancelled", "failed", "returned"] }`.

### 1.3 Valid Transitions

| Action / Endpoint | Caller Role | Preconditions | Resulting State |
| :--- | :--- | :--- | :--- |
| `POST /api/orders` (`createOrder`) | `Customer` | Active products (`isActive: true`), sufficient `stock >= quantity` for all items | `status: "pending"`, `deliveryStage: "UNCLAIMED"`, `assignedAgent: null`, `claimedBy: null` |
| `DELETE /api/orders/:id` (`deleteOrder`) | `Customer` (own order) | Atomic: `status: "pending"`, `deliveryStage: "UNCLAIMED"`, `assignedAgent: null`, `claimedBy: null` | `status: "cancelled"`, `cancelledAt`, `cancellationReason` |
| `POST /api/deliveries/orders/:orderId/assign` (`assignOrder`) | `Business Owner` (order owner) | Target user exists with `role === "Delivery Agent"` | `assignedAgent: agent._id`, `status: "assigned"` (`deliveryStage` unchanged) |
| `POST /api/deliveries/orders/:orderId/claim` (`claimOrder`) | `Delivery Agent` | Non-terminal `status`; `assignedAgent` is `null` or same agent; active orders `< 10`; valid numeric GPS | `assignedAgent: userId`, `claimedBy: userId`, `claimedAt`, `status: "assigned"`, `deliveryStage: "TO_WAREHOUSE"` |
| `POST /api/deliveries/bulk-claim` or `POST /api/deliveries/orders/:orderId/bulk-claim` (`bulkClaimOrders`) | `Delivery Agent` | Each order has `status: "pending"`, `deliveryStage: "UNCLAIMED"`, `assignedAgent: null`; active + batch `<= 10`; valid numeric GPS | `assignedAgent`, `claimedBy`, `claimedAt`, `batchId`, contiguous `sequenceOrder`, `status: "assigned"`, `deliveryStage: "TO_WAREHOUSE"` |
| `POST /api/deliveries/orders/:orderId/accept` (`acceptOrder`) | `Delivery Agent` | Non-terminal `status`; active orders `< 10`. If active orders `=== 0`, claims directly; if `> 0`, returns `202` (`batchable: true`) when within `5 km` or `403` otherwise | Direct accept (`0` active): `assignedAgent: userId`, `status: "shipped"`, `shippedAt` |
| `POST /api/deliveries/orders/:orderId/add-to-batch` (`addOrderToBatch`) | `Delivery Agent` | Unassigned or assigned to same agent; active orders `< 10` | `assignedAgent: userId`, `status: "shipped"`, `shippedAt`, `batchId`, recomputed `sequenceOrder` |
| `POST /api/deliveries/orders/:orderId/reached-warehouse` (`reachedWarehouse`) | Assigned/claiming `Delivery Agent` | Order matched by `assignedAgent` or `claimedBy`; idempotent if already `TO_CUSTOMER`, `AT_CUSTOMER`, `OTP_REQUESTED`, or `DELIVERED` | `deliveryStage: "TO_CUSTOMER"`, `status: "shipped"`, `shippedAt` (if unset), snaps `agentLocation` to warehouse coords; advances non-terminal `batchId` siblings still in `UNCLAIMED`/`TO_WAREHOUSE` |
| `POST /api/deliveries/orders/:orderId/reached-customer` (`reachedCustomer`) | Assigned/claiming `Delivery Agent` | Order matched by `assignedAgent` or `claimedBy`; idempotent if already `AT_CUSTOMER`, `OTP_REQUESTED`, or `DELIVERED` | `deliveryStage: "AT_CUSTOMER"`, `status: "out-for-delivery"`, snaps `agentLocation` to customer coords |
| `POST /api/deliveries/orders/:orderId/generate-otp` (`generateDeliveryOtp`) | `Customer`, `Business Owner`, or assigned `Delivery Agent` | Non-terminal `status`; if caller is assigned agent, `deliveryStage` must be `"AT_CUSTOMER"` or `"OTP_REQUESTED"`; 30s cooldown respected | `deliveryStage: "OTP_REQUESTED"`, `deliveryOtp` populated with bcrypt-hashed 6-digit OTP |
| `POST /api/deliveries/orders/:orderId/verify-customer` (`verifyCustomerOtp`) | Assigned `Delivery Agent` | `status` in `["assigned", "shipped", "out-for-delivery"]`; valid unexpired OTP with `< 5` attempts | `customerVerified: true`, `verifiedAt`, `status: "delivered"`, `deliveryStage: "DELIVERED"`, `deliveredAt`, `deliveryOtp.codeHash: null`; recalculates remaining batch `sequenceOrder` |
| `PATCH /api/deliveries/:id/status` (`updateDeliveryStatus`) | Assigned `Delivery Agent` | Allowed targets: `pending`, `assigned`, `shipped`, `out-for-delivery`, `completed`, `delivered`, `cancelled`. If targeting `completed` or `delivered` and `!customerVerified`, requires valid `otp` in body | Updates `status` (plus `deliveredAt` and optional `completionPhoto` for `completed`/`delivered`); resets `User.agentStatus: "available"` if 0 non-terminal orders remain |
| `DELETE /api/auth/account` (`cancelOpenOrders`) | Account owner (`Customer` or `Business Owner`) | Authenticated password + `"DELETE MY ACCOUNT"` confirmation; order in `OPEN_STATUSES` | `status: "cancelled"`, `assignedAgent: null`, `cancelledAt`, `cancellationReason` |

Note: `failed` and `returned` are defined in `Order.status` and excluded from active/analytics queries, though `updateDeliveryStatus` (`deliveryController.js`) only accepts `["pending", "assigned", "shipped", "out-for-delivery", "completed", "delivered", "cancelled"]`. No endpoint currently sets `processing`, `failed`, or `returned` (Planned if return/failure workflows are added later).

---

## 2. Customer Order Cancellation (`orderController.js` `deleteOrder`)

Endpoint: `DELETE /api/orders/:id` (requires `authenticateToken`).

1. **Identity and ID validation**: Requires authenticated `req.user` (`401` if missing) and valid MongoDB ObjectId (`404` if invalid).
2. **Reason normalization**: Reads `req.body?.reason`, trims whitespace, caps at `200` characters, and defaults to `"Cancelled by customer"`.
3. **Atomic cancellation filter**: Executes a single `Order.findOneAndUpdate` with `{ returnDocument: "after" }`:
   - `_id: orderIdParam`
   - `customerId: userId` (enforces ownership)
   - `status: "pending"`
   - `deliveryStage: "UNCLAIMED"`
   - `assignedAgent: null`
   - `claimedBy: null`
   - Update: `$set: { status: "cancelled", cancelledAt: new Date(), cancellationReason }`.
4. **Single-pass stock restoration**: If the atomic update returns the cancelled order (`200`), each line item with `it.product` and `it.quantity` restores inventory once via `Product.findByIdAndUpdate(it.product, { $inc: { stock: it.quantity } })`. Sends `"cancelled"` order notifications (failure to create notifications is logged and does not fail the response).
5. **Conflict / not-found differentiation (`404` vs. `409`)**: If the atomic update returns `null`, queries `Order.findOne({ _id: orderIdParam, customerId: userId })`:
   - Not found (either nonexistent or owned by another customer): `404` (`"Order not found"`).
   - `existingOrder.status === "cancelled"`: `409` (`"This order is already cancelled."`).
   - Any other status or claimed/assigned state: `409` (`"This order can no longer be cancelled because it has already been processed."`).

---

## 3. Delivery Claiming, Proximity, Batching, and Driver Earnings (`deliveryController.js`, `utils/geo.js`)

### 3.1 Capacity and Radius Constants

- `BATCH_CAP = 10` maximum concurrent active deliveries per Delivery Agent.
- `PROXIMITY_RADIUS_KM = 5` maximum Haversine distance in `acceptOrder` for batchable prompting.

### 3.2 Single Order Claim (`POST /api/deliveries/orders/:orderId/claim`)

- Restricted to `Delivery Agent` (`403`).
- Requires valid numeric `latitude` and `longitude` in request body (`400` if missing or `NaN`).
- Strips optional `deliv_` prefix and looks up order by ObjectId or `orderId` string (`404` if missing).
- Rejects terminal statuses (`400`) and orders assigned to another agent (`409`).
- Enforces `activeAssignedOrders.length < BATCH_CAP` (`10`) where active orders are `{ assignedAgent: userId, status: { $in: ["assigned", "shipped", "out-for-delivery"] }, _id: { $ne: order._id } }` (`403` if reached).
- Performs atomic `Order.findOneAndUpdate` requiring `$or: [{ assignedAgent: null }, { assignedAgent: userId }]` and `status: { $nin: terminalStatuses }` (`409` on race loss).
- Sets `status: "assigned"`, `deliveryStage: "TO_WAREHOUSE"`, `claimedBy`, `claimedAt`, `agentLocation`, creates a `LocationUpdate` (`source: "agent-claim-gps"`), updates `User.agentStatus: "on-delivery"`, and emits `"claimed"` notifications.

### 3.3 Accept Order (`POST /api/deliveries/orders/:orderId/accept`)

- Restricted to `Delivery Agent` (`403`).
- Counts active non-terminal orders for the agent excluding the target order; rejects `403` if `>= 10`.
- **If `activeOrders.length > 0`**:
  - Requires `order.deliveryAddress.latitude` and `longitude` (`403` if missing).
  - Computes Haversine distance (`getDistanceFromLatLonInKm`) from the target order's `deliveryAddress` to the latest `LocationUpdate` across the agent's active orders, or (if still not nearby) to each active order's `deliveryAddress`.
  - If any distance is `<= PROXIMITY_RADIUS_KM` (`5` km): returns **HTTP `202`** `{ success: true, batchable: true, message: ... }`.
  - Otherwise: returns **HTTP `403`** (`"Order is outside the nearby route proximity. Complete current delivery first."`).
- **If `activeOrders.length === 0`**: atomically claims and marks `status: "shipped"`, `shippedAt: new Date()`, sets `User.agentStatus: "on-delivery"`, and emits `"shipped"` notifications. (`deliveryStage` is not modified by `acceptOrder`.)

### 3.4 Nearby Eligible Orders (`GET /api/deliveries/orders/:orderId/nearby`)

- Restricted to `Delivery Agent` (`403`).
- Finds candidate orders with `_id: { $ne: refOrder._id }`, `assignedAgent: null`, `claimedBy: null`, `status: { $nin: terminalStatuses }`. Skips candidates lacking valid numeric `deliveryAddress` coordinates.
- **`isSameWarehouse` detection**: `true` if Haversine distance between `refOrder.pickupAddress` and candidate `pickupAddress` is `<= 0.05` km (50 meters), OR if both have non-empty `pickupAddress.fullAddress` matching case-insensitively after trimming.
- **Distance calculation and cap**: Computes Haversine distance `dist` between `refOrder.deliveryAddress` and candidate `deliveryAddress` (falling back to pickup-to-pickup distance if reference drop-off coordinates are missing, or `0` if `Infinity`). Retains candidates with `dist <= 3.0` km, storing `distanceKm: Number(dist.toFixed(1))`.
- **Sorting**: `isSameWarehouse` (`true` first), then ascending `distanceKm`.
- **Exact response buckets** (evaluated against `distanceKm`):
  - `within1km`: `o.distanceKm <= 1.0`
  - `within2km`: `o.distanceKm > 1.0 && o.distanceKm <= 2.0`
  - `within3km`: `o.distanceKm > 2.0 && o.distanceKm <= 3.0`
  - Also returns `totalEligible` and `allCandidates`.

### 3.5 Bulk Claim (`POST /api/deliveries/bulk-claim` and `POST /api/deliveries/orders/:orderId/bulk-claim`)

- Restricted to `Delivery Agent` (`403`). Requires non-empty `orderIds` array and valid numeric `latitude` / `longitude` (`400`).
- Deduplicates `cleanIds` (stripping `deliv_` prefix) and pre-validates every matched order:
  - Rejects terminal statuses (`400`), orders assigned to another agent (`409`), `o.status !== "pending"` (`400`), and `o.deliveryStage !== "UNCLAIMED" || o.assignedAgent` (`409`).
- **Per-agent concurrency serialization**: Uses an in-process Promise chain (`bulkClaimLocks` `Map` keyed by `String(userId)`) so concurrent bulk-claim requests from the same agent execute sequentially.
- **Pre-claim cap check**: Inside the lock, counts active orders (`assigned`, `shipped`, `out-for-delivery`). Rejects `403` if `activeCount >= BATCH_CAP` (`10`) or `activeCount + orders.length > BATCH_CAP`.
- **Route sequencing (`computeRouteSequenceRoad`)**:
  - Origin is `orders[0].pickupAddress` coordinates (if valid) or the agent's start GPS (`agentStart`).
  - If `stops.length > 1`, calls OSRM driving table API (`https://router.project-osrm.org/table/v1/driving/{coords}?annotations=distance`, 4000 ms timeout) and greedily selects nearest unvisited road-distance stop from current stop.
  - On OSRM failure, timeout, or non-`Ok` payload, falls back to Haversine nearest-neighbor (`computeRouteSequence`). Stops without valid delivery coordinates are appended at the end.
- **Atomic claim loop and post-claim rollback cap guard**:
  - Assigns `batchId = "BD-" + Date.now().toString().slice(-6)`.
  - Claims each order individually via `Order.findOneAndUpdate` matching `{ _id: ord._id, assignedAgent: null, status: "pending", deliveryStage: "UNCLAIMED" }` with `{ returnDocument: "after" }`.
  - Immediately after each won order, recounts the agent's active orders (`assigned`, `shipped`, `out-for-delivery`). If `currentActiveCount > BATCH_CAP` (`10`), rolls back that order to `{ assignedAgent: null, claimedBy: null, claimedAt: null, batchId: null, sequenceOrder: null, status: "pending", deliveryStage: "UNCLAIMED" }`, sets `capExceeded = true`, and stops claiming further orders.
  - Creates `LocationUpdate` (`source: "agent-bulk-claim-gps"`) for each retained won order.
- **All-lost / cap-exceeded handling**: If `wonOrders.length === 0`, returns `403` when `capExceeded` is true or `409` otherwise, without setting `User.agentStatus` to `"on-delivery"`.
- **Contiguous `sequenceOrder` compaction**: If any won order has `sequenceOrder !== idx + 1` (due to mid-flight race loss on an earlier stop), updates `sequenceOrder` to contiguous `1..N`. Updates `User.agentStatus: "on-delivery"`. (Does not emit order notifications.)

### 3.6 Add Order to Batch (`POST /api/deliveries/orders/:orderId/add-to-batch`)

- Restricted to `Delivery Agent` (`403`).
- Validates order exists (`404`), is unassigned or already assigned to the caller (`403`), and caller has `< BATCH_CAP` (`10`) other active non-terminal orders (`403`).
- **No distance/proximity check** is enforced inside `addOrderToBatch` (it expects `acceptOrder` `202` was used first, though it can be called directly).
- Reuses `activeOrders[0].batchId` or generates a new MongoDB ObjectId string as `batchId`.
- Sets `assignedAgent: userId`, `status: "shipped"`, `shippedAt: new Date()`, `batchId`, propagates `batchId` across `activeOrders`, recomputes `sequenceOrder` via `computeRouteSequenceRoad` from latest `LocationUpdate` (or `activeOrders[0].deliveryAddress`), updates `User.agentStatus: "on-delivery"`, and emits `"shipped"` notifications.

### 3.7 Driver Earnings Formula (`GET /api/deliveries/earnings`)

- Restricted to `Delivery Agent` (`403`).
- Queries orders where `$or: [{ assignedAgent: agentId }, { claimedBy: agentId }]` and `status: { $in: ["completed", "delivered"] }`.
- **Per-order payout**:
  - `Number(d.totalPrice || 0) <= 5000` -> Rs `100` (`perOrderBase = 100`)
  - `Number(d.totalPrice || 0) > 5000` -> Rs `200` (`perOrderPremium = 200`, `premiumThreshold = 5000`)
- **Milestone bonus**:
  - `bonusStep = 1000`, `bonusPerStep = 100`
  - `bonusAmount = Math.floor(totalEarned / 1000) * 100`
  - `totalWithBonus = totalEarned + bonusAmount`

---

## 4. Delivery Handover Verification Code (`deliveryOtpService.js`)

1. **Code generation and hashing**: Generates a 6-digit code via `crypto.randomInt(100000, 1000000).toString()` and stores its `bcrypt.hash(otp, 10)` in `order.deliveryOtp.codeHash`.
2. **Expiry and attempt/cooldown limits**:
   - **Expiry**: `Number(process.env.DELIVERY_OTP_EXPIRY_MINUTES || 10)` minutes from creation (`order.deliveryOtp.expiresAt`).
   - **Max verification attempts**: `MAX_OTP_ATTEMPTS = 5`. Failing on the 5th attempt (or hitting `verifyDeliveryOtp` when `attempts >= 5`) sets `order.deliveryOtp.codeHash = null` to invalidate the OTP (returns `400` on wrong OTP, `429` if already `>= 5`).
   - **Resend cooldown**: `OTP_RESEND_COOLDOWN_SECONDS = 30` seconds from `order.deliveryOtp.createdAt` (`429` with remaining wait seconds).
3. **Request authorization and stage gate (`generateDeliveryOtp`)**:
   - Permitted callers: `Customer` (`customerId`), `Business Owner` (`ownerId`), or assigned `Delivery Agent` (`assignedAgent`); others receive `403`.
   - If the caller is the assigned `Delivery Agent`, `order.deliveryStage` **must** be `"AT_CUSTOMER"` or `"OTP_REQUESTED"` (`400` otherwise).
   - Rejects orders in terminal statuses (`400`).
   - Sets `order.deliveryStage = "OTP_REQUESTED"`, resets `attempts = 0`, and sends email to resolved customer email via Brevo SMTP (`smtp-relay.brevo.com:2525`), falling back to Gmail App Password (`GMAIL_USER`/`GMAIL_APP_PASSWORD`) or `EMAIL_USER`/`EMAIL_PASS`. Throws `502` if a configured transporter fails to send; skips email with a console warning if no SMTP credentials exist.
   - **Non-production `devOtp` behavior**: When `process.env.NODE_ENV !== "production"`, `generateDeliveryOtp` includes `{ devOtp: otp }` in its JSON response payload. In production (`NODE_ENV === "production"`), `devOtp` is omitted.
4. **Verification (`verifyDeliveryOtp`)**:
   - Caller must pass `isDeliveryAgent` (`403`) and match `order.assignedAgent` (`403`).
   - `order.status` must be in `["assigned", "shipped", "out-for-delivery"]` (`400`).
   - On valid match: sets `customerVerified: true`, `verifiedAt: now`, `status: "delivered"`, `deliveryStage: "DELIVERED"`, `deliveredAt: now`, clears `deliveryOtp.codeHash = null`, snaps `agentLocation` to `deliveryAddress` coordinates if valid, and recalculates `sequenceOrder` for remaining non-terminal/non-`DELIVERED` stops in the same `batchId` starting from the delivered customer's coordinates.

---

## 5. Inventory and Stock Management Rules (`orderController.js`, `inventoryController.js`, `productController.js`, `analyticsController.js`)

### 5.1 Order Creation Stock Reservation (`POST /api/orders`)

- Only `Customer` role allowed (`403`). Requires non-empty `items` array (`400`), each with `quantity >= 1`.
- For each item, performs atomic conditional decrement:
  `Product.findOneAndUpdate({ _id: productId, stock: { $gte: quantity }, isActive: true }, { $inc: { stock: -quantity } }, { returnDocument: "after" })`.
- **Multi-item rollback**: If any item has invalid quantity, does not exist (`404`), is inactive, or has `stock < quantity` (`400`), loops through all already-decremented items in the order and increments `$inc: { stock: rolledItem.quantity }` before returning the error.
- `order.ownerId` is set from the first item's `updatedProduct.ownerId`.

### 5.2 Restock Endpoint (`POST /api/inventory/:productId/restock`)

- Restricted to `Business Owner` (router middleware `403`). Invalid `productId` ObjectId returns `404`.
- Validation:
  - `quantity`: must be a JavaScript `number` and `Number.isInteger(quantity)` within `1..100000` (`400` otherwise).
  - `note` (optional): if provided (`!== undefined && !== null`), must be a `string` with `note.trim().length <= 200` (`400` otherwise).
- Atomic update: `Product.findOneAndUpdate({ _id: productId, ownerId: req.user.id, isActive: true }, { $inc: { stock: quantity } }, { returnDocument: "after" })` (`404` if not found, inactive, or owned by another owner).
- Creates `InventoryHistory` with `type: "restock"`, `action: "Restocked ${quantity}"`, `quantity`, `previousStock: newStock - quantity`, `newStock`, `note: trimmedNote`, `details: trimmedNote || "Restocked ${quantity} unit(s)"`, `timestamp`.

### 5.3 Stock Adjustment Endpoint (`POST /api/inventory/:productId/adjust`)

- Restricted to `Business Owner` (`403`). Invalid `productId` ObjectId returns `404`.
- Validation:
  - `newStock`: must be a `number`, `Number.isInteger(newStock)`, `Number.isSafeInteger(newStock)`, and `newStock >= 0` (`400`).
  - `reason`: required `string` with `reason.trim().length` between `3` and `200` inclusive (`400`).
- Atomic update: `Product.findOneAndUpdate({ _id: productId, ownerId: req.user.id, isActive: true }, { $set: { stock: newStock } }, { returnDocument: "before" })` (`404` if missing/unowned/inactive).
- Computes `delta = newStock - prevProduct.stock`.
- **Low-stock crossing notification**: Emits `product-stock-low` to the Business Owner ONLY when `typeof prevProduct.minStock === "number" && previousStock >= prevProduct.minStock && newStock < prevProduct.minStock`. Subsequent drops when stock was already below `minStock` do not emit duplicate notifications.
- Creates `InventoryHistory` with `type: "adjustment"`, `action: "Adjusted stock to ${newStock}"`, `quantity: delta`, `previousStock`, `newStock`, `note: trimmedReason`, `details: trimmedReason`, `timestamp`.

### 5.4 Legacy Stock Endpoint (`PUT /api/inventory/:productId`)

- Restricted to `Business Owner` (`403`). Accepts `{ set }` (number `>= 0`) or `{ delta }` (number `> 0`).
- Creates `InventoryHistory` with default `type: "legacy"` (omitting `previousStock` and `newStock`).
- **Existing `wasLowStock` quirk**: In `inventoryController.js` (`updateStock`), `product.stock` is mutated in memory (lines 82/90) **before** `const wasLowStock = isLowStock(product);` is evaluated (line 97). After `await product.save()`, `if (!wasLowStock && isLowStock(product))` checks the same post-mutation `product.stock`, so low-stock notifications never fire from `PUT /api/inventory/:productId`. (Newer `POST /api/inventory/:productId/adjust` fixes this via `{ returnDocument: "before" }`.)

### 5.5 Low-Stock Threshold Boundary Notes (`<` Backend vs. `<=` Owner UI)

- **Backend strict `< minStock`**:
  - `inventoryController.js` (`isLowStock`, `getLowStock` `$lt: ["$stock", "$minStock"]`, and `adjustStock` crossing `newStock < prevProduct.minStock`).
  - `productController.js` (`isLowStock`: `product.stock < product.minStock`).
  - `analyticsController.js` (`lowStockCount`: `$stock > 0 && $stock < $minStock`; `noStockCount`: `$stock <= 0`; `healthyCount`: `$stock >= $minStock`).
- **Owner Frontend inclusive `<= minStock`**:
  - `frontend/app/owner/page.tsx` (`lowStockItems`): `p.stock <= p.minStock`.
  - `frontend/app/owner/inventory/page.tsx` (`lowStockCount` KPI and `"Low Stock"` table badge): `item.stock > 0 && item.stock <= item.minStock`.
- **Operational effect**: When a product has `stock === minStock` (and `stock > 0`), backend analytics and notification rules classify it as healthy/above threshold, while the Owner Dashboard and Inventory pages display it under low-stock warnings.

---

## 6. Account Deletion Rules (`authController.js` `deleteAccount`)

Endpoint: `DELETE /api/auth/account` (requires `authenticateToken` and `accountSensitiveLimiter`).

1. **Confirmation gates**:
   - Requires non-empty `currentPassword` (`400`) verified with `bcrypt.compare` against `freshUser.password` (`400` if mismatch).
   - Requires `confirmText === "DELETE MY ACCOUNT"` (`DELETION_CONFIRMATION`, `400` if mismatch).
   - Rejects already-deleted accounts (`freshUser.isActive === false`) with `401`.
2. **Business Owner deletion**:
   - Soft-deletes all owner products: `Product.updateMany({ ownerId: freshUser._id }, { $set: { isActive: false, deletedAt: now } })`.
   - Calls `cancelOpenOrders({ ownerId: freshUser._id }, "Business owner account deleted.")`.
3. **Customer deletion**:
   - Calls `cancelOpenOrders({ customerId: freshUser._id }, "Customer account deleted.")`.
4. **F1 `cancelOpenOrders` atomicity and stock rule**:
   - Finds candidate orders matching `filter` with `status` in `OPEN_STATUSES` (`["pending", "processing", "assigned", "shipped", "out-for-delivery"]`).
   - For each candidate, executes `Order.findOneAndUpdate({ _id: ord._id, ...filter, status: { $in: OPEN_STATUSES } }, { $set: { status: "cancelled", cancellationReason: reason, cancelledAt: now, assignedAgent: null } }, { returnDocument: "before" })`.
   - Inspects `prevOrder.status`:
     - If in `STOCK_RESTORABLE_STATUSES` (`"pending"`, `"processing"`, `"assigned"`): restores stock once per order item (`$inc: { stock: item.quantity }`).
     - If `"shipped"` or `"out-for-delivery"`: order is marked `"cancelled"` and `assignedAgent` is cleared to `null`, **without** restoring product stock.
     - Orders already terminal (`delivered`, `completed`, `cancelled`, `failed`, `returned`) are ignored.
5. **Delivery Agent deletion**:
   - Unassigns open orders without altering order status: `Order.updateMany({ assignedAgent: freshUser._id, status: { $nin: ["completed", "delivered", "cancelled"] } }, { $set: { assignedAgent: null } })`.
6. **Soft delete and asset retention (`softDeleteUser`)**:
   - Updates `User` with `{ isActive: false, deletedAt, email: "deleted-" + user._id.toString() + "@logitrack.local" }`, freeing the original email and blocking future authentication.
   - Historical `Order` records and KYC `documents` paths remain stored in MongoDB; **no Cloudinary file purge** is performed upon account deletion (disclosed on `/privacy`).

---

## 7. Registration, Password, and KYC Verification Rules

### 7.1 Email OTP and Registration Rules (`authController.js`, `registrationOtpService.js`)

- **Gmail requirement**: `isGmailAddress` enforces `/^[^\s@]+@gmail\.com$/i`.
- **OTP lifecycle (`RegistrationOtp`)**:
  - 6-digit OTP (`crypto.randomInt(100000, 1000000)`), stored as `bcrypt.hash(otp, 10)`.
  - Expiry: `REGISTRATION_OTP_EXPIRY_MINUTES` (default `5` min); MongoDB TTL index `{ expiresAt: 1 }` with `expireAfterSeconds: 0` auto-deletes expired records.
  - Resend cooldown: `REGISTRATION_OTP_RESEND_COOLDOWN_SECONDS` (default `60`s); max resends `REGISTRATION_OTP_MAX_RESENDS` (default `5`) within `REGISTRATION_OTP_RESEND_WINDOW_MINUTES` (default `15` min).
  - Max verification attempts: `REGISTRATION_OTP_MAX_ATTEMPTS` (default `5`, returns `429`).
  - Verification issues a JWT `registrationToken` (`REGISTRATION_TOKEN_TTL`, default `15m`) signed with `REGISTRATION_TOKEN_SECRET || JWT_SECRET`, whose bcrypt hash is stored in `registrationTokenHash` and cleared (`usedAt` set) upon completing registration (single-use).
- **Prior account handling on `requestRegistrationOtp`**:
  - `role === "Admin"`: bypasses duplicate/pending restrictions to allow Admin OTP login.
  - Non-Customer with `status === "pending"`: returns `403` (`"Your account is awaiting approval"`).
  - `status === "approved"` or `role === "Customer"` (with `isActive !== false`): returns `400` (`"An account with this email already exists"`).
  - Non-Customer with `status === "rejected"`: deletes the rejected `User` document so the applicant can re-register.
- **Password complexity** (`authController.js` and `frontend/lib/passwordValidation.ts`):
  - Minimum `8` characters, at least one uppercase letter (`[A-Z]`), one lowercase letter (`[a-z]`), one digit (`\d`), and one special character (`[!@#$%^&*]`).

### 7.2 Role-Specific KYC Requirements

- **Customer**:
  - Auto-approved immediately (`status: "approved"` in `completeRegistration` AND enforced by `User.js` `pre("save")` hook whenever `this.role === "Customer"`, plus auto-healed in `authController.login`).
  - No KYC documents or admin review required. Excluded from all Admin queues and stats (`KYC_MANAGED_ROLES = ["Business Owner", "Delivery Agent"]`).
- **Business Owner**:
  - Starts with `status: "pending"`.
  - Required uploaded documents: `gstCertificate` and `shopLicense` (JPEG, PNG, WebP, or PDF; max `5 MB` via `multer.js`; magic-byte validated via `validateUpload.js`; stored on Cloudinary).
  - Required pickup location: `warehouseAddress` with independent admin review (`warehouseAddress.status`: `pending` | `approved` | `rejected`).
  - **15-character GSTIN structural validation** (`backend/src/utils/gstin.js`, `frontend/lib/gstin.ts`):
    - Normalized by trimming, stripping whitespace, and uppercasing (`normalizeGstin`). Accepts `req.body.gstNumber` or `req.body.gstin`.
    - Regex: `/^(0[1-9]|[12][0-9]|3[0-8]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/`
      (state/UT code `01-38`, `97`, or `99`; 10-char PAN; entity code `1-9` or `A-Z`; literal `Z` at position 14; alphanumeric character at position 15).
    - **Blocking scope**: Enforced on both client registration form and server (`authController.register` and `registrationOtpService.completeRegistration`), returning `400` on invalid format.
  - **Informational GSTN Luhn mod-36 check digit (`verifyGstinCheckDigit`)**:
    - Computes the Luhn mod-36 check character over the first 14 characters (`GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"`, alternating multipliers `1` and `2`, summing `Math.floor(p/36) + (p%36)`).
    - `adminController.js` (`attachKycCheckMetadata`) attaches `gstFormatValid` and `checkDigitValid` **only** to Admin API responses (`/api/admin/*`).
    - **Never** exposed on `/api/auth/*` endpoints (`register`, `login`, `/me`) and **never blocks** Business Owner registration or Admin approval (displayed as informational guidance in `PendingUserCard.tsx`).
- **Delivery Agent**:
  - Starts with `status: "pending"`.
  - Required uploaded documents: `aadhaar` and `drivingLicense` (JPEG, PNG, WebP, or PDF; max `5 MB`; magic-byte validated; stored on Cloudinary).

### 7.3 Admin Approval and Rejection Gates (`adminController.js`)

- **`approveUser` (`PATCH /api/admin/approve/:id`) - F2 Gate**:
  - `Business Owner`: strictly requires `documents.gstCertificate.status === "approved"` AND `documents.shopLicense.status === "approved"`, AND `warehouseAddress.status === "approved"` (rejecting `rejected` or non-`approved` location with `400`). On success, sets `user.status = "approved"` and `warehouseAddress.isVerified = true`.
  - `Delivery Agent`: strictly requires `documents.aadhaar.status === "approved"` AND `documents.drivingLicense.status === "approved"` (`400` otherwise).
  - Sends approval email via Brevo SMTP (logs warning if email fails without rolling back approval).
- **`rejectUser` (`PATCH /api/admin/reject/:id`)**:
  - Requires every role-required document (`[gstCertificate, shopLicense]` for Business Owner; `[aadhaar, drivingLicense]` for Delivery Agent) to already have status `"approved"` or `"rejected"` (`400` `"Review all documents before rejecting the user"`). Note: backend `rejectUser` does not check `warehouseAddress.status`.
  - Requires non-empty `rejectionReason` (`400`).
  - Sets `user.status = "rejected"` and `user.applicationRejectionReason = rejectionReason`; sends rejection email (non-fatal on SMTP failure).
- **`updateDocumentStatus` (`PATCH /api/admin/:id/document`)**:
  - Validates `documentName` in `["aadhaar", "gstCertificate", "shopLicense", "drivingLicense"]`, ensures `documents[documentName].path` is non-empty (`400`), accepts `status` in `["approved", "rejected"]`, and requires `rejectionReason` when `"rejected"`.
- **`updateLocationStatus` (`PATCH /api/admin/:id/location`)**:
  - Accepts `status` in `["approved", "rejected"]`, requires `rejectionReason` when `"rejected"`, requires existing `warehouseAddress` (latitude or `fullAddress`), and updates `status`, `isVerified`, `rejectionReason`, and `verifiedAt`.

---

## 8. Notifications Matrix (`notificationService.js`, `notificationController.js`, `Notification.js`)

- **Retention and query limits**:
  - `NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 })` auto-deletes records via MongoDB TTL after **24 hours**.
  - `GET /api/notifications` additionally filters `createdAt >= Date.now() - 24h`, filters by `recipient`, `recipientRole`, and `NOTIFICATION_TYPES_BY_ROLE[role]`, sorts descending, and returns up to `5` notifications plus `unreadCount`.
  - For `Customer`, legacy `"order-created"` records are normalized to `"order-placed"` on read.

| Event / Type | Emitted By | Recipients Created | Business Owner Read Allowlist | Customer Read Allowlist | Delivery Agent Read Allowlist | Notes / Current Discrepancies |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `order-placed` | `orderController.createOrder` (`"created"`) | Customer, Business Owner | Yes | Yes | No | Agent allowlist expects `"order-created"`, not `"order-placed"` |
| `order-created` | None (legacy read mapping) | - | Yes | Yes (normalized to `order-placed`) | Yes | Legacy type retained in read allowlists |
| `order-assigned` | `deliveryController.assignOrder` (`"assigned"`) | Business Owner, Delivery Agent | Yes | No | Yes | `createOrderEventNotifications` explicitly sets `customerId: null` |
| `order-accepted` | None (template exists in `notificationService.js`) | - | No | No | No | Defined in `templates`, no controller caller |
| `order-shipped` | `deliveryController.acceptOrder`, `addOrderToBatch`, `updateDeliveryStatus("shipped")` | Customer, Business Owner | Yes | Yes | Yes | `includeAgent` is `false` in `createOrderEventNotifications` |
| `order-claimed` | `deliveryController.claimOrder` (`"claimed"`) | Customer, Business Owner, Delivery Agent | No | No | No | Written to DB, but omitted from all `NOTIFICATION_TYPES_BY_ROLE` read sets (`bulkClaimOrders` does not emit) |
| `pickup-reached` / `customer-reached` | `deliveryController.reachedWarehouse`, `reachedCustomer` | None | - | - | - | Passed to `createOrderEventNotifications`, but missing from `templates` so returns `[]` |
| `customer-verified` | `deliveryController.verifyCustomerOtp` (`"verified"`) | Customer, Business Owner, Delivery Agent | No | No | No | Written to DB, but omitted from all `NOTIFICATION_TYPES_BY_ROLE` read sets |
| `order-delivered` | `deliveryController.updateDeliveryStatus("delivered")` | Customer, Business Owner | Yes | Yes | Yes | `verifyCustomerOtp` does not emit `"order-delivered"` directly |
| `order-completed` | `deliveryController.updateDeliveryStatus("completed")` | Customer, Business Owner | Yes | Yes | Yes | `includeAgent` is `false` |
| `order-cancelled` | `orderController.deleteOrder`, `deliveryController.updateDeliveryStatus("cancelled")` | Customer, Business Owner, Delivery Agent (if assigned) | Yes | Yes | Yes | `cancelOpenOrders` during account deletion does not emit notifications |
| `product-added` | `productController.createProduct` | Business Owner | Yes | No | No | Created via `createRoleNotification` |
| `product-updated` | `productController.updateProduct` | Business Owner | Yes | No | No | Created via `createRoleNotification` |
| `product-stock-low` | `productController.createProduct`/`updateProduct`, `inventoryController.adjustStock` (and `updateStock` subject to quirk) | Business Owner | Yes | No | No | Emitted on `< minStock` threshold crossing |
| `delivery-agent-added` | `deliveryAgentController.createDeliveryAgent` | Business Owner | Yes | No | No | Created via `createRoleNotification` |
| `otp-resent` | None | - | Yes | Yes | Yes | Present in all three read allowlists; no emitter implemented |

---

## 9. Rate Limits (`backend/src/middleware/rateLimiter.js`)

All 11 limiters use `express-rate-limit` (default in-memory store), `standardHeaders: true`, `legacyHeaders: false`, and a uniform `429` JSON response `{ success: false, message: "Too many requests. Please try again in a few minutes." }`.

| Limiter | Applied Route(s) | Window Default (Env Override) | Max Default (Env Override) | Key Generator | Extra Options |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `globalLimiter` | Global middleware (`app.js`) | `15m` (`RATE_LIMIT_GLOBAL_WINDOW_MS`) | `1000` (`RATE_LIMIT_GLOBAL_MAX`) | Verified JWT `user:${userId}`, fallback `ipKeyGenerator(req.ip)` | Skips `GET /health` |
| `loginIpLimiter` | `POST /api/auth/login` | `15m` (`RATE_LIMIT_LOGIN_WINDOW_MS`) | `30` (`RATE_LIMIT_LOGIN_IP_MAX`) | `ipKeyGenerator(req.ip)` | `skipSuccessfulRequests: true` |
| `loginAccountLimiter` | `POST /api/auth/login` | `15m` (`RATE_LIMIT_LOGIN_WINDOW_MS`) | `10` (`RATE_LIMIT_LOGIN_ACCOUNT_MAX`) | `login:${clientIp}:${email}` (or `clientIp`) | `skipSuccessfulRequests: true` |
| `requestOtpIpLimiter` | `POST /api/auth/register/request-otp` | `15m` (`RATE_LIMIT_REQUEST_OTP_WINDOW_MS`) | `10` (`RATE_LIMIT_REQUEST_OTP_IP_MAX`) | `ipKeyGenerator(req.ip)` | - |
| `requestOtpEmailLimiter` | `POST /api/auth/register/request-otp` | `15m` (`RATE_LIMIT_REQUEST_OTP_WINDOW_MS`) | `5` (`RATE_LIMIT_REQUEST_OTP_EMAIL_MAX`) | `otp_req:${email}` (or IP fallback) | - |
| `verifyOtpIpLimiter` | `POST /api/auth/register/verify-otp` | `15m` (`RATE_LIMIT_VERIFY_OTP_WINDOW_MS`) | `20` (`RATE_LIMIT_VERIFY_OTP_IP_MAX`) | `ipKeyGenerator(req.ip)` | - |
| `verifyOtpEmailLimiter` | `POST /api/auth/register/verify-otp` | `15m` (`RATE_LIMIT_VERIFY_OTP_WINDOW_MS`) | `10` (`RATE_LIMIT_VERIFY_OTP_EMAIL_MAX`) | `otp_verify:${email}` (or IP fallback) | - |
| `registerUploadLimiter` | `POST /api/auth/register` | `60m` (`RATE_LIMIT_REGISTER_UPLOADS_WINDOW_MS`) | `5` (`RATE_LIMIT_REGISTER_UPLOADS_MAX`) | `ipKeyGenerator(req.ip)` | Runs before Multer |
| `accountSensitiveLimiter` | `PUT /api/auth/me/password`, `DELETE /api/auth/account` | `15m` (`RATE_LIMIT_ACCOUNT_SENSITIVE_WINDOW_MS`) | `10` (`RATE_LIMIT_ACCOUNT_SENSITIVE_MAX`) | `acct:${getVerifiedUserId(req)}` | Runs after `authenticateToken` |
| `deliveryOtpGenerateLimiter` | `POST /api/deliveries/orders/:orderId/generate-otp` | `15m` (`RATE_LIMIT_DELIVERY_OTP_GEN_WINDOW_MS`) | `6` (`RATE_LIMIT_DELIVERY_OTP_GEN_MAX`) | `del_gen:${getVerifiedUserId(req)}:${req.params.orderId \|\| "unknown"}` | Per-order isolation |
| `deliveryOtpVerifyLimiter` | `POST /api/deliveries/orders/:orderId/verify-customer` | `15m` (`RATE_LIMIT_DELIVERY_OTP_VERIFY_WINDOW_MS`) | `10` (`RATE_LIMIT_DELIVERY_OTP_VERIFY_MAX`) | `del_verify:${getVerifiedUserId(req)}:${req.params.orderId \|\| "unknown"}` | Per-order isolation |

---

## 10. Admin Login Flow (`authController.js`, `authenticateAdmin.js`, `User.js`)

1. **No password login or self-registration**:
   - `authController.login` rejects `user.role === "Admin" || role === "Admin"` with `400` (`"Invalid Credentials"`).
   - `registrationOtpService.js` restricts `ALLOWED_ROLES` to `["Business Owner", "Delivery Agent", "Customer"]`.
   - `User` schema conditionally waives `required` on `fullName` and `password` when `this.role === "Admin"`. Admin accounts (`role: "Admin"`, `status: "approved"`, `isActive: true`, Gmail email) must be provisioned directly in MongoDB.
2. **Gmail-only OTP authentication**:
   - Admin visits `/register`, enters their Gmail address, and requests an OTP via `POST /api/auth/register/request-otp`.
   - `requestRegistrationOtp` detects `existingUser.role === "Admin"` and bypasses the existing-account error to send a 6-digit OTP via Brevo SMTP (`RegistrationOtp`).
   - Admin submits the 6-digit OTP to `POST /api/auth/register/verify-otp`.
   - `verifyRegistrationOtp` verifies the OTP hash against `RegistrationOtp`, verifies `user.status === "approved"` (`403` `"Admin account is not approved or inactive"` otherwise), marks the OTP `usedAt`, and signs an Admin JWT with `expiresIn: process.env.ADMIN_SESSION_TTL || "24h"`.
   - Returns `{ message: "Admin Login Successful", isAdmin: true, token, adminToken: token, role: "Admin", user }`.
3. **Portal authorization**:
   - Frontend `/register` stores `token`, `role: "Admin"`, `userRole: "Admin"` in `localStorage` and navigates to `/admin`.
   - `AdminLayout` verifies the session against `GET /api/admin/me`.
   - All `/api/admin/*` routes use `authenticateAdmin`, which validates JWT signature, DB user existence, `user.isActive !== false`, `user.role === "Admin"`, and `user.status === "approved"`.

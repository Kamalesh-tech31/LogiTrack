# LogiTrack System Architecture

Verified on 2026-12-07 against commit 85cbd62 (including uncommitted Batches 2-5 working-tree changes across backend controllers, models, services, and Next.js 15 frontend routes).

---

## 1. High-Level Stack Summary

- **Frontend (`frontend/`)**: Next.js `15.5.29` (App Router, React 19, Tailwind CSS v4, Radix UI, Recharts, Leaflet / `react-leaflet`, `react-hot-toast`). Holds JWT and role/user metadata in browser `localStorage` and invokes backend APIs via `frontend/lib/api.ts` (`NEXT_PUBLIC_API_URL`, default `http://localhost:8000`).
- **Backend (`backend/`)**: Node.js CommonJS with Express `5.3.0`, Mongoose `9.13.2`, JWT (`jsonwebtoken`), `bcryptjs`, `helmet`, `cors`, `express-rate-limit`, `multer` `2.5.0` (memory storage + magic-byte inspection), `cloudinary`, and `nodemailer` `10.6.3`. Server default port is `5000` (`PORT`).
- **Database (`backend/src/models/`)**: MongoDB / MongoDB Atlas storing 8 Mongoose models: `User`, `Product`, `Order`, `InventoryHistory`, `LocationUpdate`, `Notification` (24h TTL), `RegistrationOtp` (expiry TTL), and `DeliveryAgent`.
- **External Integrations**:
  - **Cloudinary**: KYC document uploads (`aadhaar`, `drivingLicense`, `gstCertificate`, `shopLicense`) and product images (`logitrack/products`).
  - **Brevo SMTP Relay (`smtp-relay.brevo.com:2525`)** for registration/admin OTPs and KYC approvals/rejections, plus Gmail / generic SMTP fallback for delivery handover OTPs in `deliveryOtpService.js`.
  - **Geoapify Geocoding API** (backend primary) with **OpenStreetMap Nominatim** fallback (backend + browser `UniversalLocationPicker`).
  - **OpenStreetMap Tiles** and **OSRM (`router.project-osrm.org`)** for road-matrix sequencing (`table/v1/driving`, backend) and route polylines (`route/v1/driving`, frontend maps).

---

## 2. System Context Diagram

```mermaid
flowchart LR
    subgraph Client ["Browser Client (Next.js 15 App Router)"]
        FE_Cust["Customer Portal (/customer)"]
        FE_Owner["Business Owner Portal (/owner)"]
        FE_Driver["Delivery Agent Portal (/delivery)"]
        FE_Admin["Admin Portal (/admin)"]
        BrowserStore["Browser localStorage (JWT, Cart, Role)"]
    end

    subgraph Backend ["Express 5 Backend (CORS, Helmet, RateLimiter, JWT, Multer)"]
        API["Express REST API (/api/*)"]
    end

    subgraph DataAndExternal ["Data Stores & External Services"]
        DB[("MongoDB Atlas / MongoDB (Mongoose 9)")]
        Cloud["Cloudinary (KYC Docs & Product Images)"]
        SMTP["Brevo SMTP Relay (plus Delivery OTP Gmail Fallback)"]
        Geoapify["Geoapify Geocoding API"]
        OSM["OpenStreetMap (Nominatim & Map Tiles)"]
        OSRM["OSRM Driving API (table & route)"]
    end

    FE_Cust --> BrowserStore
    FE_Owner --> BrowserStore
    FE_Driver --> BrowserStore
    FE_Admin --> BrowserStore

    FE_Cust <-->|"HTTPS JSON + Bearer JWT"| API
    FE_Owner <-->|"HTTPS JSON + Multipart"| API
    FE_Driver <-->|"HTTPS Telemetry + OTP"| API
    FE_Admin <-->|"HTTPS Admin JWT (/api/admin)"| API

    FE_Cust -->|"Map Tiles"| OSM
    FE_Cust -->|"Route Polylines"| OSRM
    FE_Driver -->|"Map Tiles"| OSM
    FE_Driver -->|"Route Polylines"| OSRM
    FE_Owner -->|"Address Autocomplete & Map"| OSM

    API <-->|"CRUD & Atomic Updates"| DB
    API -->|"UUID Asset Upload"| Cloud
    API -->|"OTP & KYC Emails"| SMTP
    API -->|"Primary Geocoding"| Geoapify
    API -->|"Geocoding Fallback"| OSM
    API -->|"Road Distance Matrix"| OSRM
```

---

## 3. Order Lifecycle State Diagram (`Order.status` and `Order.deliveryStage`)

```mermaid
stateDiagram-v2
    state "pending / UNCLAIMED" as PendingUnclaimed
    state "assigned / TO_WAREHOUSE" as AssignedToWarehouse
    state "assigned (Owner Assigned)" as OwnerAssigned
    state "shipped / TO_CUSTOMER" as ShippedToCustomer
    state "out-for-delivery / AT_CUSTOMER" as AtCustomer
    state "out-for-delivery / OTP_REQUESTED" as OtpRequested
    state "delivered / DELIVERED" as Delivered
    state "completed / DELIVERED" as Completed
    state "cancelled" as Cancelled

    [*] --> PendingUnclaimed : POST /api/orders (Atomic stock deduction)

    PendingUnclaimed --> Cancelled : DELETE /api/orders/:id (Restores stock once)
    PendingUnclaimed --> AssignedToWarehouse : claimOrder or bulkClaimOrders
    PendingUnclaimed --> OwnerAssigned : assignOrder (Business Owner)
    PendingUnclaimed --> ShippedToCustomer : acceptOrder (0 active) or addOrderToBatch

    OwnerAssigned --> ShippedToCustomer : reachedWarehouse
    AssignedToWarehouse --> ShippedToCustomer : reachedWarehouse (Advances batch siblings)
    ShippedToCustomer --> AtCustomer : reachedCustomer
    AtCustomer --> OtpRequested : generateDeliveryOtp
    OtpRequested --> Delivered : verifyCustomerOtp or PATCH status with OTP
    Delivered --> Completed : PATCH /api/deliveries/:id/status (completed)

    AssignedToWarehouse --> Cancelled : DELETE /api/auth/account (Restores stock)
    OwnerAssigned --> Cancelled : DELETE /api/auth/account (Restores stock)
    ShippedToCustomer --> Cancelled : DELETE /api/auth/account (No stock restore)
    AtCustomer --> Cancelled : DELETE /api/auth/account (No stock restore)
    OtpRequested --> Cancelled : DELETE /api/auth/account (No stock restore)

    Cancelled --> [*]
    Delivered --> [*]
    Completed --> [*]
```

Note: `Order.status` also defines `processing`, `failed`, and `returned`, and `Order.deliveryStage` defines `AT_WAREHOUSE`; those states have schema/query support (`cancelOpenOrders`, analytics exclusions, `deliveryTrackingController`) while automated return/failure state transitions remain **Planned**.

---

## 4. End-to-End Delivery Sequence Diagram

```mermaid
sequenceDiagram
    participant C as "Customer"
    participant D as "Delivery Agent"
    participant API as "Express 5 API"
    participant DB as "MongoDB"
    participant OSRM as "OSRM Router"
    participant Mail as "Brevo / Gmail SMTP"

    C->>API: POST /api/orders (items, deliveryAddress)
    API->>DB: Atomic stock decrement ($gte) + create Order (pending, UNCLAIMED)
    API-->>C: 201 Created (orderId)

    alt Single Claim
        D->>API: POST /api/deliveries/orders/:orderId/claim (latitude, longitude)
        API->>DB: Check BATCH_CAP 10 + atomic claim (assigned, TO_WAREHOUSE)
    else Bulk Claim
        D->>API: POST /api/deliveries/bulk-claim (orderIds, latitude, longitude)
        API->>OSRM: Table road distance matrix (4s timeout, Haversine fallback)
        OSRM-->>API: Road distance matrix
        API->>DB: Per-agent lock + atomic claim + cap guard + contiguous sequenceOrder
    end
    API-->>D: 200 OK (assigned / TO_WAREHOUSE)

    D->>API: POST /api/deliveries/orders/:orderId/reached-warehouse
    API->>DB: Set shipped / TO_CUSTOMER (and batch siblings) + snap agentLocation
    API-->>D: 200 OK

    D->>API: POST /api/deliveries/orders/:orderId/telemetry (GPS coords)
    API->>DB: Update Order.agentLocation + create LocationUpdate
    API-->>D: 200 OK

    D->>API: POST /api/deliveries/orders/:orderId/reached-customer
    API->>DB: Set out-for-delivery / AT_CUSTOMER + snap agentLocation
    API-->>D: 200 OK

    D->>API: POST /api/deliveries/orders/:orderId/generate-otp
    API->>DB: Check AT_CUSTOMER or OTP_REQUESTED + save bcrypt OTP (OTP_REQUESTED)
    API->>Mail: Send 6-digit handover OTP to customer email
    API-->>D: 200 OK (expiresAt, 30s cooldown, devOtp if non-prod)
    Mail-->>C: Customer receives 6-digit handover OTP

    C-->>D: Customer shares 6-digit OTP at handover
    D->>API: POST /api/deliveries/orders/:orderId/verify-customer (otp)
    API->>DB: Verify bcrypt OTP (max 5 attempts) -> delivered / DELIVERED + re-sequence batch
    API-->>D: 200 OK (customerVerified true)

    opt Finalize Status or Completion Photo
        D->>API: PATCH /api/deliveries/:id/status (delivered or completed)
        API->>DB: Update status + reset agentStatus to available if 0 active orders remain
        API-->>D: 200 OK
    end
```

---

## 5. Admin Email-Code Login Sequence Diagram

```mermaid
sequenceDiagram
    participant A as "Admin Browser (/register -> /admin)"
    participant API as "Express Auth & Admin API"
    participant DB as "MongoDB (User & RegistrationOtp)"
    participant SMTP as "Brevo SMTP Relay"

    Note over DB: Precondition: User with role Admin and status approved exists in DB

    A->>API: POST /api/auth/register/request-otp (Gmail address)
    API->>DB: Lookup active User -> role === Admin bypasses duplicate registration check
    API->>DB: Upsert RegistrationOtp (bcrypt 6-digit OTP, 5m TTL, 60s cooldown)
    API->>SMTP: Send 6-digit verification code email
    API-->>A: 200 OK (resendAfterSeconds 60, expiresAt)
    SMTP-->>A: Admin receives 6-digit OTP in Gmail

    A->>API: POST /api/auth/register/verify-otp (email, otp)
    API->>DB: Verify OTP hash in RegistrationOtp (max 5 attempts)
    API->>DB: Find active User (role Admin) and verify status === approved
    API->>DB: Mark RegistrationOtp usedAt and clear registrationTokenHash
    API-->>A: 200 OK (isAdmin true, token, adminToken, role Admin, user)

    A->>A: Store token, role Admin, userRole Admin in localStorage and route to /admin
    A->>API: GET /api/admin/me (Authorization Bearer token)
    API->>DB: authenticateAdmin checks JWT signature, isActive, role Admin, status approved
    API-->>A: 200 OK (Admin profile)
```

---

## 6. Backend API Surface Overview (`backend/src/app.js`)

| Mount Prefix | Auth / Role Middleware | Key Capabilities |
| :--- | :--- | :--- |
| `/health`, `/` | Public (`globalLimiter` skips `/health`) | Liveness probe and uptime metadata |
| `/api/auth` | Public OTP/login/register (rate-limited); `authenticateToken` for `/me`, `/me/password`, `/account` | Gmail OTP verification, registration + Multer/Cloudinary KYC upload, login, profile/password update, soft account deletion (`F1`) |
| `/api/customer/products` | Public | Active in-stock catalog listing and active product detail lookup |
| `/api/customer/orders` | `authenticateToken` | Customer-scoped order summary and detail lookup |
| `/api/delivery` | `authenticateToken` + relationship check | Customer/Owner/Agent two-stage delivery tracking (`getDeliveryByOrderId`) |
| `/api/customer/analytics` | `authenticateToken` | 6-month customer order and spend summary |
| `/api/products` | `authenticateToken` + `isBusinessOwner` | SKU generation, Cloudinary product image upload, CRUD + soft-delete |
| `/api/orders` | `authenticateToken` (plus role checks inside handlers) | Customer order creation (`$gte` stock reservation), scoped listing, atomic cancellation (`deleteOrder`) |
| `/api/inventory` | `authenticateToken` + `isBusinessOwner` | Inventory list, low-stock query, history, atomic `restock`, `adjust`, and legacy `PUT` |
| `/api/deliveries` | `authenticateToken` (plus Agent/Owner checks) | Dashboard, earnings, history, single/bulk claims (`F3`), nearby search, stages, GPS telemetry, handover OTPs |
| `/api/delivery-agents` | `authenticateToken` + `isBusinessOwner` | Driver directory (`User`) and legacy `DeliveryAgent` creation |
| `/api/analytics` | `authenticateToken` + `isBusinessOwner` | Revenue, 30-day growth, delivered counts, and stock health buckets |
| `/api/notifications` | `authenticateToken` | Last-24h role-allowlisted notification feed (max 5) and read-state updates |
| `/api/admin` | `authenticateAdmin` (`role === "Admin"`, `status === "approved"`) | `/me`, KYC queues (`/pending`, `/approved`, `/rejected`), document/location decisions, approve (`F2`), reject, stats |

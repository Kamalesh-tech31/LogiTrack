# LogiTrack Frontend

Verified on 2026-12-07 against commit 85cbd62 (reflects committed history plus uncommitted Batches 2-6 pre-deployment updates in the working tree).

Next.js `15.5.29` (App Router, React 19, TypeScript, Tailwind CSS v4) web interface for LogiTrack across Customer, Business Owner, Delivery Agent, and Admin workflows.

---

## Folder Structure by Role

```text
frontend/
├── app/
│   ├── layout.tsx                      # Root layout: Plus Jakarta Sans + Inter, ThemeProvider, Toaster, ChunkErrorRecovery, Vercel Analytics
│   ├── page.tsx                        # Landing page, role portal cards, student-project disclaimer, legal footer links
│   ├── login/page.tsx                  # Password sign-in + react-hot-toast errors + legal links
│   ├── register/page.tsx               # 3-step Gmail OTP + role signup (collects Owner GSTIN + KYC uploads) & Admin OTP login
│   ├── awaiting_approval/page.tsx      # KYC pending/rejected status screen polling /api/auth/me
│   ├── forgot-password/page.tsx        # UI placeholder only (no backend password-reset endpoint yet)
│   ├── privacy/page.tsx                # Privacy disclosures (KYC, Cloudinary, Brevo, Geoapify/OSM, localStorage, driver GPS; not legal advice)
│   ├── terms/page.tsx                  # Terms of Service page
│   ├── admin/                          # layout.tsx calls fetchAdminMe(); pages: /, /pending, /approved, /rejected (Owners & Drivers only)
│   ├── owner/                          # /, /products, /products/add, /products/[id]/edit, /inventory, /inventory/restock (redirect), /orders, /delivery, /delivery/add, /analytics
│   ├── customer/                       # /, /products, /cart, /cart/checkout, /orders, /tracking, /analytics, /profile
│   └── delivery/                       # /dashboard, /deliveries, /tracking, /history, /earnings
├── components/
│   ├── ui/                             # Kept primitives: button, card, dialog, dropdown-menu, input, label, separator, TruckLoader
│   ├── common/                         # Navbar, Sidebar, UniversalLocationPicker, LeafletMapPickerInner, AdminRoleRedirect, ChunkErrorRecovery, PasswordInput, account-deletion-dialog
│   ├── admin/                          # AdminSidebar, AdminNavbar, StatsCards, PendingUserCard (side-by-side GSTIN/map/docs), ApprovedUserCard, RejectedUserCard, AdminLocationMapInner
│   ├── owner/                          # Topbar, Sidebar, DashboardCard, DeliveryTable
│   ├── customer/                       # header, sidebar, cancel-order-modal, order-success-modal, order-completion-pill, home-address-prompt, TwoStageDeliveryMap*, CheckoutMapPreview*
│   ├── delivery/                       # DeliveryCard, BulkDeliveryCard, ClaimLocationModal, NearbyBulkModal, BulkTwoStageDeliveryMap*, MapLocationPicker*, StatsCard, StatusBadge, deliveryData
│   └── landing/                        # VehicleAnimation, FloatingAuthCards
└── lib/
    ├── api.ts                          # Central typed fetch client (apiRequest) and endpoint wrappers
    ├── cart.ts                         # User-scoped localStorage shopping cart with stock clamping
    ├── orderCode.ts                    # Shared formatOrderCode (# + last 6 chars of orderId, falling back to _id)
    ├── gstin.ts                        # Client GSTIN normalization and 15-char format validator
    ├── logout.ts                       # useLogout hook clearing auth & cart keys
    ├── mock-data.ts                    # Product TypeScript interface only
    ├── passwordValidation.ts           # PASSWORD_REQUIREMENTS & validator
    └── utils.ts                        # Tailwind class merge helper (cn)
```

---

## Configuration (`NEXT_PUBLIC_API_URL`)

Create `frontend/.env.local` from `frontend/.env.example`:

```env
NEXT_PUBLIC_API_URL=http://localhost:8000
```

`frontend/lib/api.ts` defaults `API_BASE_URL` to `process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"`. No other `NEXT_PUBLIC_*` environment variables are used.

---

## Central API Client (`frontend/lib/api.ts`)

- `apiRequest<T>(path, init)` automatically injects `Authorization: Bearer <token>` from `localStorage.getItem("token")`, skips `Content-Type: application/json` for `FormData` uploads, unwraps `json.data` when present, parses `{ message | error }` into thrown `Error` instances on non-2xx responses, and clears stored credentials with a redirect to `/register` when an `/api/admin*` request receives HTTP `401`.
- Exported TypeScript domain interfaces include `OwnerDeliveryRecord` (matching `GET /api/deliveries?owner=true`), `CustomerProduct`, `CustomerOrderSummary`, `OwnerProductRecord`, `OwnerOrderRecord`, `OwnerDeliveryAgentRecord`, `InventoryProduct`, `InventoryHistoryEntry`, `InventoryMutationResult`, `DeliveryRecord`, `NearbyOrdersResponse`, and `AdminUser` (with optional `gstFormatValid` and `checkDigitValid`).

---

## Maps and Location

- All Leaflet / `react-leaflet` map components (`LeafletMapPickerInner.tsx`, `CheckoutMapPreviewInner.tsx`, `TwoStageDeliveryMapInner.tsx`, `BulkTwoStageDeliveryMapInner.tsx`, `MapLocationPickerInner.tsx`, `AdminLocationMapInner.tsx`) are client-only modules loaded via `next/dynamic(..., { ssr: false })` wrapper components (`UniversalLocationPicker`, `CheckoutMapPreview`, `TwoStageDeliveryMap`, `BulkTwoStageDeliveryMap`, `MapLocationPicker`) so Next.js static prerendering succeeds without `window` errors.
- Map tiles use OpenStreetMap, browser search/reverse-geocoding uses OpenStreetMap Nominatim (`UniversalLocationPicker`), and live delivery route polylines query OSRM (`router.project-osrm.org`).

---

## Toasts and Notifications

- Global `<Toaster position="top-right" />` from `react-hot-toast` is mounted once in `frontend/app/layout.tsx`. Action feedback across authentication, checkout stock guards, inventory restock/adjust dialogs, product editing, and delivery claiming uses `toast.success` / `toast.error` / `toast.loading`.

---

## Scripts and Build Notes

Run from `frontend/`:
- `npm run dev` — starts Next.js development server (`http://localhost:3000`)
- `npm run build` — runs `next build --no-lint` (produces 37 static/dynamic routes)
- `npm start` — starts production Next.js server
- `npm run lint` — runs `eslint .`

Notes on `next.config.mjs` and `eslint.config.mjs`:
- `frontend/next.config.mjs` currently sets `typescript.ignoreBuildErrors: true`, `eslint.ignoreDuringBuilds: true`, and `images.unoptimized: true`. Run `npx tsc --noEmit` explicitly to check TypeScript (`0` errors verified).
- `frontend/eslint.config.mjs` currently invokes ESLint 9 `defineConfig` with legacy `.eslintrc` keys (`extends: ["next/core-web-vitals", "next/typescript"]`, `ignorePatterns`), causing `npx eslint .` to exit `2` (`Plugin "next" not found`) until migrated to flat config / `FlatCompat` in a follow-up cleanup.

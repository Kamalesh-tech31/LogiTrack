# LogiTrack Frontend

Verified on 2026-12-11 against last commit be326d5 (the commit hash refers to the last commit; the working tree contained uncommitted changes when verified).

Next.js `15.5.29` (App Router, React 19, TypeScript, Tailwind CSS v4, `"engines": { "node": "22.x" }`) web interface for LogiTrack across Customer, Business Owner, Delivery Agent, and Admin workflows.

---

## Folder Structure by Role

```text
frontend/
├── app/
│   ├── layout.tsx                      # Root layout: Plus Jakarta Sans + Inter, ThemeProvider, DisclaimerModal, Toaster, ChunkErrorRecovery, Vercel Analytics
│   ├── page.tsx                        # Landing page, role portal cards, student-project disclaimer, legal footer links
│   ├── login/page.tsx                  # Password sign-in + react-hot-toast errors + legal links
│   ├── register/page.tsx               # 3-step Gmail OTP + role signup (collects Owner GSTIN + KYC uploads) & Admin OTP login
│   ├── awaiting_approval/page.tsx      # KYC pending/rejected status screen polling /api/auth/me
│   ├── forgot-password/page.tsx        # UI placeholder only (no backend password-reset endpoint yet)
│   ├── privacy/page.tsx                # Privacy disclosures (KYC, Cloudinary, Brevo, Geoapify/OSM, localStorage, driver GPS; not legal advice)
│   ├── terms/page.tsx                  # Terms of Service page
│   ├── admin/                          # layout.tsx calls fetchAdminMe(); pages: /, /pending, /approved, /rejected (Owners & Drivers only)
│   ├── owner/                          # /, /products, /products/add, /products/[id]/edit (read-only stock), /inventory, /inventory/restock (redirect), /orders, /delivery, /analytics, /profile (layout uses RoleGuard)
│   ├── customer/                       # /, /products, /products/[id], /cart, /cart/checkout, /orders, /tracking, /analytics, /profile (layout uses RoleGuard)
│   └── delivery/                       # /dashboard, /deliveries, /tracking, /history, /earnings, /profile (layout uses RoleGuard)
├── components/
│   ├── ui/                             # Kept primitives: button, card, dialog, dropdown-menu, input, label, separator, TruckLoader
│   ├── common/                         # Navbar, Sidebar, DisclaimerModal, ProfileNotificationsCard, UniversalLocationPicker, LeafletMapPickerInner, RoleGuard, ChunkErrorRecovery, PasswordInput, account-deletion-dialog
│   ├── admin/                          # AdminSidebar, AdminNavbar, StatsCards, PendingUserCard (side-by-side GSTIN/map/docs), ApprovedUserCard, RejectedUserCard, AdminLocationMapInner
│   ├── owner/                          # Topbar, Sidebar, DashboardCard, DeliveryTable
│   ├── customer/                       # header, sidebar, ProductQuickViewModal, cancel-order-modal, order-success-modal, order-completion-pill, home-address-prompt, TwoStageDeliveryMap*, CheckoutMapPreview*
│   ├── delivery/                       # DeliveryCard, BulkDeliveryCard, ClaimLocationModal, NearbyBulkModal, BulkTwoStageDeliveryMap*, MapLocationPicker*, StatsCard, StatusBadge, deliveryData
│   └── landing/                        # VehicleAnimation
├── lib/
│   ├── api.ts                          # Central typed fetch client (apiRequest) and endpoint wrappers
│   ├── cart.ts                         # User-scoped localStorage shopping cart with stock clamping
│   ├── gstin.ts                        # Client GSTIN normalization and 15-char format validator
│   ├── inventory.ts                    # Shared isLowStock (stock <= minStock) helper
│   ├── logout.ts                       # useLogout hook clearing cart and session keys
│   ├── mock-data.ts                    # Product TypeScript interface only
│   ├── orderCode.ts                    # Shared formatOrderCode (# + last 6 chars of orderId, falling back to _id)
│   ├── passwordValidation.ts           # PASSWORD_REQUIREMENTS & validator
│   ├── session.ts                      # clearSession, setSession, getStoredSession, getRoleHomePath, handleUnauthorized, handleAccountNotApproved
│   └── utils.ts                        # Tailwind class merge helper (cn)
└── scripts/
    └── check-import-case.mjs           # Plain Node script checking @/ and relative import segment casing
```

---

## Configuration (`NEXT_PUBLIC_API_URL`)

Create `frontend/.env.local` from `frontend/.env.example`:

```env
NEXT_PUBLIC_API_URL=http://localhost:8000
```

`frontend/lib/api.ts` resolves the backend origin lazily via `getApiBaseUrl()` (`process.env.NEXT_PUBLIC_API_URL`, trailing slashes trimmed; falls back to `"http://localhost:8000"` locally and throws only when called in a non-localhost production browser if unset). **`NEXT_PUBLIC_` variables are baked in at build time**: set `NEXT_PUBLIC_API_URL` in Vercel before running a production build (`frontend/next.config.mjs` enforces this when `VERCEL === "1"`). No other `NEXT_PUBLIC_*` environment variables are used.

---

## Central API Client (`frontend/lib/api.ts`)

- `apiRequest<T>(path, init, options?)` calls `getApiBaseUrl()` lazily at request time, automatically injects `Authorization: Bearer <token>` from `localStorage.getItem("token")`, skips `Content-Type: application/json` for `FormData` uploads, unwraps `json.data` when present unless `{ unwrapData: false }` is passed (used by `bulkClaimOrders`), parses `{ message | error }` into thrown `Error` instances (with `.status` attached) on non-2xx responses, calls `handleUnauthorized()` from `frontend/lib/session.ts` on HTTP `401` (except `/api/auth/login`, `/api/auth/register`, and OTP routes) clearing all 7 session keys and redirecting to `/register` or `/login`, and calls `handleAccountNotApproved()` on HTTP `403` `"Account not approved"` (redirecting to `/awaiting_approval` without logging out).
- `RoleGuard` (`frontend/components/common/RoleGuard.tsx`) guards Customer, Business Owner, and Delivery Agent layouts by reading `getStoredSession()`, showing a loading state until verified, redirecting missing tokens to `/login`, and redirecting mismatched roles (including `Admin`) to their home route.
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
- `npm run build` — runs `next build --no-lint` (produces 38 static pages across 37 route entries: 35 static + 2 dynamic `/customer/products/[id]` & `/owner/products/[id]/edit`)
- `npm start` — starts production Next.js server
- `npm run check:case` — runs `node scripts/check-import-case.mjs` (verifies exact on-disk import casing across `app/`, `components/`, `lib/`)
- `npm run lint` — runs `eslint .`

Notes on `next.config.mjs` and `eslint.config.mjs`:
- `frontend/next.config.mjs` enforces `typescript.ignoreBuildErrors: false`, keeps `eslint.ignoreDuringBuilds: true` and `images.unoptimized: true`, and throws if `VERCEL === "1"` and `NEXT_PUBLIC_API_URL` is unset (warning locally in non-Vercel production builds).
- `frontend/eslint.config.mjs` uses native ESLint 9 flat config (`@next/eslint-plugin-next`, `react`, `react-hooks`, `jsx-a11y`, `import`, `@typescript-eslint`, with `globalIgnores`; legacy `.eslintignore` removed). `npm run lint` executes cleanly and currently reports `79` errors and `71` warnings (`150` problems total), so `next build --no-lint` and `eslint.ignoreDuringBuilds: true` remain enabled.

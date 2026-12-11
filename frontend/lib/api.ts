import type { DeliveryRecord } from "@/components/delivery/deliveryData";
import { handleAccountNotApproved, handleUnauthorized } from "@/lib/session";

const AUTH_EXEMPT_401_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/register/request-otp",
  "/api/auth/register/verify-otp",
]);

export type OwnerDeliveryAgentSummary = {
  _id: string;
  name: string;
  email?: string | null;
};

export type OwnerDeliveryRawOrder = {
  _id?: string;
  orderId?: string;
  assignedAgent?:
    | string
    | {
        _id?: string;
        id?: string;
        name?: string;
        fullName?: string;
        email?: string;
      }
    | null;
  [key: string]: unknown;
};

export type OwnerDeliveryRecord = Omit<DeliveryRecord, "agent" | "raw"> & {
  agent?: OwnerDeliveryAgentSummary | null;
  raw?: OwnerDeliveryRawOrder | null;
};

export interface CustomerProduct {
  _id: string;
  id?: string;
  name: string;
  description?: string;
  price: number;
  category?: string;
  stock: number;
  minStock?: number;
  sku?: string;
  images?: string[];
  isActive?: boolean;
  createdAt?: string;
  sellerName?: string | null;
  related?: CustomerProduct[];
}

export type CustomerProductSort = "newest" | "price_asc" | "price_desc" | "name";

export interface CustomerProductsQuery {
  q?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  sort?: CustomerProductSort;
  page?: number;
  limit?: number;
}

export interface PaginatedCustomerProducts {
  items: CustomerProduct[];
  total: number;
  page: number;
  pages: number;
  limit: number;
}

export interface ProductCategoryCount {
  category: string;
  count: number;
}

export interface ProductCategoriesResponse {
  categories: ProductCategoryCount[];
  totalProducts: number;
}

export interface CustomerOrderItem {
  product?: string | { _id?: string; name?: string; price?: number; images?: string[] };
  name?: string;
  quantity: number;
  price: number;
}

export interface CustomerOrderSummary {
  id?: string;
  _id?: string;
  orderId?: string;
  customer?: string;
  customerName?: string;
  customer_name?: string;
  status?: string;
  amount?: number;
  totalPrice?: number;
  date?: string;
  createdAt?: string;
  updatedAt?: string;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  sequenceOrder?: number | null;
  items?: CustomerOrderItem[];
}

export interface OwnerProductRecord {
  _id: string;
  name: string;
  sku?: string;
  description?: string;
  price: number;
  category?: string;
  stock: number;
  minStock?: number;
  images?: string[];
  isActive?: boolean;
  createdAt?: string;
}

export interface OwnerOrderRecord {
  _id: string;
  orderId: string;
  customerName: string;
  items: Array<{
    product?: OwnerProductRecord;
    quantity: number;
    price: number;
  }>;
  totalPrice: number;
  status: string;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
}

export interface OwnerDeliveryAgentRecord {
  _id: string;
  name: string;
  contact: string;
  isAvailable?: boolean;
  vehicle?: string;
  agentStatus?: string;
}

export interface InventoryProduct {
  _id: string;
  name: string;
  sku?: string;
  stock: number;
  minStock: number;
  price: number;
  category?: string;
}

export interface InventoryHistoryEntry {
  _id: string;
  ownerId?: string;
  productId?: string;
  productName: string;
  type?: "restock" | "adjustment" | "legacy";
  action: string;
  quantity: number;
  previousStock?: number;
  newStock?: number;
  note?: string;
  details: string;
  timestamp?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface InventoryMutationResult {
  product: InventoryProduct;
  history: InventoryHistoryEntry;
}

const RAW_NEXT_PUBLIC_API_URL =
  typeof process.env.NEXT_PUBLIC_API_URL === "string"
    ? process.env.NEXT_PUBLIC_API_URL.trim().replace(/\/+$/, "")
    : "";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface DashboardData {
  activeDeliveries: number;
  completedDeliveries: number;
  followUps: number;
  pendingClaimCount?: number;
  avgEta: string;
  routeUpdates: number;
  activeRoutes: DeliveryRecord[];
}

export interface EarningsResponse {
  earned: number;
  orders: number;
  bonus?: number;
  totalWithBonus?: number;
  highlights: Array<{
    title: string;
    value: string;
    description?: string;
  }>;
  incentives: Array<{
    label: string;
    amount: string;
  }>;
  meta?: {
    perOrderBase?: number;
    perOrderPremium?: number;
    premiumThreshold?: number;
    bonusThreshold?: number;
    bonusStep?: number;
    bonusPerStep?: number;
    bonusAmount?: number;
  };
}

export interface AppNotification {
  _id: string;
  title: string;
  message: string;
  type: string;
  orderCode?: string | null;
  isRead: boolean;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface NotificationResponse {
  notifications: AppNotification[];
  unreadCount: number;
}

export interface CustomerAnalyticsSummary {
  totalOrders: number;
  deliveredOrders: number;
  completedOrders: number;
  pendingOrders: number;
  shippedOrders: number;
  totalSpending: number;
  monthlyStats: Array<{
    month: string;
    monthKey: string;
    orders: number;
    spending: number;
  }>;
  orderStatusDistribution: Array<{
    name: string;
    value: number;
  }>;
}

export function getApiBaseUrl(): string {
  if (RAW_NEXT_PUBLIC_API_URL) {
    return RAW_NEXT_PUBLIC_API_URL;
  }
  if (
    process.env.NODE_ENV === "production" &&
    typeof window !== "undefined" &&
    !LOCAL_HOSTNAMES.has(window.location.hostname)
  ) {
    throw new Error(
      "NEXT_PUBLIC_API_URL is not configured for production deployment.",
    );
  }
  return "http://localhost:8000";
}

async function apiRequest<T>(
  path: string,
  init?: RequestInit,
  options?: { unwrapData?: boolean },
): Promise<T> {
  const token =
    typeof window !== "undefined" ? localStorage.getItem("token") : null;

  const isFormData =
    typeof FormData !== "undefined" && init?.body instanceof FormData;

  const headers: Record<string, string> = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((init?.headers as Record<string, string>) || {}),
  };

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let errorBody: { message?: string; error?: string } | null = null;
    try {
      errorBody = (await response.json()) as { message?: string; error?: string };
    } catch {
      errorBody = null;
    }

    const normalizedPath = path.split("?")[0];
    if (
      response.status === 401 &&
      !AUTH_EXEMPT_401_PATHS.has(normalizedPath)
    ) {
      handleUnauthorized({
        redirectTo: normalizedPath.startsWith("/api/admin")
          ? "/register"
          : "/login",
      });
    } else if (
      response.status === 403 &&
      errorBody?.message === "Account not approved"
    ) {
      handleAccountNotApproved();
    }

    const error = new Error(
      errorBody?.message ||
        errorBody?.error ||
        `Request failed with status ${response.status}`,
    ) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    throw new Error("Invalid response received from server. Please try again.");
  }

  if (
    options?.unwrapData !== false &&
    json &&
    typeof json === "object" &&
    "data" in json
  ) {
    return (json as { data: T }).data;
  }

  return json as T;
}

/* =========================
   Existing APIs
========================= */

export async function fetchOrders(search?: string): Promise<CustomerOrderSummary[]> {
  const path = search
    ? `/api/customer/orders?search=${encodeURIComponent(search)}`
    : "/api/customer/orders";
  return apiRequest<CustomerOrderSummary[]>(path);
}

export async function fetchProducts(): Promise<CustomerProduct[]> {
  const res = await apiRequest<CustomerProduct[] | PaginatedCustomerProducts>(
    "/api/customer/products?inStock=true&limit=48",
  );
  return Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
}

export async function fetchCustomerProducts(
  query: CustomerProductsQuery = {},
): Promise<PaginatedCustomerProducts> {
  const params = new URLSearchParams();
  if (query.q && query.q.trim()) params.set("q", query.q.trim());
  if (query.category && query.category.trim()) {
    params.set("category", query.category.trim());
  }
  if (typeof query.minPrice === "number" && Number.isFinite(query.minPrice)) {
    params.set("minPrice", String(query.minPrice));
  }
  if (typeof query.maxPrice === "number" && Number.isFinite(query.maxPrice)) {
    params.set("maxPrice", String(query.maxPrice));
  }
  if (query.inStock) params.set("inStock", "true");
  if (query.sort) params.set("sort", query.sort);
  if (typeof query.page === "number" && Number.isFinite(query.page)) {
    params.set("page", String(query.page));
  }
  if (typeof query.limit === "number" && Number.isFinite(query.limit)) {
    params.set("limit", String(query.limit));
  }
  const qs = params.toString();
  const path = qs ? `/api/customer/products?${qs}` : "/api/customer/products";
  const res = await apiRequest<CustomerProduct[] | PaginatedCustomerProducts>(path);
  if (Array.isArray(res)) {
    return {
      items: res,
      total: res.length,
      page: 1,
      pages: res.length > 0 ? 1 : 0,
      limit: res.length || 12,
    };
  }
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    total: Number(res?.total || 0),
    page: Number(res?.page || 1),
    pages: Number(res?.pages || 0),
    limit: Number(res?.limit || 12),
  };
}

export async function fetchCustomerProductCategories(
  inStockOnly?: boolean,
): Promise<ProductCategoriesResponse> {
  const path = inStockOnly
    ? "/api/customer/products/categories?inStock=true"
    : "/api/customer/products/categories";
  return apiRequest<ProductCategoriesResponse>(path);
}

export async function fetchCustomerProductById(id: string): Promise<CustomerProduct> {
  return apiRequest<CustomerProduct>(`/api/customer/products/${encodeURIComponent(id)}`);
}

// Customer-specific endpoints (public-facing)
export async function fetchCustomerOrders(): Promise<CustomerOrderSummary[]> {
  return apiRequest<CustomerOrderSummary[]>("/api/customer/orders");
}

export async function cancelOrder(orderId: string): Promise<any> {
  return apiRequest<any>(`/api/orders/${orderId}`, {
    method: "DELETE",
  });
}

export async function requestRegistrationOtp(email: string): Promise<{
  email: string;
  resendAfterSeconds: number;
  expiresAt: string;
}> {
  return apiRequest<{
    email: string;
    resendAfterSeconds: number;
    expiresAt: string;
  }>("/api/auth/register/request-otp", {
    method: "POST",
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
}

export interface VerifyRegistrationOtpResponse {
  email?: string;
  registrationToken?: string;
  isAdmin?: boolean;
  token?: string;
  adminToken?: string;
  role?: string;
  user?: any;
  message?: string;
}

export async function verifyRegistrationOtp(
  payloadOrEmail: { email: string; otp: string } | string,
  otpCode?: string,
): Promise<VerifyRegistrationOtpResponse> {
  const payload =
    typeof payloadOrEmail === "string"
      ? { email: payloadOrEmail.trim().toLowerCase(), otp: (otpCode || "").trim() }
      : { email: payloadOrEmail.email.trim().toLowerCase(), otp: payloadOrEmail.otp.trim() };

  return apiRequest<VerifyRegistrationOtpResponse>(
    "/api/auth/register/verify-otp",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function completeRegistration(
  payload:
    | FormData
    | {
        registrationToken: string;
        fullName: string;
        email: string;
        password: string;
        confirmPassword?: string;
        role: string;
      },
): Promise<any> {
  const isFormData = typeof FormData !== "undefined" && payload instanceof FormData;

  let body: any = payload;
  if (!isFormData && typeof payload === "object" && payload !== null) {
    const dataObj = payload as Record<string, any>;
    body = JSON.stringify({
      ...dataObj,
      confirmPassword: dataObj.confirmPassword || dataObj.password,
    });
  }

  return apiRequest<any>("/api/auth/register", {
    method: "POST",
    body: isFormData ? payload : body,
  });
}

export async function deleteCurrentAccount(payload: {
  currentPassword: string;
  confirmText: string;
}): Promise<any> {
  return apiRequest<any>("/api/auth/account", {
    method: "DELETE",
    body: JSON.stringify(payload),
  });
}

export async function fetchDeliveryByOrderId(orderId: string): Promise<any> {
  return apiRequest<any>(`/api/delivery/order/${orderId}`);
}

export interface OwnerAnalyticsData {
  totalRevenue: number;
  totalOrders: number;
  totalDeliveredOrders: number;
  salesGrowthPercent: number;
  lowStockCount: number;
  totalProducts?: number;
  healthyCount?: number;
  noStockCount?: number;
  last30Revenue: number;
  prev30Revenue: number;
  last30Orders: number;
  prev30Orders: number;
  last30DeliveredOrders: number;
  prev30DeliveredOrders: number;
}

export async function fetchAnalytics(): Promise<OwnerAnalyticsData> {
  return apiRequest<OwnerAnalyticsData>("/api/analytics");
}

/* =========================
   Owner APIs
========================= */
export async function fetchOwnerProducts(): Promise<OwnerProductRecord[]> {
  return apiRequest<OwnerProductRecord[]>("/api/products");
}

export async function fetchOwnerProductById(id: string): Promise<OwnerProductRecord> {
  return apiRequest<OwnerProductRecord>(`/api/products/${id}`);
}

export async function generateOwnerSku(name?: string): Promise<{ success: boolean; sku: string }> {
  const query = name ? `?name=${encodeURIComponent(name)}` : "";
  return apiRequest<{ success: boolean; sku: string }>(`/api/products/generate-sku${query}`);
}

export async function uploadOwnerProductImage(
  fileOrUrl: File | string,
): Promise<{ success: boolean; url: string }> {
  if (typeof fileOrUrl === "string") {
    return apiRequest<{ success: boolean; url: string }>("/api/products/upload-image", {
      method: "POST",
      body: JSON.stringify({ imageUrl: fileOrUrl }),
    });
  }

  const formData = new FormData();
  formData.append("image", fileOrUrl);

  return apiRequest<{ success: boolean; url: string }>("/api/products/upload-image", {
    method: "POST",
    body: formData,
  });
}

export async function createOwnerProduct(payload: unknown): Promise<any> {
  return apiRequest<any>("/api/products", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateOwnerProduct(
  id: string,
  payload: unknown,
): Promise<any> {
  return apiRequest<any>(`/api/products/${id}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function deleteOwnerProduct(id: string): Promise<any> {
  return apiRequest<any>(`/api/products/${id}`, {
    method: "DELETE",
  });
}

export async function fetchOwnerInventory(): Promise<InventoryProduct[]> {
  const res = await apiRequest<InventoryProduct[] | { data?: InventoryProduct[] }>("/api/inventory");
  return Array.isArray(res) ? res : res?.data || [];
}

export async function fetchOwnerInventoryHistory(): Promise<InventoryHistoryEntry[]> {
  const res = await apiRequest<InventoryHistoryEntry[] | { data?: InventoryHistoryEntry[] }>(
    "/api/inventory/history",
  );
  return Array.isArray(res) ? res : res?.data || [];
}

export async function restockOwnerProduct(
  productId: string,
  payload: { quantity: number; note?: string },
): Promise<InventoryMutationResult> {
  return apiRequest<InventoryMutationResult>(`/api/inventory/${productId}/restock`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function adjustOwnerStock(
  productId: string,
  payload: { newStock: number; reason: string },
): Promise<InventoryMutationResult> {
  return apiRequest<InventoryMutationResult>(`/api/inventory/${productId}/adjust`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchOwnerOrders(): Promise<OwnerOrderRecord[]> {
  return apiRequest<OwnerOrderRecord[]>("/api/orders/business");
}

export async function fetchOwnerDeliveries(params?: {
  owner?: boolean;
  status?: string;
  mine?: boolean;
}): Promise<OwnerDeliveryRecord[]> {
  let path = "/api/deliveries";
  const qs: string[] = [];
  if (params?.owner) qs.push("owner=true");
  if (params?.status) qs.push(`status=${encodeURIComponent(params.status)}`);
  if (params?.mine) qs.push("mine=true");
  if (qs.length) path += `?${qs.join("&")}`;
  return apiRequest<OwnerDeliveryRecord[]>(path);
}

export async function assignOrderToAgent(orderId: string, agentId: string) {
  return apiRequest<OwnerDeliveryRecord>(`/api/deliveries/orders/${orderId}/assign`, {
    method: "POST",
    body: JSON.stringify({ agentId }),
  });
}

export async function fetchOwnerDeliveryAgents(): Promise<OwnerDeliveryAgentRecord[]> {
  return apiRequest<OwnerDeliveryAgentRecord[]>("/api/delivery-agents");
}

/* =========================
   Delivery APIs
========================= */

export async function fetchDashboard(): Promise<DashboardData> {
  return apiRequest<DashboardData>("/api/deliveries/dashboard");
}

export async function fetchDeliveries(): Promise<DeliveryRecord[]> {
  // Fetch only deliveries assigned to the logged-in agent
  return apiRequest<DeliveryRecord[]>("/api/deliveries?mine=true");
}

export async function claimDelivery(
  orderId: string,
  location?: { latitude: number; longitude: number; accuracy?: number },
): Promise<DeliveryRecord> {
  return apiRequest<DeliveryRecord>(`/api/deliveries/orders/${orderId}/claim`, {
    method: "POST",
    body: JSON.stringify(location || {}),
  });
}

export async function reachedPickupWarehouse(
  orderId: string,
): Promise<{ success: boolean; data: DeliveryRecord; message: string }> {
  return apiRequest<{ success: boolean; data: DeliveryRecord; message: string }>(
    `/api/deliveries/orders/${orderId}/reached-warehouse`,
    {
      method: "POST",
    },
  );
}

export async function reachedCustomerLocation(
  orderId: string,
): Promise<{ success: boolean; data: DeliveryRecord; message: string }> {
  return apiRequest<{ success: boolean; data: DeliveryRecord; message: string }>(
    `/api/deliveries/orders/${orderId}/reached-customer`,
    {
      method: "POST",
    },
  );
}

export async function sendAgentTelemetry(
  orderId: string,
  telemetry: {
    latitude: number;
    longitude: number;
    accuracy?: number;
    speed?: number;
    heading?: number;
    addressName?: string;
  },
): Promise<{ success: boolean; message: string }> {
  return apiRequest<{ success: boolean; message: string }>(
    `/api/deliveries/orders/${orderId}/telemetry`,
    {
      method: "POST",
      body: JSON.stringify(telemetry),
    },
  );
}

export async function requestDeliveryOtp(
  orderId: string,
): Promise<{ success: boolean; message: string; expiresAt: string }> {
  return apiRequest<{
    success: boolean;
    message: string;
    expiresAt: string;
  }>(`/api/deliveries/orders/${orderId}/generate-otp`, {
    method: "POST",
  });
}

export async function verifyCustomerDeliveryOtp(
  orderId: string,
  otp: string,
): Promise<{
  success: boolean;
  message: string;
  orderId: string;
  customerVerified: boolean;
  verifiedAt: string;
}> {
  return apiRequest<{
    success: boolean;
    message: string;
    orderId: string;
    customerVerified: boolean;
    verifiedAt: string;
  }>(`/api/deliveries/orders/${orderId}/verify-customer`, {
    method: "POST",
    body: JSON.stringify({ otp }),
  });
}

export async function addOrderToBatch(
  orderOrDeliveryId: string,
): Promise<{ success: boolean; message: string }> {
  return apiRequest<any>(
    `/api/deliveries/orders/${orderOrDeliveryId}/add-to-batch`,
    {
      method: "POST",
    },
  );
}

export interface NearbyOrderCandidate {
  id: string;
  orderId: string;
  customer: string;
  shopName: string;
  distanceKm: number;
  isSameWarehouse: boolean;
  pickupAddress?: any;
  deliveryAddress?: any;
  totalPrice?: number;
  itemsCount?: number;
}

export interface NearbyOrdersResponse {
  totalEligible: number;
  within1km: NearbyOrderCandidate[];
  within2km: NearbyOrderCandidate[];
  within3km: NearbyOrderCandidate[];
  allCandidates: NearbyOrderCandidate[];
}

export async function fetchNearbyOrders(
  orderId: string,
): Promise<NearbyOrdersResponse> {
  return apiRequest<NearbyOrdersResponse>(
    `/api/deliveries/orders/${orderId}/nearby`,
  );
}

export async function bulkClaimOrders(
  orderIds: string[],
  coords: { latitude: number; longitude: number; accuracy?: number },
): Promise<{
  success: boolean;
  batchId: string;
  count: number;
  data: DeliveryRecord[];
  message: string;
}> {
  return apiRequest<{
    success: boolean;
    batchId: string;
    count: number;
    data: DeliveryRecord[];
    message: string;
  }>(
    "/api/deliveries/bulk-claim",
    {
      method: "POST",
      body: JSON.stringify({
        orderIds,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
      }),
    },
    { unwrapData: false },
  );
}

export async function checkAgentAvailability(
  agentId: string,
): Promise<{
  agentStatus: string;
  activeBatchSize: number;
  batchCap: number;
  activeOrders: DeliveryRecord[];
}> {
  return apiRequest<any>(`/api/deliveries/agent/${agentId}/availability`);
}

export async function fetchHistory(): Promise<DeliveryRecord[]> {
  return apiRequest<DeliveryRecord[]>("/api/deliveries/history");
}

export async function fetchEarnings(): Promise<EarningsResponse> {
  return apiRequest<EarningsResponse>("/api/deliveries/earnings");
}

export async function updateDeliveryStatus(
  id: string,
  status: string,
  otp?: string,
  completionPhoto?: string,
): Promise<DeliveryRecord> {
  return apiRequest<DeliveryRecord>(`/api/deliveries/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status, otp, completionPhoto }),
  });
}

export interface UserDocumentInfo {
  path?: string;
  status?: "pending" | "approved" | "rejected";
  rejectionReason?: string;
}

export interface WarehouseAddressPayload {
  businessName?: string;
  doorNo?: string;
  street?: string;
  area?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  fullAddress?: string;
  latitude?: number;
  longitude?: number;
  status?: "pending" | "approved" | "rejected";
  isVerified?: boolean;
  rejectionReason?: string;
  verifiedAt?: string;
}

export interface CurrentUserProfile {
  _id?: string;
  id?: string;
  fullName: string;
  email: string;
  phone?: string;
  role: string;
  status?: "pending" | "approved" | "rejected";
  applicationRejectionReason?: string;
  businessName?: string;
  gstNumber?: string;
  businessAddress?: string;
  defaultAddress?: {
    label?: string;
    fullAddress?: string;
    street?: string;
    doorNo?: string;
    area?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
  } | null;
  warehouseAddress?: WarehouseAddressPayload | null;
  documents?: {
    aadhaar?: UserDocumentInfo;
    drivingLicense?: UserDocumentInfo;
    gstCertificate?: UserDocumentInfo;
    shopLicense?: UserDocumentInfo;
  };
}

export async function fetchCurrentUser(): Promise<CurrentUserProfile> {
  return apiRequest<CurrentUserProfile>("/api/auth/me");
}

export async function updateCurrentUser(payload: {
  fullName?: string;
  phone?: string;
  businessName?: string;
  gstNumber?: string;
  businessAddress?: string;
  defaultAddress?: {
    label?: string;
    fullAddress?: string;
    street?: string;
    doorNo?: string;
    area?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
    businessName?: string;
  } | null;
}): Promise<CurrentUserProfile> {
  return apiRequest<CurrentUserProfile>("/api/auth/me", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function updateKycProfile(
  payload: FormData,
): Promise<CurrentUserProfile> {
  return apiRequest<CurrentUserProfile>("/api/auth/me/kyc", {
    method: "PUT",
    body: payload,
  });
}

export async function updateCurrentPassword(payload: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<any> {
  return apiRequest<any>("/api/auth/me/password", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function fetchNotifications(): Promise<NotificationResponse> {
  return apiRequest<NotificationResponse>("/api/notifications");
}

export async function markNotificationRead(
  id: string,
): Promise<NotificationResponse> {
  return apiRequest<NotificationResponse>(`/api/notifications/${id}/read`, {
    method: "PATCH",
  });
}

export async function markAllNotificationsRead(): Promise<NotificationResponse> {
  return apiRequest<NotificationResponse>("/api/notifications/read-all", {
    method: "PATCH",
  });
}

export async function fetchCustomerAnalyticsSummary(): Promise<CustomerAnalyticsSummary> {
  return apiRequest<CustomerAnalyticsSummary>(
    "/api/customer/analytics/summary",
  );
}

/* =========================
   Admin APIs
========================= */

export interface AdminStats {
  totalUsers: number;
  pendingUsers: number;
  approvedUsers: number;
  rejectedUsers: number;
}

export interface AdminDocument {
  path: string;
  status: "pending" | "approved" | "rejected";
  rejectionReason: string;
}

export interface AdminWarehouseAddress {
  businessName?: string;
  fullAddress?: string;
  street?: string;
  doorNo?: string;
  area?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  status?: "pending" | "approved" | "rejected";
  isVerified?: boolean;
  rejectionReason?: string;
  verifiedAt?: string;
}

export interface AdminUser {
  _id: string;
  fullName: string;
  email: string;
  phone?: string;
  role: string;
  status: "pending" | "approved" | "rejected";
  applicationRejectionReason?: string;
  businessName?: string;
  gstNumber?: string;
  gstFormatValid?: boolean;
  checkDigitValid?: boolean | null;
  businessAddress?: string;
  warehouseAddress?: AdminWarehouseAddress;
  documents: {
    aadhaar: AdminDocument;
    drivingLicense: AdminDocument;
    gstCertificate: AdminDocument;
    shopLicense: AdminDocument;
  };
  createdAt?: string;
  updatedAt?: string;
}

export async function fetchAdminStats(): Promise<AdminStats> {
  return apiRequest<AdminStats>("/api/admin/stats");
}

export async function fetchAdminPendingUsers(): Promise<AdminUser[]> {
  return apiRequest<AdminUser[]>("/api/admin/pending");
}

export async function fetchAdminApprovedUsers(): Promise<AdminUser[]> {
  return apiRequest<AdminUser[]>("/api/admin/approved");
}

export async function fetchAdminRejectedUsers(): Promise<AdminUser[]> {
  return apiRequest<AdminUser[]>("/api/admin/rejected");
}

export async function approveAdminUser(id: string): Promise<{ message: string; user: AdminUser }> {
  return apiRequest<{ message: string; user: AdminUser }>(`/api/admin/approve/${id}`, {
    method: "PATCH",
  });
}

export async function rejectAdminUser(
  id: string,
  rejectionReason: string,
): Promise<{ message: string; user: AdminUser }> {
  return apiRequest<{ message: string; user: AdminUser }>(`/api/admin/reject/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ rejectionReason }),
  });
}

export async function updateAdminDocumentStatus(
  userId: string,
  documentName: "aadhaar" | "drivingLicense" | "gstCertificate" | "shopLicense",
  status: "approved" | "rejected",
  rejectionReason?: string,
): Promise<{ message: string; user: AdminUser }> {
  return apiRequest<{ message: string; user: AdminUser }>(`/api/admin/${userId}/document`, {
    method: "PATCH",
    body: JSON.stringify({ documentName, status, rejectionReason: rejectionReason || "" }),
  });
}

export async function updateAdminLocationStatus(
  userId: string,
  status: "approved" | "rejected",
  rejectionReason?: string,
): Promise<{ message: string; user: AdminUser }> {
  return apiRequest<{ message: string; user: AdminUser }>(`/api/admin/${userId}/location`, {
    method: "PATCH",
    body: JSON.stringify({ status, rejectionReason: rejectionReason || "" }),
  });
}


export async function fetchAdminMe(): Promise<{
  id: string;
  email: string;
  role: string;
  fullName?: string;
}> {
  return apiRequest<{
    id: string;
    email: string;
    role: string;
    fullName?: string;
  }>("/api/admin/me");
}

"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ShoppingCart,
  Clock,
  CheckCircle2,
  Copy,
  Check,
  Package,
  ArrowRight,
  IndianRupee,
  AlertCircle,
  RotateCcw,
  Store,
} from "lucide-react";
import {
  fetchOrders,
  fetchProducts,
  fetchCurrentUser,
  fetchCustomerAnalyticsSummary,
  type CustomerOrderSummary,
  type CustomerProduct,
  type CustomerAnalyticsSummary,
  type CurrentUserProfile,
} from "@/lib/api";
import { HomeAddressPrompt } from "@/components/customer/home-address-prompt";
import { formatOrderCode } from "@/lib/orderCode";
import { isLowStock } from "@/lib/inventory";

const DEFAULT_MIN_STOCK = 5;

type DashboardProduct = CustomerProduct & {
  updatedAt?: string;
  date?: string;
  image?: string;
};

function FeaturedProductImage({ src, alt }: { src: string; alt: string }) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#111214] text-[#A1A1AA]/40">
        <Package size={36} strokeWidth={1.5} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setHasError(true)}
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
    />
  );
}

function getStockBadge(stock: number, minStock: number) {
  if (stock <= 0) {
    return {
      label: "Out of stock",
      className: "text-red-400 bg-red-500/10 border-red-500/25",
    };
  }
  if (isLowStock(stock, minStock)) {
    return {
      label: `Only ${stock} left`,
      className: "text-amber-300 bg-amber-500/10 border-amber-500/25",
    };
  }
  return {
    label: "In stock",
    className: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25",
  };
}

function formatCancelledAt(value?: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function CustomerDashboard() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUserProfile | null>(null);
  const [orders, setOrders] = useState<CustomerOrderSummary[]>([]);
  const [products, setProducts] = useState<DashboardProduct[]>([]);
  const [analyticsSummary, setAnalyticsSummary] =
    useState<CustomerAnalyticsSummary | null>(null);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const isFetchingRef = useRef(false);
  const isMountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  const loadDashboardData = useCallback(async (showLoading = true) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    if (showLoading) {
      setLoadingOrders(true);
      setLoadingProducts(true);
      setError(null);
    }

    try {
      const [ordersData, productsData, summaryData, userData] =
        await Promise.all([
          fetchOrders(),
          fetchProducts(),
          fetchCustomerAnalyticsSummary().catch(() => null),
          fetchCurrentUser().catch(() => null),
        ]);

      if (!isMountedRef.current) return;

      setOrders(Array.isArray(ordersData) ? ordersData : []);
      setProducts(Array.isArray(productsData) ? productsData : []);
      if (summaryData) {
        setAnalyticsSummary(summaryData);
      }
      setUser(userData);
      setError(null);
    } catch (err: unknown) {
      if (isMountedRef.current && showLoading) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load dashboard data",
        );
      }
    } finally {
      isFetchingRef.current = false;
      if (isMountedRef.current && showLoading) {
        setLoadingOrders(false);
        setLoadingProducts(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    void loadDashboardData(true);

    const handleFocus = () => {
      void loadDashboardData(false);
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      isMountedRef.current = false;
      window.removeEventListener("focus", handleFocus);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [loadDashboardData]);

  const handleCopyId = (
    e: ReactMouseEvent<HTMLButtonElement>,
    id: string,
  ) => {
    e.stopPropagation();
    if (!id) return;
    if (typeof navigator !== "undefined") {
      void navigator.clipboard?.writeText(id)?.catch(() => undefined);
    }
    setCopiedId(id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
      copyTimerRef.current = null;
    }, 2000);
  };

  const handleRowKeyDown = (e: ReactKeyboardEvent<HTMLTableRowElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      router.push("/customer/orders");
    }
  };

  const safeOrders = Array.isArray(orders) ? orders : [];
  const safeProducts = Array.isArray(products) ? products : [];

  const stats = useMemo(() => {
    const excludedTotalStatuses = ["cancelled", "failed", "returned"];
    const activeStatuses = [
      "pending",
      "processing",
      "assigned",
      "shipped",
      "out-for-delivery",
    ];
    const totalOrders = safeOrders.filter(
      (order) =>
        !excludedTotalStatuses.includes((order.status ?? "").toLowerCase()),
    ).length;
    const deliveredOrders = safeOrders.filter((order) => {
      const status = (order.status ?? "").toLowerCase();
      return status === "delivered" || status === "completed";
    }).length;
    const pendingOrders = safeOrders.filter((order) =>
      activeStatuses.includes((order.status ?? "").toLowerCase()),
    ).length;
    const rawTotalSpending = Number(analyticsSummary?.totalSpending ?? 0);
    const totalSpending = Number.isFinite(rawTotalSpending)
      ? rawTotalSpending
      : 0;

    return [
      {
        label: "Total Orders",
        value: totalOrders,
        icon: ShoppingCart,
        description: "Active and fulfilled orders from your account",
        accent: "text-[#F97316]",
      },
      {
        label: "In Progress",
        value: pendingOrders,
        icon: Clock,
        description: "Orders currently being prepared or in transit",
        accent: "text-amber-400",
      },
      {
        label: "Delivered",
        value: deliveredOrders,
        icon: CheckCircle2,
        description: "Successfully completed deliveries",
        accent: "text-emerald-400",
      },
      {
        label: "Total Spent",
        value: `₹${totalSpending.toLocaleString()}`,
        icon: IndianRupee,
        description: "Delivered & completed orders",
        accent: "text-[#FDBA74]",
      },
    ];
  }, [safeOrders, analyticsSummary]);

  const featuredProducts = useMemo(() => {
    return [...safeProducts]
      .sort((a, b) => {
        const aDate = new Date(a.createdAt || a.updatedAt || a.date || 0).getTime();
        const bDate = new Date(b.createdAt || b.updatedAt || b.date || 0).getTime();
        return bDate - aDate;
      })
      .slice(0, 4);
  }, [safeProducts]);

  const recentOrders = useMemo(() => {
    return [...safeOrders]
      .sort((a, b) => {
        const aDate = new Date(a.createdAt || a.updatedAt || a.date || 0).getTime();
        const bDate = new Date(b.createdAt || b.updatedAt || b.date || 0).getTime();
        return bDate - aDate;
      })
      .slice(0, 5);
  }, [safeOrders]);

  return (
    <div className="space-y-8 max-w-7xl mx-auto min-w-0">
      {/* Customer-Friendly Header */}
      <div className="min-w-0">
        <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.25em] text-[#A1A1AA]">
          Account Overview
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1 break-words">
          Customer Dashboard
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl leading-relaxed break-words">
          Browse new products, check recent orders, and track your deliveries in real time.
        </p>
      </div>

      {/* Error Banner with Retry */}
      {error && (
        <div
          role="alert"
          className="rounded-3xl border border-red-500/30 bg-red-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-300 min-w-0"
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <AlertCircle
              size={16}
              className="text-red-400 shrink-0 mt-0.5 sm:mt-0"
            />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboardData(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] px-3.5 py-2 text-xs font-bold text-white transition cursor-pointer shrink-0 self-start sm:self-auto"
          >
            <RotateCcw size={13} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Optional Home Address Suggestion (Non-blocking) */}
      {user && (
        <HomeAddressPrompt
          user={user}
          onAddressSaved={(addr) =>
            setUser((prev) => (prev ? { ...prev, defaultAddress: addr } : prev))
          }
        />
      )}

      {/* 4-Tier Metric Overview Cards */}
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <div
              key={stat.label}
              className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm hover:border-[#F97316]/50 transition-all duration-200 flex flex-col justify-between min-w-0"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA]">
                    {stat.label}
                  </p>
                  <div className={`flex h-10 w-10 items-center justify-center rounded-2xl border border-[#2A2B30] bg-[#111214] shrink-0 ${stat.accent}`}>
                    <Icon size={18} />
                  </div>
                </div>

                {loadingOrders ? (
                  <div
                    className="mt-3 h-8 w-24 rounded-xl bg-[#2A2B30] animate-pulse"
                    aria-label={`Loading ${stat.label}`}
                  />
                ) : (
                  <p className="mt-2 text-3xl font-extrabold text-white font-display tracking-tight break-words">
                    {stat.value}
                  </p>
                )}
              </div>

              <p className="mt-3 text-xs text-[#A1A1AA]/80 border-t border-[#2A2B30]/60 pt-3">
                {stat.description}
              </p>
            </div>
          );
        })}
      </div>

      {/* Featured Products Section */}
      <section className="space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white font-display">
              Featured Products
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5 break-words">
              Latest items available for immediate dispatch
            </p>
          </div>
          <Link
            href="/customer/products"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F97316] hover:text-[#EA580C] transition group shrink-0"
          >
            <span>Browse Catalog</span>
            <ArrowRight size={13} className="group-hover:translate-x-0.5 transition-transform" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {loadingProducts ? (
            Array.from({ length: 4 }, (_, idx) => (
              <div
                key={`featured-skeleton-${idx}`}
                className="animate-pulse rounded-3xl overflow-hidden border border-[#2A2B30] bg-[#1A1B1E] flex flex-col justify-between min-w-0"
                aria-label="Loading featured products"
              >
                <div>
                  <div className="aspect-square bg-[#111214]" />
                  <div className="p-4 space-y-2">
                    <div className="h-4 w-3/4 rounded-lg bg-[#2A2B30]" />
                    <div className="h-3 w-1/2 rounded-lg bg-[#2A2B30]/70" />
                  </div>
                </div>
                <div className="p-4 pt-3 flex items-center justify-between gap-2 border-t border-[#2A2B30]/50 mt-2">
                  <div className="h-5 w-16 rounded-lg bg-[#2A2B30]" />
                  <div className="h-5 w-16 rounded-full bg-[#2A2B30]/80" />
                </div>
              </div>
            ))
          ) : (
            featuredProducts.map((product, idx) => {
              const rawProductId = product._id || product.id;
              const productId = rawProductId ? String(rawProductId).trim() : "";
              const imageUrl =
                (Array.isArray(product.images) &&
                  product.images.find(
                    (img) => typeof img === "string" && img.trim().length > 0,
                  )?.trim()) ||
                (typeof product.image === "string" ? product.image.trim() : "") ||
                "";
              const productName = product.name || "Untitled Product";
              const categoryLabel = product.category || "General";
              const sellerName =
                typeof product.sellerName === "string"
                  ? product.sellerName.trim()
                  : "";
              const stock =
                typeof product.stock === "number" &&
                Number.isFinite(product.stock)
                  ? Math.max(0, Math.floor(product.stock))
                  : 0;
              const minStock =
                typeof product.minStock === "number" &&
                Number.isFinite(product.minStock) &&
                product.minStock >= 0
                  ? Math.floor(product.minStock)
                  : DEFAULT_MIN_STOCK;
              const stockBadge = getStockBadge(stock, minStock);

              const cardContent = (
                <>
                  <div className="min-w-0">
                    <div className="relative aspect-square overflow-hidden bg-[#111214]">
                      <FeaturedProductImage src={imageUrl} alt={productName} />
                      <div className="absolute top-3 left-3 right-3 pointer-events-none">
                        <span
                          title={categoryLabel}
                          className="inline-block max-w-[calc(100%-1.5rem)] truncate rounded-full bg-[#111214]/80 backdrop-blur-md border border-[#2A2B30] px-2.5 py-0.5 text-[10px] font-mono text-[#A1A1AA]"
                        >
                          {categoryLabel}
                        </span>
                      </div>
                    </div>

                    <div className="p-4 space-y-1 min-w-0">
                      <h3
                        title={productName}
                        className="font-bold text-white text-sm font-display truncate"
                      >
                        {productName}
                      </h3>
                      {sellerName && (
                        <div className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA] min-w-0">
                          <Store
                            size={12}
                            className="shrink-0 text-[#F97316]"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            Sold by{" "}
                            <span className="text-[#F4F4F5] font-medium">
                              {sellerName}
                            </span>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="p-4 pt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#2A2B30]/50 mt-2 min-w-0">
                    <span className="text-base font-extrabold text-white font-display">
                      ₹{Number(product.price ?? 0).toLocaleString()}
                    </span>
                    <span
                      className={`text-[10px] font-mono border px-2 py-0.5 rounded-full shrink-0 ${stockBadge.className}`}
                    >
                      {stockBadge.label}
                    </span>
                  </div>
                </>
              );

              if (productId) {
                return (
                  <Link
                    key={productId}
                    href={`/customer/products/${encodeURIComponent(productId)}`}
                    className="group rounded-3xl overflow-hidden border border-[#2A2B30] bg-[#1A1B1E] shadow-sm hover:border-[#F97316]/60 transition-all duration-300 flex flex-col justify-between min-w-0"
                  >
                    {cardContent}
                  </Link>
                );
              }

              return (
                <div
                  key={`${productName}-${idx}`}
                  className="group rounded-3xl overflow-hidden border border-[#2A2B30] bg-[#1A1B1E] shadow-sm flex flex-col justify-between min-w-0"
                >
                  {cardContent}
                </div>
              );
            })
          )}

          {featuredProducts.length === 0 && !loadingProducts && (
            <div className="col-span-full rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-8 text-center text-[#A1A1AA] space-y-2">
              <Package size={24} className="mx-auto text-[#A1A1AA]/50" />
              <p className="text-sm font-medium text-white">No products available right now</p>
              <p className="text-xs text-[#A1A1AA]">Check back soon for new arrivals.</p>
            </div>
          )}
        </div>
      </section>

      {/* Recent Orders Section */}
      <section className="space-y-4 min-w-0">
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#2A2B30]/60">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-white font-display">
                Recent Orders
              </h2>
              <p className="text-xs text-[#A1A1AA] mt-0.5 break-words">
                Your latest order history and fulfillment statuses
              </p>
            </div>
            <Link
              href="/customer/orders"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F97316] hover:text-[#EA580C] transition group shrink-0"
            >
              <span>View All Orders</span>
              <ArrowRight size={13} className="group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>

          <div className="overflow-x-auto mt-4">
            <table className="w-full min-w-[550px] text-left text-xs">
              <thead className="bg-[#111214] border-b border-[#2A2B30] text-[#A1A1AA] uppercase tracking-wider font-semibold">
                <tr>
                  <th className="p-3 pl-4">Order ID</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 pr-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2B30]/60">
                {loadingOrders
                  ? Array.from({ length: 4 }, (_, idx) => (
                      <tr
                        key={`order-skeleton-${idx}`}
                        className="animate-pulse"
                        aria-label="Loading recent orders"
                      >
                        <td className="p-3 pl-4">
                          <div className="h-6 w-24 rounded-lg bg-[#2A2B30]" />
                        </td>
                        <td className="p-3">
                          <div className="h-5 w-24 rounded-full bg-[#2A2B30]" />
                        </td>
                        <td className="p-3 pr-4">
                          <div className="ml-auto h-5 w-16 rounded-lg bg-[#2A2B30]" />
                        </td>
                      </tr>
                    ))
                  : recentOrders.map((order, index) => {
                      const rawId = String(
                        order.orderId || order._id || order.id || "",
                      ).trim();
                      const displayId = formatOrderCode(
                        order.orderId,
                        order._id || order.id,
                      );
                      const isCopied = Boolean(rawId) && copiedId === rawId;
                      const amountValue =
                        typeof order.amount === "number"
                          ? order.amount
                          : typeof order.totalPrice === "number"
                            ? order.totalPrice
                            : undefined;
                      const rawStatus = (order.status || "pending").toLowerCase();
                      const isDelivered =
                        rawStatus === "delivered" || rawStatus === "completed";
                      const isFailedOrCancelled =
                        rawStatus === "cancelled" ||
                        rawStatus === "failed" ||
                        rawStatus === "returned";
                      const isCancelled = rawStatus === "cancelled";
                      const formattedCancelledAt = isCancelled
                        ? formatCancelledAt(order.cancelledAt)
                        : null;

                      return (
                        <tr
                          key={rawId || String(index)}
                          tabIndex={0}
                          aria-label={`View order ${displayId} details`}
                          onClick={() => router.push("/customer/orders")}
                          onKeyDown={handleRowKeyDown}
                          className="hover:bg-[#111214]/60 transition cursor-pointer focus-visible:outline-none focus-visible:bg-[#111214]/80"
                        >
                          <td className="p-3 pl-4">
                            <button
                              type="button"
                              aria-disabled={!rawId}
                              onClick={(e) => handleCopyId(e, rawId)}
                              onKeyDown={(e) => e.stopPropagation()}
                              title={rawId ? `Copy full ID: ${rawId}` : displayId}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[#111214] border border-[#2A2B30] text-[11px] font-mono text-[#A1A1AA] transition ${
                                rawId
                                  ? "hover:text-[#F97316] hover:border-[#F97316]/40 cursor-pointer"
                                  : "opacity-60 cursor-default"
                              }`}
                            >
                              <span>{displayId}</span>
                              {isCopied ? (
                                <Check size={10} className="text-green-400" />
                              ) : (
                                <Copy size={10} />
                              )}
                            </button>
                          </td>
                          <td className="p-3">
                            <div className="flex flex-col items-start gap-1 min-w-0">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${
                                  isDelivered
                                    ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                                    : isFailedOrCancelled
                                      ? "bg-red-500/10 text-red-400 border border-red-500/30"
                                      : "bg-amber-500/10 text-amber-400 border border-amber-500/30"
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    isDelivered
                                      ? "bg-emerald-400"
                                      : isFailedOrCancelled
                                        ? "bg-red-400"
                                        : "bg-amber-400 animate-pulse"
                                  }`}
                                />
                                <span className="capitalize">
                                  {rawStatus.replace(/-/g, " ")}
                                </span>
                              </span>
                              {isCancelled &&
                                (order.cancellationReason ||
                                  formattedCancelledAt) && (
                                  <div className="text-[10px] text-[#A1A1AA] leading-snug max-w-[240px] space-y-0.5">
                                    {order.cancellationReason && (
                                      <p
                                        className="truncate"
                                        title={order.cancellationReason}
                                      >
                                        {order.cancellationReason}
                                      </p>
                                    )}
                                    {formattedCancelledAt && (
                                      <p className="font-mono text-[#A1A1AA]/80 whitespace-nowrap">
                                        {formattedCancelledAt}
                                      </p>
                                    )}
                                  </div>
                                )}
                            </div>
                          </td>
                          <td className="p-3 pr-4 text-right font-extrabold text-white font-display">
                            {amountValue != null
                              ? `₹${amountValue.toLocaleString()}`
                              : "-"}
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>

            {recentOrders.length === 0 && !loadingOrders && (
              <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-8 text-center text-[#A1A1AA] space-y-2 mt-4">
                <ShoppingCart size={24} className="mx-auto text-[#A1A1AA]/50" />
                <p className="text-sm font-medium text-white">No recent orders</p>
                <p className="text-xs text-[#A1A1AA]">When you place an order, it will appear here.</p>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

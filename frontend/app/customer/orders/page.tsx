"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { fetchOrders, type CustomerOrderSummary } from "@/lib/api";
import { formatOrderCode } from "@/lib/orderCode";
import {
  Search,
  Eye,
  Truck,
  CheckCircle2,
  Clock,
  Copy,
  Check,
  ShoppingBag,
  AlertCircle,
  Ban,
} from "lucide-react";
import { CancelOrderModal } from "@/components/customer/cancel-order-modal";

type CustomerOrder = {
  id: string;
  orderId?: string;
  customer: string;
  product: string;
  status: string;
  amount: number;
  date: string;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
};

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

type CancellingOrderState = {
  id: string;
  displayCode: string;
};

export default function OrdersPage() {
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cancellingOrder, setCancellingOrder] =
    useState<CancellingOrderState | null>(null);
  const router = useRouter();

  const normalizeOrder = (
    order: CustomerOrderSummary,
    index: number,
  ): CustomerOrder => {
    const firstItem = order.items?.[0];
    const productFromItem =
      typeof firstItem?.product === "string"
        ? firstItem.product
        : firstItem?.product?.name;
    const productName =
      productFromItem || firstItem?.name || "Assorted Items";
    const rawStatus = String(order.status || "pending").toLowerCase();
    const normalizedStatus =
      rawStatus === "completed" ? "delivered" : rawStatus;

    return {
      id: String(order.id || order._id || order.orderId || `order-${index}`),
      orderId: order.orderId ? String(order.orderId) : undefined,
      customer: order.customerName || order.customer || "Customer",
      product: productName,
      status: normalizedStatus,
      amount:
        typeof order.amount === "number"
          ? order.amount
          : typeof order.totalPrice === "number"
            ? order.totalPrice
            : 0,
      date:
        order.date ||
        order.createdAt ||
        order.updatedAt ||
        new Date().toISOString(),
      cancelledAt: order.cancelledAt ?? null,
      cancellationReason: order.cancellationReason ?? null,
    };
  };

  const loadOrders = async () => {
    setLoading(true);
    setError(null);

    try {
      const ordersData = await fetchOrders();
      const normalizedOrders = Array.isArray(ordersData)
        ? ordersData.map(normalizeOrder)
        : [];
      setOrders(normalizedOrders);
    } catch (fetchError) {
      setError(
        fetchError instanceof Error
          ? fetchError.message
          : "Failed to load orders",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrders();
  }, []);

  const handleCopyId = (valueToCopy: string) => {
    void navigator.clipboard.writeText(valueToCopy);
    setCopiedId(valueToCopy);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleOrderCancelled = () => {
    void loadOrders();
  };

  const filteredOrders = orders.filter((order) => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return true;
    const displayCode = formatOrderCode(order.orderId, order.id).toLowerCase();
    return (
      displayCode.includes(query) ||
      displayCode.replace(/^#/, "").includes(query.replace(/^#/, "")) ||
      (order.orderId || "").toLowerCase().includes(query) ||
      order.id.toLowerCase().includes(query) ||
      order.product.toLowerCase().includes(query) ||
      order.status.toLowerCase().includes(query)
    );
  });

  const orderStats = {
    total: orders.filter(
      (o) => !["cancelled", "failed", "returned"].includes(o.status),
    ).length,
    delivered: orders.filter(
      (o) => o.status === "delivered" || o.status === "completed",
    ).length,
    inTransit: orders.filter((o) =>
      ["shipped", "out-for-delivery"].includes(o.status),
    ).length,
    processing: orders.filter((o) =>
      ["pending", "processing", "assigned"].includes(o.status),
    ).length,
  };

  return (
    <div className="space-y-6 min-w-0">
      {/* Header */}
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-[0.25em] text-[#A1A1AA] font-mono">
          Purchases
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1 break-words">
          My Order History
        </h1>
        <p className="mt-1 text-sm text-[#A1A1AA] break-words">
          Track live dispatch routes, cancel unfulfilled orders, and review past
          deliveries.
        </p>
      </div>

      {/* Stats Overview */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm hover:border-[#F97316]/40 transition flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Delivered
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-emerald-400">
              <CheckCircle2 size={16} />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-display">
            {orderStats.delivered}
          </p>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm hover:border-[#F97316]/40 transition flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              In Transit
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-blue-400">
              <Truck size={16} />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-display">
            {orderStats.inTransit}
          </p>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm hover:border-[#F97316]/40 transition flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Processing
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-amber-400">
              <Clock size={16} />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-display">
            {orderStats.processing}
          </p>
        </div>
      </div>

      {/* Orders Table Container */}
      <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm space-y-4 min-w-0">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-[#2A2B30]/60">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white font-display">
              Orders History
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5 break-words">
              Detailed breakdown of all items ordered
            </p>
          </div>

          <div className="relative w-full sm:w-auto min-w-0">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]" />
            <input
              type="text"
              placeholder="Search by order ID or product..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full sm:w-72 pl-10 pr-4 py-2 bg-[#111214] border border-[#2A2B30] rounded-2xl text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-xs text-[#A1A1AA]">
            Loading orders history...
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-16 text-center space-y-2">
            <AlertCircle size={24} className="text-red-400" />
            <p className="text-sm font-bold text-white">Unable to load orders</p>
            <p className="text-xs text-[#A1A1AA] break-words max-w-md">{error}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="bg-[#111214] border-b border-[#2A2B30] text-[#A1A1AA] uppercase tracking-wider font-semibold">
                <tr>
                  <th className="p-3.5 pl-4">Order ID</th>
                  <th className="p-3.5">Product</th>
                  <th className="p-3.5">Date</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Amount</th>
                  <th className="p-3.5 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2B30]/60">
                {filteredOrders.map((order, index) => {
                  const mongoId = order.id;
                  const copyTarget = order.orderId || order.id;
                  const displayId = formatOrderCode(order.orderId, order.id);
                  const isCopied = copiedId === copyTarget;
                  const rawStatus = (order.status || "pending").toLowerCase();
                  const isDelivered =
                    rawStatus === "delivered" || rawStatus === "completed";
                  const isShipped =
                    rawStatus === "shipped" || rawStatus === "out-for-delivery";
                  const isFailedOrCancelled =
                    rawStatus === "cancelled" ||
                    rawStatus === "failed" ||
                    rawStatus === "returned";
                  const isCancelled = rawStatus === "cancelled";
                  const formattedCancelledAt = isCancelled
                    ? formatCancelledAt(order.cancelledAt)
                    : null;
                  const canCancel = rawStatus === "pending";

                  return (
                    <tr
                      key={mongoId || `order-${index}`}
                      className="hover:bg-[#111214]/60 transition"
                    >
                      <td className="p-3.5 pl-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleCopyId(copyTarget)}
                          title={`Copy full ID: ${copyTarget}`}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[#111214] border border-[#2A2B30] text-[11px] font-mono text-[#A1A1AA] hover:text-[#F97316] hover:border-[#F97316]/40 transition cursor-pointer"
                        >
                          <span>{displayId}</span>
                          {isCopied ? (
                            <Check size={10} className="text-green-400" />
                          ) : (
                            <Copy size={10} />
                          )}
                        </button>
                      </td>
                      <td className="p-3.5 font-bold text-white font-display max-w-[240px]">
                        <span
                          className="block truncate"
                          title={order.product || "Assorted items"}
                        >
                          {order.product || "Assorted items"}
                        </span>
                      </td>
                      <td className="p-3.5 text-[#A1A1AA] font-mono whitespace-nowrap">
                        {new Date(order.date).toLocaleDateString()}
                      </td>
                      <td className="p-3.5">
                        <div className="flex flex-col items-start gap-1 min-w-0">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${
                              isDelivered
                                ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                                : isShipped
                                  ? "bg-blue-500/10 text-blue-400 border border-blue-500/30"
                                  : isFailedOrCancelled
                                    ? "bg-red-500/10 text-red-400 border border-red-500/30"
                                    : "bg-amber-500/10 text-amber-400 border border-amber-500/30"
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                isDelivered
                                  ? "bg-emerald-400"
                                  : isShipped
                                    ? "bg-blue-400"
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
                            (order.cancellationReason || formattedCancelledAt) && (
                              <div className="text-[10px] text-[#A1A1AA] leading-snug max-w-[220px] space-y-0.5">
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
                      <td className="p-3.5 text-right font-extrabold text-white font-display whitespace-nowrap">
                        ₹{order.amount.toLocaleString()}
                      </td>
                      <td className="p-3.5 pr-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          {canCancel && (
                            <button
                              type="button"
                              onClick={() =>
                                setCancellingOrder({
                                  id: mongoId,
                                  displayCode: displayId,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-red-500/10 border border-red-500/30 text-xs font-semibold text-red-400 hover:text-red-300 hover:bg-red-500/20 transition cursor-pointer shrink-0"
                              title="Cancel order and restore stock"
                            >
                              <Ban size={12} />
                              <span>Cancel</span>
                            </button>
                          )}
                          {isFailedOrCancelled ? (
                            <span className="inline-flex items-center px-3 py-1 rounded-xl bg-[#111214] border border-[#2A2B30] text-xs font-medium text-[#A1A1AA]/70 cursor-not-allowed shrink-0">
                              Closed
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                router.push(
                                  `/customer/tracking?orderId=${encodeURIComponent(order.id)}`,
                                )
                              }
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-[#111214] border border-[#2A2B30] text-xs font-semibold text-[#FDBA74] hover:text-[#F97316] hover:border-[#F97316]/50 transition cursor-pointer shrink-0"
                            >
                              <Eye size={12} />
                              <span>Track</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {filteredOrders.length === 0 && (
              <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-10 text-center text-[#A1A1AA] space-y-2 mt-4">
                <ShoppingBag size={24} className="mx-auto text-[#A1A1AA]/40" />
                <p className="text-sm font-bold text-white">No orders found</p>
                <p className="text-xs text-[#A1A1AA]">
                  Try adjusting your search criteria or browse our catalog.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Cancel Order Modal */}
      <CancelOrderModal
        isOpen={Boolean(cancellingOrder)}
        onClose={() => setCancellingOrder(null)}
        orderId={cancellingOrder?.id || ""}
        displayOrderCode={cancellingOrder?.displayCode}
        onOrderCancelled={handleOrderCancelled}
      />
    </div>
  );
}

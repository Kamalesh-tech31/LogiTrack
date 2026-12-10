"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { TwoStageDeliveryMap } from "@/components/customer/TwoStageDeliveryMap";
import {
  fetchDeliveryByOrderId,
  fetchCustomerOrders as fetchOrders,
  type CustomerOrderSummary,
} from "@/lib/api";
import { formatOrderCode } from "@/lib/orderCode";
import {
  Package,
  Truck,
  CheckCircle2,
  MapPin,
  RefreshCw,
  Copy,
  Check,
  Navigation,
  AlertCircle,
  Clock,
  Store,
  KeyRound,
  Ban,
  RotateCcw,
} from "lucide-react";

const TERMINAL_ORDER_STATUSES = [
  "delivered",
  "completed",
  "cancelled",
  "failed",
  "returned",
];

const CLOSED_ORDER_STATUSES = ["cancelled", "failed", "returned"];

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

const statusConfig = {
  delivered: {
    label: "Delivered",
    color: "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30",
    icon: CheckCircle2,
  },
  completed: {
    label: "Completed",
    color: "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30",
    icon: CheckCircle2,
  },
  "out-for-delivery": {
    label: "Arrived at Destination",
    color: "bg-purple-500/10 text-purple-400 border border-purple-500/30",
    icon: MapPin,
  },
  shipped: {
    label: "Heading to You",
    color: "bg-blue-500/10 text-blue-400 border border-blue-500/30",
    icon: Truck,
  },
  assigned: {
    label: "Driver Claimed",
    color: "bg-orange-500/10 text-orange-400 border border-orange-500/30",
    icon: Navigation,
  },
  processing: {
    label: "Processing",
    color: "bg-amber-500/10 text-amber-400 border border-amber-500/30",
    icon: Clock,
  },
  pending: {
    label: "Order Placed",
    color: "bg-amber-500/10 text-amber-400 border border-amber-500/30",
    icon: Clock,
  },
  cancelled: {
    label: "Cancelled",
    color: "bg-red-500/10 text-red-400 border border-red-500/30",
    icon: Ban,
  },
  failed: {
    label: "Failed",
    color: "bg-red-500/10 text-red-400 border border-red-500/30",
    icon: AlertCircle,
  },
  returned: {
    label: "Returned",
    color: "bg-red-500/10 text-red-400 border border-red-500/30",
    icon: RotateCcw,
  },
};

type TrackingOrder = {
  id: string;
  orderId?: string;
  customer: string;
  status: string;
  amount: number;
  date: string;
  sequenceOrder?: number | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
};

type RoutePoint = {
  lat?: number;
  lng?: number;
  name?: string;
  fullAddress?: string;
};

type DeliveryRouteData = {
  isClaimed?: boolean;
  status?: string;
  deliveryStage?: string;
  orderId?: string;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  agent?: {
    name?: string;
    phone?: string | null;
  } | null;
  origin?: RoutePoint | null;
  destination?: RoutePoint | null;
  currentPosition?: RoutePoint | null;
  order?: {
    _id?: string;
    orderId?: string;
    status?: string;
    cancelledAt?: string | null;
    cancellationReason?: string | null;
  } | null;
};

type RawTrackingOrder = CustomerOrderSummary & {
  raw?: {
    sequenceOrder?: number | null;
    cancelledAt?: string | null;
    cancellationReason?: string | null;
  };
};

function normalizeOrder(
  order: RawTrackingOrder,
  index: number,
): TrackingOrder {
  return {
    id: String(order.id || order._id || order.orderId || `order-${index}`),
    orderId: order.orderId ? String(order.orderId) : undefined,
    customer:
      order.customer ||
      order.customerName ||
      order.customer_name ||
      "Customer",
    status: (order.status || "pending").toLowerCase(),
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
    sequenceOrder: order.sequenceOrder || order.raw?.sequenceOrder || null,
    cancelledAt: order.cancelledAt ?? order.raw?.cancelledAt ?? null,
    cancellationReason:
      order.cancellationReason ?? order.raw?.cancellationReason ?? null,
  };
}

async function fetchRouteSummary(
  currentPosition: RoutePoint | null | undefined,
  destination: RoutePoint | null | undefined,
) {
  if (!currentPosition || !destination) return null;
  if (
    typeof currentPosition.lat !== "number" ||
    typeof currentPosition.lng !== "number" ||
    typeof destination.lat !== "number" ||
    typeof destination.lng !== "number"
  ) {
    return null;
  }

  // Identical coordinates check (0m distance)
  if (
    Math.abs(currentPosition.lat - destination.lat) < 0.00005 &&
    Math.abs(currentPosition.lng - destination.lng) < 0.00005
  ) {
    return {
      distance: 0,
      duration: 0,
    };
  }

  try {
    const response = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${currentPosition.lng},${currentPosition.lat};${destination.lng},${destination.lat}?overview=false&geometries=geojson`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "LogiTrack/1.0",
        },
      },
    );

    if (!response.ok) return { distance: 0, duration: 0 };
    const data = await response.json();
    if (!data.routes || data.routes.length === 0) {
      return { distance: 0, duration: 0 };
    }

    const route = data.routes[0];
    return {
      distance: Math.round((route.distance / 1000) * 10) / 10,
      duration: Math.round(route.duration / 60),
    };
  } catch {
    return { distance: 0, duration: 0 };
  }
}

function TrackingContent() {
  const searchParams = useSearchParams();
  const orderIdQuery = searchParams.get("orderId");
  const [orders, setOrders] = useState<TrackingOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [deliveryRoute, setDeliveryRoute] = useState<DeliveryRouteData | null>(
    null,
  );
  const [routeInfo, setRouteInfo] = useState<{
    distance: number;
    duration: number;
  } | null>(null);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadingTracking, setLoadingTracking] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pollLatestRouteRef = useRef<(() => Promise<void>) | null>(null);
  const isManualRefreshRef = useRef(false);

  const handleCopyId = (valueToCopy: string) => {
    void navigator.clipboard.writeText(valueToCopy);
    setCopiedId(valueToCopy);
    setTimeout(() => setCopiedId(null), 2000);
  };

  useEffect(() => {
    const loadOrders = async () => {
      setLoadingOrders(true);
      setOrdersError(null);

      try {
        const ordersData = await fetchOrders();
        const normalizedOrders = Array.isArray(ordersData)
          ? ordersData.map(normalizeOrder)
          : [];
        setOrders(normalizedOrders);
        const firstActiveOrder = normalizedOrders.find(
          (order) =>
            !TERMINAL_ORDER_STATUSES.includes(
              (order.status || "").toLowerCase(),
            ),
        );
        const matchedFromQuery = orderIdQuery
          ? normalizedOrders.find(
              (order) =>
                order.id === orderIdQuery || order.orderId === orderIdQuery,
            )
          : undefined;
        setSelectedOrderId(
          matchedFromQuery?.id ||
            (firstActiveOrder ? firstActiveOrder.id : null),
        );
      } catch (fetchError) {
        setOrdersError(
          fetchError instanceof Error
            ? fetchError.message
            : "Unable to load orders",
        );
      } finally {
        setLoadingOrders(false);
      }
    };

    void loadOrders();
  }, [orderIdQuery]);

  const activeOrders = orders.filter(
    (order) =>
      !TERMINAL_ORDER_STATUSES.includes((order.status || "").toLowerCase()),
  );
  const selectedOrder =
    activeOrders.find((order) => order.id === selectedOrderId) ||
    orders.find((order) => order.id === selectedOrderId) ||
    activeOrders[0] ||
    null;

  const doesRouteMatchSelectedOrder = (
    route: DeliveryRouteData | null,
    order: TrackingOrder | null,
  ): route is DeliveryRouteData => {
    if (!route || !order) return false;
    const routeMongoId = route.order?._id ? String(route.order._id) : null;
    const routeOrderCode =
      route.order?.orderId || route.orderId
        ? String(route.order?.orderId || route.orderId)
        : null;
    const selectedId = String(order.id);
    const selectedOrderCode = order.orderId ? String(order.orderId) : null;

    if (routeMongoId && routeMongoId === selectedId) return true;
    if (
      routeOrderCode &&
      (routeOrderCode === selectedId ||
        (selectedOrderCode !== null && routeOrderCode === selectedOrderCode))
    ) {
      return true;
    }
    return false;
  };

  const matchedDeliveryRoute = doesRouteMatchSelectedOrder(
    deliveryRoute,
    selectedOrder,
  )
    ? deliveryRoute
    : null;

  const selectedStatusNorm = (selectedOrder?.status || "").toLowerCase();
  const routeStatusNorm = (
    matchedDeliveryRoute?.status ||
    matchedDeliveryRoute?.order?.status ||
    ""
  ).toLowerCase();
  const isCurrentOrderTerminal = Boolean(
    selectedOrder &&
      (TERMINAL_ORDER_STATUSES.includes(selectedStatusNorm) ||
        TERMINAL_ORDER_STATUSES.includes(routeStatusNorm)),
  );

  useEffect(() => {
    setDeliveryRoute(null);
    setRouteInfo(null);
    setRouteError(null);
  }, [selectedOrderId]);

  useEffect(() => {
    let isCancelled = false;

    const loadDeliveryRoute = async (isManual = false) => {
      if (!selectedOrderId) {
        setDeliveryRoute(null);
        setRouteInfo(null);
        setRouteError(null);
        return;
      }

      if (isManual) {
        setLoadingTracking(true);
        setRouteError(null);
      }

      try {
        const deliveryData = (await fetchDeliveryByOrderId(
          selectedOrderId,
        )) as DeliveryRouteData;
        if (isCancelled) return;

        setRouteError(null);
        setDeliveryRoute(deliveryData);

        const fetchedStatus = (
          deliveryData?.status ||
          deliveryData?.order?.status ||
          ""
        ).toLowerCase();
        if (
          TERMINAL_ORDER_STATUSES.includes(fetchedStatus) &&
          pollTimerRef.current
        ) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }

        if (
          deliveryData.isClaimed &&
          deliveryData.currentPosition &&
          deliveryData.destination
        ) {
          const target =
            deliveryData.deliveryStage === "TO_WAREHOUSE"
              ? deliveryData.origin
              : deliveryData.destination;

          const routeSummary = await fetchRouteSummary(
            deliveryData.currentPosition,
            target,
          );
          if (!isCancelled) {
            setRouteInfo(routeSummary);
          }
        } else {
          setRouteInfo(null);
        }
      } catch (fetchError) {
        if (!isCancelled) {
          setRouteError(
            fetchError instanceof Error
              ? fetchError.message
              : "Unable to load delivery tracking data",
          );
          setDeliveryRoute(null);
          setRouteInfo(null);
        }
      } finally {
        if (!isCancelled && isManual) {
          setLoadingTracking(false);
        }
      }
    };

    pollLatestRouteRef.current = () => loadDeliveryRoute(false);
    const isManual = isManualRefreshRef.current;
    isManualRefreshRef.current = false;
    void loadDeliveryRoute(isManual);

    return () => {
      isCancelled = true;
      pollLatestRouteRef.current = null;
    };
  }, [selectedOrderId, refreshKey]);

  useEffect(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    // Auto-poll live telemetry every 6 seconds ONLY for active non-terminal orders
    if (!selectedOrderId || isCurrentOrderTerminal) {
      return;
    }

    pollTimerRef.current = setInterval(() => {
      void pollLatestRouteRef.current?.();
    }, 6000);

    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [selectedOrderId, isCurrentOrderTerminal]);

  useEffect(() => {
    if (!selectedOrderId && selectedOrder) {
      setSelectedOrderId(selectedOrder.id);
    }
  }, [selectedOrder, selectedOrderId]);

  const refreshTracking = () => {
    if (selectedOrderId) {
      isManualRefreshRef.current = true;
      setRefreshKey((value) => value + 1);
    }
  };

  const effectiveStatus = CLOSED_ORDER_STATUSES.includes(routeStatusNorm)
    ? routeStatusNorm
    : selectedStatusNorm;
  const isClosedOrder = CLOSED_ORDER_STATUSES.includes(effectiveStatus);
  const isCancelledOrder = effectiveStatus === "cancelled";

  const cancellationReason =
    matchedDeliveryRoute?.cancellationReason ||
    matchedDeliveryRoute?.order?.cancellationReason ||
    selectedOrder?.cancellationReason ||
    null;
  const formattedCancelledAt = formatCancelledAt(
    matchedDeliveryRoute?.cancelledAt ||
      matchedDeliveryRoute?.order?.cancelledAt ||
      selectedOrder?.cancelledAt ||
      null,
  );

  const isOrderClaimed = Boolean(
    !isClosedOrder &&
      matchedDeliveryRoute?.isClaimed &&
      matchedDeliveryRoute?.deliveryStage !== "UNCLAIMED",
  );

  const stage = matchedDeliveryRoute?.deliveryStage || "UNCLAIMED";
  const isDelivered =
    matchedDeliveryRoute?.status === "delivered" || stage === "DELIVERED";

  const selectedOrderCode = selectedOrder
    ? formatOrderCode(
        selectedOrder.orderId ||
          matchedDeliveryRoute?.orderId ||
          matchedDeliveryRoute?.order?.orderId,
        selectedOrder.id,
      )
    : "";

  const selectedCopyValue = selectedOrder
    ? selectedOrder.orderId ||
      matchedDeliveryRoute?.orderId ||
      matchedDeliveryRoute?.order?.orderId ||
      selectedOrder.id
    : "";

  return (
    <div className="space-y-8 max-w-7xl mx-auto min-w-0">
      {/* Customer-Friendly Header */}
      <div className="min-w-0">
        <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.25em] text-[#A1A1AA]">
          Live Telemetry & Milestones
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1 break-words">
          Track Your Shipment
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl leading-relaxed break-words">
          Monitor your package in real time across the two-stage pickup and customer delivery route.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column: Orders List */}
        <div className="space-y-4 lg:col-span-1 min-w-0">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider font-mono">
            Shipments ({orders.length})
          </h2>

          {loadingOrders ? (
            <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-8 text-center text-xs text-[#A1A1AA]">
              Loading orders...
            </div>
          ) : ordersError ? (
            <div className="rounded-3xl border border-red-500/30 bg-red-500/10 p-6 text-center space-y-2">
              <AlertCircle size={20} className="mx-auto text-red-400" />
              <p className="text-xs text-red-300 font-medium break-words">{ordersError}</p>
            </div>
          ) : orders.length > 0 ? (
            orders.map((order) => {
              const statusKey = (order.status || "pending").toLowerCase() as keyof typeof statusConfig;
              const status = statusConfig[statusKey] || statusConfig.pending;
              const isSelected = order.id === selectedOrder?.id;
              const displayId = formatOrderCode(order.orderId, order.id);

              return (
                <div
                  key={order.id}
                  onClick={() => setSelectedOrderId(order.id)}
                  className={`cursor-pointer rounded-3xl border p-5 transition-all duration-200 min-w-0 ${
                    isSelected
                      ? "border-[#F97316] bg-[#F97316]/10 shadow-[0_0_20px_rgba(249,115,22,0.15)]"
                      : "border-[#2A2B30] bg-[#1A1B1E] hover:border-[#2A2B30]/90 hover:bg-[#1A1B1E]/80"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <p
                        title={`Order ${displayId}`}
                        className="font-bold text-white text-sm font-display truncate"
                      >
                        Order {displayId}
                      </p>
                      <p
                        title={order.customer}
                        className="text-xs text-[#A1A1AA] mt-0.5 truncate"
                      >
                        {order.customer}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 max-w-full truncate ${status.color}`}
                    >
                      {status.label}
                    </span>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs border-t border-[#2A2B30]/60 pt-3">
                    <span className="text-[#A1A1AA] font-mono">
                      {new Date(order.date).toLocaleDateString()}
                    </span>
                    <span className="font-extrabold text-white font-display">
                      ₹{order.amount.toLocaleString()}
                    </span>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-8 text-center text-[#A1A1AA] space-y-2">
              <CheckCircle2 size={24} className="mx-auto text-emerald-400" />
              <p className="text-sm font-bold text-white">No active orders</p>
              <p className="text-xs text-[#A1A1AA]">
                Your placed orders will appear here for live tracking.
              </p>
            </div>
          )}
        </div>

        {/* Right Column: Live Map & State Machine */}
        <div className="space-y-4 lg:col-span-2 min-w-0">
          {selectedOrder ? (
            <div className="space-y-4 min-w-0">
              {/* Order Header Box */}
              <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between min-w-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <h2 className="text-xl font-extrabold text-white font-display truncate">
                      Order {selectedOrderCode}
                    </h2>
                    <button
                      type="button"
                      onClick={() => handleCopyId(selectedCopyValue)}
                      title={`Copy full ID: ${selectedCopyValue}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#111214] border border-[#2A2B30] text-[11px] font-mono text-[#A1A1AA] hover:text-[#F97316] hover:border-[#F97316]/40 transition cursor-pointer shrink-0"
                    >
                      <span>{selectedOrderCode || "COPY"}</span>
                      {copiedId === selectedCopyValue ? (
                        <Check size={10} className="text-green-400" />
                      ) : (
                        <Copy size={10} />
                      )}
                    </button>
                  </div>
                  <p
                    title={selectedOrder.customer}
                    className="text-xs text-[#A1A1AA] mt-1 truncate"
                  >
                    Customer: {selectedOrder.customer}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={refreshTracking}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-[#111214] border border-[#2A2B30] text-xs font-semibold text-[#FDBA74] hover:text-white hover:border-[#F97316]/50 transition cursor-pointer self-start sm:self-auto shrink-0"
                >
                  <RefreshCw
                    size={13}
                    className={loadingTracking ? "animate-spin" : ""}
                  />
                  <span>Refresh Telemetry</span>
                </button>
              </div>

              {/* Delivery State Machine & Timeline */}
              {isClosedOrder ? (
                <div className="rounded-3xl border border-red-500/30 bg-[#1A1B1E] p-8 sm:p-12 text-center space-y-4">
                  <div className="inline-flex h-16 w-16 items-center justify-center rounded-3xl bg-red-500/10 border border-red-500/30 text-red-400">
                    {isCancelledOrder ? (
                      <Ban size={32} />
                    ) : effectiveStatus === "returned" ? (
                      <RotateCcw size={32} />
                    ) : (
                      <AlertCircle size={32} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-mono font-semibold bg-red-500/10 text-red-400 border border-red-500/30 capitalize">
                      {effectiveStatus}
                    </span>
                    <h3 className="text-xl font-bold text-white font-display mt-3 break-words">
                      {isCancelledOrder ? "Order Cancelled" : "Order Closed"}
                    </h3>
                    <p className="text-xs sm:text-sm text-[#A1A1AA] mt-2 max-w-lg mx-auto leading-relaxed break-words">
                      {isCancelledOrder
                        ? "This order has been cancelled and is no longer active for delivery tracking."
                        : "This order has been closed and is no longer active for live route tracking."}
                    </p>
                  </div>

                  {(cancellationReason || formattedCancelledAt) && (
                    <div className="pt-4 border-t border-[#2A2B30]/60 max-w-md mx-auto space-y-1.5 text-xs text-[#A1A1AA]">
                      {cancellationReason && (
                        <p className="break-words">
                          <span className="font-semibold text-white">Reason:</span>{" "}
                          {cancellationReason}
                        </p>
                      )}
                      {formattedCancelledAt && (
                        <p className="font-mono text-[11px] text-[#A1A1AA]/90">
                          {isCancelledOrder ? "Cancelled on" : "Closed on"}:{" "}
                          {formattedCancelledAt}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : routeError ? (
                <div className="rounded-3xl border border-red-500/30 bg-red-500/10 p-6 sm:p-8 text-center space-y-3">
                  <AlertCircle size={24} className="mx-auto text-red-400" />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white">
                      Unable to Load Tracking Telemetry
                    </h3>
                    <p className="text-xs text-red-300 mt-1 break-words max-w-md mx-auto">
                      {routeError}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={refreshTracking}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-[#111214] border border-[#2A2B30] text-xs font-semibold text-[#FDBA74] hover:text-white hover:border-[#F97316]/50 transition cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    <span>Retry</span>
                  </button>
                </div>
              ) : isOrderClaimed && matchedDeliveryRoute ? (
                <div className="space-y-4 min-w-0">
                  {/* Step Progress Milestone Bar */}
                  <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                        Delivery Milestones
                      </h3>
                      <span className="text-[11px] font-mono text-[#F97316] break-words">
                        {isDelivered
                          ? "Fulfillment Completed"
                          : stage === "TO_WAREHOUSE"
                            ? "Stage 1: En Route to Pickup Warehouse"
                            : stage === "TO_CUSTOMER"
                              ? "Stage 2: En Route to Your Address"
                              : stage === "AT_CUSTOMER"
                                ? "Driver Arrived at Destination"
                                : stage === "OTP_REQUESTED"
                                  ? "Awaiting OTP Verification"
                                  : "In Transit"}
                      </span>
                    </div>

                    {/* Step Dots */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-2 text-left sm:text-center text-[11px] sm:text-[10px] font-mono">
                      {/* Step 1: Claimed */}
                      <div className="space-y-1 min-w-0">
                        <div className="h-1.5 rounded-full bg-[#F97316]"></div>
                        <p className="text-white font-semibold leading-tight break-words">
                          Claimed
                        </p>
                      </div>

                      {/* Step 2: Pickup */}
                      <div className="space-y-1 min-w-0">
                        <div
                          className={`h-1.5 rounded-full ${
                            stage === "TO_WAREHOUSE"
                              ? "bg-[#F97316] animate-pulse"
                              : "bg-[#F97316]"
                          }`}
                        ></div>
                        <p
                          className={`leading-tight break-words ${
                            stage === "TO_WAREHOUSE"
                              ? "text-[#FDBA74] font-bold"
                              : "text-white font-semibold"
                          }`}
                        >
                          Pickup Hub
                        </p>
                      </div>

                      {/* Step 3: Traveling */}
                      <div className="space-y-1 min-w-0">
                        <div
                          className={`h-1.5 rounded-full ${
                            stage === "TO_CUSTOMER"
                              ? "bg-[#10B981] animate-pulse"
                              : stage === "AT_CUSTOMER" ||
                                  stage === "OTP_REQUESTED" ||
                                  isDelivered
                                ? "bg-[#10B981]"
                                : "bg-[#2A2B30]"
                          }`}
                        ></div>
                        <p
                          className={`leading-tight break-words ${
                            stage === "TO_CUSTOMER"
                              ? "text-emerald-400 font-bold"
                              : stage === "AT_CUSTOMER" ||
                                  stage === "OTP_REQUESTED" ||
                                  isDelivered
                                ? "text-white"
                                : "text-[#A1A1AA]"
                          }`}
                        >
                          Out for Delivery
                        </p>
                      </div>

                      {/* Step 4: Arrived */}
                      <div className="space-y-1 min-w-0">
                        <div
                          className={`h-1.5 rounded-full ${
                            stage === "AT_CUSTOMER" || stage === "OTP_REQUESTED"
                              ? "bg-purple-500 animate-pulse"
                              : isDelivered
                                ? "bg-[#10B981]"
                                : "bg-[#2A2B30]"
                          }`}
                        ></div>
                        <p
                          className={`leading-tight break-words ${
                            stage === "AT_CUSTOMER" || stage === "OTP_REQUESTED"
                              ? "text-purple-400 font-bold"
                              : isDelivered
                                ? "text-white"
                                : "text-[#A1A1AA]"
                          }`}
                        >
                          Arrived
                        </p>
                      </div>

                      {/* Step 5: Delivered */}
                      <div className="space-y-1 min-w-0 col-span-2 sm:col-span-1">
                        <div
                          className={`h-1.5 rounded-full ${
                            isDelivered ? "bg-emerald-400" : "bg-[#2A2B30]"
                          }`}
                        ></div>
                        <p
                          className={`leading-tight break-words ${
                            isDelivered
                              ? "text-emerald-400 font-bold"
                              : "text-[#A1A1AA]"
                          }`}
                        >
                          Delivered
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Telemetry Information Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {/* Driver Card */}
                    <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
                        <Navigation className="h-4 w-4 text-[#F97316] shrink-0" />
                        <span className="font-semibold uppercase tracking-wider text-[10px] truncate">
                          Delivery Agent
                        </span>
                      </div>
                      <p
                        title={matchedDeliveryRoute.agent?.name || "Assigned Driver"}
                        className="text-sm font-bold text-white font-display truncate"
                      >
                        {matchedDeliveryRoute.agent?.name || "Assigned Driver"}
                      </p>
                      <p
                        title={matchedDeliveryRoute.agent?.phone || "Contact via LogiTrack"}
                        className="text-xs text-[#A1A1AA] truncate"
                      >
                        {matchedDeliveryRoute.agent?.phone || "Contact via LogiTrack"}
                      </p>
                    </div>

                    {/* Warehouse Origin Card */}
                    <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
                        <Store className="h-4 w-4 text-sky-400 shrink-0" />
                        <span className="font-semibold uppercase tracking-wider text-[10px] truncate">
                          Pickup Warehouse
                        </span>
                      </div>
                      <p
                        title={matchedDeliveryRoute.origin?.name || "Merchant Warehouse"}
                        className="text-sm font-bold text-white font-display truncate"
                      >
                        {matchedDeliveryRoute.origin?.name || "Merchant Warehouse"}
                      </p>
                      <p
                        title={matchedDeliveryRoute.origin?.fullAddress || "Verified Business Hub"}
                        className="text-xs text-[#A1A1AA] truncate"
                      >
                        {matchedDeliveryRoute.origin?.fullAddress || "Verified Business Hub"}
                      </p>
                    </div>

                    {/* Customer Destination Card */}
                    <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
                        <MapPin className="h-4 w-4 text-emerald-400 shrink-0" />
                        <span className="font-semibold uppercase tracking-wider text-[10px] truncate">
                          Your Address
                        </span>
                      </div>
                      <p
                        title={matchedDeliveryRoute.destination?.name || "Customer Destination"}
                        className="text-sm font-bold text-white font-display truncate"
                      >
                        {matchedDeliveryRoute.destination?.name || "Customer Destination"}
                      </p>
                      <p
                        title={
                          matchedDeliveryRoute.destination?.fullAddress ||
                          selectedOrder.customer
                        }
                        className="text-xs text-[#A1A1AA] truncate"
                      >
                        {matchedDeliveryRoute.destination?.fullAddress ||
                          selectedOrder.customer}
                      </p>
                    </div>
                  </div>

                  {/* OTP Notification Banner when driver arrives */}
                  {stage === "OTP_REQUESTED" && (
                    <div className="rounded-3xl border border-purple-500/40 bg-purple-500/10 p-5 flex items-start sm:items-center gap-4 min-w-0">
                      <div className="h-10 w-10 rounded-2xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-400 shrink-0">
                        <KeyRound size={20} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="text-sm font-bold text-white">
                          Delivery Verification OTP Dispatched
                        </h4>
                        <p className="text-xs text-purple-200/80 mt-0.5 break-words">
                          A 6-digit delivery handoff passcode has been emailed to you. Please provide it to your delivery agent upon package handover.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Two-Stage Interactive Map Container */}
                  <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] overflow-hidden shadow-sm">
                    <div className="p-4 border-b border-[#2A2B30]/60 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white font-display flex items-center gap-2 min-w-0">
                        <MapPin size={15} className="text-[#F97316] shrink-0" />
                        <span className="truncate">Live Two-Stage Delivery Route</span>
                      </h3>
                      {routeInfo && (
                        <div className="flex items-center gap-3 text-xs font-mono text-[#FDBA74] shrink-0">
                          <span>{routeInfo.distance} km</span>
                          <span>•</span>
                          <span>~{routeInfo.duration} mins</span>
                        </div>
                      )}
                    </div>
                    <div className="h-96 overflow-hidden">
                      <TwoStageDeliveryMap
                        agentPosition={
                          matchedDeliveryRoute.currentPosition?.lat != null &&
                          matchedDeliveryRoute.currentPosition?.lng != null
                            ? {
                                lat: matchedDeliveryRoute.currentPosition.lat,
                                lng: matchedDeliveryRoute.currentPosition.lng,
                                name: matchedDeliveryRoute.agent?.name,
                              }
                            : null
                        }
                        warehousePosition={
                          matchedDeliveryRoute.origin?.lat != null &&
                          matchedDeliveryRoute.origin?.lng != null
                            ? {
                                lat: matchedDeliveryRoute.origin.lat,
                                lng: matchedDeliveryRoute.origin.lng,
                                name: matchedDeliveryRoute.origin.name,
                                address: matchedDeliveryRoute.origin.fullAddress,
                              }
                            : null
                        }
                        customerPosition={
                          matchedDeliveryRoute.destination?.lat != null &&
                          matchedDeliveryRoute.destination?.lng != null
                            ? {
                                lat: matchedDeliveryRoute.destination.lat,
                                lng: matchedDeliveryRoute.destination.lng,
                                name: matchedDeliveryRoute.destination.name,
                                address: matchedDeliveryRoute.destination.fullAddress,
                              }
                            : null
                        }
                        deliveryStage={stage}
                        isDelivered={isDelivered}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* Unclaimed Order Standby State: No Fake Map, No Fake Route */
                <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-8 sm:p-12 text-center space-y-4">
                  <div className="inline-flex h-16 w-16 items-center justify-center rounded-3xl bg-[#F97316]/10 border border-[#F97316]/30 text-[#F97316] animate-pulse">
                    <Clock size={32} />
                  </div>
                  <div className="min-w-0">
                    <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-mono font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/30">
                      Standby • Dispatch Queue
                    </span>
                    <h3 className="text-xl font-bold text-white font-display mt-3 break-words">
                      Waiting for a Delivery Agent to Claim Your Order
                    </h3>
                    <p className="text-xs sm:text-sm text-[#A1A1AA] mt-2 max-w-lg mx-auto leading-relaxed break-words">
                      Your order has been confirmed and placed in the fleet dispatch queue. Live telemetry and the interactive two-segment route map will begin as soon as a delivery driver claims your shipment.
                    </p>
                  </div>

                  <div className="pt-4 border-t border-[#2A2B30]/60 max-w-md mx-auto flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#A1A1AA]">
                    <span>Status: Pending Dispatch</span>
                    <span>Auto-checking for driver updates...</span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-12 text-center text-[#A1A1AA] space-y-2">
              <Package size={28} className="mx-auto text-[#A1A1AA]/40" />
              <p className="text-sm font-bold text-white">Select an order to track</p>
              <p className="text-xs text-[#A1A1AA]">
                Choose an active shipment from the list on the left.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function TrackingPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs text-[#A1A1AA]">Loading tracking...</div>
      }
    >
      <TrackingContent />
    </Suspense>
  );
}

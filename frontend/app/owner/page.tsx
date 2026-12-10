"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import DashboardCard from "@/components/owner/DashboardCard";
import { Coins, ShoppingCart, Package, Users, ArrowRight, Copy, Check, AlertTriangle, UserCheck, ShieldCheck } from "lucide-react";
import {
  fetchOwnerProducts,
  fetchOwnerOrders,
  fetchAnalytics,
  fetchOwnerInventory,
  fetchOwnerDeliveries,
  fetchOwnerDeliveryAgents,
  type OwnerProductRecord,
  type OwnerOrderRecord,
  type InventoryProduct,
  type OwnerAnalyticsData,
  type OwnerDeliveryRecord,
  type OwnerDeliveryAgentRecord,
} from "@/lib/api";
import { formatOrderCode } from "@/lib/orderCode";
import { isLowStock } from "@/lib/inventory";

interface FleetAgentDisplay {
  _id: string;
  name: string;
  contact?: string | null;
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

export default function OwnerDashboard() {
  const [products, setProducts] = useState<OwnerProductRecord[]>([]);
  const [orders, setOrders] = useState<OwnerOrderRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryProduct[]>([]);
  const [analytics, setAnalytics] = useState<OwnerAnalyticsData | null>(null);
  const [deliveries, setDeliveries] = useState<OwnerDeliveryRecord[]>([]);
  const [deliveryAgents, setDeliveryAgents] = useState<OwnerDeliveryAgentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    let isFetching = false;

    async function loadAll(showLoading = true) {
      if (isFetching) return;
      isFetching = true;
      if (showLoading) {
        setLoading(true);
        setError(null);
      }

      try {
        const [
          productsData,
          businessOrders,
          inventoryData,
          analyticsData,
          activeDeliveries,
          completedList,
          deliveredList,
          deliveryAgentsData,
        ] = await Promise.all([
          fetchOwnerProducts(),
          fetchOwnerOrders(),
          fetchOwnerInventory(),
          fetchAnalytics(),
          fetchOwnerDeliveries({ owner: true }),
          fetchOwnerDeliveries({ owner: true, status: "completed" }),
          fetchOwnerDeliveries({ owner: true, status: "delivered" }),
          fetchOwnerDeliveryAgents(),
        ]);

        if (!isMounted) return;

        const merged: OwnerDeliveryRecord[] = [
          ...(Array.isArray(activeDeliveries) ? activeDeliveries : []),
          ...(Array.isArray(completedList) ? completedList : []),
          ...(Array.isArray(deliveredList) ? deliveredList : []),
        ];
        const map = new Map<string, OwnerDeliveryRecord>();
        merged.forEach((m) => {
          if (m && m.id) map.set(m.id, m);
        });

        setProducts(Array.isArray(productsData) ? productsData : []);
        setOrders(Array.isArray(businessOrders) ? businessOrders : []);
        setInventory(Array.isArray(inventoryData) ? inventoryData : []);
        setAnalytics(analyticsData ?? null);
        setDeliveries(Array.from(map.values()));
        setDeliveryAgents(
          Array.isArray(deliveryAgentsData) ? deliveryAgentsData : [],
        );
      } catch (err: unknown) {
        if (isMounted && showLoading) {
          setError(
            err instanceof Error ? err.message : "Failed to load dashboard data",
          );
        }
      } finally {
        isFetching = false;
        if (isMounted && showLoading) {
          setLoading(false);
        }
      }
    }

    void loadAll(true);

    const handleFocus = () => {
      void loadAll(false);
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      isMounted = false;
      window.removeEventListener("focus", handleFocus);
    };
  }, []);

  const handleCopyId = (id: string) => {
    if (!id) return;
    void navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const totalProducts = products.length;
  const validOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          !["cancelled", "failed", "returned"].includes(
            (o.status || "").toLowerCase(),
          ),
      ),
    [orders],
  );
  const totalOrders = analytics ? analytics.totalOrders : validOrders.length;
  const deliveredOrders = useMemo(
    () =>
      orders.filter((o) =>
        ["delivered", "completed"].includes((o.status || "").toLowerCase()),
      ),
    [orders],
  );
  const revenue = analytics
    ? analytics.totalRevenue
    : deliveredOrders.reduce((sum, o) => sum + (Number(o.totalPrice) || 0), 0);
  const revenueChange =
    analytics && analytics.prev30Revenue > 0
      ? `${analytics.salesGrowthPercent >= 0 ? "+" : ""}${analytics.salesGrowthPercent}%`
      : undefined;

  const recentOrders = useMemo(() => orders.slice(0, 4), [orders]);
  const lowStockItems = useMemo(
    () => inventory.filter((p) => isLowStock(p.stock, p.minStock)),
    [inventory],
  );

  const uniqueAgents = useMemo(() => {
    const map = new Map<string, FleetAgentDisplay>();
    deliveryAgents.forEach((agent) => {
      if (agent && agent._id) {
        map.set(String(agent._id), {
          _id: String(agent._id),
          name: agent.name,
          contact: agent.contact,
        });
      }
    });

    deliveries.forEach((d) => {
      if (d.agent && d.agent._id) {
        const id = String(d.agent._id);
        if (!map.has(id)) {
          map.set(id, {
            _id: id,
            name: d.agent.name || d.agent.email || id,
            contact: d.agent.email ?? null,
          });
        }
        return;
      }

      const assigned = d.raw?.assignedAgent;
      if (!assigned) return;

      if (typeof assigned === "string") {
        if (!map.has(assigned)) {
          map.set(assigned, {
            _id: assigned,
            name: assigned,
            contact: null,
          });
        }
        return;
      }

      const id = assigned._id || assigned.id;
      if (!id || map.has(String(id))) return;
      map.set(String(id), {
        _id: String(id),
        name:
          assigned.fullName ||
          assigned.name ||
          assigned.email ||
          String(id),
        contact: assigned.email ?? null,
      });
    });

    return Array.from(map.values());
  }, [deliveryAgents, deliveries]);

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.25em] text-[#A1A1AA]">
          Operations Overview
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1">
          Dashboard Overview
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl leading-relaxed">
          Monitor revenue, track inventory thresholds, and supervise fleet assignments from a unified control panel.
        </p>
      </div>

      {error && (
        <div className="rounded-3xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300 break-words">
          {error}
        </div>
      )}

      {/* 4 Core KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <DashboardCard
          title="Revenue (delivered orders)"
          value={`₹${Number(revenue).toLocaleString()}`}
          change={revenueChange}
          icon={<Coins size={20} />}
        />

        <DashboardCard
          title="Total Orders"
          value={String(totalOrders)}
          icon={<ShoppingCart size={20} />}
        />

        <DashboardCard
          title="Active Products"
          value={String(totalProducts)}
          icon={<Package size={20} />}
        />

        <DashboardCard
          title="Registered Fleet"
          value={String(uniqueAgents.length)}
          icon={<Users size={20} />}
        />
      </div>

      {/* Primary Row: Recent Orders (2/3) + Low Stock Alerts (1/3) */}
      <section className="grid gap-6 xl:grid-cols-3">
        {/* Recent Orders Table */}
        <div className="xl:col-span-2 min-w-0 rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm flex flex-col justify-between">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#2A2B30]/60">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-white font-display truncate">
                  Recent Orders
                </h2>
                <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">
                  Latest customer dispatches and transaction statuses
                </p>
              </div>
              <Link
                href="/owner/orders"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F97316] hover:text-[#EA580C] transition group shrink-0 whitespace-nowrap"
              >
                <span>View All Orders</span>
                <ArrowRight size={13} className="group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>

            <div className="overflow-x-auto mt-4">
              <table className="w-full min-w-[500px] text-left text-xs">
                <thead className="bg-[#111214] border-b border-[#2A2B30] text-[#A1A1AA] uppercase tracking-wider font-semibold">
                  <tr>
                    <th className="p-3 pl-4">Order ID</th>
                    <th className="p-3">Customer</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 pr-4 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A2B30]/60">
                  {recentOrders.map((order) => {
                    const rawId = order.orderId || order._id;
                    const displayId = formatOrderCode(order.orderId, order._id);
                    const isCopied = Boolean(rawId) && copiedId === rawId;
                    const rawStatus = (order.status || "pending").toLowerCase();
                    const isDelivered =
                      rawStatus === "delivered" || rawStatus === "completed";
                    const isInTransit =
                      rawStatus === "shipped" ||
                      rawStatus === "out-for-delivery";
                    const isFailedOrCancelled =
                      rawStatus === "cancelled" ||
                      rawStatus === "failed" ||
                      rawStatus === "returned";
                    const isCancelled = rawStatus === "cancelled";
                    const formattedCancelledAt = isCancelled
                      ? formatCancelledAt(order.cancelledAt)
                      : null;

                    return (
                      <tr key={order._id} className="hover:bg-[#111214]/60 transition">
                        <td className="p-3 pl-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleCopyId(rawId)}
                            title={
                              rawId
                                ? `${displayId} — Copy full ID: ${rawId}`
                                : displayId
                            }
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[#111214] border border-[#2A2B30] text-[11px] font-mono text-[#A1A1AA] hover:text-[#F97316] hover:border-[#F97316]/40 transition cursor-pointer"
                          >
                            <span>{displayId}</span>
                            {isCopied ? <Check size={10} className="text-green-400" /> : <Copy size={10} />}
                          </button>
                        </td>
                        <td
                          className="p-3 font-semibold text-white max-w-[180px] truncate"
                          title={order.customerName || "Customer"}
                        >
                          {order.customerName || "Customer"}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-col items-start gap-1 min-w-0">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${
                                isDelivered
                                  ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                                  : isInTransit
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
                                    : isInTransit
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
                        <td className="p-3 pr-4 text-right font-extrabold text-white font-display whitespace-nowrap">
                          ₹{Number(order.totalPrice || 0).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {recentOrders.length === 0 && !loading && (
                <div className="p-8 text-center text-xs text-[#A1A1AA]">
                  No recent orders available.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Low Stock Alerts Card */}
        <div className="min-w-0 rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm flex flex-col justify-between">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#2A2B30]/60">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={17} className="text-amber-400 shrink-0" />
                <h2 className="text-lg font-bold text-white font-display truncate">
                  Stock Warnings
                </h2>
              </div>
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30 shrink-0">
                {lowStockItems.length} SKUs
              </span>
            </div>

            <div className="mt-4 space-y-3">
              {lowStockItems.length > 0 ? (
                lowStockItems.slice(0, 4).map((item) => (
                  <div
                    key={item._id}
                    className="rounded-2xl border border-red-500/30 bg-red-500/5 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-xs font-bold text-white truncate"
                        title={item.name}
                      >
                        {item.name}
                      </p>
                      <p className="text-[10px] text-[#A1A1AA] mt-0.5">
                        Stock: <span className="text-red-400 font-bold">{item.stock}</span> / Min: {item.minStock}
                      </p>
                    </div>
                    <Link
                      href="/owner/inventory"
                      className="text-[10px] font-mono uppercase font-bold text-red-400 bg-red-500/10 hover:bg-red-500/20 px-2 py-0.5 rounded-md border border-red-500/30 transition shrink-0"
                    >
                      Restock
                    </Link>
                  </div>
                ))
              ) : (
                <div className="p-6 text-center text-xs text-[#A1A1AA] space-y-1.5">
                  <ShieldCheck size={20} className="mx-auto text-emerald-400" />
                  <p className="text-white font-semibold">Inventory Healthy</p>
                  <p className="text-[11px]">All SKUs are above minimum thresholds.</p>
                </div>
              )}
            </div>
          </div>

          <Link
            href="/owner/inventory"
            className="mt-4 pt-3 border-t border-[#2A2B30]/60 flex items-center justify-between text-xs font-semibold text-[#F97316] hover:text-[#EA580C] transition group"
          >
            <span>Manage Inventory</span>
            <ArrowRight size={13} className="group-hover:translate-x-0.5 transition-transform" />
          </Link>
        </div>
      </section>

      {/* Secondary Row: Condensed Fleet Agents Summary */}
      <section className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-[#2A2B30]/60">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <UserCheck size={17} className="text-[#F97316] shrink-0" />
              <h2 className="text-lg font-bold text-white font-display truncate">
                Delivery Fleet Summary
              </h2>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">
              Registered drivers and fleet directory
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-[#A1A1AA] font-mono">
              <span className="text-white font-bold">{uniqueAgents.length}</span> Registered
            </span>
            <Link
              href="/owner/delivery"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#111214] border border-[#2A2B30] text-xs font-semibold text-[#FDBA74] hover:border-[#F97316]/50 transition group whitespace-nowrap"
            >
              <span>View Full Fleet</span>
              <ArrowRight size={12} className="group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>
        </div>

        {/* Compact 3-Column Agent Chip Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {uniqueAgents.slice(0, 6).map((agent) => (
            <div
              key={agent._id}
              className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-3.5 flex items-center justify-between gap-3 hover:border-[#2A2B30]/90 transition min-w-0"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F97316]/10 border border-[#F97316]/30 text-[#F97316] font-bold text-xs">
                  {agent.name ? agent.name[0].toUpperCase() : "A"}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="font-bold text-white text-xs truncate"
                    title={agent.name}
                  >
                    {agent.name}
                  </p>
                  <p
                    className="text-[10px] text-[#A1A1AA] mt-0.5 font-mono truncate"
                    title={agent.contact || "Assigned Driver"}
                  >
                    {agent.contact || "Assigned Driver"}
                  </p>
                </div>
              </div>
            </div>
          ))}

          {uniqueAgents.length === 0 && (
            <div className="col-span-full py-8 text-center text-xs text-[#A1A1AA]">
              No delivery agents registered yet.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

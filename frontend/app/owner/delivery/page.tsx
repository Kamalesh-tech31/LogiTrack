"use client";

import { useEffect, useState } from "react";
import DeliveryTable from "@/components/owner/DeliveryTable";
import { Truck, Users, PackageCheck, Clock3, AlertCircle } from "lucide-react";
import {
  fetchOwnerDeliveries,
  fetchOwnerDeliveryAgents,
  type OwnerDeliveryRecord,
  type OwnerDeliveryAgentRecord,
} from "@/lib/api";

export default function DeliveryPage() {
  const [deliveries, setDeliveries] = useState<OwnerDeliveryRecord[]>([]);
  const [deliveryAgents, setDeliveryAgents] = useState<OwnerDeliveryAgentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function fetchData() {
      setLoading(true);
      setError(null);

      try {
        const [activeDeliveries, completedList, deliveredList, agentsData] =
          await Promise.all([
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

        setDeliveries(Array.from(map.values()));
        setDeliveryAgents(Array.isArray(agentsData) ? agentsData : []);
      } catch (err: unknown) {
        if (isMounted) {
          setError(
            err instanceof Error ? err.message : "Unable to load delivery data",
          );
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    void fetchData();

    return () => {
      isMounted = false;
    };
  }, []);

  const totalDeliveries = deliveries.length;
  const uniqueAgentsMap = new Map<string, OwnerDeliveryAgentRecord>();

  deliveryAgents.forEach((agent) => {
    if (agent && agent._id) {
      uniqueAgentsMap.set(String(agent._id), agent);
    }
  });

  deliveries.forEach((d) => {
    if (d.agent && d.agent._id) {
      const id = String(d.agent._id);
      if (!uniqueAgentsMap.has(id)) {
        uniqueAgentsMap.set(id, {
          _id: id,
          name: d.agent.name || d.agent.email || id,
          contact: d.agent.email || "",
        });
      }
      return;
    }

    const assigned = d.raw?.assignedAgent;
    if (!assigned || typeof assigned === "string") return;
    const id = assigned._id || assigned.id;
    if (!id || uniqueAgentsMap.has(String(id))) return;

    uniqueAgentsMap.set(String(id), {
      _id: String(id),
      name:
        assigned.fullName ||
        assigned.name ||
        assigned.email ||
        String(id),
      contact: assigned.email || "",
    });
  });

  const uniqueAgents = Array.from(uniqueAgentsMap.values());

  const activeAgents = uniqueAgents.length;
  const terminalStatuses = [
    "completed",
    "delivered",
    "failed",
    "returned",
    "cancelled",
  ];
  const pendingOrders = deliveries.filter(
    (d) => !terminalStatuses.includes((d.status || "").toLowerCase()),
  ).length;
  const deliveredCount = deliveries.filter((d) =>
    ["completed", "delivered"].includes((d.status || "").toLowerCase()),
  ).length;
  const successRate =
    deliveries.length > 0
      ? Math.round((deliveredCount / deliveries.length) * 100)
      : 100;

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.25em] text-[#A1A1AA]">
          Fleet Dispatch
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1">
          Delivery Operations
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl leading-relaxed">
          Supervise field couriers, monitor fulfillment statuses, and review active dispatches.
        </p>
      </div>

      {loading && (
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-8 text-center text-xs text-[#A1A1AA]">
          Loading delivery telemetry...
        </div>
      )}

      {error && (
        <div className="rounded-3xl border border-red-500/30 bg-red-500/10 p-6 text-center space-y-2">
          <AlertCircle size={24} className="mx-auto text-red-400" />
          <p className="text-sm font-bold text-white">Error loading deliveries</p>
          <p className="text-xs text-red-300 break-words">{error}</p>
        </div>
      )}

      {/* 4 Metric Tiles */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Total Deliveries
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-[#F97316]">
              <Truck size={16} />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-display truncate">
            {totalDeliveries}
          </p>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Fleet Size
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-[#FDBA74]">
              <Users size={16} />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-display truncate">
            {activeAgents}
          </p>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Active Shipments
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-amber-400">
              <Clock3 size={16} />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-display truncate">
            {pendingOrders}
          </p>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Success Rate
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-emerald-400">
              <PackageCheck size={16} />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-extrabold text-white font-display truncate">
            {successRate}%
          </p>
        </div>
      </div>

      {/* Delivery Agents Compact Summary */}
      <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#2A2B30]/60">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white font-display truncate">
              Field Agents
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">
              Registered couriers and assigned dispatches
            </p>
          </div>
          <span className="text-xs text-[#A1A1AA] font-mono shrink-0">
            <span className="text-white font-bold">{uniqueAgents.length}</span> Drivers Registered
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {uniqueAgents.map((agent) => {
            const agentDeliveries = deliveries.filter((d) => {
              const id = d.agent?._id ? String(d.agent._id) : null;
              return id === String(agent._id);
            }).length;

            return (
              <div
                key={agent._id}
                className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-4 flex items-center justify-between gap-3 hover:border-[#2A2B30]/90 transition min-w-0"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F97316]/10 border border-[#F97316]/30 text-[#F97316] font-bold text-sm">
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
                      title={agent.contact || "Courier"}
                    >
                      {agent.contact || "Courier"}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <p className="text-[10px] text-[#A1A1AA] font-mono">
                    {agentDeliveries} Assigned
                  </p>
                </div>
              </div>
            );
          })}

          {uniqueAgents.length === 0 && (
            <div className="col-span-full py-8 text-center text-xs text-[#A1A1AA]">
              No delivery agents found.
            </div>
          )}
        </div>
      </div>

      {/* Delivery Records Table */}
      <DeliveryTable deliveries={deliveries} />
    </div>
  );
}

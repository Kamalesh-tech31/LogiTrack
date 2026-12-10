"use client";

import { useState } from "react";
import { Copy, Check, PackageCheck } from "lucide-react";
import type { OwnerDeliveryRecord } from "@/lib/api";
import { formatOrderCode } from "@/lib/orderCode";

interface DeliveryTableProps {
  deliveries: OwnerDeliveryRecord[];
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

export default function DeliveryTable({ deliveries }: DeliveryTableProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyId = (id: string) => {
    if (!id) return;
    void navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="bg-[#1A1B1E] border border-[#2A2B30] rounded-3xl p-6 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#2A2B30]/60">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white font-display truncate">
            Delivery Dispatches
          </h2>
          <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">
            Live tracking records and destination logs
          </p>
        </div>
        <span className="text-xs text-[#A1A1AA] font-mono shrink-0">
          <span className="text-white font-bold">{deliveries.length}</span> Records
        </span>
      </div>

      <div className="space-y-3">
        {deliveries.length > 0 ? (
          deliveries.map((delivery) => {
            const rawId = String(delivery.orderId || delivery.id || "");
            const displayId = formatOrderCode(delivery.orderId, delivery.id);
            const isCopied = Boolean(rawId) && copiedId === rawId;
            const status = (delivery.status || "pending").toLowerCase();
            const isDelivered = status === "delivered" || status === "completed";
            const isInTransit =
              status === "shipped" || status === "out-for-delivery";
            const isFailedOrCancelled =
              status === "failed" ||
              status === "failed-attempt" ||
              status === "returned" ||
              status === "cancelled";
            const isCancelled = status === "cancelled";
            const cancellationReason =
              delivery.cancellationReason ||
              (typeof delivery.raw?.cancellationReason === "string"
                ? delivery.raw.cancellationReason
                : null);
            const rawCancelledAt =
              delivery.cancelledAt ||
              (typeof delivery.raw?.cancelledAt === "string"
                ? delivery.raw.cancelledAt
                : null);
            const formattedCancelledAt = isCancelled
              ? formatCancelledAt(rawCancelledAt)
              : null;

            return (
              <div
                key={delivery.id || delivery.orderId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-[#111214] border border-[#2A2B30] hover:border-[#2A2B30]/90 transition"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => handleCopyId(rawId)}
                      title={
                        rawId
                          ? `${displayId} — Copy full ID: ${rawId}`
                          : displayId
                      }
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[#1A1B1E] border border-[#2A2B30] text-[11px] font-mono text-[#A1A1AA] hover:text-[#F97316] hover:border-[#F97316]/40 transition cursor-pointer shrink-0"
                    >
                      <span>{displayId}</span>
                      {isCopied ? (
                        <Check size={10} className="text-green-400" />
                      ) : (
                        <Copy size={10} />
                      )}
                    </button>
                    <span
                      className="text-xs font-bold text-white font-display min-w-0 truncate"
                      title={delivery.customer || "Customer"}
                    >
                      {delivery.customer || "Customer"}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-start sm:items-end gap-1 min-w-0 shrink-0">
                  <div className="flex items-center gap-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                        isDelivered
                          ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                          : isInTransit
                            ? "bg-[#F97316]/10 text-[#FDBA74] border border-[#F97316]/30"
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
                              ? "bg-[#F97316] animate-pulse"
                              : isFailedOrCancelled
                                ? "bg-red-400"
                                : "bg-amber-400 animate-pulse"
                        }`}
                      />
                      <span className="capitalize">
                        {status.replace(/-/g, " ")}
                      </span>
                    </span>

                    <span
                      className="text-[11px] text-[#A1A1AA] font-mono hidden sm:inline-block shrink-0 max-w-[120px] truncate"
                      title={`ETA: ${delivery.eta || "Standard"}`}
                    >
                      ETA: {delivery.eta || "Standard"}
                    </span>
                  </div>

                  {isCancelled && (cancellationReason || formattedCancelledAt) && (
                    <div className="flex flex-col items-start sm:items-end text-[10px] text-[#A1A1AA] leading-snug max-w-full sm:max-w-[260px]">
                      {cancellationReason && (
                        <span
                          className="truncate max-w-full"
                          title={cancellationReason}
                        >
                          {cancellationReason}
                        </span>
                      )}
                      {formattedCancelledAt && (
                        <span className="font-mono text-[#A1A1AA]/80">
                          {formattedCancelledAt}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <div className="p-8 text-center text-xs text-[#A1A1AA] space-y-2">
            <PackageCheck size={24} className="mx-auto text-[#A1A1AA]/40" />
            <p className="text-sm font-bold text-white">No delivery orders on record</p>
            <p className="text-xs text-[#A1A1AA]">When orders are dispatched, live tracking entries will populate here.</p>
          </div>
        )}
      </div>
    </div>
  );
}

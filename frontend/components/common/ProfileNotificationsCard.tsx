"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Loader2,
  Package,
  RefreshCw,
  Truck,
  type LucideIcon,
} from "lucide-react";
import toast from "react-hot-toast";

import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type AppNotification,
} from "@/lib/api";
import { formatOrderCode } from "@/lib/orderCode";

interface NotificationTypeMeta {
  label: string;
  icon: LucideIcon;
  badgeClass: string;
}

const NOTIFICATION_TYPE_META: Record<string, NotificationTypeMeta> = {
  "order-placed": {
    label: "Order Placed",
    icon: Package,
    badgeClass: "border-[#F97316]/30 bg-[#F97316]/10 text-[#FDBA74]",
  },
  "order-created": {
    label: "Order Created",
    icon: Package,
    badgeClass: "border-[#F97316]/30 bg-[#F97316]/10 text-[#FDBA74]",
  },
  "order-assigned": {
    label: "Order Assigned",
    icon: Truck,
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
  "order-shipped": {
    label: "Order Shipped",
    icon: Truck,
    badgeClass: "border-[#F97316]/30 bg-[#F97316]/10 text-[#FDBA74]",
  },
  "order-claimed": {
    label: "Order Claimed",
    icon: Truck,
    badgeClass: "border-[#F97316]/30 bg-[#F97316]/10 text-[#FDBA74]",
  },
  "customer-verified": {
    label: "Customer Verified",
    icon: CheckCircle2,
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  "order-delivered": {
    label: "Order Delivered",
    icon: CheckCircle2,
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  "order-completed": {
    label: "Order Completed",
    icon: CheckCircle2,
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  "order-cancelled": {
    label: "Order Cancelled",
    icon: AlertTriangle,
    badgeClass: "border-red-500/30 bg-red-500/10 text-red-300",
  },
  "product-added": {
    label: "Product Added",
    icon: Package,
    badgeClass: "border-[#F97316]/30 bg-[#F97316]/10 text-[#FDBA74]",
  },
  "product-updated": {
    label: "Product Updated",
    icon: Package,
    badgeClass: "border-[#F97316]/30 bg-[#F97316]/10 text-[#FDBA74]",
  },
  "product-stock-low": {
    label: "Low Stock Alert",
    icon: AlertTriangle,
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  },
  "delivery-agent-added": {
    label: "Fleet Update",
    icon: Truck,
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
  "otp-resent": {
    label: "OTP Resent",
    icon: Bell,
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  },
};

function getNotificationMeta(type?: string): NotificationTypeMeta {
  if (type && NOTIFICATION_TYPE_META[type]) {
    return NOTIFICATION_TYPE_META[type];
  }
  const fallbackLabel = type
    ? type
        .split("-")
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ")
    : "Notification";
  return {
    label: fallbackLabel || "Notification",
    icon: Bell,
    badgeClass: "border-[#2A2B30] bg-[#1A1B1E] text-[#A1A1AA]",
  };
}

function formatNotificationTimestamp(createdAt?: string): string {
  if (!createdAt) return "Just now";
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) {
    return "Just now";
  }
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ProfileNotificationsCard() {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const loadNotifications = useCallback(async (isMountedCheck?: () => boolean) => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetchNotifications();
      if (isMountedCheck && !isMountedCheck()) return;

      const list = Array.isArray(response?.notifications)
        ? response.notifications
        : [];
      setNotifications(list);
      setUnreadCount(
        typeof response?.unreadCount === "number"
          ? response.unreadCount
          : list.filter((item) => !item.isRead).length,
      );
    } catch (err) {
      if (isMountedCheck && !isMountedCheck()) return;
      setError(
        err instanceof Error ? err.message : "Unable to load notifications.",
      );
    } finally {
      if (!isMountedCheck || isMountedCheck()) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void loadNotifications(() => mounted);
    return () => {
      mounted = false;
    };
  }, [loadNotifications]);

  const handleMarkOneRead = async (id: string) => {
    if (markingId === id || markingAll) return;
    setMarkingId(id);
    try {
      const response = await markNotificationRead(id);
      setNotifications((current) =>
        current.map((item) =>
          item._id === id ? { ...item, isRead: true } : item,
        ),
      );
      if (typeof response?.unreadCount === "number") {
        setUnreadCount(response.unreadCount);
      } else {
        setUnreadCount((current) => Math.max(0, current - 1));
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to mark notification as read.",
      );
    } finally {
      setMarkingId(null);
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount <= 0) return;
    setMarkingAll(true);
    try {
      const response = await markAllNotificationsRead();
      setNotifications((current) =>
        current.map((item) => ({ ...item, isRead: true })),
      );
      setUnreadCount(
        typeof response?.unreadCount === "number" ? response.unreadCount : 0,
      );
      toast.success("All notifications marked as read.");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Unable to mark all notifications as read.",
      );
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <section
      aria-labelledby="profile-notifications-heading"
      className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm min-w-0"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#2A2B30]/60 min-w-0">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <Bell size={16} className="text-[#F97316] shrink-0" aria-hidden="true" />
          <h2
            id="profile-notifications-heading"
            className="text-base font-bold text-white font-display break-words"
          >
            Notifications
          </h2>
          <span
            data-testid="notifications-unread-badge"
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${
              unreadCount > 0
                ? "border-[#F97316]/40 bg-[#F97316]/15 text-[#FDBA74]"
                : "border-[#2A2B30] bg-[#111214] text-[#A1A1AA]"
            }`}
          >
            {unreadCount} unread
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              disabled={markingAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#F97316]/40 bg-[#F97316]/15 hover:bg-[#F97316]/25 text-xs font-semibold text-[#FDBA74] transition cursor-pointer disabled:opacity-50"
            >
              {markingAll ? (
                <Loader2 size={13} className="animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <CheckCheck size={13} className="shrink-0" aria-hidden="true" />
              )}
              <span>{markingAll ? "Marking..." : "Mark all as read"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadNotifications()}
            disabled={loading}
            aria-label="Refresh notifications"
            title="Refresh notifications"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#2A2B30] bg-[#111214] hover:border-[#F97316]/50 text-xs font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              size={13}
              className={`shrink-0 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="mt-4 min-w-0">
        {loading ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2.5 text-xs text-[#A1A1AA]">
            <Loader2 size={20} className="animate-spin text-[#F97316]" aria-hidden="true" />
            <span>Loading notifications...</span>
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle size={16} className="text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-xs text-red-200 break-words min-w-0">{error}</p>
            </div>
            <button
              type="button"
              onClick={() => void loadNotifications()}
              className="self-start sm:self-auto shrink-0 px-3 py-1.5 rounded-xl border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 text-xs font-semibold text-red-200 transition cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : notifications.length === 0 ? (
          <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-8 text-center space-y-2 min-w-0">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl border border-[#2A2B30] bg-[#1A1B1E] text-[#A1A1AA]">
              <Bell size={18} aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold text-white">No notifications yet</p>
            <p className="text-xs text-[#A1A1AA] max-w-md mx-auto break-words">
              Order activity, stock alerts, and account updates will appear here.
            </p>
          </div>
        ) : (
          <ul className="space-y-3 min-w-0">
            {notifications.map((item) => {
              const meta = getNotificationMeta(item.type);
              const TypeIcon = meta.icon;
              const isMarkingThis = markingId === item._id;

              return (
                <li
                  key={item._id}
                  className={`rounded-2xl border p-4 transition-colors min-w-0 ${
                    item.isRead
                      ? "border-[#2A2B30] bg-[#111214]"
                      : "border-[#F97316]/40 bg-[#F97316]/10"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium shrink-0 ${meta.badgeClass}`}
                      >
                        <TypeIcon size={12} className="shrink-0" aria-hidden="true" />
                        <span>{meta.label}</span>
                      </span>

                      {!item.isRead && (
                        <span
                          aria-label="Unread"
                          className="h-2 w-2 rounded-full bg-[#F97316] shrink-0"
                        />
                      )}
                    </div>

                    {item.orderCode && (
                      <span
                        title={item.orderCode}
                        className="shrink-0 text-[10px] font-mono font-bold text-[#FDBA74] bg-[#F97316]/10 border border-[#F97316]/25 px-2 py-0.5 rounded-lg"
                      >
                        {formatOrderCode(item.orderCode)}
                      </span>
                    )}
                  </div>

                  <p className="text-sm font-semibold text-white mt-2.5 break-words min-w-0">
                    {item.title}
                  </p>
                  <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed break-words min-w-0">
                    {item.message}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-[#2A2B30]/60 min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-[#A1A1AA] min-w-0">
                      <Clock size={12} className="shrink-0" aria-hidden="true" />
                      <span className="break-words">
                        {formatNotificationTimestamp(item.createdAt)}
                      </span>
                    </span>

                    {!item.isRead ? (
                      <button
                        type="button"
                        disabled={isMarkingThis || markingAll}
                        onClick={() => void handleMarkOneRead(item._id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-[#F97316]/40 bg-[#111214] hover:bg-[#F97316]/20 text-[11px] font-semibold text-[#FDBA74] transition cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {isMarkingThis ? (
                          <Loader2 size={11} className="animate-spin shrink-0" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 size={11} className="shrink-0" aria-hidden="true" />
                        )}
                        <span>{isMarkingThis ? "Marking..." : "Mark as read"}</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-emerald-400/80 font-medium shrink-0">
                        Read
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

export default ProfileNotificationsCard;

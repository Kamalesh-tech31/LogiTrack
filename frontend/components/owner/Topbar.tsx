"use client";

import { useEffect, useState } from "react";
import { Bell, Crown } from "lucide-react";
import { JSX } from "react/jsx-runtime";
import {
  fetchNotifications,
  markNotificationRead,
  type AppNotification,
} from "@/lib/api";
import { formatOrderCode } from "@/lib/orderCode";

const plans = [
  { name: "Starter", price: "₹29/mo", details: "Up to 5 users" },
  { name: "Growth", price: "₹59/mo", details: "Up to 20 users" },
  { name: "Enterprise", price: "Custom", details: "Unlimited seats" },
];

export default function Topbar(): JSX.Element {
  const [isPlanOpen, setIsPlanOpen] = useState(false);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [selectedNotification, setSelectedNotification] =
    useState<AppNotification | null>(null);
  const [userName, setUserName] = useState("Business Owner");
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const name = localStorage.getItem("userName");
    if (name) {
      setUserName(name);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    const loadNotifications = async () => {
      try {
        const response = await fetchNotifications();
        if (!isMounted) return;

        setNotifications(
          Array.isArray(response.notifications) ? response.notifications : [],
        );
        setUnreadCount(Number(response.unreadCount || 0));
      } catch {
        if (isMounted) {
          setNotifications([]);
          setUnreadCount(0);
        }
      }
    };

    void loadNotifications();

    return () => {
      isMounted = false;
    };
  }, []);

  const handleMarkOneRead = async (id: string) => {
    try {
      const response = await markNotificationRead(id);
      setUnreadCount(Number(response.unreadCount || 0));
      setNotifications((current) =>
        current.map((item) =>
          item._id === id ? { ...item, isRead: true } : item,
        ),
      );
    } catch {
      // ignore update failures
    }
  };

  const handleOpenNotification = async (notification: AppNotification) => {
    setSelectedNotification(notification);
    if (!notification.isRead) {
      await handleMarkOneRead(notification._id);
    }
  };

  const visibleNotifications = notifications.slice(0, 5);

  return (
    <header className="w-full h-18 bg-[#1A1B1E]/90 backdrop-blur-xl border-b border-[#2A2B30] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 z-20 shrink-0">
      {/* Left: Refined Workspace Context with Vertical Accent Bar */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-[3px] h-6 rounded-full bg-gradient-to-b from-[#F97316] to-[#EA580C] shadow-[0_0_8px_rgba(249,115,22,0.4)] shrink-0" />
        <div className="flex flex-col justify-center min-w-0">
          <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.22em] text-[#F4F4F5] leading-none truncate">
            Business Operations Console
          </p>
          <p className="text-[10px] text-[#A1A1AA]/60 font-sans tracking-normal mt-1 truncate">
            LogiTrack Enterprise Fleet
          </p>
        </div>
      </div>

      {/* Right: Status & Utilities */}
      <div className="flex items-center gap-2 sm:gap-4 shrink-0">
        {/* Pro Plan Trigger */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              setIsPlanOpen((current) => !current);
              setIsNotifOpen(false);
            }}
            className="flex items-center gap-2 bg-[#F97316]/15 border border-[#F97316]/40 px-3.5 py-1.5 rounded-2xl text-[#F97316] font-semibold text-xs transition hover:bg-[#F97316]/25 cursor-pointer whitespace-nowrap"
            aria-expanded={isPlanOpen}
          >
            <Crown size={14} className="shrink-0" />
            <span>Pro Plan</span>
          </button>

          {isPlanOpen && (
            <div className="absolute right-0 mt-3 w-72 max-w-[calc(100vw-2rem)] rounded-3xl bg-[#111214] border border-[#2A2B30] shadow-2xl z-30 p-4">
              <div className="pb-2 border-b border-[#2A2B30]">
                <p className="text-xs font-bold text-white uppercase tracking-wider">Subscription Tier</p>
              </div>
              <div className="space-y-2 mt-3">
                {plans.map((plan) => (
                  <div
                    key={plan.name}
                    className="rounded-2xl border border-[#2A2B30] p-3 hover:border-[#F97316] transition-colors bg-[#1A1B1E]/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-white text-xs truncate">{plan.name}</p>
                      <span className="text-xs text-[#F97316] font-bold shrink-0">
                        {plan.price}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#A1A1AA] mt-1 break-words">
                      {plan.details}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Notifications Drawer Button */}
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="Notifications"
            title="Notifications"
            onClick={() => {
              setIsNotifOpen((current) => !current);
              setIsPlanOpen(false);
            }}
            className="w-9 h-9 rounded-2xl bg-[#111214] border border-[#2A2B30] flex items-center justify-center text-[#A1A1AA] hover:border-[#F97316]/60 hover:text-white transition-all cursor-pointer shadow-sm"
            aria-expanded={isNotifOpen}
          >
            <Bell size={16} aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#F97316] px-1 text-[10px] font-bold text-white shadow-[0_0_8px_rgba(249,115,22,0.6)]">
                {unreadCount}
              </span>
            )}
          </button>

          {isNotifOpen && (
            <div className="absolute right-0 mt-3 w-72 max-w-[calc(100vw-2rem)] sm:w-80 rounded-3xl bg-[#111214] border border-[#2A2B30] shadow-2xl z-30 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#2A2B30]">
                <p className="text-sm font-bold text-white truncate">Notifications</p>
                <span className="text-xs text-[#A1A1AA] shrink-0">
                  {unreadCount} unread
                </span>
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {visibleNotifications.map((item) => (
                  <div
                    key={item._id}
                    className={`rounded-2xl border p-3 transition-colors hover:border-[#F97316] cursor-pointer min-w-0 ${
                      item.isRead ? "border-[#2A2B30] bg-[#1A1B1E]/40" : "border-[#F97316]/40 bg-[#F97316]/10"
                    }`}
                    role="button"
                    tabIndex={0}
                    onClick={() => void handleOpenNotification(item)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void handleOpenNotification(item);
                      }
                    }}
                  >
                    <p className="text-white font-semibold text-xs break-words">{item.title}</p>
                    <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed break-words">
                      {item.message}
                    </p>
                  </div>
                ))}
                {visibleNotifications.length === 0 && (
                  <div className="text-xs text-[#A1A1AA] text-center py-4">
                    No new notifications
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Identity Capsule */}
        <div className="flex items-center gap-2.5 bg-[#111214] border border-[#2A2B30] px-3.5 py-1.5 rounded-2xl max-w-[180px] sm:max-w-[220px] min-w-0">
          <div className="w-7 h-7 shrink-0 rounded-xl bg-[#F97316]/20 border border-[#F97316]/40 flex items-center justify-center text-[#F97316] font-bold text-xs">
            {userName[0]?.toUpperCase() || "B"}
          </div>
          <div className="hidden sm:block text-left min-w-0">
            <h2
              className="text-white font-semibold text-xs leading-none min-w-0 truncate"
              title={userName}
            >
              {userName}
            </h2>
            <p className="text-[#A1A1AA] text-[10px] mt-0.5 truncate">Business Owner</p>
          </div>
        </div>
      </div>

      {/* Modal Dialog */}
      {selectedNotification && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50"
          onClick={() => setSelectedNotification(null)}
        >
          <div
            className="bg-[#1A1B1E] border border-[#2A2B30] rounded-3xl p-6 max-w-md w-full mx-4 shadow-2xl min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <h2 className="text-lg font-bold text-white pr-2 min-w-0 break-words">
                {selectedNotification.title}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedNotification(null)}
                className="text-[#A1A1AA] hover:text-white text-2xl leading-none cursor-pointer shrink-0"
              >
                ×
              </button>
            </div>

            <p className="text-neutral-300 text-xs mb-4 leading-relaxed break-words">
              {selectedNotification.message}
            </p>

            {selectedNotification.orderCode && (
              <div className="mb-4 p-3 bg-[#111214] border border-[#2A2B30] rounded-xl min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA] font-semibold mb-1">Order ID</p>
                <p
                  className="text-xs font-mono text-white break-all"
                  title={selectedNotification.orderCode}
                >
                  {formatOrderCode(selectedNotification.orderCode)}
                </p>
              </div>
            )}

            <div className="text-[11px] text-[#A1A1AA] mb-4">
              {selectedNotification.createdAt
                ? new Date(selectedNotification.createdAt).toLocaleString()
                : "Just now"}
            </div>

            <button
              type="button"
              onClick={() => setSelectedNotification(null)}
              className="w-full bg-[#F97316] hover:bg-[#EA580C] text-white py-2.5 rounded-xl font-bold text-xs transition cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Clock, User } from "lucide-react";

function getInitials(name: string | null | undefined): string {
  const cleaned = (name || "").trim();
  if (!cleaned) return "";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].charAt(0).toUpperCase();
  }
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

const Navbar = () => {
  const [time, setTime] = useState("");
  const [initials, setInitials] = useState("");

  useEffect(() => {
    const updateClock = () => {
      setTime(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      );
    };

    const syncInitials = () => {
      try {
        setInitials(getInitials(localStorage.getItem("userName")));
      } catch {
        setInitials("");
      }
    };

    updateClock();
    syncInitials();

    const interval = setInterval(updateClock, 1000);
    window.addEventListener("storage", syncInitials);
    window.addEventListener("logitrack:user-updated", syncInitials);

    return () => {
      clearInterval(interval);
      window.removeEventListener("storage", syncInitials);
      window.removeEventListener("logitrack:user-updated", syncInitials);
    };
  }, []);

  return (
    <header className="relative w-full h-18 bg-[#1A1B1E]/90 backdrop-blur-xl border-b border-[#2A2B30] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 z-20 shrink-0">
      {/* Left: Refined Workspace Context with Vertical Accent Bar */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-[3px] h-6 rounded-full bg-gradient-to-b from-[#F97316] to-[#EA580C] shadow-[0_0_8px_rgba(249,115,22,0.4)] shrink-0" />
        <div className="flex flex-col justify-center min-w-0">
          <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.22em] text-[#F4F4F5] leading-none truncate">
            Delivery Console
          </p>
          <p className="text-[10px] text-[#A1A1AA]/60 font-sans tracking-normal mt-1 truncate">
            LogiTrack Fleet Network
          </p>
        </div>
      </div>

      {/* Right: Responsive Clock & Profile Avatar Link */}
      <div className="flex items-center gap-2 sm:gap-4 min-w-0 shrink-0">
        {/* Live Clock Pill */}
        <div className="hidden sm:flex items-center gap-2 rounded-2xl border border-[#2A2B30] px-3 sm:px-3.5 py-1.5 bg-[#111214] shrink-0">
          <Clock size={13} className="text-[#F97316]" aria-hidden="true" />
          <span className="text-xs font-mono font-medium text-white">
            {time || "--:--:--"}
          </span>
        </div>

        {/* Profile Avatar Link */}
        <Link
          href="/delivery/profile"
          aria-label="Profile"
          title="Profile"
          className="w-9 h-9 shrink-0 rounded-2xl bg-[#111214] border border-[#2A2B30] hover:border-[#F97316]/60 flex items-center justify-center text-[#F97316] font-bold text-xs transition-all shadow-sm"
        >
          {initials ? (
            <span aria-hidden="true">{initials}</span>
          ) : (
            <User size={16} aria-hidden="true" />
          )}
        </Link>
      </div>
    </header>
  );
};

export default Navbar;

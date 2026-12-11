"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { RefreshCw, AlertOctagon } from "lucide-react";
import RejectedUserCard from "@/components/admin/RejectedUserCard";
import { fetchAdminRejectedUsers, type AdminUser } from "@/lib/api";

type RoleFilter = "ALL" | "Business Owner" | "Delivery Agent";

const isOwnerOrDriver = (user: AdminUser) =>
  user.role === "Business Owner" || user.role === "Delivery Agent";

export default function RejectedUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("ALL");
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  async function loadUsers() {
    try {
      const data = await fetchAdminRejectedUsers();
      const filtered = Array.isArray(data) ? data.filter(isOwnerOrDriver) : [];
      setUsers(filtered);
    } catch (error: any) {
      console.error("Failed to fetch rejected users:", error);
      toast.error(error?.message || "Failed to load rejected users.");
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  const handleRefresh = () => {
    setIsRefreshing(true);
    loadUsers();
  };

  const ownerCount = users.filter((u) => u.role === "Business Owner").length;
  const driverCount = users.filter((u) => u.role === "Delivery Agent").length;
  const visibleUsers =
    roleFilter === "ALL" ? users : users.filter((u) => u.role === roleFilter);

  const filterPills: Array<{ key: RoleFilter; label: string; count: number }> = [
    { key: "ALL", label: "All", count: users.length },
    { key: "Business Owner", label: "Business Owners", count: ownerCount },
    { key: "Delivery Agent", label: "Delivery Agents", count: driverCount },
  ];

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-2 border-[#F97316] border-t-transparent rounded-full animate-spin" />
        <p className="text-[#A1A1AA] text-sm">Loading rejected registrations...</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-4xl font-bold text-white tracking-tight">
              Rejected Registrations
            </h1>
            <span className="px-3 py-1 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold">
              {users.length} Rejected
            </span>
          </div>
          <p className="text-[#A1A1AA] text-sm mt-1.5">
            Audit history of denied Business Owner and Delivery Agent KYC registrations with detailed rejection rationale. Customers are auto-approved.
          </p>
        </div>

        <button
          onClick={handleRefresh}
          disabled={isRefreshing}
          className="shrink-0 self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2.5 bg-[#1A1B1E] hover:bg-[#2A2B30] text-[#A1A1AA] hover:text-white border border-[#2A2B30] rounded-2xl text-xs font-medium transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Role Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {filterPills.map((pill) => {
          const active = roleFilter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              onClick={() => setRoleFilter(pill.key)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-semibold border transition cursor-pointer ${
                active
                  ? "bg-[#F97316] text-white border-[#F97316] shadow-[0_0_15px_rgba(249,115,22,0.25)]"
                  : "bg-[#1A1B1E] text-[#A1A1AA] border-[#2A2B30] hover:text-white hover:border-[#3F3F46]"
              }`}
            >
              <span>{pill.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-lg text-[11px] font-bold ${
                  active ? "bg-white/20 text-white" : "bg-[#111214] text-[#A1A1AA]"
                }`}
              >
                {pill.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* List / Empty State */}
      {users.length === 0 ? (
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-12 text-center shadow-lg">
          <div className="w-16 h-16 rounded-2xl bg-[#111214] border border-[#2A2B30] flex items-center justify-center text-[#A1A1AA] mx-auto mb-4">
            <AlertOctagon size={32} />
          </div>
          <h3 className="text-xl font-semibold text-white">
            No Rejected Owners or Drivers
          </h3>
          <p className="text-neutral-500 text-sm mt-2 max-w-md mx-auto">
            Business Owner and Delivery Agent applications denied due to invalid or incomplete KYC documentation will be archived here.
          </p>
        </div>
      ) : visibleUsers.length === 0 ? (
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-10 text-center shadow-lg">
          <h3 className="text-lg font-semibold text-white">
            No Rejected {roleFilter === "Business Owner" ? "Business Owners" : "Delivery Agents"}
          </h3>
          <p className="text-neutral-500 text-sm mt-1.5 max-w-md mx-auto">
            No rejected registrations match the selected role filter.
          </p>
          <button
            type="button"
            onClick={() => setRoleFilter("ALL")}
            className="mt-4 px-4 py-2 rounded-xl bg-[#111214] hover:bg-[#2A2B30] border border-[#2A2B30] text-xs font-semibold text-[#F4F4F5] transition cursor-pointer"
          >
            Show All
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleUsers.map((user) => (
            <RejectedUserCard key={user._id} user={user} />
          ))}
        </div>
      )}
    </div>
  );
}
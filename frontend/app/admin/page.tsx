"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Clock3, RefreshCw, CheckCircle2 } from "lucide-react";
import StatsCards from "@/components/admin/StatsCards";
import PendingUserCard from "@/components/admin/PendingUserCard";
import {
  fetchAdminStats,
  fetchAdminPendingUsers,
  approveAdminUser,
  rejectAdminUser,
  updateAdminDocumentStatus,
  updateAdminLocationStatus,
  type AdminStats,
  type AdminUser,
} from "@/lib/api";

type RoleFilter = "ALL" | "Business Owner" | "Delivery Agent";

const isOwnerOrDriver = (user: AdminUser) =>
  user.role === "Business Owner" || user.role === "Delivery Agent";

export default function AdminPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("ALL");
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [stats, setStats] = useState<AdminStats>({
    totalUsers: 0,
    pendingUsers: 0,
    approvedUsers: 0,
    rejectedUsers: 0,
  });

  async function loadData() {
    try {
      const [pendingUsersData, statsData] = await Promise.all([
        fetchAdminPendingUsers(),
        fetchAdminStats(),
      ]);

      const filteredPending = Array.isArray(pendingUsersData)
        ? pendingUsersData.filter(isOwnerOrDriver)
        : [];

      setUsers(filteredPending);
      setStats(
        statsData || {
          totalUsers: 0,
          pendingUsers: 0,
          approvedUsers: 0,
          rejectedUsers: 0,
        }
      );
    } catch (error: any) {
      console.error("Admin loadData error:", error);
      toast.error(error?.message || "Failed to load dashboard data");
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const handleRefresh = () => {
    setIsRefreshing(true);
    loadData();
  };

  async function handleApproveUser(id: string) {
    try {
      const res = await approveAdminUser(id);
      toast.success(res.message || "User approved successfully!");
      loadData();
    } catch (error: any) {
      toast.error(error?.message || "Failed to approve user.");
    }
  }

  async function handleRejectUser(id: string, reason: string) {
    try {
      const res = await rejectAdminUser(id, reason);
      toast.success(res.message || "User registration rejected.");
      loadData();
    } catch (error: any) {
      toast.error(error?.message || "Failed to reject user.");
    }
  }

  async function handleUpdateDocument(
    userId: string,
    documentName: "aadhaar" | "drivingLicense" | "gstCertificate" | "shopLicense",
    status: "approved" | "rejected",
    rejectionReason?: string
  ) {
    try {
      const res = await updateAdminDocumentStatus(
        userId,
        documentName,
        status,
        rejectionReason
      );
      toast.success(res.message || `Document marked as ${status}.`);
      loadData();
    } catch (error: any) {
      toast.error(error?.message || "Failed to update document status.");
    }
  }

  async function handleLocationUpdate(
    userId: string,
    status: "approved" | "rejected",
    reason?: string
  ) {
    try {
      const res = await updateAdminLocationStatus(userId, status, reason);
      toast.success(res.message || `Business location marked as ${status}.`);
      loadData();
    } catch (error: any) {
      toast.error(error?.message || "Failed to update location status.");
    }
  }

  const ownerCount = users.filter((u) => u.role === "Business Owner").length;
  const driverCount = users.filter((u) => u.role === "Delivery Agent").length;
  const visibleUsers =
    roleFilter === "ALL" ? users : users.filter((u) => u.role === roleFilter);

  const filterTabs: Array<{ key: RoleFilter; label: string; count: number }> = [
    { key: "ALL", label: "All (Owners & Drivers)", count: users.length },
    { key: "Business Owner", label: "Business Owners", count: ownerCount },
    { key: "Delivery Agent", label: "Delivery Agents", count: driverCount },
  ];

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-2 border-[#F97316] border-t-transparent rounded-full animate-spin" />
        <p className="text-[#A1A1AA] text-sm">Loading admin dashboard...</p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* Header Area */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-4xl font-bold text-white tracking-tight">
            Admin Overview
          </h1>
          <p className="text-[#A1A1AA] text-sm mt-1.5">
            Monitor Business Owner and Delivery Agent KYC metrics, review pending applications, and verify business locations. Customers are auto-approved.
          </p>
        </div>

        <button
          onClick={handleRefresh}
          disabled={isRefreshing}
          className="shrink-0 self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2.5 bg-[#1A1B1E] hover:bg-[#2A2B30] text-[#A1A1AA] hover:text-white border border-[#2A2B30] rounded-2xl text-xs font-medium transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
          <span>Refresh Data</span>
        </button>
      </div>

      {/* Metric Tiles */}
      <StatsCards
        totalUsers={stats.totalUsers}
        pendingUsers={stats.pendingUsers}
        approvedUsers={stats.approvedUsers}
        rejectedUsers={stats.rejectedUsers}
      />

      {/* Pending Verifications Queue */}
      <div className="space-y-6 pt-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-xl bg-yellow-500/10 border border-yellow-500/30 flex items-center justify-center text-yellow-400">
              <Clock3 size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-2xl font-bold text-[#F4F4F5]">
                Pending KYC Applications
              </h2>
              <p className="text-[#A1A1AA] text-xs mt-0.5">
                {users.length} owner &amp; driver account{users.length === 1 ? "" : "s"} awaiting KYC verification (Customers are auto-approved)
              </p>
            </div>
          </div>

          {/* Role Filter Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            {filterTabs.map((tab) => {
              const active = roleFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setRoleFilter(tab.key)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-semibold border transition cursor-pointer ${
                    active
                      ? "bg-[#F97316] text-white border-[#F97316] shadow-[0_0_15px_rgba(249,115,22,0.25)]"
                      : "bg-[#1A1B1E] text-[#A1A1AA] border-[#2A2B30] hover:text-white hover:border-[#3F3F46]"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-lg text-[11px] font-bold ${
                      active
                        ? "bg-white/20 text-white"
                        : "bg-[#111214] text-[#A1A1AA]"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {users.length === 0 ? (
          <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-12 text-center shadow-lg">
            <div className="w-16 h-16 rounded-2xl bg-green-500/10 border border-green-500/30 flex items-center justify-center text-green-400 mx-auto mb-4">
              <CheckCircle2 size={32} />
            </div>
            <h3 className="text-xl font-semibold text-white">
              All Registrations Processed
            </h3>
            <p className="text-neutral-500 text-sm mt-2 max-w-md mx-auto">
              There are no Business Owners or Delivery Agents currently pending KYC verification. Customers are auto-approved and excluded from this queue.
            </p>
          </div>
        ) : visibleUsers.length === 0 ? (
          <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-10 text-center shadow-lg">
            <h3 className="text-lg font-semibold text-white">
              No Pending {roleFilter === "Business Owner" ? "Business Owners" : "Delivery Agents"}
            </h3>
            <p className="text-neutral-500 text-sm mt-1.5 max-w-md mx-auto">
              There are no pending KYC applications matching the selected role filter.
            </p>
            <button
              type="button"
              onClick={() => setRoleFilter("ALL")}
              className="mt-4 px-4 py-2 rounded-xl bg-[#111214] hover:bg-[#2A2B30] border border-[#2A2B30] text-xs font-semibold text-[#F4F4F5] transition cursor-pointer"
            >
              Show All (Owners &amp; Drivers)
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {visibleUsers.map((user) => (
              <PendingUserCard
                key={user._id}
                user={user}
                onApprove={() => handleApproveUser(user._id)}
                onReject={(reason) => handleRejectUser(user._id, reason)}
                onDocumentUpdate={(documentName, status, reason) =>
                  handleUpdateDocument(user._id, documentName, status, reason)
                }
                onLocationUpdate={(status, reason) =>
                  handleLocationUpdate(user._id, status, reason)
                }
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminNavbar from "@/components/admin/AdminNavbar";
import { fetchAdminMe } from "@/lib/api";
import {
  clearSession,
  getStoredSession,
  getRoleHomePath,
} from "@/lib/session";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    const verifyAdmin = async () => {
      const { token, role } = getStoredSession();
      if (!token) {
        if (isMounted) {
          setIsAuthenticated(false);
          router.replace("/register");
        }
        return;
      }

      if (role && role !== "Admin") {
        const home = getRoleHomePath(role);
        if (home) {
          if (isMounted) {
            setIsAuthenticated(false);
            router.replace(home);
          }
          return;
        }
      }

      try {
        const adminData = await fetchAdminMe();
        if (!isMounted) return;

        if (adminData && adminData.role === "Admin") {
          setVerifyError(null);
          setIsAuthenticated(true);
        } else {
          const home = getRoleHomePath(adminData?.role);
          if (home) {
            setIsAuthenticated(false);
            router.replace(home);
          } else {
            clearSession();
            setIsAuthenticated(false);
            router.replace("/register");
          }
        }
      } catch (err: unknown) {
        if (!isMounted) return;

        const status =
          typeof err === "object" && err !== null && "status" in err
            ? Number((err as { status?: unknown }).status)
            : undefined;

        if (status === 401) {
          setIsAuthenticated(false);
          router.replace("/register");
          return;
        }

        if (status === 403) {
          setIsAuthenticated(false);
          const home = getRoleHomePath(getStoredSession().role);
          router.replace(home && home !== "/admin" ? home : "/login");
          return;
        }

        setIsAuthenticated(false);
        setVerifyError(
          err instanceof Error
            ? err.message
            : "Unable to verify administrator session."
        );
      }
    };

    void verifyAdmin();

    return () => {
      isMounted = false;
    };
  }, [router]);

  const handleLogout = () => {
    clearSession();
    router.replace("/");
  };

  // Show nothing from admin pages until verification passes
  if (!isAuthenticated) {
    if (verifyError) {
      return (
        <div className="min-h-screen bg-[#111214] text-[#F4F4F5] flex flex-col items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#1A1B1E] border border-[#2A2B30] rounded-2xl p-6 text-center space-y-4">
            <h2 className="text-lg font-semibold text-white">
              Unable to verify administrator session
            </h2>
            <p className="text-sm text-[#A1A1AA]">{verifyError}</p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-sm font-medium transition-colors cursor-pointer"
              >
                Retry
              </button>
              <Link
                href="/login"
                className="px-4 py-2 rounded-xl bg-[#111214] border border-[#2A2B30] hover:border-[#3F4148] text-[#F4F4F5] text-sm font-medium transition-colors"
              >
                Sign In
              </Link>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#111214] text-[#F4F4F5] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-2 border-[#F97316] border-t-transparent rounded-full animate-spin" />
        <p className="text-[#A1A1AA] text-sm">Verifying administrator authorization...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#111214] text-[#F4F4F5] flex">
      {/* Shared Admin Sidebar */}
      <AdminSidebar onLogout={handleLogout} />

      {/* Main Content Area with Header */}
      <div className="flex-1 flex flex-col min-w-0">
        <AdminNavbar onLogout={handleLogout} />
        <main className="flex-1 p-8 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}

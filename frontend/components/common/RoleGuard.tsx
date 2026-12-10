"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AppRole,
  clearSession,
  getRoleHomePath,
  getStoredSession,
} from "@/lib/session";

interface RoleGuardProps {
  allowedRoles: AppRole[];
  children: React.ReactNode;
}

export function RoleGuard({ allowedRoles, children }: RoleGuardProps) {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const allowedRolesKey = allowedRoles.join("|");

  useEffect(() => {
    const { token, role } = getStoredSession();
    const validRoles = allowedRolesKey
      ? (allowedRolesKey.split("|") as AppRole[])
      : [];

    if (!token) {
      setAuthorized(false);
      router.replace("/login");
      return;
    }

    if (!role || !validRoles.includes(role as AppRole)) {
      setAuthorized(false);
      const home = getRoleHomePath(role);
      if (home) {
        router.replace(home);
      } else {
        clearSession();
        router.replace("/login");
      }
      return;
    }

    setAuthorized(true);
  }, [allowedRolesKey, router]);

  if (!authorized) {
    return (
      <div className="min-h-screen bg-[#111214] text-[#F4F4F5] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-2 border-[#F97316] border-t-transparent rounded-full animate-spin" />
        <p className="text-[#A1A1AA] text-sm">Verifying session access...</p>
      </div>
    );
  }

  return <>{children}</>;
}

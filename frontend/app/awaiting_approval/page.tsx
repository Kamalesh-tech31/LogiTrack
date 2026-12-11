"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Truck, CheckCircle2, Clock, XCircle, AlertTriangle, FileText, ArrowRight, MapPin } from "lucide-react";
import Link from "next/link";
import { getApiBaseUrl } from "@/lib/api";
import { clearSession, handleUnauthorized, setSession } from "@/lib/session";

interface DocumentType {
  path: string;
  status: string;
  rejectionReason?: string;
}

interface UserData {
  _id?: string;
  id?: string;
  status: string;
  fullName?: string;
  email?: string;
  role?: string;
  applicationRejectionReason?: string;
  warehouseAddress?: {
    fullAddress?: string;
    street?: string;
    area?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
    status?: "pending" | "approved" | "rejected";
    isVerified?: boolean;
    rejectionReason?: string;
  };
  documents?: {
    aadhaar?: DocumentType;
    drivingLicense?: DocumentType;
    gstCertificate?: DocumentType;
    shopLicense?: DocumentType;
  };
}

function hasWarehouseData(userData: UserData): boolean {
  return Boolean(
    userData.role === "Business Owner" ||
      userData.warehouseAddress?.fullAddress ||
      userData.warehouseAddress?.street ||
      (userData.warehouseAddress?.latitude != null &&
        userData.warehouseAddress?.longitude != null)
  );
}

function getOverallStatusMeta(userData: UserData) {
  const docList = [
    userData.documents?.gstCertificate,
    userData.documents?.shopLicense,
    userData.documents?.aadhaar,
    userData.documents?.drivingLicense,
  ].filter((doc): doc is DocumentType => Boolean(doc && doc.path));

  const warehouseStatus =
    userData.warehouseAddress?.status ||
    (userData.warehouseAddress?.isVerified ? "approved" : "pending");

  const hasRejectedItem =
    docList.some((doc) => doc.status === "rejected") ||
    (hasWarehouseData(userData) && warehouseStatus === "rejected");

  if (userData.status === "approved") {
    return {
      variant: "approved" as const,
      title: "Account Verified & Approved",
      description: "Your verification is complete. Redirecting to your portal...",
      reason: "",
    };
  }

  if (userData.status === "rejected") {
    const trimmedReason = userData.applicationRejectionReason?.trim() || "";
    return {
      variant: "rejected" as const,
      title: "Account Application Rejected",
      description: trimmedReason
        ? ""
        : "Your application did not pass verification. Review any flagged items below or contact support for details.",
      reason: trimmedReason,
    };
  }

  if (hasRejectedItem) {
    return {
      variant: "attention" as const,
      title: "Application Pending — Review Attention Needed",
      description:
        "One or more verification items below were rejected while your account remains pending final administrator review.",
      reason: "",
    };
  }

  return {
    variant: "pending" as const,
    title: "Waiting for Admin Approval",
    description: "Our operations team is reviewing your uploaded documents.",
    reason: "",
  };
}

export default function AwaitingApprovalPage() {
  const router = useRouter();
  const [userData, setUserData] = useState<UserData | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let isMounted = true;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let redirectTimeoutId: ReturnType<typeof setTimeout> | null = null;
    let hasLoadedUser = false;

    const stopPolling = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    async function fetchStatus() {
      try {
        const token = localStorage.getItem("token");

        if (!token) {
          clearSession();
          stopPolling();
          router.push("/login");
          return;
        }

        const response = await fetch(`${getApiBaseUrl()}/api/auth/me`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        const rawText = await response.text();
        let data: { success?: boolean; message?: string; data?: UserData } = {};
        try {
          const parsed: unknown = rawText ? JSON.parse(rawText) : {};
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            data = parsed as { success?: boolean; message?: string; data?: UserData };
          }
        } catch {
          data = {};
        }

        if (!isMounted) return;

        if (!response.ok || !data.success || !data.data) {
          if (response.status === 401) {
            stopPolling();
            setUserData(null);
            handleUnauthorized({ redirectTo: "/login" });
            return;
          }

          const fallbackMsg =
            response.status === 403
              ? "Access denied while checking your verification status."
              : response.status === 429
                ? "Too many status check requests. Please wait a moment and try again."
                : "Unable to load your verification status from the server.";
          const errorMessage = data.message || fallbackMsg;

          if (response.status === 403) {
            stopPolling();
            if (!hasLoadedUser) {
              setIsAuthError(false);
              setFetchError(errorMessage);
            } else {
              setSyncWarning(errorMessage);
            }
            return;
          }

          if (!hasLoadedUser) {
            stopPolling();
            setIsAuthError(false);
            setFetchError(errorMessage);
          } else {
            setSyncWarning(errorMessage);
          }
          return;
        }

        const user = data.data;
        hasLoadedUser = true;
        setFetchError(null);
        setIsAuthError(false);
        setSyncWarning(null);
        setUserData(user);

        // Customers never require approval
        if (user.role === "Customer") {
          stopPolling();
          setSession({ token, role: user.role, user });
          router.push("/customer");
          return;
        }

        if (user.status === "approved") {
          stopPolling();
          setSession({ token, role: user.role, user });
          if (redirectTimeoutId === null) {
            redirectTimeoutId = setTimeout(() => {
              if (!isMounted) return;
              if (user.role === "Business Owner") {
                router.push("/owner");
              } else if (user.role === "Delivery Agent") {
                router.push("/delivery/dashboard");
              } else {
                router.push("/customer");
              }
            }, 2500);
          }
        } else if (user.status === "rejected") {
          stopPolling();
        }
      } catch (error) {
        console.error("Failed to fetch KYC status:", error);
        if (!isMounted) return;
        const networkMsg = "Unable to reach the server to check your KYC status.";
        if (!hasLoadedUser) {
          stopPolling();
          setIsAuthError(false);
          setFetchError(networkMsg);
        } else {
          setSyncWarning(networkMsg);
        }
      }
    }

    void fetchStatus();

    intervalId = setInterval(() => {
      void fetchStatus();
    }, 5000);

    return () => {
      isMounted = false;
      stopPolling();
      if (redirectTimeoutId !== null) {
        clearTimeout(redirectTimeoutId);
      }
    };
  }, [router, retryTick]);

  function renderStatusBadge(
    status: string,
    rejectedLabel: string,
    rejectionReason?: string
  ) {
    const trimmedReason = rejectionReason?.trim();

    if (status === "approved") {
      return (
        <div className="min-w-0 sm:shrink-0 sm:text-right">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-medium shrink-0">
            <CheckCircle2 size={14} className="shrink-0" />
            <span>Verified & Approved</span>
          </span>
        </div>
      );
    }

    if (status === "rejected") {
      return (
        <div className="min-w-0 sm:max-w-[260px] sm:shrink-0 sm:text-right">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-medium shrink-0">
            <XCircle size={14} className="shrink-0" />
            <span>{rejectedLabel}</span>
          </span>
          {trimmedReason && (
            <p className="text-xs text-red-300 mt-1 break-words">
              Reason: {trimmedReason}
            </p>
          )}
        </div>
      );
    }

    return (
      <div className="min-w-0 sm:shrink-0 sm:text-right">
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-medium shrink-0">
          <Clock size={14} className="animate-spin shrink-0" />
          <span>Pending Review</span>
        </span>
      </div>
    );
  }

  function renderDocument(title: string, document?: DocumentType) {
    if (!document || !document.path) return null;

    const status = document.status || "pending";

    return (
      <div className="rounded-2xl p-5 border border-[#2A2B30] bg-[#111214] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1A1B1E] border border-[#2A2B30] text-[#F97316]">
            <FileText size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-white break-words">{title}</h3>
            <p className="text-xs text-[#A1A1AA] break-words">Uploaded verification document</p>
          </div>
        </div>

        {renderStatusBadge(status, "Document Rejected", document.rejectionReason)}
      </div>
    );
  }

  function renderLocationStatus() {
    if (!userData || !hasWarehouseData(userData)) {
      return null;
    }

    const warehouse = userData.warehouseAddress;
    const status = warehouse?.status || (warehouse?.isVerified ? "approved" : "pending");
    const addressPreview =
      warehouse?.fullAddress ||
      warehouse?.street ||
      (warehouse?.latitude != null && warehouse?.longitude != null
        ? `GPS: ${Number(warehouse.latitude).toFixed(4)}, ${Number(warehouse.longitude).toFixed(4)}`
        : "Address / Warehouse Location Verification");

    return (
      <div className="rounded-2xl p-5 border border-[#2A2B30] bg-[#111214] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1A1B1E] border border-[#2A2B30] text-[#F97316]">
            <MapPin size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-white break-words">Business Location</h3>
            <p className="text-xs text-[#A1A1AA] break-words">
              {addressPreview}
            </p>
          </div>
        </div>

        {renderStatusBadge(status, "Location Rejected", warehouse?.rejectionReason)}
      </div>
    );
  }

  if (fetchError && !userData) {
    return (
      <main className="min-h-screen bg-[#111214] flex items-center justify-center px-4 py-12 text-[#F4F4F5] relative overflow-hidden selection:bg-[#F97316]/30">
        <div className="pointer-events-none absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[300px] bg-[#F97316]/10 rounded-full blur-[140px]" />
        <div className="max-w-md w-full rounded-3xl border border-red-500/30 bg-[#1A1B1E]/95 p-6 sm:p-8 shadow-[0_0_50px_rgba(0,0,0,0.5)] backdrop-blur-2xl relative z-10 text-center space-y-5">
          <div className="mx-auto flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-red-500/10 border border-red-500/30 text-red-400">
            <AlertTriangle size={24} />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-white break-words">
              Unable to Verify KYC Status
            </h1>
            <p className="text-sm text-[#A1A1AA] break-words">
              {fetchError}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            {!isAuthError && (
              <button
                type="button"
                onClick={() => {
                  setFetchError(null);
                  setRetryTick((prev) => prev + 1);
                }}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#2A2B30] hover:bg-[#35373D] text-sm font-semibold text-white transition cursor-pointer"
              >
                Try Again
              </button>
            )}
            <Link
              href="/login"
              onClick={() => clearSession()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-sm font-semibold text-white transition"
            >
              <span>Return to Sign In</span>
              <ArrowRight size={14} className="shrink-0" />
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (!userData) {
    return (
      <div className="min-h-screen bg-[#111214] text-[#F4F4F5] flex items-center justify-center px-4">
        <div className="flex items-center gap-3 text-sm text-[#A1A1AA]">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#F97316] animate-pulse" />
          <span>Checking application status...</span>
        </div>
      </div>
    );
  }

  const statusMeta = getOverallStatusMeta(userData);

  return (
    <main className="min-h-screen bg-[#111214] flex items-center justify-center px-4 py-12 text-[#F4F4F5] relative overflow-hidden selection:bg-[#F97316]/30">
      {/* Ambient Lighting Orbs */}
      <div className="pointer-events-none absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[300px] bg-[#F97316]/10 rounded-full blur-[140px]" />
      <div className="pointer-events-none absolute bottom-10 right-10 w-[350px] h-[200px] bg-[#FDBA74]/5 rounded-full blur-[120px]" />

      {/* Background Grid Pattern */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-15 bg-[radial-gradient(#2A2B30_1px,transparent_1px)] [background-size:24px_24px]"
      />

      <div className="max-w-2xl w-full rounded-3xl border border-[#2A2B30] bg-[#1A1B1E]/95 p-6 sm:p-10 shadow-[0_0_50px_rgba(0,0,0,0.5)] backdrop-blur-2xl relative z-10 hover:border-[#F97316]/30 transition-all duration-300">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2 mb-3 group cursor-pointer">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111214] border border-[#2A2B30] text-[#F97316] shadow-sm group-hover:border-[#F97316]/60 transition-all">
              <Truck size={18} />
            </div>
            <span className="text-3xl font-extrabold tracking-tight text-white">
              Logi<span className="text-[#F97316]">Track</span>
            </span>
          </Link>

          <h2 className="text-2xl font-bold text-white mt-1 break-words">
            KYC Verification Status
          </h2>
          <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 break-words">
            {userData.status === "approved"
              ? "Verification complete — redirecting to your workspace"
              : userData.status === "rejected"
                ? "Administrator review completed"
                : "Auto-polling every 5 seconds for administrator review updates"}
          </p>
        </div>

        <div className="space-y-4">
          {/* Overall Account Status Banner (Derived from real userData) */}
          <div
            className={`rounded-2xl p-5 border transition-all ${
              statusMeta.variant === "approved"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                : statusMeta.variant === "rejected"
                  ? "border-red-500/40 bg-red-500/10 text-red-200"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-200"
            }`}
          >
            <div className="flex items-start gap-3 min-w-0">
              {statusMeta.variant === "approved" && (
                <CheckCircle2 size={20} className="text-emerald-400 shrink-0 mt-0.5" />
              )}
              {statusMeta.variant === "rejected" && (
                <XCircle size={20} className="text-red-400 shrink-0 mt-0.5" />
              )}
              {statusMeta.variant === "attention" && (
                <AlertTriangle size={20} className="text-amber-400 shrink-0 mt-0.5" />
              )}
              {statusMeta.variant === "pending" && (
                <Clock size={20} className="text-amber-400 animate-spin shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-sm break-words">
                  {statusMeta.title}
                </p>
                {statusMeta.reason ? (
                  <p className="text-xs sm:text-sm text-red-100 mt-1 break-words">
                    <span className="font-semibold">Reason:</span> {statusMeta.reason}
                  </p>
                ) : (
                  <p className="text-xs opacity-85 mt-0.5 break-words">
                    {statusMeta.description}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Background Sync Warning (if subsequent poll failed) */}
          {syncWarning && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-200">
              <AlertTriangle size={16} className="text-amber-400 shrink-0" />
              <span className="min-w-0 break-words">{syncWarning}</span>
            </div>
          )}

          {/* Applicant Account Summary */}
          {(userData.fullName || userData.email || userData.role) && (
            <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                {userData.fullName && (
                  <p className="text-sm font-semibold text-white break-words">
                    {userData.fullName}
                  </p>
                )}
                {userData.email && (
                  <p className="text-xs text-[#A1A1AA] break-all">
                    {userData.email}
                  </p>
                )}
              </div>
              {userData.role && (
                <span className="inline-flex items-center self-start sm:self-center shrink-0 px-3 py-1 rounded-full bg-[#1A1B1E] border border-[#2A2B30] text-xs font-medium text-[#FDBA74]">
                  {userData.role}
                </span>
              )}
            </div>
          )}

          {/* Render KYC Documents & Business Location */}
          {renderDocument("GST Certificate", userData.documents?.gstCertificate)}
          {renderDocument("Shop License", userData.documents?.shopLicense)}
          {renderLocationStatus()}
          {renderDocument("Aadhaar Card", userData.documents?.aadhaar)}
          {renderDocument("Driving License", userData.documents?.drivingLicense)}

          {/* Back to Login Action */}
          <div className="pt-4 text-center">
            <button
              type="button"
              onClick={() => {
                clearSession();
                router.push("/login");
              }}
              className="inline-flex items-center gap-2 text-xs font-semibold text-[#A1A1AA] hover:text-[#F97316] transition cursor-pointer"
            >
              <span>Return to Sign In</span>
              <ArrowRight size={14} className="shrink-0" />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
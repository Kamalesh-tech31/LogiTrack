"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  ShieldCheck,
  Trash2,
  Upload,
  User,
  X,
  XCircle,
} from "lucide-react";
import toast from "react-hot-toast";

import { AccountDeletionDialog } from "@/components/common/account-deletion-dialog";
import { ProfileNotificationsCard } from "@/components/common/ProfileNotificationsCard";
import {
  UniversalLocationPicker,
  type LocationData,
} from "@/components/common/UniversalLocationPicker";
import {
  fetchCurrentUser,
  updateCurrentPassword,
  updateCurrentUser,
  updateKycProfile,
  type CurrentUserProfile,
  type UserDocumentInfo,
} from "@/lib/api";
import { normalizeGstin, validateGstinFormat } from "@/lib/gstin";
import { useLogout } from "@/lib/logout";
import { isPasswordValid } from "@/lib/passwordValidation";

type VerificationStatus = "pending" | "approved" | "rejected";
type OwnerDocKey = "aadhaar" | "gstCertificate" | "shopLicense";

const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_DOCUMENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);
const ALLOWED_DOCUMENT_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".pdf"];
const FILE_INPUT_ACCEPT =
  ".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf";

const OWNER_DOCUMENT_FIELDS: Array<{
  key: OwnerDocKey;
  label: string;
  description: string;
}> = [
  {
    key: "aadhaar",
    label: "Aadhaar Card",
    description: "Government-issued identity document of the business owner.",
  },
  {
    key: "gstCertificate",
    label: "GST Certificate",
    description: "Official GST registration certificate matching your GSTIN.",
  },
  {
    key: "shopLicense",
    label: "Shop License",
    description: "Municipal shop & establishment or trade license.",
  },
];

const EMPTY_LOCATION: LocationData = {
  doorNo: "",
  street: "",
  area: "",
  city: "",
  state: "",
  postalCode: "",
  country: "India",
  fullAddress: "",
  latitude: undefined,
  longitude: undefined,
};

function toLocationData(
  source?: CurrentUserProfile["warehouseAddress"] | CurrentUserProfile["defaultAddress"] | null,
  fallbackFullAddress?: string,
): LocationData {
  if (source) {
    return {
      doorNo: source.doorNo || "",
      street: source.street || "",
      area: source.area || "",
      city: source.city || "",
      state: source.state || "",
      postalCode: source.postalCode || "",
      country: source.country || "India",
      fullAddress: source.fullAddress || fallbackFullAddress || "",
      latitude:
        typeof source.latitude === "number" && Number.isFinite(source.latitude)
          ? source.latitude
          : undefined,
      longitude:
        typeof source.longitude === "number" && Number.isFinite(source.longitude)
          ? source.longitude
          : undefined,
    };
  }

  return {
    ...EMPTY_LOCATION,
    fullAddress: fallbackFullAddress || "",
  };
}

function hasLocationData(loc: LocationData): boolean {
  return Boolean(
    (loc.doorNo && loc.doorNo.trim()) ||
      (loc.street && loc.street.trim()) ||
      (loc.area && loc.area.trim()) ||
      (loc.city && loc.city.trim()) ||
      (loc.state && loc.state.trim()) ||
      (loc.postalCode && loc.postalCode.trim()) ||
      (loc.fullAddress && loc.fullAddress.trim()) ||
      (typeof loc.latitude === "number" && Number.isFinite(loc.latitude)) ||
      (typeof loc.longitude === "number" && Number.isFinite(loc.longitude)),
  );
}

function serializeLocation(loc: LocationData): string {
  return JSON.stringify({
    doorNo: (loc.doorNo || "").trim(),
    street: (loc.street || "").trim(),
    area: (loc.area || "").trim(),
    city: (loc.city || "").trim(),
    state: (loc.state || "").trim(),
    postalCode: (loc.postalCode || "").trim(),
    country: (loc.country || "India").trim(),
    fullAddress: (loc.fullAddress || "").trim(),
    latitude:
      typeof loc.latitude === "number" && Number.isFinite(loc.latitude)
        ? loc.latitude
        : null,
    longitude:
      typeof loc.longitude === "number" && Number.isFinite(loc.longitude)
        ? loc.longitude
        : null,
  });
}

function validateOptionalPhone(rawPhone: string): string | null {
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;
  if (trimmed.length > 30) {
    return "Phone number must be at most 30 characters and contain 10 to 15 digits (optional leading +, digits, spaces, and hyphens allowed).";
  }
  if (!/^\+?[\d\s-]+$/.test(trimmed)) {
    return "Phone number may contain only an optional leading +, digits, spaces, and hyphens.";
  }
  const digits = trimmed.replace(/^\+/, "").replace(/[\s-]+/g, "");
  if (!/^\d{10,15}$/.test(digits)) {
    return "Phone number must have 10 to 15 digits (or leave empty to clear).";
  }
  return null;
}

function validateDocumentFile(file: File, label: string): string | null {
  const lowerName = file.name.toLowerCase();
  const hasAllowedType = file.type
    ? ALLOWED_DOCUMENT_TYPES.has(file.type)
    : ALLOWED_DOCUMENT_EXTENSIONS.some((ext) => lowerName.endsWith(ext));

  if (!hasAllowedType) {
    return `${label} must be a JPEG, PNG, WebP, or PDF file.`;
  }
  if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
    return `${label} exceeds the 5 MB file size limit.`;
  }
  return null;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renderStatusBadge(status?: string, emptyLabel?: string) {
  if (!status && emptyLabel) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[#2A2B30] bg-[#111214] text-[#A1A1AA] text-[11px] font-medium shrink-0">
        <span>{emptyLabel}</span>
      </span>
    );
  }

  if (status === "approved") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[11px] font-semibold shrink-0">
        <CheckCircle2 size={12} className="shrink-0" aria-hidden="true" />
        <span>Approved</span>
      </span>
    );
  }

  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-red-500/30 bg-red-500/10 text-red-400 text-[11px] font-semibold shrink-0">
        <XCircle size={12} className="shrink-0" aria-hidden="true" />
        <span>Rejected</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-400 text-[11px] font-semibold shrink-0">
      <Clock size={12} className="shrink-0" aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
}

export default function OwnerProfilePage() {
  const router = useRouter();
  const { logout } = useLogout();
  const fileInputRefs = useRef<Partial<Record<OwnerDocKey, HTMLInputElement | null>>>({});
  const kycSubmitTriggerRef = useRef<HTMLButtonElement | null>(null);
  const cancelDialogBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmDialogBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const submittingKycRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [profile, setProfile] = useState({
    fullName: "",
    email: "",
    phone: "",
    businessName: "",
    role: "Business Owner",
    status: "approved" as VerificationStatus,
    applicationRejectionReason: "",
  });

  const [defaultAddress, setDefaultAddress] = useState<LocationData>(EMPTY_LOCATION);

  // KYC state
  const [gstNumber, setGstNumber] = useState("");
  const [initialGstNumber, setInitialGstNumber] = useState("");
  const [warehouseAddress, setWarehouseAddress] = useState<LocationData>(EMPTY_LOCATION);
  const [initialWarehouseSnapshot, setInitialWarehouseSnapshot] = useState(
    serializeLocation(EMPTY_LOCATION),
  );
  const [warehouseStatus, setWarehouseStatus] = useState<VerificationStatus>("pending");
  const [warehouseRejectionReason, setWarehouseRejectionReason] = useState("");
  const [documents, setDocuments] = useState<
    Partial<Record<OwnerDocKey, UserDocumentInfo>>
  >({});
  const [selectedFiles, setSelectedFiles] = useState<
    Partial<Record<OwnerDocKey, File>>
  >({});

  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const [kycError, setKycError] = useState<string | null>(null);
  const [isKycConfirmOpen, setIsKycConfirmOpen] = useState(false);
  const [submittingKyc, setSubmittingKyc] = useState(false);

  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const applyLoadedUser = useCallback((user: CurrentUserProfile) => {
    const resolvedStatus: VerificationStatus =
      user.status === "pending" || user.status === "rejected"
        ? user.status
        : "approved";

    setProfile({
      fullName: user.fullName || "",
      email: user.email || "",
      phone: user.phone || "",
      businessName: user.businessName || "",
      role: user.role || "Business Owner",
      status: resolvedStatus,
      applicationRejectionReason: user.applicationRejectionReason || "",
    });

    setDefaultAddress(toLocationData(user.defaultAddress));

    const normalizedGst = normalizeGstin(user.gstNumber);
    setGstNumber(normalizedGst);
    setInitialGstNumber(normalizedGst);

    const hasWarehouseObj = Boolean(
      user.warehouseAddress &&
        (user.warehouseAddress.doorNo ||
          user.warehouseAddress.street ||
          user.warehouseAddress.area ||
          user.warehouseAddress.city ||
          user.warehouseAddress.state ||
          user.warehouseAddress.postalCode ||
          user.warehouseAddress.fullAddress ||
          user.warehouseAddress.latitude != null ||
          user.warehouseAddress.longitude != null),
    );
    const initialLoc = hasWarehouseObj
      ? toLocationData(user.warehouseAddress, user.businessAddress)
      : toLocationData(null, user.businessAddress);

    setWarehouseAddress(initialLoc);
    setInitialWarehouseSnapshot(serializeLocation(initialLoc));

    const resolvedWarehouseStatus: VerificationStatus =
      user.warehouseAddress?.status ||
      (user.warehouseAddress?.isVerified ? "approved" : "pending");
    setWarehouseStatus(resolvedWarehouseStatus);
    setWarehouseRejectionReason(user.warehouseAddress?.rejectionReason || "");

    setDocuments({
      aadhaar: user.documents?.aadhaar,
      gstCertificate: user.documents?.gstCertificate,
      shopLicense: user.documents?.shopLicense,
    });
  }, []);

  const loadProfile = useCallback(async (isMountedCheck?: () => boolean) => {
    setLoading(true);
    setLoadError(null);
    try {
      const user = await fetchCurrentUser();
      if (isMountedCheck && !isMountedCheck()) return;
      applyLoadedUser(user);
    } catch (err) {
      if (isMountedCheck && !isMountedCheck()) return;
      setLoadError(
        err instanceof Error ? err.message : "Unable to load profile data.",
      );
    } finally {
      if (!isMountedCheck || isMountedCheck()) {
        setLoading(false);
      }
    }
  }, [applyLoadedUser]);

  useEffect(() => {
    let mounted = true;
    void loadProfile(() => mounted);
    return () => {
      mounted = false;
    };
  }, [loadProfile]);

  useEffect(() => {
    submittingKycRef.current = submittingKyc;
  }, [submittingKyc]);

  useEffect(() => {
    if (!isKycConfirmOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cancelDialogBtnRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!submittingKycRef.current) {
          setIsKycConfirmOpen(false);
        }
        return;
      }

      if (event.key === "Tab") {
        const focusables = [
          cancelDialogBtnRef.current,
          confirmDialogBtnRef.current,
        ].filter((el): el is HTMLButtonElement => Boolean(el && !el.disabled));

        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }

        event.preventDefault();
        const currentIndex = focusables.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const nextIndex = event.shiftKey
          ? currentIndex <= 0
            ? focusables.length - 1
            : currentIndex - 1
          : currentIndex === -1 || currentIndex >= focusables.length - 1
            ? 0
            : currentIndex + 1;
        focusables[nextIndex]?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      const triggerEl = previousFocusRef.current;
      if (triggerEl && triggerEl.isConnected) {
        triggerEl.focus();
      }
    };
  }, [isKycConfirmOpen]);

  const isGstDirty = useMemo(
    () => normalizeGstin(gstNumber) !== normalizeGstin(initialGstNumber),
    [gstNumber, initialGstNumber],
  );

  const isLocationDirty = useMemo(
    () => serializeLocation(warehouseAddress) !== initialWarehouseSnapshot,
    [warehouseAddress, initialWarehouseSnapshot],
  );

  const selectedFileCount = useMemo(
    () => Object.values(selectedFiles).filter(Boolean).length,
    [selectedFiles],
  );

  const hasKycChanges = isGstDirty || isLocationDirty || selectedFileCount > 0;

  const gstValidation = useMemo(() => {
    if (!gstNumber.trim()) return { valid: true, normalized: "" };
    return validateGstinFormat(gstNumber);
  }, [gstNumber]);

  const handleProfileSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProfileMessage(null);

    const trimmedName = profile.fullName.trim();
    const trimmedPhone = profile.phone.trim();
    const trimmedBusinessName = profile.businessName.trim();

    if (!trimmedName) {
      const msg = "Full name is required.";
      setProfileMessage({ text: msg, type: "error" });
      toast.error(msg);
      return;
    }

    const phoneError = validateOptionalPhone(trimmedPhone);
    if (phoneError) {
      setProfileMessage({ text: phoneError, type: "error" });
      toast.error(phoneError);
      return;
    }

    setSavingProfile(true);
    try {
      const updated = await updateCurrentUser({
        fullName: trimmedName,
        phone: trimmedPhone,
        businessName: trimmedBusinessName,
        defaultAddress: hasLocationData(defaultAddress)
          ? { label: "Home", ...defaultAddress }
          : null,
      });

      setProfile((current) => ({
        ...current,
        fullName: updated.fullName ?? trimmedName,
        phone: updated.phone ?? trimmedPhone,
        businessName: updated.businessName ?? trimmedBusinessName,
      }));
      setDefaultAddress(toLocationData(updated.defaultAddress));

      try {
        localStorage.setItem("userName", updated.fullName || trimmedName);
        window.dispatchEvent(new Event("logitrack:user-updated"));
      } catch {
        // Ignore storage write errors
      }

      setProfileMessage({
        text: "Personal details updated successfully.",
        type: "success",
      });
      toast.success("Personal details updated successfully.");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unable to update personal details.";
      setProfileMessage({ text: msg, type: "error" });
      toast.error(msg);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSelectFile = (
    key: OwnerDocKey,
    label: string,
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0] || null;
    if (!file) {
      setSelectedFiles((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }

    const validationError = validateDocumentFile(file, label);
    if (validationError) {
      event.target.value = "";
      setKycError(validationError);
      toast.error(validationError);
      return;
    }

    setKycError(null);
    setSelectedFiles((prev) => ({ ...prev, [key]: file }));
  };

  const handleClearSelectedFile = (key: OwnerDocKey) => {
    if (fileInputRefs.current[key]) {
      fileInputRefs.current[key]!.value = "";
    }
    setSelectedFiles((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleOpenKycConfirm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setKycError(null);

    if (!hasKycChanges) {
      const msg =
        "Please modify your GST number, business location, or select a replacement document before submitting.";
      setKycError(msg);
      toast.error(msg);
      return;
    }

    if (isGstDirty && gstNumber.trim() !== "" && !gstValidation.valid) {
      const msg = gstValidation.error || "Please enter a valid 15-character GSTIN.";
      setKycError(msg);
      toast.error(msg);
      return;
    }

    if (
      isLocationDirty &&
      (!hasLocationData(warehouseAddress) || !warehouseAddress.fullAddress?.trim())
    ) {
      const msg =
        "Please specify a complete business or warehouse location with a full address.";
      setKycError(msg);
      toast.error(msg);
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : kycSubmitTriggerRef.current;
    setIsKycConfirmOpen(true);
  };

  const handleConfirmKycSubmit = async () => {
    setSubmittingKyc(true);
    setKycError(null);

    try {
      const formData = new FormData();

      if (isGstDirty) {
        formData.append("gstNumber", normalizeGstin(gstNumber));
      }

      if (isLocationDirty) {
        formData.append(
          "warehouseAddress",
          JSON.stringify({
            businessName: profile.businessName.trim() || profile.fullName.trim(),
            doorNo: warehouseAddress.doorNo || "",
            street: warehouseAddress.street || "",
            area: warehouseAddress.area || "",
            city: warehouseAddress.city || "",
            state: warehouseAddress.state || "",
            postalCode: warehouseAddress.postalCode || "",
            country: warehouseAddress.country || "India",
            fullAddress: warehouseAddress.fullAddress || "",
            ...(typeof warehouseAddress.latitude === "number"
              ? { latitude: warehouseAddress.latitude }
              : {}),
            ...(typeof warehouseAddress.longitude === "number"
              ? { longitude: warehouseAddress.longitude }
              : {}),
          }),
        );
      }

      OWNER_DOCUMENT_FIELDS.forEach(({ key }) => {
        const file = selectedFiles[key];
        if (file) {
          formData.append(key, file);
        }
      });

      const updated = await updateKycProfile(formData);
      setIsKycConfirmOpen(false);

      if (updated?.status === "pending") {
        toast.success(
          "KYC details updated. Your account has been sent for admin re-approval.",
        );
        router.push("/awaiting_approval");
        return;
      }

      applyLoadedUser(updated);
      OWNER_DOCUMENT_FIELDS.forEach(({ key }) => handleClearSelectedFile(key));
      toast.success("KYC details updated successfully.");
    } catch (err) {
      setIsKycConfirmOpen(false);
      const msg =
        err instanceof Error ? err.message : "Unable to submit KYC updates.";
      setKycError(msg);
      toast.error(msg);
    } finally {
      setSubmittingKyc(false);
    }
  };

  const handlePasswordSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setPasswordMessage(null);

    if (
      !passwordForm.currentPassword ||
      !passwordForm.newPassword ||
      !passwordForm.confirmPassword
    ) {
      const msg = "Current password, new password, and confirmation are required.";
      setPasswordMessage({ text: msg, type: "error" });
      toast.error(msg);
      return;
    }

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      const msg = "New passwords do not match.";
      setPasswordMessage({ text: msg, type: "error" });
      toast.error(msg);
      return;
    }

    if (!isPasswordValid(passwordForm.newPassword)) {
      const msg =
        "New password must be at least 8 characters and include uppercase, lowercase, number, and special character (!@#$%^&*).";
      setPasswordMessage({ text: msg, type: "error" });
      toast.error(msg);
      return;
    }

    setSavingPassword(true);
    try {
      await updateCurrentPassword(passwordForm);
      setPasswordForm({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });
      setPasswordMessage({
        text: "Password updated successfully.",
        type: "success",
      });
      toast.success("Password updated successfully.");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unable to update password.";
      setPasswordMessage({ text: msg, type: "error" });
      toast.error(msg);
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-[#F97316]" aria-hidden="true" />
        <p className="text-sm text-[#A1A1AA]">Loading Business Owner profile...</p>
      </div>
    );
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto min-w-0">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.25em] text-[#A1A1AA]">
            Account Preferences
          </p>
          <div className="flex flex-wrap items-center gap-3 mt-1 min-w-0">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight break-words">
              Business Owner Profile
            </h1>
            {renderStatusBadge(profile.status)}
          </div>
          <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl leading-relaxed break-words">
            Manage your business account details, KYC verification documents, security, and notifications.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            href="/owner"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl border border-[#2A2B30] bg-[#1A1B1E] text-xs font-semibold text-[#F4F4F5] hover:border-[#F97316]/50 hover:text-white transition"
          >
            <ArrowLeft size={14} className="shrink-0" aria-hidden="true" />
            <span>Back to Dashboard</span>
          </Link>

          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl border border-[#2A2B30] bg-[#111214] text-xs font-semibold text-[#A1A1AA] hover:text-red-400 hover:border-red-500/40 transition cursor-pointer"
          >
            <LogOut size={14} className="shrink-0" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* Load Error Banner */}
      {loadError && (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle size={16} className="text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="text-xs text-red-200 break-words min-w-0">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadProfile()}
            className="self-start sm:self-auto px-3 py-1.5 rounded-xl border border-red-500/40 bg-red-500/20 text-xs font-semibold text-red-200 hover:bg-red-500/30 transition cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Rejected Account Banner */}
      {profile.status === "rejected" && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4 flex items-start gap-3 min-w-0">
          <XCircle size={18} className="text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-red-200">
              Account Application Rejected
            </p>
            <p className="text-xs text-red-200/90 mt-1 break-words">
              {profile.applicationRejectionReason?.trim()
                ? `Reason: ${profile.applicationRejectionReason.trim()}`
                : "Your account did not pass verification. Update your KYC items below to submit for review."}
            </p>
          </div>
        </div>
      )}

      {/* Section 1: Account & Personal Details */}
      <section
        aria-labelledby="owner-personal-details-heading"
        className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm space-y-6 min-w-0"
      >
        <div className="flex items-center gap-2 pb-4 border-b border-[#2A2B30]/60">
          <User size={16} className="text-[#F97316] shrink-0" aria-hidden="true" />
          <h2
            id="owner-personal-details-heading"
            className="text-base font-bold text-white font-display"
          >
            Account &amp; Personal Details
          </h2>
        </div>

        {/* Account Status Summary Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-2xl border border-[#2A2B30] bg-[#111214] p-4 min-w-0">
          <div className="min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-wider text-[#A1A1AA]">
              Email
            </p>
            <p className="text-xs font-medium text-white mt-1 break-all">
              {profile.email || "No email on record"}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-wider text-[#A1A1AA]">
              Role
            </p>
            <p className="text-xs font-medium text-[#FDBA74] mt-1 break-words">
              {profile.role || "Business Owner"}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-wider text-[#A1A1AA]">
              Status
            </p>
            <div className="mt-1">{renderStatusBadge(profile.status)}</div>
          </div>
        </div>

        {profileMessage && (
          <div
            className={`flex items-start gap-2 rounded-2xl border p-3.5 text-xs font-medium min-w-0 ${
              profileMessage.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-red-500/30 bg-red-500/10 text-red-300"
            }`}
          >
            {profileMessage.type === "success" ? (
              <CheckCircle2 size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span className="break-words min-w-0">{profileMessage.text}</span>
          </div>
        )}

        <form onSubmit={handleProfileSubmit} className="space-y-4 min-w-0">
          {/* Read-only Email & Role */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5 min-w-0">
              <label
                htmlFor="owner-email"
                className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                Email Address
              </label>
              <input
                id="owner-email"
                type="email"
                value={profile.email}
                disabled
                readOnly
                className="w-full px-3.5 py-2.5 bg-[#111214]/60 border border-[#2A2B30]/60 rounded-xl text-xs text-[#A1A1AA] cursor-not-allowed opacity-80"
              />
            </div>

            <div className="space-y-1.5 min-w-0">
              <label
                htmlFor="owner-role"
                className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                Role
              </label>
              <input
                id="owner-role"
                type="text"
                value={profile.role}
                disabled
                readOnly
                className="w-full px-3.5 py-2.5 bg-[#111214]/60 border border-[#2A2B30]/60 rounded-xl text-xs text-[#A1A1AA] cursor-not-allowed opacity-80"
              />
            </div>
          </div>

          {/* Editable Personal Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5 min-w-0">
              <label
                htmlFor="owner-full-name"
                className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                Full Name
              </label>
              <input
                id="owner-full-name"
                type="text"
                placeholder="Your full name"
                value={profile.fullName}
                onChange={(e) =>
                  setProfile((c) => ({ ...c, fullName: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 bg-[#111214] border border-[#2A2B30] rounded-xl text-xs text-white placeholder-[#A1A1AA]/50 focus:border-[#F97316]/60 focus:outline-none transition"
                required
              />
            </div>

            <div className="space-y-1.5 min-w-0">
              <label
                htmlFor="owner-phone"
                className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                Phone Number (Optional)
              </label>
              <input
                id="owner-phone"
                type="text"
                inputMode="tel"
                placeholder="+91 98765-43210 (10 to 15 digits)"
                value={profile.phone}
                onChange={(e) =>
                  setProfile((c) => ({ ...c, phone: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 bg-[#111214] border border-[#2A2B30] rounded-xl text-xs text-white placeholder-[#A1A1AA]/50 focus:border-[#F97316]/60 focus:outline-none transition"
              />
              <p className="text-[11px] text-[#A1A1AA]">
                10 to 15 digits; optional leading +, spaces, and hyphens allowed. Leave empty to clear.
              </p>
            </div>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label
              htmlFor="owner-business-name"
              className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
            >
              Business Name
            </label>
            <input
              id="owner-business-name"
              type="text"
              placeholder="Your business or store name"
              value={profile.businessName}
              onChange={(e) =>
                setProfile((c) => ({ ...c, businessName: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 bg-[#111214] border border-[#2A2B30] rounded-xl text-xs text-white placeholder-[#A1A1AA]/50 focus:border-[#F97316]/60 focus:outline-none transition"
            />
          </div>

          {/* Optional Default Address */}
          <div className="pt-3 border-t border-[#2A2B30]/60 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider">
                Default Address (Optional)
              </label>
              {hasLocationData(defaultAddress) && (
                <button
                  type="button"
                  onClick={() => setDefaultAddress({ ...EMPTY_LOCATION })}
                  className="text-[11px] font-medium text-red-400 hover:text-red-300 transition cursor-pointer"
                >
                  Remove Address
                </button>
              )}
            </div>

            <UniversalLocationPicker
              value={defaultAddress}
              onChange={setDefaultAddress}
              title="Default Contact Address"
              subtitle="Optional personal or backup address (does not trigger KYC re-review)."
              roleContext="owner"
              required={false}
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={savingProfile}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_12px_rgba(249,115,22,0.3)] cursor-pointer disabled:opacity-50"
            >
              {savingProfile ? "Saving Changes..." : "Save Personal Details"}
            </button>
          </div>
        </form>
      </section>

      {/* Section 2: KYC, Business Location & Verification Documents */}
      <section
        aria-labelledby="owner-kyc-heading"
        className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm space-y-6 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#2A2B30]/60 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck size={16} className="text-[#F97316] shrink-0" aria-hidden="true" />
            <h2
              id="owner-kyc-heading"
              className="text-base font-bold text-white font-display break-words"
            >
              KYC, Business Location &amp; Verification Documents
            </h2>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-300 text-[11px] font-medium shrink-0">
            <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
            <span>Edits require admin re-review</span>
          </span>
        </div>

        {kycError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-200 min-w-0"
          >
            <AlertCircle size={16} className="text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words min-w-0">{kycError}</span>
          </div>
        )}

        <form onSubmit={handleOpenKycConfirm} className="space-y-6 min-w-0">
          {/* GST Number */}
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="owner-gst-number"
                className="text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                GST Number (GSTIN — Optional / Clearable)
              </label>
              {gstNumber && (
                <button
                  type="button"
                  onClick={() => setGstNumber("")}
                  className="text-[11px] font-medium text-red-400 hover:text-red-300 transition cursor-pointer"
                >
                  Clear GSTIN
                </button>
              )}
            </div>

            <input
              id="owner-gst-number"
              type="text"
              maxLength={15}
              placeholder="27AAACT2727Q1ZW"
              value={gstNumber}
              onChange={(e) =>
                setGstNumber(normalizeGstin(e.target.value).slice(0, 15))
              }
              autoCapitalize="characters"
              spellCheck={false}
              className={`w-full px-3.5 py-2.5 bg-[#111214] border rounded-xl text-xs font-mono uppercase tracking-wider text-white placeholder-[#A1A1AA]/50 focus:outline-none transition ${
                gstNumber && !gstValidation.valid
                  ? "border-red-500/70 focus:border-red-500"
                  : gstNumber && gstValidation.valid
                    ? "border-emerald-500/60 focus:border-emerald-500"
                    : "border-[#2A2B30] focus:border-[#F97316]/60"
              }`}
            />

            {gstNumber ? (
              gstValidation.valid ? (
                <p className="text-[11px] text-emerald-400">
                  Valid 15-character GSTIN format.
                </p>
              ) : (
                <p className="text-[11px] text-red-400 break-words">
                  {gstValidation.error}
                </p>
              )
            ) : (
              <p className="text-[11px] text-[#A1A1AA]">
                Leave empty to clear GSTIN, or enter a 15-character GSTIN.
              </p>
            )}
          </div>

          {/* Business / Warehouse Location */}
          <div className="rounded-2xl border border-[#2A2B30] bg-[#111214]/60 p-4 sm:p-5 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin size={15} className="text-[#F97316] shrink-0" aria-hidden="true" />
                <span className="text-xs font-bold text-white break-words">
                  Business / Warehouse Location
                </span>
              </div>
              {renderStatusBadge(warehouseStatus)}
            </div>

            {warehouseStatus === "rejected" && warehouseRejectionReason.trim() && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200 break-words">
                <span className="font-semibold text-red-300">Location rejection reason: </span>
                {warehouseRejectionReason.trim()}
              </div>
            )}

            <UniversalLocationPicker
              value={warehouseAddress}
              onChange={setWarehouseAddress}
              title="Shop / Warehouse Pickup Address"
              subtitle="Pinpoint your verified business dispatch location."
              roleContext="owner"
              required={false}
            />
          </div>

          {/* Verification Documents */}
          <div className="space-y-4 min-w-0">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#A1A1AA]">
              Verification Documents
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 min-w-0">
              {OWNER_DOCUMENT_FIELDS.map(({ key, label, description }) => {
                const doc = documents[key];
                const selectedFile = selectedFiles[key];
                const docStatus = doc?.path ? doc.status || "pending" : undefined;

                return (
                  <div
                    key={key}
                    className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-4 flex flex-col justify-between gap-4 min-w-0"
                  >
                    <div className="space-y-3 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText size={15} className="text-[#F97316] shrink-0" aria-hidden="true" />
                          <span className="text-xs font-bold text-white break-words">
                            {label}
                          </span>
                        </div>
                        {renderStatusBadge(docStatus, "Not uploaded")}
                      </div>

                      <p className="text-[11px] text-[#A1A1AA] leading-relaxed break-words">
                        {description}
                      </p>

                      {doc?.path ? (
                        <a
                          href={doc.path}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FDBA74] hover:text-[#F97316] transition break-all"
                        >
                          <span>View current {label}</span>
                          <ExternalLink size={12} className="shrink-0" aria-hidden="true" />
                        </a>
                      ) : (
                        <p className="text-[11px] text-[#A1A1AA]/70 italic">
                          No file currently on record.
                        </p>
                      )}

                      {doc?.status === "rejected" && doc?.rejectionReason?.trim() && (
                        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-2.5 text-[11px] text-red-200 break-words">
                          <span className="font-semibold text-red-300">Reason: </span>
                          {doc.rejectionReason.trim()}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 pt-3 border-t border-[#2A2B30]/60 min-w-0">
                      <label
                        htmlFor={`owner-doc-${key}`}
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#F4F4F5]"
                      >
                        <Upload size={12} className="text-[#F97316] shrink-0" aria-hidden="true" />
                        <span>Replace {label}</span>
                      </label>
                      <input
                        ref={(el) => {
                          fileInputRefs.current[key] = el;
                        }}
                        id={`owner-doc-${key}`}
                        type="file"
                        accept={FILE_INPUT_ACCEPT}
                        onChange={(e) => handleSelectFile(key, label, e)}
                        className="block w-full text-[11px] text-[#A1A1AA] file:mr-2.5 file:py-1.5 file:px-3 file:rounded-xl file:border file:border-[#2A2B30] file:bg-[#1A1B1E] file:text-[11px] file:font-semibold file:text-white hover:file:border-[#F97316]/60 file:cursor-pointer cursor-pointer"
                      />

                      {selectedFile && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#F97316]/30 bg-[#F97316]/10 px-2.5 py-1.5 min-w-0">
                          <span className="text-[11px] text-[#FDBA74] truncate min-w-0">
                            {selectedFile.name} ({formatFileSize(selectedFile.size)})
                          </span>
                          <button
                            type="button"
                            aria-label={`Clear ${label} file`}
                            onClick={() => handleClearSelectedFile(key)}
                            className="text-[#FDBA74] hover:text-white shrink-0 cursor-pointer"
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <p className="text-[11px] text-[#A1A1AA] break-words">
              {hasKycChanges
                ? "Pending KYC changes ready to submit for review."
                : "Update GSTIN, business location, or select a document to submit."}
            </p>
            <button
              ref={kycSubmitTriggerRef}
              type="submit"
              disabled={submittingKyc}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_12px_rgba(249,115,22,0.3)] cursor-pointer disabled:opacity-50"
            >
              Submit KYC Updates
            </button>
          </div>
        </form>
      </section>

      {/* Section 3: Password & Security */}
      <section
        aria-labelledby="owner-password-heading"
        className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm space-y-4 min-w-0"
      >
        <div className="flex items-center gap-2 pb-4 border-b border-[#2A2B30]/60">
          <Lock size={16} className="text-[#F97316] shrink-0" aria-hidden="true" />
          <h2
            id="owner-password-heading"
            className="text-base font-bold text-white font-display"
          >
            Password &amp; Security
          </h2>
        </div>

        {passwordMessage && (
          <div
            className={`flex items-start gap-2 rounded-2xl border p-3.5 text-xs font-medium min-w-0 ${
              passwordMessage.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-red-500/30 bg-red-500/10 text-red-300"
            }`}
          >
            {passwordMessage.type === "success" ? (
              <CheckCircle2 size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span className="break-words min-w-0">{passwordMessage.text}</span>
          </div>
        )}

        <form onSubmit={handlePasswordSubmit} className="space-y-4 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5 min-w-0">
              <label
                htmlFor="owner-current-password"
                className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                Current Password
              </label>
              <input
                id="owner-current-password"
                type="password"
                placeholder="Enter current password"
                value={passwordForm.currentPassword}
                onChange={(e) =>
                  setPasswordForm((c) => ({ ...c, currentPassword: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 bg-[#111214] border border-[#2A2B30] rounded-xl text-xs text-white placeholder-[#A1A1AA]/50 focus:border-[#F97316]/60 focus:outline-none transition"
              />
            </div>

            <div className="space-y-1.5 min-w-0">
              <label
                htmlFor="owner-new-password"
                className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                New Password
              </label>
              <input
                id="owner-new-password"
                type="password"
                placeholder="Enter new password"
                value={passwordForm.newPassword}
                onChange={(e) =>
                  setPasswordForm((c) => ({ ...c, newPassword: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 bg-[#111214] border border-[#2A2B30] rounded-xl text-xs text-white placeholder-[#A1A1AA]/50 focus:border-[#F97316]/60 focus:outline-none transition"
              />
            </div>

            <div className="space-y-1.5 min-w-0">
              <label
                htmlFor="owner-confirm-password"
                className="block text-[11px] font-semibold text-[#A1A1AA] uppercase tracking-wider"
              >
                Confirm New Password
              </label>
              <input
                id="owner-confirm-password"
                type="password"
                placeholder="Confirm new password"
                value={passwordForm.confirmPassword}
                onChange={(e) =>
                  setPasswordForm((c) => ({ ...c, confirmPassword: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 bg-[#111214] border border-[#2A2B30] rounded-xl text-xs text-white placeholder-[#A1A1AA]/50 focus:border-[#F97316]/60 focus:outline-none transition"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingPassword}
            className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_12px_rgba(249,115,22,0.3)] cursor-pointer disabled:opacity-50"
          >
            {savingPassword ? "Updating..." : "Update Password"}
          </button>
        </form>
      </section>

      {/* Section 4: Notifications */}
      <ProfileNotificationsCard />

      {/* Section 5: Account Actions */}
      <section
        aria-labelledby="owner-actions-heading"
        className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-6 shadow-sm space-y-5 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#2A2B30]/60 min-w-0">
          <div className="min-w-0">
            <h2
              id="owner-actions-heading"
              className="text-base font-bold text-white font-display"
            >
              Account Actions
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5 break-words">
              Sign out of your session or permanently delete your Business Owner account.
            </p>
          </div>

          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#2A2B30] bg-[#111214] text-xs font-semibold text-[#F4F4F5] hover:border-red-500/40 hover:text-red-400 transition cursor-pointer shrink-0"
          >
            <LogOut size={14} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-red-900/30 bg-red-950/10 p-4 min-w-0">
          <div className="min-w-0">
            <p className="text-xs font-bold text-red-300 flex items-center gap-1.5">
              <Trash2 size={13} className="shrink-0" aria-hidden="true" />
              <span>Danger Zone</span>
            </p>
            <p className="text-[11px] text-[#A1A1AA] mt-1 break-words">
              Permanently remove your Business Owner account, products, and open listings.
            </p>
          </div>

          <div className="shrink-0">
            <AccountDeletionDialog
              roleLabel="Business Owner"
              buttonClassName="text-xs text-red-400 hover:text-red-300 hover:bg-red-950/40 border border-red-900/40 bg-transparent rounded-xl px-4 py-2 transition cursor-pointer"
            />
          </div>
        </div>
      </section>

      {/* KYC Re-Approval Confirmation Dialog */}
      {isKycConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="owner-kyc-confirm-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!submittingKyc) {
              setIsKycConfirmOpen(false);
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-2xl space-y-5 min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
                <AlertTriangle size={18} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="owner-kyc-confirm-title"
                  className="text-base font-bold text-white break-words"
                >
                  Confirm KYC Changes
                </h3>
                <p className="text-xs text-[#A1A1AA] mt-2 leading-relaxed break-words">
                  Changing documents, GST number or shop location sends your account back for admin review. You will not be able to use your dashboard until it is approved.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                ref={cancelDialogBtnRef}
                type="button"
                disabled={submittingKyc}
                onClick={() => setIsKycConfirmOpen(false)}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-[#2A2B30] bg-[#111214] text-xs font-semibold text-[#F4F4F5] hover:bg-[#2A2B30] transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                ref={confirmDialogBtnRef}
                type="button"
                disabled={submittingKyc}
                onClick={() => void handleConfirmKycSubmit()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition cursor-pointer disabled:opacity-50"
              >
                {submittingKyc ? (
                  <>
                    <Loader2 size={14} className="animate-spin shrink-0" aria-hidden="true" />
                    <span>Submitting...</span>
                  </>
                ) : (
                  <span>Confirm</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

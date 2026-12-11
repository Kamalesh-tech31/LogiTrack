import toast from "react-hot-toast";

export type AppRole =
  | "Customer"
  | "Business Owner"
  | "Delivery Agent"
  | "Admin";

export const SESSION_KEYS = [
  "token",
  "role",
  "userRole",
  "user",
  "userId",
  "userName",
  "userEmail",
] as const;

const PUBLIC_AUTH_PATHS = new Set([
  "/",
  "/login",
  "/register",
  "/forgot-password",
  "/privacy",
  "/terms",
]);

const SESSION_EXPIRED_TOAST_ID = "session-expired";
const ACCOUNT_NOT_APPROVED_TOAST_ID = "account-not-approved";
let unauthorizedHandledInFlight = false;
let accountNotApprovedInFlight = false;

export function clearSession(): void {
  if (typeof window === "undefined") return;
  try {
    for (const key of SESSION_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function setSession(payload: {
  token?: string | null;
  role?: string | null;
  user?: {
    _id?: string;
    id?: string;
    fullName?: string;
    email?: string;
    role?: string;
  } | null;
  emailFallback?: string;
}): void {
  if (typeof window === "undefined") return;
  unauthorizedHandledInFlight = false;
  try {
    const resolvedRole = payload.user?.role || payload.role || "";
    const resolvedId = payload.user?._id || payload.user?.id || "";
    const resolvedName = payload.user?.fullName || "";
    const resolvedEmail = payload.user?.email || payload.emailFallback || "";

    if (payload.token) {
      localStorage.setItem("token", payload.token);
    }

    if (resolvedRole) {
      localStorage.setItem("role", resolvedRole);
      localStorage.setItem("userRole", resolvedRole);
    } else {
      localStorage.removeItem("role");
      localStorage.removeItem("userRole");
    }

    if (resolvedId) {
      localStorage.setItem("userId", resolvedId);
    } else {
      localStorage.removeItem("userId");
    }

    if (resolvedName) {
      localStorage.setItem("userName", resolvedName);
    } else {
      localStorage.removeItem("userName");
    }

    if (resolvedEmail) {
      localStorage.setItem("userEmail", resolvedEmail);
    } else {
      localStorage.removeItem("userEmail");
    }

    localStorage.removeItem("user");
  } catch {
    // Ignore storage access errors
  }
}

export function getStoredSession(): {
  token: string | null;
  role: string | null;
} {
  if (typeof window === "undefined") {
    return { token: null, role: null };
  }
  try {
    const token = localStorage.getItem("token");
    const role =
      localStorage.getItem("role") || localStorage.getItem("userRole");
    return { token, role };
  } catch {
    return { token: null, role: null };
  }
}

export function getRoleHomePath(role: string | null | undefined): string | null {
  switch (role) {
    case "Customer":
      return "/customer";
    case "Business Owner":
      return "/owner";
    case "Delivery Agent":
      return "/delivery/dashboard";
    case "Admin":
      return "/admin";
    default:
      return null;
  }
}

export function handleUnauthorized(options?: {
  redirectTo?: string;
  showToast?: boolean;
}): void {
  clearSession();
  if (typeof window === "undefined") return;

  const targetPath = options?.redirectTo || "/login";
  const currentPath = window.location.pathname || "/";
  const shouldShowToast = options?.showToast !== false;

  if (!unauthorizedHandledInFlight) {
    unauthorizedHandledInFlight = true;
    if (shouldShowToast) {
      toast.error("Your session expired. Please sign in again.", {
        id: SESSION_EXPIRED_TOAST_ID,
      });
    }
    setTimeout(() => {
      unauthorizedHandledInFlight = false;
    }, 2000);
  }

  if (!PUBLIC_AUTH_PATHS.has(currentPath) && currentPath !== targetPath) {
    window.location.href = targetPath;
  }
}

export function handleAccountNotApproved(options?: {
  showToast?: boolean;
}): void {
  if (typeof window === "undefined") return;

  const currentPath = window.location.pathname || "/";
  if (PUBLIC_AUTH_PATHS.has(currentPath) || currentPath === "/awaiting_approval") {
    return;
  }

  const shouldShowToast = options?.showToast !== false;
  if (!accountNotApprovedInFlight) {
    accountNotApprovedInFlight = true;
    if (shouldShowToast) {
      toast.error("Your account requires admin approval before accessing the dashboard.", {
        id: ACCOUNT_NOT_APPROVED_TOAST_ID,
      });
    }
    setTimeout(() => {
      accountNotApprovedInFlight = false;
    }, 2000);
  }

  window.location.href = "/awaiting_approval";
}

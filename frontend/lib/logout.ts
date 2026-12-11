import { useRouter } from "next/navigation";
import { clearCart } from "@/lib/cart";
import { clearSession } from "@/lib/session";

export const useLogout = () => {
  const router = useRouter();

  const logout = () => {
    // Clear customer cart and authentication state
    clearCart();
    clearSession();

    // Redirect to login
    router.push("/login");
  };

  return { logout };
};

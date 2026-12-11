"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import toast from "react-hot-toast";
import {
  ArrowLeft,
  ShoppingBag,
  MapPin,
  Truck,
  ShieldCheck,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  UniversalLocationPicker,
  LocationData,
} from "@/components/common/UniversalLocationPicker";
import { OrderCompletionPill } from "@/components/customer/order-completion-pill";
import { OrderSuccessModal } from "@/components/customer/order-success-modal";
import { loadCart, removeFromCart, clearCart, CartItem } from "@/lib/cart";
import {
  getApiBaseUrl,
  fetchCurrentUser,
  fetchCustomerProductById,
} from "@/lib/api";
import { formatOrderCode } from "@/lib/orderCode";
import { handleAccountNotApproved, handleUnauthorized } from "@/lib/session";

type CheckoutStockIssue = {
  type: "unavailable" | "sold_out" | "exceeds_stock";
  available: number;
  message: string;
};

export default function CartCheckoutPage() {
  const router = useRouter();

  const [itemsToCheckout, setItemsToCheckout] = useState<CartItem[]>([]);
  const [isSingleItemMode, setIsSingleItemMode] = useState(false);
  const [singleItemId, setSingleItemId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingStock, setCheckingStock] = useState(false);
  const [stockIssues, setStockIssues] = useState<
    Record<string, CheckoutStockIssue>
  >({});
  const [placingOrder, setPlacingOrder] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(null);

  // Address state
  const [addressData, setAddressData] = useState<LocationData>({
    doorNo: "",
    street: "",
    area: "",
    city: "Chennai",
    state: "Tamil Nadu",
    postalCode: "",
    country: "India",
    fullAddress: "",
    latitude: 13.0827,
    longitude: 80.2707,
  });

  const [saveAsHome, setSaveAsHome] = useState(false);

  // Post-order modal state
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [placedOrderInfo, setPlacedOrderInfo] = useState<{
    orderId: string;
    totalAmount: number;
    itemsCount: number;
    deliveryAddress: string;
    latitude?: number;
    longitude?: number;
  } | null>(null);

  const verifyItemsStock = useCallback(async (items: CartItem[]) => {
    if (items.length === 0) {
      setStockIssues({});
      return {};
    }

    setCheckingStock(true);
    const results = await Promise.allSettled(
      items.map((it) => fetchCustomerProductById(it.id)),
    );

    const nextIssues: Record<string, CheckoutStockIssue> = {};
    results.forEach((result, idx) => {
      const item = items[idx];
      if (!item) return;

      if (result.status !== "fulfilled" || !result.value) {
        nextIssues[item.id] = {
          type: "unavailable",
          available: 0,
          message: `"${item.name}" is no longer available.`,
        };
        return;
      }

      const prod = result.value;
      if (prod.isActive === false) {
        nextIssues[item.id] = {
          type: "unavailable",
          available: 0,
          message: `"${item.name}" is no longer available.`,
        };
        return;
      }

      const liveStock =
        typeof prod.stock === "number" && Number.isFinite(prod.stock)
          ? Math.max(0, Math.floor(prod.stock))
          : 0;

      if (liveStock <= 0) {
        nextIssues[item.id] = {
          type: "sold_out",
          available: 0,
          message: `"${item.name}" is sold out.`,
        };
      } else if (item.quantity > liveStock) {
        nextIssues[item.id] = {
          type: "exceeds_stock",
          available: liveStock,
          message: `Only ${liveStock} left for "${item.name}" (cart has ${item.quantity}).`,
        };
      }
    });

    setStockIssues(nextIssues);
    setCheckingStock(false);
    return nextIssues;
  }, []);

  useEffect(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    const params = new URLSearchParams(search);
    const itemId = params.get("itemId");

    const cart = loadCart();
    let selectedItems = cart;

    if (itemId) {
      const item = cart.find((entry) => entry.id === itemId);
      if (item) {
        selectedItems = [item];
        setIsSingleItemMode(true);
        setSingleItemId(itemId);
      }
    }

    setItemsToCheckout(selectedItems);

    Promise.allSettled([
      fetchCurrentUser(),
      verifyItemsStock(selectedItems),
    ])
      .then(([userResult]) => {
        if (userResult.status === "fulfilled" && userResult.value) {
          setCurrentUser(userResult.value);
        }
      })
      .finally(() => setLoading(false));
  }, [verifyItemsStock]);

  const stockIssueList = useMemo(
    () => Object.values(stockIssues),
    [stockIssues],
  );
  const hasStockIssues = stockIssueList.length > 0;

  const totalAmount = useMemo(() => {
    return itemsToCheckout.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0,
    );
  }, [itemsToCheckout]);

  const totalItemsCount = useMemo(() => {
    return itemsToCheckout.reduce((sum, item) => sum + item.quantity, 0);
  }, [itemsToCheckout]);

  const handlePlaceOrder = async (): Promise<boolean | void> => {
    if (itemsToCheckout.length === 0) {
      toast.error("Your cart has no items to checkout.");
      return false;
    }

    if (hasStockIssues) {
      toast.error(
        stockIssueList[0]?.message ||
          "Please resolve stock issues in your cart before placing this order.",
      );
      return false;
    }

    if (
      !addressData.street?.trim() ||
      !addressData.city?.trim() ||
      !addressData.state?.trim() ||
      !addressData.postalCode?.trim()
    ) {
      toast.error(
        "Please specify your delivery address (Street, City, State, PIN).",
      );
      return false;
    }

    const userId =
      typeof window !== "undefined" ? localStorage.getItem("userId") : null;
    const token =
      typeof window !== "undefined" ? localStorage.getItem("token") : null;

    if (!userId || !token) {
      toast.error("Please log in to complete your order.");
      router.push("/login");
      return false;
    }

    setPlacingOrder(true);

    try {
      const latestIssues = await verifyItemsStock(itemsToCheckout);
      const latestIssueList = Object.values(latestIssues);
      if (latestIssueList.length > 0) {
        toast.error(
          latestIssueList[0]?.message ||
            "Stock changed before checkout. Please review your cart.",
        );
        return false;
      }

      // 1. Prepare delivery address payload snapshotted for THIS ORDER
      const fullAddressCompiled =
        addressData.fullAddress?.trim() ||
        [
          addressData.doorNo,
          addressData.street,
          addressData.area,
          addressData.city,
          addressData.state,
          addressData.postalCode,
        ]
          .filter(Boolean)
          .join(", ");

      const payload = {
        userId,
        items: itemsToCheckout.map((it) => ({
          productId: it.id,
          quantity: it.quantity,
          price: it.price,
        })),
        deliveryAddress: {
          doorNo: addressData.doorNo?.trim() || "",
          street: addressData.street?.trim() || "",
          area: addressData.area?.trim() || "",
          city: addressData.city?.trim() || "",
          state: addressData.state?.trim() || "",
          postalCode: addressData.postalCode?.trim() || "",
          country: "India",
          fullAddress: fullAddressCompiled,
          fullName: addressData.businessName || undefined,
          latitude: Number(addressData.latitude) || 13.0827,
          longitude: Number(addressData.longitude) || 80.2707,
        },
        saveAsDefaultAddress: saveAsHome,
      };

      const response = await fetch(`${getApiBaseUrl()}/api/orders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      if (response.status === 401) {
        handleUnauthorized({ redirectTo: "/login" });
        return false;
      }

      if (!response.ok) {
        const errorData = (await response.json().catch(() => ({}))) as {
          message?: string;
        };
        if (response.status === 403 && errorData?.message === "Account not approved") {
          handleAccountNotApproved();
          return false;
        }
        toast.error(errorData?.message || "Failed to create order.");
        void verifyItemsStock(itemsToCheckout);
        return false;
      }

      const createdOrder = await response.json();
      const orderData = createdOrder.data || createdOrder;

      // 2. Clear checkout items from cart
      if (isSingleItemMode && singleItemId) {
        removeFromCart(singleItemId);
      } else {
        clearCart();
      }

      const formattedRef = formatOrderCode(orderData.orderId, orderData._id);

      setPlacedOrderInfo({
        orderId: orderData.orderId || orderData._id || formattedRef,
        totalAmount: orderData.totalPrice || totalAmount,
        itemsCount: totalItemsCount,
        deliveryAddress: fullAddressCompiled,
        latitude: Number(addressData.latitude) || 13.0827,
        longitude: Number(addressData.longitude) || 80.2707,
      });

      return true;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Checkout failed. Please try again.";
      toast.error(message);
      return false;
    } finally {
      setPlacingOrder(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8">
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-10 text-center text-[#A1A1AA]">
          <p className="text-xs">Loading checkout session...</p>
        </div>
      </div>
    );
  }

  if (itemsToCheckout.length === 0 && !showSuccessModal) {
    return (
      <div className="p-8 max-w-2xl mx-auto">
        <Card className="border border-[#2A2B30] bg-[#1A1B1E] shadow-sm rounded-3xl">
          <CardContent className="p-10 text-center space-y-3">
            <ShoppingBag className="mx-auto h-12 w-12 text-[#A1A1AA]/40 mb-2" />
            <p className="text-xl font-bold text-white font-display">
              No items selected for checkout
            </p>
            <p className="text-xs text-[#A1A1AA]">
              Your cart is empty or items have already been processed.
            </p>
            <div className="pt-4 flex flex-wrap justify-center gap-3">
              <Button
                type="button"
                variant="outline"
                className="border-[#2A2B30] bg-[#111214] hover:bg-[#1A1B1E] text-xs font-semibold text-white rounded-xl cursor-pointer"
                onClick={() => router.push("/customer/cart")}
              >
                View Cart
              </Button>
              <Button
                type="button"
                className="bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-bold rounded-xl shadow-[0_0_12px_rgba(249,115,22,0.3)] cursor-pointer"
                onClick={() => router.push("/customer/products")}
              >
                Browse Marketplace
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => router.push("/customer/cart")}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#A1A1AA] hover:text-[#F97316] transition-colors mb-2 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span>Back to Cart</span>
          </button>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight break-words">
            Order Checkout
          </h1>
          <p className="mt-1 text-sm text-[#A1A1AA] break-words">
            Review your order details and specify your precise delivery
            destination.
          </p>
        </div>
      </div>

      {hasStockIssues && (
        <div className="rounded-2xl border border-red-500/35 bg-red-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-200">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-bold text-red-300">
                Stock changed — unable to place order
              </p>
              <ul className="space-y-0.5 text-red-200/85 break-words">
                {stockIssueList.map((issue, idx) => (
                  <li key={idx}>{issue.message}</li>
                ))}
              </ul>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => router.push("/customer/cart")}
            className="border-red-500/40 bg-[#111214] hover:bg-[#1A1B1E] text-xs font-semibold text-white rounded-xl shrink-0 self-start sm:self-auto cursor-pointer"
          >
            Return to Cart
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.3fr_0.9fr]">
        {/* Left Column: Delivery Address Section */}
        <div className="space-y-6 min-w-0">
          <Card className="border border-[#2A2B30] bg-[#1A1B1E] shadow-sm rounded-3xl overflow-hidden">
            <CardHeader className="border-b border-[#2A2B30] pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F97316]/10 border border-[#F97316]/30 text-[#F97316]">
                    <MapPin className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <CardTitle className="text-lg font-bold text-white font-display truncate">
                      Destination & Recipient
                    </CardTitle>
                    <p className="text-xs text-[#A1A1AA] break-words">
                      Structured delivery address & courier routing
                    </p>
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-5 sm:p-7">
              <UniversalLocationPicker
                value={addressData}
                onChange={setAddressData}
                title="Where should we deliver this order?"
                subtitle="Select or confirm the exact delivery destination for this specific order."
                defaultSuggestion={currentUser?.defaultAddress}
                defaultSuggestionLabel="Saved Home Address"
                onUseDefaultSuggestion={() => {
                  if (currentUser?.defaultAddress) {
                    setAddressData({ ...currentUser.defaultAddress });
                    toast.success("Loaded saved Home Address for this order!");
                  }
                }}
                showSaveAsHome={true}
                saveAsHomeChecked={saveAsHome}
                onSaveAsHomeChange={setSaveAsHome}
                roleContext="customer"
              />
            </CardContent>
          </Card>

          {/* Delivery Transparency Note */}
          <div className="flex items-start sm:items-center gap-3 rounded-2xl border border-[#2A2B30] bg-[#111214] p-4 text-xs text-[#A1A1AA] min-w-0">
            <Truck className="h-5 w-5 text-[#F97316] shrink-0" />
            <span className="min-w-0 break-words">
              Your full structured address is transmitted directly to your
              assigned delivery courier with automatic high-precision GPS
              mapping.
            </span>
          </div>
        </div>

        {/* Right Column: Order Summary & Place Order */}
        <div className="space-y-6 min-w-0">
          <Card className="border border-[#2A2B30] bg-[#1A1B1E] shadow-sm rounded-3xl overflow-hidden">
            <CardHeader className="border-b border-[#2A2B30] pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-lg font-bold text-white font-display">
                  Order Summary
                </CardTitle>
                <div className="flex items-center gap-2 text-xs text-[#A1A1AA] shrink-0">
                  {checkingStock && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F97316]" />
                  )}
                  <span>
                    {totalItemsCount} {totalItemsCount === 1 ? "item" : "items"}
                  </span>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 p-5 sm:p-6">
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {itemsToCheckout.map((item) => {
                  const itemIssue = stockIssues[item.id];
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center gap-3 rounded-2xl border bg-[#111214] p-3 min-w-0 ${
                        itemIssue ? "border-red-500/40" : "border-[#2A2B30]"
                      }`}
                    >
                      {item.image && (
                        <div className="relative h-14 w-14 overflow-hidden rounded-xl bg-black shrink-0">
                          <Image
                            src={item.image}
                            alt={item.name}
                            fill
                            className="object-cover"
                          />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p
                          title={item.name}
                          className="truncate text-sm font-semibold text-white"
                        >
                          {item.name}
                        </p>
                        <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">
                          Qty: {item.quantity} × ₹{item.price.toLocaleString()}
                        </p>
                        {itemIssue && (
                          <p className="text-[11px] font-mono text-red-400 mt-0.5 break-words">
                            {itemIssue.message}
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold text-white font-mono">
                          ₹{(item.price * item.quantity).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-[#2A2B30] pt-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 text-[#A1A1AA]">
                  <span>Subtotal</span>
                  <span className="text-white font-semibold">
                    ₹{totalAmount.toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[#A1A1AA]">
                  <span>Delivery Fee</span>
                  <span className="text-emerald-400 font-semibold">Free</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm font-bold text-white pt-2.5 border-t border-[#2A2B30]">
                  <span>Total Amount</span>
                  <span className="text-base font-bold text-[#F97316] font-display">
                    ₹{totalAmount.toLocaleString()}
                  </span>
                </div>
              </div>

              {/* Order Completion Animation Pill */}
              <div className="pt-4 pb-2 flex flex-col items-center justify-center">
                <OrderCompletionPill
                  onClick={handlePlaceOrder}
                  disabled={
                    placingOrder ||
                    checkingStock ||
                    itemsToCheckout.length === 0 ||
                    hasStockIssues
                  }
                  onAnimationFinished={() => {
                    setShowSuccessModal(true);
                  }}
                />
              </div>

              <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#A1A1AA] pt-1 text-center">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>Stock &amp; address checked before placement</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Order Confirmation Modal */}
      <OrderSuccessModal
        isOpen={showSuccessModal}
        onClose={() => {
          setShowSuccessModal(false);
          router.push("/customer/orders");
        }}
        orderId={placedOrderInfo?.orderId}
        totalAmount={placedOrderInfo?.totalAmount}
        itemsCount={placedOrderInfo?.itemsCount}
        deliveryAddress={placedOrderInfo?.deliveryAddress}
        latitude={placedOrderInfo?.latitude}
        longitude={placedOrderInfo?.longitude}
      />
    </div>
  );
}

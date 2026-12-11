"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Trash2,
  CreditCard,
  ShoppingBag,
  ArrowRight,
  Minus,
  Plus,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { fetchCustomerProductById } from "@/lib/api";
import {
  clearCart,
  loadCart,
  removeFromCart,
  syncCartStock,
  updateCartQuantity,
  type CartItem,
} from "@/lib/cart";

type LiveStockStatus = {
  liveStock: number;
  isUnavailable: boolean;
  isSoldOut: boolean;
};

function resolveCartItemStockState(
  item: CartItem,
  stockMap: Record<string, LiveStockStatus>,
) {
  const info = stockMap[item.id];
  const liveStock = info ? info.liveStock : item.stock;
  const isUnavailable = Boolean(info?.isUnavailable);
  const isSoldOut =
    !isUnavailable &&
    (Boolean(info?.isSoldOut) ||
      (typeof liveStock === "number" && liveStock <= 0));
  const exceedsLiveStock =
    !isUnavailable &&
    !isSoldOut &&
    typeof liveStock === "number" &&
    liveStock > 0 &&
    item.quantity > liveStock;
  const isBlocked = isUnavailable || isSoldOut || exceedsLiveStock;

  return {
    liveStock,
    isUnavailable,
    isSoldOut,
    exceedsLiveStock,
    isBlocked,
  };
}

export default function CustomerCartPage() {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [stockMap, setStockMap] = useState<Record<string, LiveStockStatus>>({});
  const [checkingStock, setCheckingStock] = useState(true);
  const router = useRouter();

  useEffect(() => {
    let isMounted = true;

    const loadAndVerifyStock = async () => {
      const initialCart = loadCart();
      if (!isMounted) return;
      setCart(initialCart);

      if (initialCart.length === 0) {
        setCheckingStock(false);
        return;
      }

      setCheckingStock(true);
      const results = await Promise.allSettled(
        initialCart.map((item) => fetchCustomerProductById(item.id)),
      );

      if (!isMounted) return;

      const nextStockMap: Record<string, LiveStockStatus> = {};
      const syncMap: Record<string, number> = {};

      results.forEach((result, idx) => {
        const cartItem = initialCart[idx];
        if (!cartItem) return;

        if (result.status === "fulfilled" && result.value) {
          const product = result.value;
          const inactive = product.isActive === false;
          const rawStock =
            typeof product.stock === "number" && Number.isFinite(product.stock)
              ? Math.max(0, Math.floor(product.stock))
              : 0;

          if (inactive) {
            nextStockMap[cartItem.id] = {
              liveStock: 0,
              isUnavailable: true,
              isSoldOut: false,
            };
            syncMap[cartItem.id] = 0;
          } else if (rawStock <= 0) {
            nextStockMap[cartItem.id] = {
              liveStock: 0,
              isUnavailable: false,
              isSoldOut: true,
            };
            syncMap[cartItem.id] = 0;
          } else {
            nextStockMap[cartItem.id] = {
              liveStock: rawStock,
              isUnavailable: false,
              isSoldOut: false,
            };
            syncMap[cartItem.id] = rawStock;
          }
        } else {
          nextStockMap[cartItem.id] = {
            liveStock: 0,
            isUnavailable: true,
            isSoldOut: false,
          };
          syncMap[cartItem.id] = 0;
        }
      });

      const { cart: syncedCart, clampedIds } = syncCartStock(syncMap);
      if (!isMounted) return;

      setStockMap(nextStockMap);
      setCart(syncedCart);
      setCheckingStock(false);

      if (clampedIds.length > 0) {
        toast("Cart quantities were adjusted to match available stock.", {
          icon: "⚠️",
        });
      }
    };

    void loadAndVerifyStock();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    setQuantities(
      cart.reduce(
        (acc, item) => {
          acc[item.id] = String(item.quantity);
          return acc;
        },
        {} as Record<string, string>,
      ),
    );
  }, [cart]);

  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.price * item.quantity, 0),
    [cart],
  );

  const hasBlockedItem = useMemo(
    () => cart.some((item) => resolveCartItemStockState(item, stockMap).isBlocked),
    [cart, stockMap],
  );

  const handleQuantityChange = (id: string, nextValue: number) => {
    const targetItem = cart.find((entry) => entry.id === id);
    if (!targetItem) return;

    const { liveStock, isUnavailable, isSoldOut } = resolveCartItemStockState(
      targetItem,
      stockMap,
    );
    if (isUnavailable || isSoldOut) {
      return;
    }

    const maxStock =
      typeof liveStock === "number" && liveStock > 0 ? liveStock : undefined;
    const rawPositive = Math.max(1, Math.floor(nextValue));
    const clamped =
      maxStock !== undefined ? Math.min(rawPositive, maxStock) : rawPositive;

    if (maxStock !== undefined && rawPositive > maxStock) {
      toast.error(`Only ${maxStock} left in stock for "${targetItem.name}".`);
    }

    const updated = updateCartQuantity(id, clamped, maxStock);
    setCart(updated);
    setQuantities((prev) => ({ ...prev, [id]: String(clamped) }));
  };

  const handleRemove = (id: string) => {
    const updated = removeFromCart(id);
    setCart(updated);
  };

  const handleClearCart = () => {
    clearCart();
    setCart([]);
  };

  const canCheckout = cart.length > 0 && !checkingStock && !hasBlockedItem;

  const handleCheckoutSingle = (itemId: string) => {
    const selectedItem = cart.find((item) => item.id === itemId);
    if (!selectedItem || checkingStock) return;
    const { isBlocked } = resolveCartItemStockState(selectedItem, stockMap);
    if (isBlocked) {
      toast.error("Please resolve stock availability for this item first.");
      return;
    }
    router.push(`/customer/cart/checkout?itemId=${encodeURIComponent(itemId)}`);
  };

  const handleCheckoutAll = () => {
    if (!canCheckout) return;
    router.push("/customer/cart/checkout");
  };

  return (
    <div className="space-y-6 max-w-6xl min-w-0">
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-[0.25em] text-[#A1A1AA] font-mono">
          Order Summary
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1 break-words">
          My Shopping Cart
        </h1>
        <p className="mt-1 text-sm text-[#A1A1AA] break-words">
          Review and manage your selected items before proceeding to secure
          checkout.
        </p>
      </div>

      {hasBlockedItem && !checkingStock && (
        <div className="rounded-2xl border border-red-500/35 bg-red-500/10 p-4 flex items-start gap-3 text-xs text-red-200">
          <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-red-300">
              Stock issue detected in your cart
            </p>
            <p className="mt-0.5 text-red-200/80 break-words">
              One or more items are sold out, unavailable, or exceed available
              stock. Please remove or adjust flagged items to continue to
              checkout.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.3fr_0.9fr]">
        {/* Cart Items List */}
        <div className="space-y-4 min-w-0">
          <Card className="border border-[#2A2B30] bg-[#1A1B1E] shadow-sm rounded-3xl overflow-hidden">
            <CardHeader className="border-b border-[#2A2B30] pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-lg font-bold text-white font-display">
                  Cart Items
                </CardTitle>
                <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
                  {checkingStock && (
                    <span className="inline-flex items-center gap-1 text-[#FDBA74] font-mono">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>Verifying stock...</span>
                    </span>
                  )}
                  <span>
                    {cart.length} {cart.length === 1 ? "Item" : "Items"}
                  </span>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4 sm:p-6">
              {cart.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-[#2A2B30] bg-[#111214] p-10 text-center space-y-3">
                  <ShoppingBag className="mx-auto h-12 w-12 text-[#A1A1AA]/40 mb-2" />
                  <p className="text-base font-bold text-white">
                    Your cart is empty
                  </p>
                  <p className="text-xs text-[#A1A1AA] max-w-xs mx-auto leading-relaxed">
                    Explore available products in the marketplace and add items
                    to start your order.
                  </p>
                  <Link
                    href="/customer/products"
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#F97316] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#EA580C] transition shadow-[0_0_14px_rgba(249,115,22,0.3)] cursor-pointer mt-2"
                  >
                    <span>Browse Marketplace</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>
              ) : (
                <div className="space-y-4">
                  {cart.map((item) => {
                    const {
                      liveStock,
                      isUnavailable,
                      isSoldOut,
                      exceedsLiveStock,
                      isBlocked,
                    } = resolveCartItemStockState(item, stockMap);
                    const isLowStock =
                      !isUnavailable &&
                      !isSoldOut &&
                      typeof liveStock === "number" &&
                      liveStock > 0 &&
                      liveStock <= 10;

                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border bg-[#111214] p-4 sm:p-4.5 transition-all ${
                          isBlocked
                            ? "border-red-500/40"
                            : "border-[#2A2B30] hover:border-[#F97316]/40"
                        }`}
                      >
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0 flex-1">
                            <span
                              title={item.category}
                              className="block truncate text-[10px] font-mono text-[#FDBA74] uppercase tracking-wider"
                            >
                              {item.category}
                            </span>
                            <p
                              title={item.name}
                              className="text-base font-bold text-white mt-0.5 font-display truncate"
                            >
                              {item.name}
                            </p>
                            <p className="mt-1 text-xs text-[#A1A1AA] font-medium">
                              ₹{item.price.toLocaleString()} each
                            </p>

                            {/* Stock status indicator */}
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              {isUnavailable ? (
                                <span className="inline-flex items-center rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-[10px] font-mono text-red-400">
                                  Unavailable
                                </span>
                              ) : isSoldOut ? (
                                <span className="inline-flex items-center rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-[10px] font-mono text-red-400">
                                  Sold out
                                </span>
                              ) : exceedsLiveStock ? (
                                <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-mono text-amber-300">
                                  Only {liveStock} left (reduce quantity)
                                </span>
                              ) : isLowStock ? (
                                <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-mono text-amber-300">
                                  Only {liveStock} left
                                </span>
                              ) : typeof liveStock === "number" ? (
                                <span className="text-[11px] font-mono text-emerald-400">
                                  {liveStock} in stock
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex flex-col gap-2.5 sm:items-end shrink-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-[#A1A1AA] font-medium">
                                Qty:
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Decrease quantity of ${item.name}`}
                                  disabled={
                                    isUnavailable ||
                                    isSoldOut ||
                                    item.quantity <= 1
                                  }
                                  onClick={() =>
                                    handleQuantityChange(
                                      item.id,
                                      item.quantity - 1,
                                    )
                                  }
                                  className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#2A2B30] bg-[#1A1B1E] text-[#A1A1AA] hover:text-white hover:border-[#F97316]/50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <Input
                                  type="number"
                                  min={1}
                                  max={
                                    typeof liveStock === "number" &&
                                    liveStock > 0
                                      ? liveStock
                                      : undefined
                                  }
                                  disabled={isUnavailable || isSoldOut}
                                  value={
                                    quantities[item.id] ?? String(item.quantity)
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setQuantities((prev) => ({
                                      ...prev,
                                      [item.id]: raw,
                                    }));
                                    const value = Number(raw);
                                    if (Number.isFinite(value) && value > 0) {
                                      handleQuantityChange(item.id, value);
                                    }
                                  }}
                                  onBlur={() => {
                                    setQuantities((prev) => ({
                                      ...prev,
                                      [item.id]: String(item.quantity),
                                    }));
                                  }}
                                  className="w-20 px-2 h-8 bg-[#1A1B1E] border border-[#2A2B30] text-white rounded-xl text-center text-xs font-mono"
                                />
                                <button
                                  type="button"
                                  aria-label={`Increase quantity of ${item.name}`}
                                  disabled={
                                    isUnavailable ||
                                    isSoldOut ||
                                    (typeof liveStock === "number" &&
                                      item.quantity >= liveStock)
                                  }
                                  onClick={() =>
                                    handleQuantityChange(
                                      item.id,
                                      item.quantity + 1,
                                    )
                                  }
                                  className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#2A2B30] bg-[#1A1B1E] text-[#A1A1AA] hover:text-white hover:border-[#F97316]/50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="text-xs text-white font-bold font-mono">
                              Total: ₹
                              {(item.price * item.quantity).toLocaleString()}
                            </p>
                          </div>
                        </div>

                        <div className="mt-4 pt-3 border-t border-[#2A2B30] flex flex-wrap items-center justify-between gap-2.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 px-3 text-xs text-[#A1A1AA] hover:text-red-400 hover:bg-red-500/10 rounded-xl gap-1.5 cursor-pointer"
                            onClick={() => handleRemove(item.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={checkingStock || isBlocked}
                            className="h-8 px-4 text-xs font-semibold bg-[#1A1B1E] hover:bg-[#2A2B30] text-white border border-[#2A2B30] rounded-xl gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            onClick={() => handleCheckoutSingle(item.id)}
                          >
                            <CreditCard className="h-3.5 w-3.5 text-[#F97316]" />
                            <span>
                              {isUnavailable
                                ? "Unavailable"
                                : isSoldOut
                                  ? "Sold Out"
                                  : "Checkout Single Item"}
                            </span>
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Order Summary Column */}
        <div className="space-y-4 min-w-0">
          <Card className="border border-[#2A2B30] bg-[#1A1B1E] shadow-sm rounded-3xl overflow-hidden">
            <CardHeader className="border-b border-[#2A2B30] pb-4">
              <CardTitle className="text-lg font-bold text-white font-display">
                Pricing Summary
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 p-6">
              <div className="space-y-2.5 text-xs text-[#A1A1AA]">
                <div className="flex items-center justify-between gap-2">
                  <span>Subtotal</span>
                  <span className="text-white font-semibold">
                    ₹{subtotal.toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Delivery fee</span>
                  <span className="text-emerald-400 font-semibold">Free</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm font-bold text-white pt-2.5 border-t border-[#2A2B30]">
                  <span>Estimated Total</span>
                  <span className="text-base font-bold text-[#F97316] font-display">
                    ₹{subtotal.toLocaleString()}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                disabled={!canCheckout}
                className="w-full h-11 bg-[#F97316] hover:bg-[#EA580C] text-white font-bold text-xs rounded-2xl shadow-[0_0_14px_rgba(249,115,22,0.3)] transition cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                onClick={handleCheckoutAll}
              >
                <span className="truncate">
                  {cart.length === 0
                    ? "Add Items to Cart"
                    : checkingStock
                      ? "Verifying Stock..."
                      : hasBlockedItem
                        ? "Resolve Stock Issues"
                        : "Continue to Checkout"}
                </span>
                <ArrowRight size={14} className="shrink-0" />
              </Button>

              {cart.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full h-9 border-[#2A2B30] bg-[#111214] hover:bg-[#1A1B1E] text-xs text-[#A1A1AA] hover:text-white rounded-xl transition cursor-pointer"
                  onClick={handleClearCart}
                >
                  Clear All Items
                </Button>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

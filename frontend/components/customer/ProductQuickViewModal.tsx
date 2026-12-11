"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import type { CustomerProduct } from "@/lib/api";
import { addToCart, loadCart } from "@/lib/cart";
import { isLowStock } from "@/lib/inventory";
import {
  ArrowRight,
  Check,
  Minus,
  Package,
  Plus,
  ShoppingCart,
  Store,
  X,
} from "lucide-react";

const DEFAULT_MIN_STOCK = 5;

export interface ProductQuickViewModalProps {
  product: CustomerProduct | null;
  isOpen: boolean;
  onClose: () => void;
  inCartQuantity?: number;
  onCartUpdated?: () => void;
  triggerRef?: RefObject<HTMLElement | null>;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => {
      if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = window.getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden";
    },
  );
}

function extractImageUrls(
  product: (CustomerProduct & { image?: string }) | null,
): string[] {
  if (!product) return [];
  const urls: string[] = [];

  if (Array.isArray(product.images)) {
    for (const raw of product.images) {
      if (typeof raw === "string" && raw.trim().length > 0) {
        urls.push(raw.trim());
      }
    }
  }

  if (
    urls.length === 0 &&
    typeof product.image === "string" &&
    product.image.trim().length > 0
  ) {
    urls.push(product.image.trim());
  }

  return urls;
}

export function ProductQuickViewModal({
  product,
  isOpen,
  onClose,
  inCartQuantity,
  onCartUpdated,
  triggerRef,
}: ProductQuickViewModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusedRef = useRef<HTMLElement | null>(null);
  const addedTimerRef = useRef<number | null>(null);

  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const [selectedQty, setSelectedQty] = useState(1);
  const [justAdded, setJustAdded] = useState(false);
  const [fallbackInCartQty, setFallbackInCartQty] = useState(0);

  const productWithLegacy = product as
    | (CustomerProduct & { image?: string })
    | null;
  const productId = product
    ? String(product.id || product._id || "").trim()
    : "";

  const imageUrls = useMemo(
    () => extractImageUrls(productWithLegacy),
    [productWithLegacy],
  );

  const isModalVisible = isOpen && Boolean(product);

  // Reset local preview/quantity state when opening or switching products
  useEffect(() => {
    if (!isModalVisible) return;
    setActiveImageIndex(0);
    setFailedImages({});
    setSelectedQty(1);
    setJustAdded(false);

    if (productId) {
      const existing = loadCart().find((item) => item.id === productId);
      setFallbackInCartQty(existing ? existing.quantity : 0);
    } else {
      setFallbackInCartQty(0);
    }
  }, [isModalVisible, productId]);

  // Clear pending timeout on unmount
  useEffect(() => {
    return () => {
      if (addedTimerRef.current !== null) {
        window.clearTimeout(addedTimerRef.current);
      }
    };
  }, []);

  // Body scroll lock, initial focus management, and focus restoration on close
  useEffect(() => {
    if (!isModalVisible) return;

    const capturedActive =
      triggerRef?.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    previousFocusedRef.current = capturedActive;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      const restoreTarget = triggerRef?.current ?? previousFocusedRef.current;
      if (restoreTarget && document.contains(restoreTarget)) {
        restoreTarget.focus();
      }
    };
  }, [isModalVisible, triggerRef]);

  // Escape key & Tab / Shift+Tab focus trap
  useEffect(() => {
    if (!isModalVisible) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === "Tab") {
        const container = dialogRef.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (
            active === first ||
            active === container ||
            !container.contains(active)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isModalVisible, onClose]);

  if (!isModalVisible || !product) {
    return null;
  }

  const productName =
    typeof product.name === "string" && product.name.trim().length > 0
      ? product.name.trim()
      : "Unnamed product";
  const category =
    typeof product.category === "string" && product.category.trim().length > 0
      ? product.category.trim()
      : "General";
  const description =
    typeof product.description === "string" ? product.description.trim() : "";
  const sellerName =
    typeof product.sellerName === "string" ? product.sellerName.trim() : "";
  const price =
    typeof product.price === "number" && Number.isFinite(product.price)
      ? product.price
      : Number(product.price) || 0;
  const stock =
    typeof product.stock === "number" && Number.isFinite(product.stock)
      ? Math.max(0, Math.floor(product.stock))
      : 0;
  const minStock =
    typeof product.minStock === "number" &&
    Number.isFinite(product.minStock) &&
    product.minStock >= 0
      ? Math.floor(product.minStock)
      : DEFAULT_MIN_STOCK;

  const effectiveInCartQty =
    typeof inCartQuantity === "number" && Number.isFinite(inCartQuantity)
      ? Math.max(0, Math.floor(inCartQuantity))
      : fallbackInCartQty;

  const isOutOfStock = stock <= 0;
  const lowStock = !isOutOfStock && isLowStock(stock, minStock);
  const remainingToAdd = Math.max(0, stock - effectiveInCartQty);
  const isMaxInCart = !isOutOfStock && remainingToAdd <= 0;
  const currentQty =
    remainingToAdd > 0
      ? Math.min(Math.max(1, selectedQty), remainingToAdd)
      : 1;

  const activeImageSrc = imageUrls[activeImageIndex] ?? "";
  const showMainPlaceholder =
    !activeImageSrc || Boolean(failedImages[activeImageIndex]);

  const handleQtyChange = (nextVal: number) => {
    if (remainingToAdd <= 0 || !Number.isFinite(nextVal)) return;
    const clamped = Math.min(Math.max(1, Math.floor(nextVal)), remainingToAdd);
    setSelectedQty(clamped);
  };

  const handleAddToCart = () => {
    if (isOutOfStock) {
      toast.error("This product is currently out of stock.");
      return;
    }

    if (remainingToAdd <= 0) {
      toast.error(
        `You already have all ${stock} available ${stock === 1 ? "unit" : "units"} in your cart.`,
      );
      return;
    }

    const qtyToAdd = Math.min(Math.max(1, currentQty), remainingToAdd);
    const updated = addToCart(
      {
        id: productId,
        name: productName,
        price,
        image: imageUrls[0] || "/placeholder.svg",
        category,
        stock,
        quantity: qtyToAdd,
      },
      stock,
    );

    const updatedItem = updated.find((item) => item.id === productId);
    setFallbackInCartQty(updatedItem ? updatedItem.quantity : effectiveInCartQty + qtyToAdd);
    setSelectedQty(1);
    setJustAdded(true);
    toast.success(
      currentQty > remainingToAdd
        ? `Added ${qtyToAdd} of "${productName}" (max stock reached: ${stock}).`
        : `Added ${qtyToAdd} × "${productName}" to cart.`,
    );

    if (addedTimerRef.current !== null) {
      window.clearTimeout(addedTimerRef.current);
    }
    addedTimerRef.current = window.setTimeout(() => {
      setJustAdded(false);
      addedTimerRef.current = null;
    }, 2000);

    onCartUpdated?.();
  };

  const detailHref = `/customer/products/${encodeURIComponent(
    product.id || product._id || productId,
  )}`;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-4 sm:p-6 shadow-2xl min-w-0 focus:outline-none"
      >
        {/* Close button */}
        <button
          ref={closeButtonRef}
          type="button"
          aria-label="Close product quick view"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-[#2A2B30] bg-[#111214]/90 text-[#A1A1AA] hover:text-white hover:border-[#F97316]/60 transition cursor-pointer"
        >
          <X size={16} />
        </button>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6 min-w-0">
          {/* Left: Image Preview + Thumbnails */}
          <div className="space-y-3 min-w-0">
            <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-[#2A2B30] bg-[#111214]">
              {showMainPlaceholder ? (
                <div className="flex h-full w-full items-center justify-center text-[#A1A1AA]/40">
                  <Package size={48} strokeWidth={1.5} aria-hidden="true" />
                </div>
              ) : (
                <img
                  src={activeImageSrc}
                  alt={productName}
                  onError={() =>
                    setFailedImages((prev) => ({
                      ...prev,
                      [activeImageIndex]: true,
                    }))
                  }
                  className="h-full w-full object-cover"
                />
              )}
            </div>

            {imageUrls.length > 1 && (
              <div
                className="flex flex-wrap items-center gap-2 min-w-0"
                role="group"
                aria-label="Product image thumbnails"
              >
                {imageUrls.map((url, idx) => {
                  const isSelected = idx === activeImageIndex;
                  const thumbFailed = Boolean(failedImages[idx]);
                  return (
                    <button
                      key={`${url}-${idx}`}
                      type="button"
                      aria-label={`View image ${idx + 1} of ${productName}`}
                      aria-pressed={isSelected}
                      onClick={() => setActiveImageIndex(idx)}
                      className={`relative h-14 w-14 overflow-hidden rounded-xl border bg-[#111214] transition cursor-pointer shrink-0 ${
                        isSelected
                          ? "border-[#F97316] ring-2 ring-[#F97316]/30"
                          : "border-[#2A2B30] hover:border-[#F97316]/50"
                      }`}
                    >
                      {thumbFailed ? (
                        <div className="flex h-full w-full items-center justify-center text-[#A1A1AA]/40">
                          <Package size={18} aria-hidden="true" />
                        </div>
                      ) : (
                        <img
                          src={url}
                          alt={`${productName} thumbnail ${idx + 1}`}
                          onError={() =>
                            setFailedImages((prev) => ({
                              ...prev,
                              [idx]: true,
                            }))
                          }
                          className="h-full w-full object-cover"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Product Info, Stock, Quantity, Actions */}
          <div className="flex flex-col justify-between gap-4 min-w-0 pr-0 sm:pr-2">
            <div className="space-y-3 min-w-0">
              {/* Category chip */}
              <div className="pr-10 min-w-0">
                <span
                  title={category}
                  className="inline-block max-w-full truncate rounded-full border border-[#2A2B30] bg-[#111214] px-2.5 py-0.5 text-[10px] font-mono text-[#A1A1AA]"
                >
                  {category}
                </span>
              </div>

              {/* Title */}
              <h2
                id={titleId}
                className="text-lg sm:text-xl font-extrabold text-white font-display tracking-tight break-words"
              >
                {productName}
              </h2>

              {/* Seller badge/text */}
              {sellerName && (
                <div className="flex items-center gap-1.5 text-xs text-[#A1A1AA] min-w-0">
                  <Store
                    size={13}
                    className="shrink-0 text-[#F97316]"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    Sold by{" "}
                    <span className="text-[#F4F4F5] font-medium">
                      {sellerName}
                    </span>
                  </span>
                </div>
              )}

              {/* Price + Stock badge */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[#2A2B30]/70 py-3 min-w-0">
                <span className="text-2xl font-extrabold text-white font-display shrink-0">
                  ₹{price.toLocaleString()}
                </span>
                <span
                  className={`text-[11px] font-mono border px-2.5 py-0.5 rounded-full shrink-0 max-w-full truncate ${
                    isOutOfStock
                      ? "text-red-400 bg-red-500/10 border-red-500/25"
                      : lowStock
                        ? "text-amber-300 bg-amber-500/10 border-amber-500/25"
                        : "text-emerald-400 bg-emerald-500/10 border-emerald-500/25"
                  }`}
                >
                  {isOutOfStock
                    ? "Out of stock"
                    : lowStock
                      ? `Only ${stock} left`
                      : "In stock"}
                </span>
              </div>

              {/* Description (only when non-empty) */}
              {description && (
                <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed whitespace-pre-line break-words">
                  {description}
                </p>
              )}
            </div>

            {/* Quantity Picker + Actions */}
            <div className="space-y-3 pt-1 min-w-0">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="text-xs text-[#A1A1AA] font-medium shrink-0">
                    Quantity
                  </span>
                  <div className="inline-flex items-center rounded-xl border border-[#2A2B30] bg-[#111214] p-0.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`Decrease quantity for ${productName}`}
                      disabled={isOutOfStock || isMaxInCart || currentQty <= 1}
                      onClick={() => handleQtyChange(currentQty - 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#1A1B1E] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Minus size={13} />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, remainingToAdd)}
                      aria-label={`Quantity for ${productName}`}
                      disabled={isOutOfStock || isMaxInCart}
                      value={isOutOfStock || isMaxInCart ? 0 : currentQty}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val) && val > 0) {
                          handleQtyChange(val);
                        }
                      }}
                      className="w-12 bg-transparent text-center text-xs font-mono font-semibold text-white focus:outline-none disabled:opacity-40"
                    />
                    <button
                      type="button"
                      aria-label={`Increase quantity for ${productName}`}
                      disabled={
                        isOutOfStock ||
                        isMaxInCart ||
                        currentQty >= remainingToAdd
                      }
                      onClick={() => handleQtyChange(currentQty + 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#1A1B1E] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Plus size={13} />
                    </button>
                  </div>
                </div>

                {effectiveInCartQty > 0 && !isOutOfStock && (
                  <p className="text-[11px] font-mono text-[#FDBA74] break-words">
                    {isMaxInCart
                      ? `All ${stock} in cart (max reached)`
                      : `${effectiveInCartQty} in cart • ${remainingToAdd} more available`}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-2 min-w-0">
                <button
                  type="button"
                  disabled={isOutOfStock || isMaxInCart}
                  onClick={handleAddToCart}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] py-2.5 px-4 text-xs font-bold text-white transition shadow-[0_0_12px_rgba(249,115,22,0.25)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {justAdded ? (
                    <Check size={14} className="shrink-0" />
                  ) : (
                    <ShoppingCart size={14} className="shrink-0" />
                  )}
                  <span className="truncate">
                    {isOutOfStock
                      ? "Out of stock"
                      : isMaxInCart
                        ? "Max in Cart"
                        : justAdded
                          ? "Added to Cart"
                          : "Add to Cart"}
                  </span>
                </button>

                <Link
                  href={detailHref}
                  onClick={onClose}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#2A2B30] bg-[#111214] hover:border-[#F97316]/60 py-2.5 px-4 text-xs font-semibold text-[#F4F4F5] hover:text-[#FDBA74] transition"
                >
                  <span>View full details</span>
                  <ArrowRight size={14} className="shrink-0" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ProductQuickViewModal;

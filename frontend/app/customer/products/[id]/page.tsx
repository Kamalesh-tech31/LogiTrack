"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronRight,
  Minus,
  Package,
  Plus,
  RotateCcw,
  ShoppingCart,
  Store,
  Zap,
} from "lucide-react";
import { fetchCustomerProductById, type CustomerProduct } from "@/lib/api";
import {
  addToCart,
  loadCart,
  updateCartQuantity,
  type CartItem,
} from "@/lib/cart";
import { isLowStock } from "@/lib/inventory";

const DEFAULT_MIN_STOCK = 5;
const MAX_RELATED_ITEMS = 6;

type ProductDetailRecord = CustomerProduct & {
  image?: string;
};

function buildCartQtyMap(cartItems: CartItem[]): Record<string, number> {
  return cartItems.reduce(
    (acc, item) => {
      acc[item.id] = item.quantity;
      return acc;
    },
    {} as Record<string, number>,
  );
}

function normalizeStock(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}

function normalizeMinStock(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return DEFAULT_MIN_STOCK;
  }
  return Math.floor(value);
}

function normalizePrice(value?: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractProductImages(product: ProductDetailRecord | null): string[] {
  if (!product) return [];
  const urls: string[] = [];
  const seen = new Set<string>();

  if (Array.isArray(product.images)) {
    for (const raw of product.images) {
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed && !seen.has(trimmed)) {
          seen.add(trimmed);
          urls.push(trimmed);
        }
      }
    }
  }

  if (typeof product.image === "string") {
    const legacy = product.image.trim();
    if (legacy && !seen.has(legacy)) {
      seen.add(legacy);
      urls.push(legacy);
    }
  }

  return urls;
}

function isNotFoundError(err: unknown): boolean {
  if (err && typeof err === "object" && "status" in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number") {
      return status === 404;
    }
  }
  if (err instanceof Error) {
    return /\b404\b|not found/i.test(err.message);
  }
  return false;
}

function getStockBadge(stock: number, minStock: number) {
  if (stock <= 0) {
    return {
      label: "Out of stock",
      className: "text-red-400 bg-red-500/10 border-red-500/25",
    };
  }
  if (isLowStock(stock, minStock)) {
    return {
      label: `Only ${stock} left`,
      className: "text-amber-300 bg-amber-500/10 border-amber-500/25",
    };
  }
  return {
    label: "In stock",
    className: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25",
  };
}

function ProductMediaImage({
  src,
  alt,
  className,
  iconSize = 48,
}: {
  src: string;
  alt: string;
  className?: string;
  iconSize?: number;
}) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#111214] text-[#A1A1AA]/40">
        <Package size={iconSize} strokeWidth={1.5} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      onError={() => setHasError(true)}
      className={className ?? "h-full w-full object-cover"}
    />
  );
}

function ProductDetailSkeleton() {
  return (
    <div
      className="max-w-7xl mx-auto space-y-8 min-w-0 animate-pulse"
      aria-label="Loading product details"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="h-4 w-24 rounded-lg bg-[#2A2B30]" />
        <div className="h-4 w-4 rounded bg-[#2A2B30]/60" />
        <div className="h-5 w-20 rounded-full bg-[#2A2B30]" />
        <div className="h-4 w-4 rounded bg-[#2A2B30]/60" />
        <div className="h-4 w-36 rounded-lg bg-[#2A2B30]" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 min-w-0">
        <div className="space-y-4 min-w-0">
          <div className="aspect-square w-full rounded-3xl border border-[#2A2B30] bg-[#1A1B1E]" />
          <div className="flex items-center gap-2.5">
            <div className="h-16 w-16 rounded-2xl border border-[#2A2B30] bg-[#1A1B1E]" />
            <div className="h-16 w-16 rounded-2xl border border-[#2A2B30] bg-[#1A1B1E]" />
            <div className="h-16 w-16 rounded-2xl border border-[#2A2B30] bg-[#1A1B1E]" />
          </div>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-7 space-y-6 min-w-0">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="h-6 w-24 rounded-full bg-[#2A2B30]" />
              <div className="h-4 w-20 rounded-lg bg-[#2A2B30]/70" />
            </div>
            <div className="h-8 w-3/4 rounded-xl bg-[#2A2B30]" />
            <div className="h-5 w-40 rounded-lg bg-[#2A2B30]/70" />
          </div>

          <div className="space-y-2 border-y border-[#2A2B30]/70 py-5">
            <div className="h-4 w-full rounded-lg bg-[#2A2B30]/80" />
            <div className="h-4 w-11/12 rounded-lg bg-[#2A2B30]/70" />
            <div className="h-4 w-2/3 rounded-lg bg-[#2A2B30]/60" />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="h-9 w-28 rounded-xl bg-[#2A2B30]" />
            <div className="h-6 w-24 rounded-full bg-[#2A2B30]" />
          </div>

          <div className="space-y-3 pt-2">
            <div className="h-10 w-36 rounded-xl bg-[#111214] border border-[#2A2B30]" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="h-11 rounded-xl bg-[#111214] border border-[#2A2B30]" />
              <div className="h-11 rounded-xl bg-[#2A2B30]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CustomerProductDetailPage() {
  const params = useParams<{ id: string }>();
  const rawParamId = params?.id;
  const productIdParam = Array.isArray(rawParamId)
    ? (rawParamId[0] ?? "")
    : (rawParamId ?? "");

  const router = useRouter();

  const [product, setProduct] = useState<ProductDetailRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>(
    {},
  );
  const [addedFeedback, setAddedFeedback] = useState(false);
  const addedTimerRef = useRef<number | null>(null);

  const syncCartQuantities = useCallback(() => {
    setCartQuantities(buildCartQtyMap(loadCart()));
  }, []);

  useEffect(() => {
    syncCartQuantities();
    window.addEventListener("focus", syncCartQuantities);
    return () => window.removeEventListener("focus", syncCartQuantities);
  }, [syncCartQuantities]);

  useEffect(() => {
    return () => {
      if (addedTimerRef.current !== null) {
        window.clearTimeout(addedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;

    setSelectedImageIndex(0);
    setQuantity(1);
    setAddedFeedback(false);

    if (!productIdParam.trim()) {
      setProduct(null);
      setNotFound(true);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setNotFound(false);
    setError(null);

    fetchCustomerProductById(productIdParam)
      .then((data) => {
        if (!active) return;
        if (!data || data.isActive === false) {
          setProduct(null);
          setNotFound(true);
          return;
        }
        setProduct(data);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setProduct(null);
        if (isNotFoundError(err)) {
          setNotFound(true);
          setError(null);
        } else {
          setNotFound(false);
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load product details",
          );
        }
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [productIdParam, reloadToken]);

  const images = useMemo(() => extractProductImages(product), [product]);
  const safeImageIndex =
    images.length > 0 ? Math.min(selectedImageIndex, images.length - 1) : 0;
  const activeImage = images[safeImageIndex] ?? "";
  const cartImage = images[0] || "/placeholder.svg";

  const canonicalId = product
    ? String(product.id || product._id || productIdParam)
    : productIdParam;

  const rawCategory =
    typeof product?.category === "string" ? product.category.trim() : "";
  const categoryLabel = rawCategory || "General";
  const categoryHref = rawCategory
    ? `/customer/products?category=${encodeURIComponent(rawCategory)}`
    : "/customer/products";

  const productName =
    typeof product?.name === "string" && product.name.trim().length > 0
      ? product.name.trim()
      : "Unnamed product";

  const sellerName =
    typeof product?.sellerName === "string" ? product.sellerName.trim() : "";
  const sku = typeof product?.sku === "string" ? product.sku.trim() : "";
  const description =
    typeof product?.description === "string" ? product.description.trim() : "";
  const price = normalizePrice(product?.price);
  const stock = normalizeStock(product?.stock);
  const minStock = normalizeMinStock(product?.minStock);
  const stockBadge = getStockBadge(stock, minStock);

  const inCartQty =
    cartQuantities[canonicalId] ??
    (product?._id ? cartQuantities[String(product._id)] : undefined) ??
    0;
  const isOutOfStock = stock <= 0;
  const remainingToAdd = Math.max(0, stock - inCartQty);
  const isMaxInCart = !isOutOfStock && remainingToAdd <= 0;
  const effectiveQty =
    remainingToAdd <= 0
      ? 0
      : Math.min(Math.max(1, Math.floor(quantity)), remainingToAdd);

  const relatedProducts = useMemo(() => {
    if (!Array.isArray(product?.related)) {
      return [];
    }
    return product.related
      .filter((rel) => rel && String(rel._id || rel.id || "").trim().length > 0)
      .slice(0, MAX_RELATED_ITEMS);
  }, [product]);

  const handleQuantityChange = (nextQty: number) => {
    if (remainingToAdd <= 0 || !Number.isFinite(nextQty)) return;
    const clamped = Math.min(Math.max(1, Math.floor(nextQty)), remainingToAdd);
    setQuantity(clamped);
  };

  const handleAddToCart = () => {
    if (!product) return;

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

    const qtyToAdd = Math.min(Math.max(1, effectiveQty), remainingToAdd);
    const updated = addToCart(
      {
        id: canonicalId,
        name: productName,
        price,
        image: cartImage,
        category: categoryLabel,
        stock,
        quantity: qtyToAdd,
      },
      stock,
    );

    setCartQuantities(buildCartQtyMap(updated));
    setQuantity(1);
    setAddedFeedback(true);
    toast.success(`Added ${qtyToAdd} × "${productName}" to cart.`);

    if (addedTimerRef.current !== null) {
      window.clearTimeout(addedTimerRef.current);
    }
    addedTimerRef.current = window.setTimeout(() => {
      setAddedFeedback(false);
      addedTimerRef.current = null;
    }, 2000);
  };

  const handleOrderNow = () => {
    if (!product) return;

    if (isOutOfStock) {
      toast.error("This product is currently out of stock.");
      return;
    }

    if (remainingToAdd <= 0) {
      const updated = updateCartQuantity(canonicalId, stock, stock);
      setCartQuantities(buildCartQtyMap(updated));
      router.push(
        `/customer/cart/checkout?itemId=${encodeURIComponent(canonicalId)}`,
      );
      return;
    }

    const qtyToAdd = Math.min(Math.max(1, effectiveQty), remainingToAdd);
    const updated = addToCart(
      {
        id: canonicalId,
        name: productName,
        price,
        image: cartImage,
        category: categoryLabel,
        stock,
        quantity: qtyToAdd,
      },
      stock,
    );

    setCartQuantities(buildCartQtyMap(updated));
    router.push(
      `/customer/cart/checkout?itemId=${encodeURIComponent(canonicalId)}`,
    );
  };

  if (loading) {
    return <ProductDetailSkeleton />;
  }

  if (notFound) {
    return (
      <div className="max-w-7xl mx-auto min-w-0">
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-8 sm:p-12 text-center space-y-4 min-w-0">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#2A2B30] bg-[#111214] text-[#A1A1AA]">
            <Package size={26} />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto min-w-0">
            <h1 className="text-xl sm:text-2xl font-extrabold text-white font-display break-words">
              Product Not Found
            </h1>
            <p className="text-xs sm:text-sm text-[#A1A1AA] break-words">
              This product may have been removed, deactivated, or the link is no longer valid.
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/customer/products"
              className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] px-4 py-2.5 text-xs font-bold text-white transition"
            >
              <ArrowLeft size={14} />
              <span>Back to Marketplace</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="max-w-7xl mx-auto min-w-0">
        <div
          role="alert"
          className="rounded-3xl border border-red-500/30 bg-red-500/10 p-6 sm:p-10 text-center space-y-4 min-w-0"
        >
          <AlertCircle size={30} className="mx-auto text-red-400" />
          <div className="space-y-1 max-w-md mx-auto min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-white">
              Unable to load product
            </h1>
            <p className="text-xs sm:text-sm text-red-300 break-words">
              {error || "Something went wrong while fetching product details."}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setReloadToken((t) => t + 1)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] px-4 py-2.5 text-xs font-bold text-white transition cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Retry</span>
            </button>
            <Link
              href="/customer/products"
              className="inline-flex items-center gap-2 rounded-xl border border-[#2A2B30] bg-[#111214] px-4 py-2.5 text-xs font-medium text-[#F4F4F5] hover:border-[#F97316]/50 transition"
            >
              <ArrowLeft size={13} />
              <span>Back to Marketplace</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-8 min-w-0">
      {/* Breadcrumb Navigation */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA] min-w-0"
      >
        <Link
          href="/customer/products"
          className="hover:text-[#F97316] transition font-medium shrink-0"
        >
          Marketplace
        </Link>
        <ChevronRight size={13} className="shrink-0 text-[#A1A1AA]/60" aria-hidden="true" />
        <Link
          href={categoryHref}
          className="inline-flex items-center rounded-full border border-[#2A2B30] bg-[#1A1B1E] px-2.5 py-0.5 text-[11px] font-mono text-[#F4F4F5] hover:border-[#F97316]/50 hover:text-[#FDBA74] transition max-w-[160px] truncate"
        >
          {categoryLabel}
        </Link>
        <ChevronRight size={13} className="shrink-0 text-[#A1A1AA]/60" aria-hidden="true" />
        <span
          title={productName}
          className="text-white font-medium truncate max-w-[180px] sm:max-w-xs"
        >
          {productName}
        </span>
      </nav>

      {/* Main 2-Column Product Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8 items-start min-w-0">
        {/* Image Gallery */}
        <div className="space-y-3 min-w-0">
          <div className="relative aspect-square w-full overflow-hidden rounded-3xl border border-[#2A2B30] bg-[#111214]">
            <ProductMediaImage
              src={activeImage}
              alt={productName}
              iconSize={56}
              className="h-full w-full object-cover"
            />
          </div>

          {images.length > 1 && (
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1 max-w-full">
              {images.map((imgUrl, idx) => {
                const isSelected = idx === safeImageIndex;
                return (
                  <button
                    key={`${imgUrl}-${idx}`}
                    type="button"
                    aria-label={`View image ${idx + 1} of ${productName}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedImageIndex(idx)}
                    className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border bg-[#111214] transition cursor-pointer ${
                      isSelected
                        ? "border-[#F97316] ring-2 ring-[#F97316]/30"
                        : "border-[#2A2B30] hover:border-[#F97316]/50"
                    }`}
                  >
                    <ProductMediaImage
                      src={imgUrl}
                      alt={`${productName} thumbnail ${idx + 1}`}
                      iconSize={20}
                      className="h-full w-full object-cover"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Product Details & Purchase Actions */}
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-5 sm:p-7 space-y-6 min-w-0">
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Link
                href={categoryHref}
                className="inline-flex items-center rounded-full border border-[#2A2B30] bg-[#111214] px-3 py-1 text-[11px] font-mono text-[#A1A1AA] hover:border-[#F97316]/50 hover:text-white transition max-w-full truncate"
              >
                {categoryLabel}
              </Link>
              {sku && (
                <span className="text-[11px] font-mono text-[#A1A1AA]/80 break-all">
                  SKU: {sku}
                </span>
              )}
            </div>

            <h1 className="text-xl sm:text-3xl font-extrabold text-white font-display tracking-tight break-words">
              {productName}
            </h1>

            {sellerName && (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#2A2B30] bg-[#111214] px-3 py-1.5 text-xs text-[#A1A1AA] max-w-full min-w-0">
                <Store
                  size={13}
                  className="shrink-0 text-[#F97316]"
                  aria-hidden="true"
                />
                <span className="truncate">
                  Sold by{" "}
                  <span className="text-[#F4F4F5] font-semibold">
                    {sellerName}
                  </span>
                </span>
              </div>
            )}
          </div>

          {/* Description */}
          <div className="border-y border-[#2A2B30]/70 py-5 min-w-0">
            {description ? (
              <p className="text-xs sm:text-sm text-[#D4D4D8] leading-relaxed whitespace-pre-line break-words">
                {description}
              </p>
            ) : (
              <p className="text-xs sm:text-sm text-[#A1A1AA]/70 italic">
                No description provided.
              </p>
            )}
          </div>

          {/* Price & Stock Status */}
          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <span className="text-2xl sm:text-3xl font-extrabold text-white font-display">
              ₹{price.toLocaleString()}
            </span>
            <span
              className={`text-xs font-mono border px-3 py-1 rounded-full shrink-0 ${stockBadge.className}`}
            >
              {stockBadge.label}
            </span>
          </div>

          {/* Quantity Picker + Cart Stock Status */}
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <span className="text-xs font-medium text-[#A1A1AA]">
                Quantity
              </span>
              <div className="inline-flex items-center rounded-xl border border-[#2A2B30] bg-[#111214] p-0.5 shrink-0">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  disabled={isOutOfStock || isMaxInCart || effectiveQty <= 1}
                  onClick={() => handleQuantityChange(effectiveQty - 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#1A1B1E] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Minus size={14} />
                </button>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, remainingToAdd)}
                  aria-label="Quantity"
                  disabled={isOutOfStock || isMaxInCart}
                  value={isOutOfStock || isMaxInCart ? 0 : effectiveQty}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && val > 0) {
                      handleQuantityChange(val);
                    }
                  }}
                  className="w-12 bg-transparent text-center text-xs font-mono font-semibold text-white focus:outline-none disabled:opacity-40"
                />
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={
                    isOutOfStock ||
                    isMaxInCart ||
                    effectiveQty >= remainingToAdd
                  }
                  onClick={() => handleQuantityChange(effectiveQty + 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#1A1B1E] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>

            {inCartQty > 0 && !isOutOfStock && (
              <p className="text-xs font-mono text-[#FDBA74] break-words">
                {isMaxInCart
                  ? `All ${stock} in cart`
                  : `${inCartQty} in cart • ${remainingToAdd} more available`}
              </p>
            )}
          </div>

          {/* Action Buttons */}
          <div className="space-y-3 pt-1 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
              <button
                type="button"
                disabled={isOutOfStock || isMaxInCart}
                onClick={handleAddToCart}
                className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#111214] border border-[#2A2B30] hover:border-[#F97316]/60 text-xs font-semibold text-[#F4F4F5] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-0"
              >
                {addedFeedback ? (
                  <Check size={15} className="text-emerald-400 shrink-0" />
                ) : (
                  <ShoppingCart size={15} className="shrink-0" />
                )}
                <span className="truncate">
                  {isOutOfStock
                    ? "Out of stock"
                    : isMaxInCart
                      ? "Max in Cart"
                      : addedFeedback
                        ? "Added"
                        : "Add to Cart"}
                </span>
              </button>

              <button
                type="button"
                disabled={isOutOfStock}
                onClick={handleOrderNow}
                className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_12px_rgba(249,115,22,0.25)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-0"
              >
                <Zap size={15} className="shrink-0" />
                <span className="truncate">
                  {isOutOfStock ? "Out of stock" : "Order Now"}
                </span>
              </button>
            </div>

            {inCartQty > 0 && (
              <Link
                href="/customer/cart"
                className="flex items-center justify-center gap-2 w-full rounded-xl border border-[#F97316]/40 bg-[#F97316]/10 hover:bg-[#F97316]/15 px-4 py-2 text-xs font-semibold text-[#FDBA74] transition"
              >
                <ShoppingCart size={14} />
                <span>Go to Cart ({inCartQty})</span>
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Related Products Section */}
      {relatedProducts.length > 0 && (
        <section className="space-y-4 min-w-0 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <h2 className="text-lg font-bold text-white font-display">
              Related Products
            </h2>
            <Link
              href={categoryHref}
              className="text-xs font-semibold text-[#F97316] hover:text-[#EA580C] transition shrink-0"
            >
              View more in {categoryLabel}
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {relatedProducts.map((rel, idx) => {
              const relRecord = rel as ProductDetailRecord;
              const relId = String(relRecord._id || relRecord.id || "").trim();
              if (!relId) return null;

              const relImages = extractProductImages(relRecord);
              const relImage = relImages[0] || "";
              const relName =
                typeof relRecord.name === "string" && relRecord.name.trim()
                  ? relRecord.name.trim()
                  : "Unnamed product";
              const relCategory =
                typeof relRecord.category === "string" &&
                relRecord.category.trim()
                  ? relRecord.category.trim()
                  : "General";
              const relSeller =
                typeof relRecord.sellerName === "string"
                  ? relRecord.sellerName.trim()
                  : "";
              const relPrice = normalizePrice(relRecord.price);
              const relStock = normalizeStock(relRecord.stock);
              const relMinStock = normalizeMinStock(relRecord.minStock);
              const relBadge = getStockBadge(relStock, relMinStock);

              return (
                <Link
                  key={`${relId}-${idx}`}
                  href={`/customer/products/${encodeURIComponent(relId)}`}
                  className="group rounded-3xl overflow-hidden border border-[#2A2B30] bg-[#1A1B1E] shadow-sm hover:border-[#F97316]/60 transition-all duration-300 flex flex-col justify-between min-w-0"
                >
                  <div className="min-w-0">
                    <div className="relative aspect-square overflow-hidden bg-[#111214]">
                      <ProductMediaImage
                        src={relImage}
                        alt={relName}
                        iconSize={36}
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="absolute top-3 left-3 right-3 pointer-events-none">
                        <span
                          title={relCategory}
                          className="inline-block max-w-full truncate rounded-full bg-[#111214]/85 backdrop-blur-md border border-[#2A2B30] px-2.5 py-0.5 text-[10px] font-mono text-[#A1A1AA]"
                        >
                          {relCategory}
                        </span>
                      </div>
                    </div>

                    <div className="p-4 space-y-1.5 min-w-0">
                      <h3
                        title={relName}
                        className="font-bold text-white text-sm font-display line-clamp-2 break-words"
                      >
                        {relName}
                      </h3>

                      {relSeller && (
                        <div className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA] min-w-0">
                          <Store
                            size={12}
                            className="shrink-0 text-[#F97316]"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            Sold by{" "}
                            <span className="text-[#F4F4F5] font-medium">
                              {relSeller}
                            </span>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="p-4 pt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#2A2B30]/50 min-w-0">
                    <span className="text-base font-extrabold text-white font-display">
                      ₹{relPrice.toLocaleString()}
                    </span>
                    <span
                      className={`text-[10px] font-mono border px-2 py-0.5 rounded-full shrink-0 ${relBadge.className}`}
                    >
                      {relBadge.label}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

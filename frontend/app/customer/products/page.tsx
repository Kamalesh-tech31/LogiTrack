"use client";

import Image from "next/image";
import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Product } from "@/lib/mock-data";
import { fetchProducts, type CustomerProduct } from "@/lib/api";
import {
  addToCart,
  loadCart,
  updateCartQuantity,
  type CartItem,
} from "@/lib/cart";
import {
  Search,
  ShoppingCart,
  Zap,
  Package,
  Check,
  AlertCircle,
  Minus,
  Plus,
} from "lucide-react";

type NormalizedProduct = Product & { stock: number };

function buildCartQtyMap(cartItems: CartItem[]): Record<string, number> {
  return cartItems.reduce(
    (acc, item) => {
      acc[item.id] = item.quantity;
      return acc;
    },
    {} as Record<string, number>,
  );
}

function normalizeProduct(
  product: CustomerProduct & { image?: string },
  index: number,
): NormalizedProduct {
  return {
    id: String(product.id || product._id || `product-${index}`),
    name: product.name || "Unnamed product",
    price:
      typeof product.price === "number"
        ? product.price
        : Number(product.price) || 0,
    image:
      product.image ||
      (Array.isArray(product.images) && product.images[0]) ||
      "/placeholder.svg",
    category: product.category || "General",
    stock:
      typeof product.stock === "number" && Number.isFinite(product.stock)
        ? Math.max(0, Math.floor(product.stock))
        : 0,
  };
}

export default function ProductsPage() {
  const [products, setProducts] = useState<NormalizedProduct[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addedProductId, setAddedProductId] = useState<string | null>(null);
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>(
    {},
  );
  const [selectedQuantities, setSelectedQuantities] = useState<
    Record<string, number>
  >({});
  const router = useRouter();

  const syncCartQuantities = useCallback(() => {
    setCartQuantities(buildCartQtyMap(loadCart()));
  }, []);

  const getSelectedQuantity = (productId: string, maxLimit: number) => {
    const raw = selectedQuantities[productId] ?? 1;
    if (maxLimit <= 0) return 1;
    return Math.min(Math.max(1, raw), maxLimit);
  };

  const handleSelectedQuantityChange = (
    productId: string,
    nextQty: number,
    maxLimit: number,
  ) => {
    if (maxLimit <= 0) return;
    const clamped = Math.min(Math.max(1, Math.floor(nextQty)), maxLimit);
    setSelectedQuantities((prev) => ({
      ...prev,
      [productId]: clamped,
    }));
  };

  const handleOrderNow = (product: NormalizedProduct) => {
    const stock = product.stock;
    if (stock <= 0) {
      toast.error("This product is currently sold out.");
      return;
    }

    const inCartQty = cartQuantities[product.id] ?? 0;
    const remainingToAdd = Math.max(0, stock - inCartQty);

    if (remainingToAdd <= 0) {
      const updated = updateCartQuantity(product.id, stock, stock);
      setCartQuantities(buildCartQtyMap(updated));
      router.push(
        `/customer/cart/checkout?itemId=${encodeURIComponent(product.id)}`,
      );
      return;
    }

    const qtyToAdd = getSelectedQuantity(product.id, remainingToAdd);
    const updated = addToCart(
      {
        id: product.id,
        name: product.name,
        price: product.price,
        image: product.image,
        category: product.category,
        stock,
        quantity: qtyToAdd,
      },
      stock,
    );
    setCartQuantities(buildCartQtyMap(updated));
    router.push(
      `/customer/cart/checkout?itemId=${encodeURIComponent(product.id)}`,
    );
  };

  const handleAddToCart = (product: NormalizedProduct) => {
    const stock = product.stock;
    if (stock <= 0) {
      toast.error("This product is currently sold out.");
      return;
    }

    const inCartQty = cartQuantities[product.id] ?? 0;
    const remainingToAdd = Math.max(0, stock - inCartQty);

    if (remainingToAdd <= 0) {
      toast.error(
        `You already have all ${stock} available ${stock === 1 ? "unit" : "units"} in your cart.`,
      );
      return;
    }

    const requestedQty = selectedQuantities[product.id] ?? 1;
    const qtyToAdd = Math.min(Math.max(1, requestedQty), remainingToAdd);

    const updated = addToCart(
      {
        id: product.id,
        name: product.name,
        price: product.price,
        image: product.image,
        category: product.category,
        stock,
        quantity: qtyToAdd,
      },
      stock,
    );

    setCartQuantities(buildCartQtyMap(updated));
    setSelectedQuantities((prev) => ({ ...prev, [product.id]: 1 }));
    setAddedProductId(product.id);
    toast.success(
      requestedQty > remainingToAdd
        ? `Added ${qtyToAdd} of "${product.name}" (max stock reached: ${stock}).`
        : `Added ${qtyToAdd} × "${product.name}" to cart.`,
    );
    setTimeout(() => setAddedProductId(null), 2000);
  };

  useEffect(() => {
    syncCartQuantities();
    window.addEventListener("focus", syncCartQuantities);
    return () => window.removeEventListener("focus", syncCartQuantities);
  }, [syncCartQuantities]);

  useEffect(() => {
    const loadProducts = async () => {
      setLoading(true);
      setError(null);

      try {
        const productsData = await fetchProducts();
        const normalizedProducts = Array.isArray(productsData)
          ? productsData.map(normalizeProduct)
          : [];
        setProducts(normalizedProducts);
      } catch (fetchError) {
        setError(
          fetchError instanceof Error
            ? fetchError.message
            : "Unable to load products",
        );
      } finally {
        setLoading(false);
      }
    };

    void loadProducts();
  }, []);

  const filteredProducts = products.filter(
    (product) =>
      product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      product.category.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div className="space-y-8 max-w-7xl mx-auto min-w-0">
      {/* Customer-Friendly Header */}
      <div className="min-w-0">
        <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.25em] text-[#A1A1AA]">
          Product Catalog
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1 break-words">
          Products Marketplace
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl leading-relaxed break-words">
          Browse verified products available for immediate ordering and on-demand delivery.
        </p>
      </div>

      {/* Search Bar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between min-w-0">
        <div className="relative max-w-md w-full flex-1 min-w-0">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]" />
          <input
            type="text"
            placeholder="Search products by title or category..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-[#1A1B1E] border border-[#2A2B30] rounded-2xl text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition"
          />
        </div>

        <p className="text-xs text-[#A1A1AA] font-mono shrink-0">
          Showing <span className="text-white font-bold">{filteredProducts.length}</span> items
        </p>
      </div>

      {/* Products Grid */}
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {loading ? (
          <div className="col-span-full flex items-center justify-center py-16 text-[#A1A1AA] text-xs">
            Loading products marketplace...
          </div>
        ) : error ? (
          <div className="col-span-full flex flex-col items-center justify-center py-16 text-center space-y-2">
            <AlertCircle size={24} className="text-red-400" />
            <p className="text-sm font-bold text-white">Unable to load products</p>
            <p className="text-xs text-[#A1A1AA] break-words max-w-md">{error}</p>
          </div>
        ) : filteredProducts.length > 0 ? (
          filteredProducts.map((product) => {
            const isAdded = addedProductId === product.id;
            const stock = product.stock;
            const isOutOfStock = stock <= 0;
            const isLowStock = stock > 0 && stock <= 10;
            const inCartQty = cartQuantities[product.id] ?? 0;
            const remainingToAdd = Math.max(0, stock - inCartQty);
            const isMaxInCart = !isOutOfStock && remainingToAdd <= 0;
            const currentQty = getSelectedQuantity(product.id, remainingToAdd);

            return (
              <div
                key={product.id}
                className="group rounded-3xl overflow-hidden border border-[#2A2B30] bg-[#1A1B1E] shadow-sm hover:border-[#F97316]/50 transition-all duration-300 flex flex-col justify-between min-w-0"
              >
                <div className="min-w-0">
                  <div className="relative aspect-square overflow-hidden bg-[#111214]">
                    <Image
                      src={product.image}
                      alt={product.name}
                      fill
                      className="object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute top-3 left-3 right-3 pointer-events-none">
                      <span
                        title={product.category}
                        className="inline-block max-w-[calc(100%-1.5rem)] truncate rounded-full bg-[#111214]/80 backdrop-blur-md border border-[#2A2B30] px-2.5 py-0.5 text-[10px] font-mono text-[#A1A1AA]"
                      >
                        {product.category}
                      </span>
                    </div>
                  </div>

                  <div className="p-4 min-w-0">
                    <h3
                      title={product.name}
                      className="font-bold text-white text-sm font-display truncate"
                    >
                      {product.name}
                    </h3>
                    <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">
                      Verified inventory item
                    </p>
                  </div>
                </div>

                <div className="p-4 pt-0 space-y-3 min-w-0">
                  <div className="flex items-center justify-between gap-2 flex-wrap border-t border-[#2A2B30]/50 pt-3 min-w-0">
                    <span className="text-lg font-extrabold text-white font-display shrink-0">
                      ₹{product.price.toLocaleString()}
                    </span>
                    <span
                      className={`text-[10px] font-mono border px-2 py-0.5 rounded-full shrink-0 max-w-full truncate ${
                        isOutOfStock
                          ? "text-red-400 bg-red-500/10 border-red-500/25"
                          : isLowStock
                            ? "text-amber-300 bg-amber-500/10 border-amber-500/25"
                            : "text-emerald-400 bg-emerald-500/10 border-emerald-500/25"
                      }`}
                    >
                      {isOutOfStock
                        ? "Sold Out"
                        : isLowStock
                          ? `Only ${stock} left`
                          : `${stock} in stock`}
                    </span>
                  </div>

                  {/* Quantity Selector & Cart Stock Hint */}
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="text-[11px] text-[#A1A1AA] font-medium shrink-0">
                        Qty
                      </span>
                      <div className="inline-flex items-center rounded-xl border border-[#2A2B30] bg-[#111214] p-0.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Decrease quantity for ${product.name}`}
                          disabled={isOutOfStock || isMaxInCart || currentQty <= 1}
                          onClick={() =>
                            handleSelectedQuantityChange(
                              product.id,
                              currentQty - 1,
                              remainingToAdd,
                            )
                          }
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#1A1B1E] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Minus size={12} />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={Math.max(1, remainingToAdd)}
                          aria-label={`Quantity for ${product.name}`}
                          disabled={isOutOfStock || isMaxInCart}
                          value={isOutOfStock || isMaxInCart ? 0 : currentQty}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val) && val > 0) {
                              handleSelectedQuantityChange(
                                product.id,
                                val,
                                remainingToAdd,
                              );
                            }
                          }}
                          className="w-11 bg-transparent text-center text-xs font-mono font-semibold text-white focus:outline-none disabled:opacity-40"
                        />
                        <button
                          type="button"
                          aria-label={`Increase quantity for ${product.name}`}
                          disabled={
                            isOutOfStock ||
                            isMaxInCart ||
                            currentQty >= remainingToAdd
                          }
                          onClick={() =>
                            handleSelectedQuantityChange(
                              product.id,
                              currentQty + 1,
                              remainingToAdd,
                            )
                          }
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#1A1B1E] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>

                    {inCartQty > 0 && !isOutOfStock && (
                      <p className="text-[11px] font-mono text-[#FDBA74] break-words">
                        {isMaxInCart
                          ? `All ${stock} in cart (max reached)`
                          : `${inCartQty} in cart • ${remainingToAdd} more available`}
                      </p>
                    )}
                  </div>

                  {/* Dual Actions: Add to Cart (Secondary) + Order Now (Brand Orange Primary) */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isOutOfStock || isMaxInCart}
                      title={
                        isOutOfStock
                          ? "Sold out"
                          : isMaxInCart
                            ? "All available stock is already in your cart"
                            : "Add selected quantity to cart"
                      }
                      onClick={() => handleAddToCart(product)}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-[#111214] border border-[#2A2B30] hover:border-[#F97316]/50 text-xs font-medium text-[#F4F4F5] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-0"
                    >
                      {isAdded ? (
                        <Check size={13} className="text-emerald-400 shrink-0" />
                      ) : (
                        <ShoppingCart size={13} className="shrink-0" />
                      )}
                      <span className="truncate">
                        {isOutOfStock
                          ? "Sold Out"
                          : isMaxInCart
                            ? "Max in Cart"
                            : isAdded
                              ? "Added"
                              : "Add to Cart"}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isOutOfStock}
                      onClick={() => handleOrderNow(product)}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_10px_rgba(249,115,22,0.25)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-0"
                    >
                      <Zap size={13} className="shrink-0" />
                      <span className="truncate">
                        {isOutOfStock ? "Sold Out" : "Order Now"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          <div className="col-span-full rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-12 text-center text-[#A1A1AA] space-y-2">
            <Package size={28} className="mx-auto text-[#A1A1AA]/40" />
            <p className="text-sm font-bold text-white">No products found</p>
            <p className="text-xs text-[#A1A1AA]">Try adjusting your search criteria.</p>
          </div>
        )}
      </div>
    </div>
  );
}

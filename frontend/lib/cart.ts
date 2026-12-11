export interface CartItem {
  id: string;
  name: string;
  price: number;
  image: string;
  category: string;
  quantity: number;
  stock?: number;
}

export interface ClampedCartItemResult {
  item: CartItem;
  clamped: boolean;
  previousQuantity: number;
}

const CART_STORAGE_KEY = "customerCart";

function getCartStorageKey() {
  if (typeof window === "undefined") {
    return CART_STORAGE_KEY;
  }

  const userId = window.localStorage.getItem("userId");
  return userId ? `${CART_STORAGE_KEY}:${userId}` : CART_STORAGE_KEY;
}

export function loadCart(): CartItem[] {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    const stored = window.localStorage.getItem(getCartStorageKey());
    if (!stored) {
      return [];
    }

    const parsed = JSON.parse(stored) as CartItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCart(cart: CartItem[]) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(getCartStorageKey(), JSON.stringify(cart));
}

export function clearCart() {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.removeItem(getCartStorageKey());
  window.localStorage.removeItem(CART_STORAGE_KEY);
}

function normalizeFiniteStock(stock?: number): number | undefined {
  if (typeof stock !== "number" || !Number.isFinite(stock)) {
    return undefined;
  }
  return Math.max(0, Math.floor(stock));
}

export function clampCartItemStock(
  item: CartItem,
  liveStock?: number,
): ClampedCartItemResult {
  const resolvedStock =
    normalizeFiniteStock(liveStock) ?? normalizeFiniteStock(item.stock);

  if (resolvedStock === undefined) {
    return { item, clamped: false, previousQuantity: item.quantity };
  }

  if (resolvedStock <= 0) {
    return {
      item: { ...item, stock: 0 },
      clamped: false,
      previousQuantity: item.quantity,
    };
  }

  const clampedQty = Math.min(Math.max(1, Math.floor(item.quantity)), resolvedStock);
  return {
    item: { ...item, stock: resolvedStock, quantity: clampedQty },
    clamped: clampedQty !== item.quantity,
    previousQuantity: item.quantity,
  };
}

export function getCartItemQuantity(id: string): number {
  const existing = loadCart().find((item) => item.id === id);
  return existing ? existing.quantity : 0;
}

export function syncCartStock(stockById: Record<string, number>): {
  cart: CartItem[];
  clampedIds: string[];
} {
  const cart = loadCart();
  const clampedIds: string[] = [];

  const updated = cart.map((item) => {
    if (!(item.id in stockById)) {
      return item;
    }
    const result = clampCartItemStock(item, stockById[item.id]);
    if (result.clamped) {
      clampedIds.push(item.id);
    }
    return result.item;
  });

  saveCart(updated);
  return { cart: updated, clampedIds };
}

export function addToCart(
  product: Omit<CartItem, "quantity"> & { quantity?: number },
  maxStock?: number,
): CartItem[] {
  const existingCart = loadCart();
  const existingItem = existingCart.find((item) => item.id === product.id);
  const stockLimit = normalizeFiniteStock(maxStock ?? product.stock);
  const requestedAdd =
    typeof product.quantity === "number" && Number.isFinite(product.quantity)
      ? Math.max(1, Math.floor(product.quantity))
      : 1;

  if (stockLimit !== undefined && stockLimit <= 0) {
    if (!existingItem) {
      return existingCart;
    }
    const updatedCart = existingCart.map((item) =>
      item.id === product.id ? { ...item, stock: 0 } : item,
    );
    saveCart(updatedCart);
    return updatedCart;
  }

  let updatedCart: CartItem[];
  if (existingItem) {
    updatedCart = existingCart.map((item) => {
      if (item.id !== product.id) return item;
      const desiredQty = existingItem.quantity + requestedAdd;
      const nextQty =
        stockLimit !== undefined ? Math.min(desiredQty, stockLimit) : desiredQty;
      return {
        ...item,
        name: product.name,
        price: product.price,
        image: product.image,
        category: product.category,
        ...(stockLimit !== undefined ? { stock: stockLimit } : {}),
        quantity: nextQty,
      };
    });
  } else {
    const nextQty =
      stockLimit !== undefined
        ? Math.min(requestedAdd, stockLimit)
        : requestedAdd;
    const { quantity: _ignoredQuantity, ...productWithoutQty } = product;
    updatedCart = [
      ...existingCart,
      {
        ...productWithoutQty,
        ...(stockLimit !== undefined ? { stock: stockLimit } : {}),
        quantity: nextQty,
      },
    ];
  }

  saveCart(updatedCart);
  return updatedCart;
}

export function updateCartQuantity(
  id: string,
  quantity: number,
  maxStock?: number,
): CartItem[] {
  const cart = loadCart();
  const safeMax = normalizeFiniteStock(maxStock);
  const safeQty = Number.isFinite(quantity) ? Math.floor(quantity) : 0;

  const updated = cart
    .map((item) => {
      if (item.id !== id) return item;
      const effectiveMax = safeMax ?? normalizeFiniteStock(item.stock);
      const nextQty =
        effectiveMax !== undefined ? Math.min(safeQty, effectiveMax) : safeQty;
      return {
        ...item,
        ...(safeMax !== undefined ? { stock: safeMax } : {}),
        quantity: nextQty,
      };
    })
    .filter((item) => item.quantity > 0);

  saveCart(updated);
  return updated;
}

export function removeFromCart(id: string): CartItem[] {
  const cart = loadCart();
  const updated = cart.filter((item) => item.id !== id);
  saveCart(updated);
  return updated;
}

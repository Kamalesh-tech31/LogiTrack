"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { ProductQuickViewModal } from "@/components/customer/ProductQuickViewModal";
import {
  fetchCustomerProductCategories,
  fetchCustomerProducts,
  type CustomerProduct,
  type CustomerProductSort,
  type ProductCategoryCount,
} from "@/lib/api";
import {
  addToCart,
  loadCart,
  updateCartQuantity,
  type CartItem,
} from "@/lib/cart";
import { isLowStock } from "@/lib/inventory";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  X,
  Zap,
} from "lucide-react";

const PRODUCTS_PER_PAGE = 12;
const DEFAULT_MIN_STOCK = 5;
const SEARCH_DEBOUNCE_MS = 300;
const PRICE_DEBOUNCE_MS = 350;
const SKELETON_CARD_COUNT = 8;

const VALID_SORTS: readonly CustomerProductSort[] = [
  "newest",
  "price_asc",
  "price_desc",
  "name",
];

const SORT_OPTIONS: Array<{ value: CustomerProductSort; label: string }> = [
  { value: "newest", label: "Newest Arrivals" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
  { value: "name", label: "Name: A to Z" },
];

type NormalizedProduct = {
  id: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  cartImage: string;
  category: string;
  stock: number;
  minStock: number;
  sellerName: string;
  raw: CustomerProduct;
};

interface MarketplaceUrlState {
  q: string;
  category: string;
  rawMinPrice: string;
  rawMaxPrice: string;
  apiMinPrice: number | undefined;
  apiMaxPrice: number | undefined;
  inStock: boolean;
  sort: CustomerProductSort;
  page: number;
}

interface CategoriesState {
  categories: ProductCategoryCount[];
  totalProducts: number;
}

interface PaginationMeta {
  total: number;
  page: number;
  pages: number;
  limit: number;
}

type ParsedPriceToken =
  | { kind: "empty" }
  | { kind: "valid"; value: number; canonical: string }
  | { kind: "negative" }
  | { kind: "invalid" };

interface PriceRangeValidation {
  isValid: boolean;
  minInvalid: boolean;
  maxInvalid: boolean;
  rangeInvalid: boolean;
  error: string | null;
  minPrice: number | undefined;
  maxPrice: number | undefined;
  minPriceStr: string;
  maxPriceStr: string;
}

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
  const imageFromArray = Array.isArray(product.images)
    ? product.images.find(
        (img) => typeof img === "string" && img.trim().length > 0,
      )?.trim()
    : undefined;
  const legacyImage =
    typeof product.image === "string" && product.image.trim().length > 0
      ? product.image.trim()
      : undefined;
  const imageUrl = imageFromArray || legacyImage || "";

  const category =
    typeof product.category === "string" && product.category.trim().length > 0
      ? product.category.trim()
      : "General";

  const description =
    typeof product.description === "string" ? product.description.trim() : "";

  const sellerName =
    typeof product.sellerName === "string" ? product.sellerName.trim() : "";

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

  return {
    id: String(product.id || product._id || `product-${index}`),
    name:
      typeof product.name === "string" && product.name.trim().length > 0
        ? product.name.trim()
        : "Unnamed product",
    description,
    price:
      typeof product.price === "number" && Number.isFinite(product.price)
        ? product.price
        : Number(product.price) || 0,
    imageUrl,
    cartImage: imageUrl || "/placeholder.svg",
    category,
    stock,
    minStock,
    sellerName,
    raw: product,
  };
}

function parsePriceToken(raw: string): ParsedPriceToken {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { kind: "empty" };
  }
  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed)) {
    return { kind: "invalid" };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return { kind: "invalid" };
  }
  if (value < 0 || trimmed.startsWith("-")) {
    return { kind: "negative" };
  }
  return { kind: "valid", value, canonical: String(value) };
}

function validatePriceRange(
  minRaw: string,
  maxRaw: string,
): PriceRangeValidation {
  const minParsed = parsePriceToken(minRaw);
  const maxParsed = parsePriceToken(maxRaw);

  const minBadFormat =
    minParsed.kind === "negative" || minParsed.kind === "invalid";
  const maxBadFormat =
    maxParsed.kind === "negative" || maxParsed.kind === "invalid";
  const rangeInvalid =
    minParsed.kind === "valid" &&
    maxParsed.kind === "valid" &&
    minParsed.value > maxParsed.value;

  let error: string | null = null;
  if (minParsed.kind === "negative" || maxParsed.kind === "negative") {
    error = "Prices cannot be negative.";
  } else if (minParsed.kind === "invalid" || maxParsed.kind === "invalid") {
    error = "Enter valid non-negative numbers for Min ₹ and Max ₹.";
  } else if (rangeInvalid) {
    error = "Min ₹ cannot be greater than Max ₹.";
  }

  return {
    isValid: !minBadFormat && !maxBadFormat && !rangeInvalid,
    minInvalid: minBadFormat || rangeInvalid,
    maxInvalid: maxBadFormat || rangeInvalid,
    rangeInvalid,
    error,
    minPrice: minParsed.kind === "valid" ? minParsed.value : undefined,
    maxPrice: maxParsed.kind === "valid" ? maxParsed.value : undefined,
    minPriceStr: minParsed.kind === "valid" ? minParsed.canonical : "",
    maxPriceStr: maxParsed.kind === "valid" ? maxParsed.canonical : "",
  };
}

function parseUrlState(
  searchParams: Pick<URLSearchParams, "get">,
): MarketplaceUrlState {
  const q = (searchParams.get("q") ?? "").trim();
  const category = (searchParams.get("category") ?? "").trim();
  const rawMinPrice = (searchParams.get("minPrice") ?? "").trim();
  const rawMaxPrice = (searchParams.get("maxPrice") ?? "").trim();

  const priceValidation = validatePriceRange(rawMinPrice, rawMaxPrice);

  const inStock = searchParams.get("inStock") === "true";

  const rawSort = searchParams.get("sort");
  const sort: CustomerProductSort = VALID_SORTS.includes(
    rawSort as CustomerProductSort,
  )
    ? (rawSort as CustomerProductSort)
    : "newest";

  const rawPage = Number(searchParams.get("page"));
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  return {
    q,
    category,
    rawMinPrice,
    rawMaxPrice,
    apiMinPrice: priceValidation.isValid ? priceValidation.minPrice : undefined,
    apiMaxPrice: priceValidation.isValid ? priceValidation.maxPrice : undefined,
    inStock,
    sort,
    page,
  };
}

function buildUrlQueryString(paramsState: {
  q: string;
  category: string;
  minPrice?: number;
  maxPrice?: number;
  inStock: boolean;
  sort: CustomerProductSort;
  page: number;
}): string {
  const params = new URLSearchParams();
  if (paramsState.q) {
    params.set("q", paramsState.q);
  }
  if (paramsState.category) {
    params.set("category", paramsState.category);
  }
  if (
    typeof paramsState.minPrice === "number" &&
    Number.isFinite(paramsState.minPrice) &&
    paramsState.minPrice >= 0
  ) {
    params.set("minPrice", String(paramsState.minPrice));
  }
  if (
    typeof paramsState.maxPrice === "number" &&
    Number.isFinite(paramsState.maxPrice) &&
    paramsState.maxPrice >= 0
  ) {
    params.set("maxPrice", String(paramsState.maxPrice));
  }
  if (paramsState.inStock) {
    params.set("inStock", "true");
  }
  if (paramsState.sort !== "newest") {
    params.set("sort", paramsState.sort);
  }
  if (paramsState.page > 1) {
    params.set("page", String(paramsState.page));
  }
  return params.toString();
}

function getPageNumbers(
  currentPage: number,
  totalPages: number,
): Array<number | "ellipsis"> {
  if (totalPages <= 1) return [1];
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }

  const pages: Array<number | "ellipsis"> = [1];
  const windowStart = Math.max(2, currentPage - 1);
  const windowEnd = Math.min(totalPages - 1, currentPage + 1);

  if (windowStart > 2) {
    pages.push("ellipsis");
  }

  for (let p = windowStart; p <= windowEnd; p += 1) {
    pages.push(p);
  }

  if (windowEnd < totalPages - 1) {
    pages.push("ellipsis");
  }

  pages.push(totalPages);
  return pages;
}

function getSortLabel(sort: CustomerProductSort): string {
  return SORT_OPTIONS.find((opt) => opt.value === sort)?.label ?? "Newest Arrivals";
}

function ProductCardImage({ src, alt }: { src: string; alt: string }) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#111214] text-[#A1A1AA]/40">
        <Package size={40} strokeWidth={1.5} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setHasError(true)}
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
    />
  );
}

function MarketplaceSkeletonGrid() {
  return (
    <div
      className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      aria-label="Loading products"
    >
      {Array.from({ length: SKELETON_CARD_COUNT }, (_, idx) => (
        <div
          key={idx}
          className="animate-pulse rounded-3xl overflow-hidden border border-[#2A2B30] bg-[#1A1B1E] flex flex-col justify-between min-w-0"
        >
          <div className="min-w-0">
            <div className="aspect-square bg-[#111214]" />
            <div className="p-4 space-y-2.5">
              <div className="h-4 w-3/4 rounded-lg bg-[#2A2B30]" />
              <div className="h-3 w-full rounded-lg bg-[#2A2B30]/70" />
              <div className="h-3 w-2/3 rounded-lg bg-[#2A2B30]/60" />
            </div>
          </div>
          <div className="p-4 pt-0 space-y-3">
            <div className="flex items-center justify-between gap-2 border-t border-[#2A2B30]/50 pt-3">
              <div className="h-5 w-20 rounded-lg bg-[#2A2B30]" />
              <div className="h-5 w-16 rounded-full bg-[#2A2B30]/80" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="h-9 rounded-xl bg-[#111214] border border-[#2A2B30]" />
              <div className="h-9 rounded-xl bg-[#2A2B30]" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function MarketplaceSuspenseFallback() {
  return (
    <div className="space-y-6 max-w-7xl mx-auto min-w-0">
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
      <div className="h-28 rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] animate-pulse" />
      <MarketplaceSkeletonGrid />
    </div>
  );
}

function ProductsMarketplaceContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const topRef = useRef<HTMLDivElement | null>(null);

  const urlState = useMemo(() => parseUrlState(searchParams), [searchParams]);

  const [searchInput, setSearchInput] = useState(urlState.q);
  const [minPriceInput, setMinPriceInput] = useState(urlState.rawMinPrice);
  const [maxPriceInput, setMaxPriceInput] = useState(urlState.rawMaxPrice);

  const prevUrlStateRef = useRef<MarketplaceUrlState>(urlState);
  const expectedUrlSyncRef = useRef<{
    q?: string;
    rawMinPrice?: string;
    rawMaxPrice?: string;
  }>({});

  const [products, setProducts] = useState<NormalizedProduct[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    total: 0,
    page: urlState.page,
    pages: 0,
    limit: PRODUCTS_PER_PAGE,
  });
  const [categoryData, setCategoryData] = useState<CategoriesState | null>(
    null,
  );
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [addedProductId, setAddedProductId] = useState<string | null>(null);
  const addedTimerRef = useRef<number | null>(null);
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>(
    {},
  );
  const [selectedQuantities, setSelectedQuantities] = useState<
    Record<string, number>
  >({});
  const [quickViewProduct, setQuickViewProduct] =
    useState<CustomerProduct | null>(null);
  const quickViewTriggerRef = useRef<HTMLElement | null>(null);

  const priceValidation = useMemo(
    () => validatePriceRange(minPriceInput, maxPriceInput),
    [minPriceInput, maxPriceInput],
  );

  // Sync local inputs ONLY when URL changes externally (e.g., browser back/forward)
  useEffect(() => {
    const prev = prevUrlStateRef.current;

    if (urlState.q !== prev.q) {
      if (expectedUrlSyncRef.current.q === urlState.q) {
        delete expectedUrlSyncRef.current.q;
      } else {
        delete expectedUrlSyncRef.current.q;
        setSearchInput(urlState.q);
      }
    }

    if (urlState.rawMinPrice !== prev.rawMinPrice) {
      if (expectedUrlSyncRef.current.rawMinPrice === urlState.rawMinPrice) {
        delete expectedUrlSyncRef.current.rawMinPrice;
      } else {
        delete expectedUrlSyncRef.current.rawMinPrice;
        setMinPriceInput(urlState.rawMinPrice);
      }
    }

    if (urlState.rawMaxPrice !== prev.rawMaxPrice) {
      if (expectedUrlSyncRef.current.rawMaxPrice === urlState.rawMaxPrice) {
        delete expectedUrlSyncRef.current.rawMaxPrice;
      } else {
        delete expectedUrlSyncRef.current.rawMaxPrice;
        setMaxPriceInput(urlState.rawMaxPrice);
      }
    }

    prevUrlStateRef.current = urlState;
  }, [urlState]);

  const replaceUrlWithState = useCallback(
    (next: {
      q: string;
      category: string;
      minPrice?: number;
      maxPrice?: number;
      inStock: boolean;
      sort: CustomerProductSort;
      page: number;
    }) => {
      const nextQs = buildUrlQueryString(next);
      const currentQs = searchParams.toString();

      const nextMinStr =
        typeof next.minPrice === "number" ? String(next.minPrice) : "";
      const nextMaxStr =
        typeof next.maxPrice === "number" ? String(next.maxPrice) : "";

      if (next.q !== urlState.q) {
        expectedUrlSyncRef.current.q = next.q;
      }
      if (nextMinStr !== urlState.rawMinPrice) {
        expectedUrlSyncRef.current.rawMinPrice = nextMinStr;
      }
      if (nextMaxStr !== urlState.rawMaxPrice) {
        expectedUrlSyncRef.current.rawMaxPrice = nextMaxStr;
      }

      if (nextQs === currentQs) {
        return;
      }

      const target = nextQs ? `${pathname}?${nextQs}` : pathname;
      router.replace(target, { scroll: false });
    },
    [pathname, router, searchParams, urlState.q, urlState.rawMaxPrice, urlState.rawMinPrice],
  );

  const commitFilterChange = useCallback(
    (
      patch: Partial<{
        q: string;
        category: string;
        minPrice: number | undefined;
        maxPrice: number | undefined;
        inStock: boolean;
        sort: CustomerProductSort;
      }>,
    ) => {
      const nextQ = "q" in patch ? (patch.q ?? "") : urlState.q;
      const nextCategory =
        "category" in patch ? (patch.category ?? "") : urlState.category;
      const nextMinPrice =
        "minPrice" in patch ? patch.minPrice : urlState.apiMinPrice;
      const nextMaxPrice =
        "maxPrice" in patch ? patch.maxPrice : urlState.apiMaxPrice;
      const nextInStock =
        "inStock" in patch ? Boolean(patch.inStock) : urlState.inStock;
      const nextSort =
        "sort" in patch && patch.sort ? patch.sort : urlState.sort;

      // Mandatory Reset Rule: any filter/search/sort change resets page to 1
      replaceUrlWithState({
        q: nextQ,
        category: nextCategory,
        minPrice: nextMinPrice,
        maxPrice: nextMaxPrice,
        inStock: nextInStock,
        sort: nextSort,
        page: 1,
      });
    },
    [
      replaceUrlWithState,
      urlState.apiMaxPrice,
      urlState.apiMinPrice,
      urlState.category,
      urlState.inStock,
      urlState.q,
      urlState.sort,
    ],
  );

  // Debounced search query sync (~300ms)
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === urlState.q) {
      return;
    }

    const timer = window.setTimeout(() => {
      commitFilterChange({ q: trimmed });
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [searchInput, urlState.q, commitFilterChange]);

  // Debounced valid price range sync (~350ms)
  useEffect(() => {
    if (!priceValidation.isValid) {
      return;
    }

    const nextMin = priceValidation.minPrice;
    const nextMax = priceValidation.maxPrice;

    if (nextMin === urlState.apiMinPrice && nextMax === urlState.apiMaxPrice) {
      return;
    }

    const timer = window.setTimeout(() => {
      commitFilterChange({
        minPrice: nextMin,
        maxPrice: nextMax,
      });
    }, PRICE_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [
    priceValidation.isValid,
    priceValidation.minPrice,
    priceValidation.maxPrice,
    urlState.apiMinPrice,
    urlState.apiMaxPrice,
    commitFilterChange,
  ]);

  const handleClearSearch = useCallback(() => {
    setSearchInput("");
    if (urlState.q) {
      commitFilterChange({ q: "" });
    }
  }, [urlState.q, commitFilterChange]);

  const handlePriceKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && priceValidation.isValid) {
      commitFilterChange({
        minPrice: priceValidation.minPrice,
        maxPrice: priceValidation.maxPrice,
      });
    }
  };

  const handleResetFilters = () => {
    setSearchInput("");
    setMinPriceInput("");
    setMaxPriceInput("");

    if (searchParams.toString() === "") {
      setReloadToken((t) => t + 1);
      return;
    }

    replaceUrlWithState({
      q: "",
      category: "",
      minPrice: undefined,
      maxPrice: undefined,
      inStock: false,
      sort: "newest",
      page: 1,
    });
  };

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage === urlState.page) {
      return;
    }
    replaceUrlWithState({
      q: urlState.q,
      category: urlState.category,
      minPrice: urlState.apiMinPrice,
      maxPrice: urlState.apiMaxPrice,
      inStock: urlState.inStock,
      sort: urlState.sort,
      page: nextPage,
    });
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const syncCartQuantities = useCallback(() => {
    setCartQuantities(buildCartQtyMap(loadCart()));
  }, []);

  const handleOpenQuickView = useCallback(
    (rawProduct: CustomerProduct, triggerEl?: HTMLElement | null) => {
      if (triggerEl) {
        quickViewTriggerRef.current = triggerEl;
      }
      setQuickViewProduct(rawProduct);
    },
    [],
  );

  const handleCloseQuickView = useCallback(() => {
    setQuickViewProduct(null);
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

  // Fetch category chips
  useEffect(() => {
    let active = true;
    setCategoriesLoading(true);

    fetchCustomerProductCategories(urlState.inStock)
      .then((data) => {
        if (!active) return;
        const safeCategories = Array.isArray(data?.categories)
          ? data.categories
              .map((item) => ({
                category:
                  typeof item?.category === "string"
                    ? item.category.trim()
                    : "",
                count:
                  typeof item?.count === "number" && Number.isFinite(item.count)
                    ? Math.max(0, Math.floor(item.count))
                    : 0,
              }))
              .filter((item) => item.category.length > 0)
          : [];
        const totalProducts =
          typeof data?.totalProducts === "number" &&
          Number.isFinite(data.totalProducts)
            ? Math.max(0, Math.floor(data.totalProducts))
            : safeCategories.reduce((sum, item) => sum + item.count, 0);

        setCategoryData({
          categories: safeCategories,
          totalProducts,
        });
      })
      .catch(() => {
        if (!active) return;
        setCategoryData(null);
      })
      .finally(() => {
        if (!active) return;
        setCategoriesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [urlState.inStock, reloadToken]);

  // Fetch paginated marketplace products
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    fetchCustomerProducts({
      q: urlState.q || undefined,
      category: urlState.category || undefined,
      minPrice: urlState.apiMinPrice,
      maxPrice: urlState.apiMaxPrice,
      inStock: urlState.inStock ? true : undefined,
      sort: urlState.sort,
      page: urlState.page,
      limit: PRODUCTS_PER_PAGE,
    })
      .then((res) => {
        if (!active) return;
        const normalized = Array.isArray(res?.items)
          ? res.items.map(normalizeProduct)
          : [];
        const total = Math.max(
          0,
          Number(res?.total ?? normalized.length) || 0,
        );
        const limit = Math.max(
          1,
          Number(res?.limit ?? PRODUCTS_PER_PAGE) || PRODUCTS_PER_PAGE,
        );
        const pages =
          typeof res?.pages === "number" && Number.isFinite(res.pages)
            ? Math.max(0, Math.floor(res.pages))
            : total > 0
              ? Math.ceil(total / limit)
              : 0;
        const page = Math.max(1, Number(res?.page ?? urlState.page) || 1);

        setProducts(normalized);
        setPagination({ total, page, pages, limit });
      })
      .catch((fetchError: unknown) => {
        if (!active) return;
        setProducts([]);
        setPagination({
          total: 0,
          page: urlState.page,
          pages: 0,
          limit: PRODUCTS_PER_PAGE,
        });
        setError(
          fetchError instanceof Error
            ? fetchError.message
            : "Unable to load products",
        );
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    urlState.q,
    urlState.category,
    urlState.apiMinPrice,
    urlState.apiMaxPrice,
    urlState.inStock,
    urlState.sort,
    urlState.page,
    reloadToken,
  ]);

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
      toast.error("This product is currently out of stock.");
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
        image: product.cartImage,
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
      toast.error("This product is currently out of stock.");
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
        image: product.cartImage,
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
    if (addedTimerRef.current !== null) {
      window.clearTimeout(addedTimerRef.current);
    }
    addedTimerRef.current = window.setTimeout(() => {
      setAddedProductId(null);
      addedTimerRef.current = null;
    }, 2000);
  };

  const displayedCategories = useMemo(() => {
    const list = categoryData?.categories ?? [];
    if (
      urlState.category &&
      !list.some(
        (item) =>
          item.category.toLowerCase() === urlState.category.toLowerCase(),
      )
    ) {
      return [...list, { category: urlState.category, count: 0 }];
    }
    return list;
  }, [categoryData, urlState.category]);

  const hasActiveFilters = Boolean(
    urlState.q ||
      urlState.category ||
      urlState.apiMinPrice !== undefined ||
      urlState.apiMaxPrice !== undefined ||
      urlState.inStock ||
      urlState.sort !== "newest" ||
      searchInput.trim() ||
      minPriceInput.trim() ||
      maxPriceInput.trim(),
  );

  const activeSummaryChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onClear: () => void }> =
      [];

    if (urlState.q) {
      chips.push({
        key: "q",
        label: `Search: "${urlState.q}"`,
        onClear: handleClearSearch,
      });
    }
    if (urlState.category) {
      chips.push({
        key: "category",
        label: `Category: ${urlState.category}`,
        onClear: () => commitFilterChange({ category: "" }),
      });
    }
    if (urlState.apiMinPrice !== undefined) {
      chips.push({
        key: "minPrice",
        label: `Min: ₹${urlState.apiMinPrice.toLocaleString()}`,
        onClear: () => {
          setMinPriceInput("");
          commitFilterChange({ minPrice: undefined });
        },
      });
    }
    if (urlState.apiMaxPrice !== undefined) {
      chips.push({
        key: "maxPrice",
        label: `Max: ₹${urlState.apiMaxPrice.toLocaleString()}`,
        onClear: () => {
          setMaxPriceInput("");
          commitFilterChange({ maxPrice: undefined });
        },
      });
    }
    if (urlState.inStock) {
      chips.push({
        key: "inStock",
        label: "In stock only",
        onClear: () => commitFilterChange({ inStock: false }),
      });
    }
    if (urlState.sort !== "newest") {
      chips.push({
        key: "sort",
        label: `Sort: ${getSortLabel(urlState.sort)}`,
        onClear: () => commitFilterChange({ sort: "newest" }),
      });
    }

    return chips;
  }, [
    urlState.q,
    urlState.category,
    urlState.apiMinPrice,
    urlState.apiMaxPrice,
    urlState.inStock,
    urlState.sort,
    commitFilterChange,
    handleClearSearch,
  ]);

  const totalPages = pagination.pages;
  const currentPage = pagination.page;
  const pageButtons = useMemo(
    () => getPageNumbers(currentPage, Math.max(1, totalPages)),
    [currentPage, totalPages],
  );

  return (
    <div ref={topRef} className="space-y-6 max-w-7xl mx-auto min-w-0">
      {/* Header */}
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

      {/* Marketplace Filter Controls */}
      <section
        aria-label="Marketplace filters"
        className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-4 sm:p-5 space-y-4 min-w-0"
      >
        {/* Row 1: Search + Sort + In-stock toggle */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between min-w-0">
          {/* Search Bar */}
          <div className="relative w-full lg:max-w-md min-w-0 flex-1">
            <Search
              size={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#A1A1AA]"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Search products"
              placeholder="Search products by name, description, or category..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-10 pr-10 py-2.5 bg-[#111214] border border-[#2A2B30] rounded-2xl text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition min-w-0"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={handleClearSearch}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#A1A1AA] hover:text-white hover:bg-[#1A1B1E] transition cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Right Controls: Price range, In stock toggle, Sort */}
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            {/* Price Range Inputs */}
            <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-28 min-w-0">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-mono text-[#A1A1AA]">
                  ₹
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Min ₹"
                  placeholder="Min ₹"
                  value={minPriceInput}
                  onChange={(e) => setMinPriceInput(e.target.value)}
                  onKeyDown={handlePriceKeyDown}
                  className={`w-full pl-7 pr-2.5 py-2 bg-[#111214] border rounded-xl text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none transition min-w-0 ${
                    priceValidation.minInvalid
                      ? "border-red-500/70 focus:border-red-400"
                      : "border-[#2A2B30] focus:border-[#F97316]/60"
                  }`}
                />
              </div>
              <span className="text-xs text-[#A1A1AA] shrink-0">–</span>
              <div className="relative flex-1 sm:w-28 min-w-0">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-mono text-[#A1A1AA]">
                  ₹
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Max ₹"
                  placeholder="Max ₹"
                  value={maxPriceInput}
                  onChange={(e) => setMaxPriceInput(e.target.value)}
                  onKeyDown={handlePriceKeyDown}
                  className={`w-full pl-7 pr-2.5 py-2 bg-[#111214] border rounded-xl text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none transition min-w-0 ${
                    priceValidation.maxInvalid
                      ? "border-red-500/70 focus:border-red-400"
                      : "border-[#2A2B30] focus:border-[#F97316]/60"
                  }`}
                />
              </div>
            </div>

            {/* In stock only toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={urlState.inStock}
              onClick={() =>
                commitFilterChange({ inStock: !urlState.inStock })
              }
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition cursor-pointer shrink-0 ${
                urlState.inStock
                  ? "border-[#F97316] bg-[#F97316]/15 text-[#FDBA74]"
                  : "border-[#2A2B30] bg-[#111214] text-[#A1A1AA] hover:border-[#F97316]/40 hover:text-white"
              }`}
            >
              <span
                aria-hidden="true"
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  urlState.inStock ? "bg-[#F97316]" : "bg-[#2A2B30]"
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    urlState.inStock ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
              <span>In stock only</span>
            </button>

            {/* Sort select */}
            <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
              <SlidersHorizontal
                size={14}
                className="text-[#A1A1AA] shrink-0"
                aria-hidden="true"
              />
              <select
                aria-label="Sort products"
                value={urlState.sort}
                onChange={(e) =>
                  commitFilterChange({
                    sort: e.target.value as CustomerProductSort,
                  })
                }
                className="w-full sm:w-auto min-w-0 bg-[#111214] border border-[#2A2B30] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#F97316]/60 transition cursor-pointer"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Price range inline validation hint */}
        {priceValidation.error && (
          <div
            role="alert"
            className="flex items-center gap-1.5 text-xs text-red-400 min-w-0"
          >
            <AlertCircle size={14} className="shrink-0" />
            <span className="break-words">{priceValidation.error}</span>
          </div>
        )}

        {/* Row 2: Category chips */}
        <div className="flex flex-wrap items-center gap-2 min-w-0 pt-1">
          <button
            type="button"
            onClick={() => commitFilterChange({ category: "" })}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer max-w-full ${
              urlState.category === ""
                ? "border-[#F97316] bg-[#F97316] text-white shadow-[0_0_12px_rgba(249,115,22,0.25)]"
                : "border-[#2A2B30] bg-[#111214] text-[#A1A1AA] hover:border-[#F97316]/50 hover:text-white"
            }`}
          >
            <span>All</span>
            {categoryData !== null && (
              <span
                className={`font-mono text-[11px] ${
                  urlState.category === "" ? "text-white/90" : "text-[#A1A1AA]"
                }`}
              >
                ({categoryData.totalProducts})
              </span>
            )}
          </button>

          {categoriesLoading && categoryData === null ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-7 w-20 rounded-full bg-[#111214] border border-[#2A2B30] animate-pulse" />
              <span className="h-7 w-24 rounded-full bg-[#111214] border border-[#2A2B30] animate-pulse" />
            </div>
          ) : (
            displayedCategories.map((cat) => {
              const isSelected =
                urlState.category.toLowerCase() === cat.category.toLowerCase();
              return (
                <button
                  key={cat.category}
                  type="button"
                  onClick={() =>
                    commitFilterChange({
                      category: isSelected ? "" : cat.category,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer max-w-full min-w-0 ${
                    isSelected
                      ? "border-[#F97316] bg-[#F97316] text-white shadow-[0_0_12px_rgba(249,115,22,0.25)]"
                      : "border-[#2A2B30] bg-[#111214] text-[#A1A1AA] hover:border-[#F97316]/50 hover:text-white"
                  }`}
                >
                  <span className="truncate">{cat.category}</span>
                  <span
                    className={`font-mono text-[11px] shrink-0 ${
                      isSelected ? "text-white/90" : "text-[#A1A1AA]"
                    }`}
                  >
                    ({cat.count})
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Row 3: Active Filter Summary + Results Count + Reset */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2A2B30]/70 pt-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            {activeSummaryChips.length > 0 ? (
              <>
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA] shrink-0">
                  Active:
                </span>
                {activeSummaryChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={chip.onClear}
                    title="Remove filter"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#F97316]/40 bg-[#F97316]/10 px-2.5 py-1 text-[11px] font-medium text-[#FDBA74] hover:border-[#F97316] hover:bg-[#F97316]/20 transition cursor-pointer max-w-full min-w-0"
                  >
                    <span className="truncate">{chip.label}</span>
                    <X size={12} className="shrink-0" />
                  </button>
                ))}
              </>
            ) : (
              <p className="text-xs text-[#A1A1AA] font-mono">
                {loading ? (
                  "Loading catalog..."
                ) : (
                  <>
                    Showing{" "}
                    <span className="text-white font-bold">
                      {pagination.total}
                    </span>{" "}
                    {pagination.total === 1 ? "item" : "items"}
                  </>
                )}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0 flex-wrap">
            {activeSummaryChips.length > 0 && (
              <p className="text-xs text-[#A1A1AA] font-mono">
                <span className="text-white font-bold">{pagination.total}</span>{" "}
                {pagination.total === 1 ? "match" : "matches"}
              </p>
            )}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#2A2B30] bg-[#111214] px-3 py-1.5 text-xs font-medium text-[#F4F4F5] hover:border-[#F97316]/60 hover:text-[#FDBA74] transition cursor-pointer"
              >
                <RotateCcw size={12} />
                <span>Reset filters</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Products Content */}
      {loading ? (
        <MarketplaceSkeletonGrid />
      ) : error ? (
        <div
          role="alert"
          className="rounded-3xl border border-red-500/30 bg-red-500/10 p-8 sm:p-10 flex flex-col items-center justify-center text-center space-y-3 min-w-0"
        >
          <AlertCircle size={28} className="text-red-400" />
          <div className="space-y-1 min-w-0 max-w-md">
            <p className="text-sm font-bold text-white">
              Unable to load products
            </p>
            <p className="text-xs text-[#A1A1AA] break-words">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => setReloadToken((t) => t + 1)}
            className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] px-4 py-2 text-xs font-bold text-white transition cursor-pointer"
          >
            <RotateCcw size={13} />
            <span>Retry</span>
          </button>
        </div>
      ) : products.length > 0 ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {products.map((product) => {
            const isAdded = addedProductId === product.id;
            const stock = product.stock;
            const isOutOfStock = stock <= 0;
            const lowStock = !isOutOfStock && isLowStock(stock, product.minStock);
            const inCartQty = cartQuantities[product.id] ?? 0;
            const remainingToAdd = Math.max(0, stock - inCartQty);
            const isMaxInCart = !isOutOfStock && remainingToAdd <= 0;
            const currentQty = getSelectedQuantity(product.id, remainingToAdd);

            return (
              <div
                key={product.id}
                className="group rounded-3xl overflow-hidden border border-[#2A2B30] bg-[#1A1B1E] shadow-sm hover:border-[#F97316]/50 transition-all duration-300 flex flex-col justify-between min-w-0"
              >
                <button
                  type="button"
                  aria-label={`Quick view ${product.name}`}
                  onClick={(e) =>
                    handleOpenQuickView(product.raw, e.currentTarget)
                  }
                  className="w-full text-left block min-w-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F97316]"
                >
                  <div className="relative aspect-square overflow-hidden bg-[#111214]">
                    <ProductCardImage
                      src={product.imageUrl}
                      alt={product.name}
                    />
                    <div className="absolute top-3 left-3 right-3 pointer-events-none">
                      <span
                        title={product.category}
                        className="inline-block max-w-full truncate rounded-full bg-[#111214]/85 backdrop-blur-md border border-[#2A2B30] px-2.5 py-0.5 text-[10px] font-mono text-[#A1A1AA]"
                      >
                        {product.category}
                      </span>
                    </div>
                    <div className="absolute bottom-3 right-3 pointer-events-none">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#111214]/85 backdrop-blur-md border border-[#2A2B30] px-2.5 py-1 text-[10px] font-medium text-[#F4F4F5] group-hover:border-[#F97316]/60 group-hover:text-[#FDBA74] transition">
                        <Eye size={11} aria-hidden="true" />
                        <span>Quick View</span>
                      </span>
                    </div>
                  </div>

                  <div className="p-4 space-y-1.5 min-w-0">
                    <h3
                      title={product.name}
                      className="font-bold text-white text-sm font-display line-clamp-2 break-words"
                    >
                      {product.name}
                    </h3>

                    {product.description && (
                      <p className="text-xs text-[#A1A1AA] line-clamp-2 break-words leading-relaxed">
                        {product.description}
                      </p>
                    )}

                    {product.sellerName && (
                      <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-[#A1A1AA] min-w-0">
                        <Store
                          size={12}
                          className="shrink-0 text-[#F97316]"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          Sold by{" "}
                          <span className="text-[#F4F4F5] font-medium">
                            {product.sellerName}
                          </span>
                        </span>
                      </div>
                    )}
                  </div>
                </button>

                <div
                  className="p-4 pt-0 space-y-3 min-w-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap border-t border-[#2A2B30]/50 pt-3 min-w-0">
                    <span className="text-lg font-extrabold text-white font-display shrink-0">
                      ₹{product.price.toLocaleString()}
                    </span>
                    <span
                      className={`text-[10px] font-mono border px-2 py-0.5 rounded-full shrink-0 max-w-full truncate ${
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
                          ? "Out of stock"
                          : isMaxInCart
                            ? "All available stock is already in your cart"
                            : "Add selected quantity to cart"
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAddToCart(product);
                      }}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-[#111214] border border-[#2A2B30] hover:border-[#F97316]/50 text-xs font-medium text-[#F4F4F5] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-0"
                    >
                      {isAdded ? (
                        <Check size={13} className="text-emerald-400 shrink-0" />
                      ) : (
                        <ShoppingCart size={13} className="shrink-0" />
                      )}
                      <span className="truncate">
                        {isOutOfStock
                          ? "Out of stock"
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
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOrderNow(product);
                      }}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_10px_rgba(249,115,22,0.25)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-0"
                    >
                      <Zap size={13} className="shrink-0" />
                      <span className="truncate">
                        {isOutOfStock ? "Out of stock" : "Order Now"}
                      </span>
                    </button>
                  </div>

                  <Link
                    href={`/customer/products/${encodeURIComponent(product.id)}`}
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-center gap-1.5 pt-0.5 text-[11px] font-medium text-[#A1A1AA] hover:text-[#FDBA74] transition"
                  >
                    <span>View details</span>
                    <ArrowRight size={11} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-10 sm:p-12 text-center text-[#A1A1AA] space-y-3 min-w-0">
          <Package size={32} className="mx-auto text-[#A1A1AA]/40" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-white">
              No products match your filters
            </p>
            <p className="text-xs text-[#A1A1AA] break-words">
              Try clearing your search or adjusting category, price range, or stock filters.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] px-4 py-2 text-xs font-bold text-white transition cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Reset filters</span>
            </button>
            {urlState.page > 1 && pagination.total > 0 && (
              <button
                type="button"
                onClick={() => handlePageChange(1)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#2A2B30] bg-[#111214] px-4 py-2 text-xs font-medium text-[#F4F4F5] hover:border-[#F97316]/50 transition cursor-pointer"
              >
                <span>Go to page 1</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pagination Footer */}
      {!loading && !error && pagination.total > 0 && totalPages > 0 && (
        <nav
          aria-label="Products pagination"
          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-[#2A2B30] bg-[#1A1B1E] px-4 py-3 min-w-0"
        >
          <p className="text-xs text-[#A1A1AA] font-mono text-center sm:text-left break-words">
            Showing page{" "}
            <span className="text-white font-bold">{currentPage}</span> of{" "}
            <span className="text-white font-bold">{totalPages}</span> (
            <span className="text-white font-bold">{pagination.total}</span>{" "}
            {pagination.total === 1 ? "item" : "items"})
          </p>

          <div className="flex items-center justify-center gap-1.5 flex-wrap min-w-0">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() =>
                handlePageChange(
                  currentPage > totalPages ? totalPages : currentPage - 1,
                )
              }
              className="inline-flex items-center gap-1 rounded-xl border border-[#2A2B30] bg-[#111214] px-3 py-1.5 text-xs font-medium text-[#F4F4F5] hover:border-[#F97316]/50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={14} />
              <span>Previous</span>
            </button>

            {/* Compact mobile indicator (<640px) */}
            <span className="sm:hidden px-2.5 py-1 text-xs font-mono text-[#A1A1AA]">
              {currentPage} / {totalPages}
            </span>

            {/* Numbered page buttons (>=640px) */}
            <div className="hidden sm:flex items-center gap-1">
              {pageButtons.map((entry, idx) =>
                entry === "ellipsis" ? (
                  <span
                    key={`ellipsis-${idx}`}
                    className="px-2 text-xs text-[#A1A1AA] select-none"
                  >
                    …
                  </span>
                ) : (
                  <button
                    key={entry}
                    type="button"
                    aria-current={entry === currentPage ? "page" : undefined}
                    onClick={() => handlePageChange(entry)}
                    className={`min-w-[32px] h-8 rounded-xl border px-2 text-xs font-mono font-semibold transition cursor-pointer ${
                      entry === currentPage
                        ? "border-[#F97316] bg-[#F97316] text-white"
                        : "border-[#2A2B30] bg-[#111214] text-[#A1A1AA] hover:border-[#F97316]/50 hover:text-white"
                    }`}
                  >
                    {entry}
                  </button>
                ),
              )}
            </div>

            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => handlePageChange(currentPage + 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-[#2A2B30] bg-[#111214] px-3 py-1.5 text-xs font-medium text-[#F4F4F5] hover:border-[#F97316]/50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span>Next</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </nav>
      )}

      <ProductQuickViewModal
        product={quickViewProduct}
        isOpen={Boolean(quickViewProduct)}
        onClose={handleCloseQuickView}
        inCartQuantity={
          quickViewProduct
            ? (cartQuantities[
                String(quickViewProduct.id || quickViewProduct._id || "")
              ] ?? 0)
            : 0
        }
        onCartUpdated={syncCartQuantities}
        triggerRef={quickViewTriggerRef}
      />
    </div>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={<MarketplaceSuspenseFallback />}>
      <ProductsMarketplaceContent />
    </Suspense>
  );
}

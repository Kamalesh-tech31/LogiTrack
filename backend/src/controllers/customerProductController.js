const mongoose = require("mongoose");
const Product = require("../models/product");

const PUBLIC_PRODUCT_FILTER = {
  isActive: true,
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

const MAX_QUERY_LEN = 100;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 48;
const MAX_PAGE = 100000;
const RELATED_LIMIT = 6;
const PUBLIC_OWNER_FIELDS = "businessName fullName warehouseAddress.businessName";

const SORT_MAP = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { price: 1, createdAt: -1, _id: -1 },
  price_desc: { price: -1, createdAt: -1, _id: -1 },
  name: { name: 1, _id: 1 },
};

/**
 * Escapes regex metacharacters so user-supplied strings match literally.
 */
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds a category filter aligned with /categories normalization (trimmed,
 * case-insensitive, and treating blank/null/missing as "general").
 */
function buildCategoryFilter(category) {
  if (category.toLowerCase() === "general") {
    return {
      $or: [
        { category: { $regex: /^\s*general\s*$/i } },
        { category: { $regex: /^\s*$/ } },
        { category: null },
        { category: { $exists: false } },
      ],
    };
  }
  return {
    category: {
      $regex: new RegExp(`^\\s*${escapeRegex(category)}\\s*$`, "i"),
    },
  };
}

/**
 * Serializes a product for public customer APIs, deriving sellerName and
 * stripping ownerId so no owner internals or PII are exposed.
 */
function serializePublicProduct(doc) {
  const obj = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  const owner =
    obj.ownerId && typeof obj.ownerId === "object" ? obj.ownerId : null;
  const candidateNames = [
    owner?.warehouseAddress?.businessName,
    owner?.businessName,
    owner?.fullName,
  ];

  let sellerName = null;
  for (const candidate of candidateNames) {
    if (typeof candidate === "string" && candidate.trim()) {
      sellerName = candidate.trim();
      break;
    }
  }

  obj.sellerName = sellerName;
  delete obj.ownerId;
  return obj;
}

/**
 * Validates and parses an optional non-negative numeric price query parameter.
 */
function parsePriceParam(raw, label) {
  if (raw === undefined) {
    return { value: null, error: null };
  }
  if (typeof raw !== "string") {
    return { value: null, error: `${label} must be a non-negative number` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { value: null, error: null };
  }
  if (
    trimmed.startsWith("-") ||
    !/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed)
  ) {
    return { value: null, error: `${label} must be a non-negative number` };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) {
    return { value: null, error: `${label} must be a non-negative number` };
  }
  return { value: num === 0 ? 0 : num, error: null };
}

function extractPriceQueryParam(query, fieldName) {
  if (Object.prototype.hasOwnProperty.call(query, fieldName)) {
    return query[fieldName];
  }
  const bracketPrefix = `${fieldName}[`;
  if (Object.keys(query).some((key) => key.startsWith(bracketPrefix))) {
    return {};
  }
  return undefined;
}

/**
 * Parses a strict integer query parameter with safe clamping to [min, max].
 */
function parseBoundedInt(raw, defaultValue, min, max = Infinity) {
  if (typeof raw !== "string") {
    return defaultValue;
  }
  const trimmed = raw.trim();
  if (!trimmed || !/^[+-]?\d+$/.test(trimmed)) {
    return defaultValue;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) {
    return defaultValue;
  }
  return Math.min(max, Math.max(min, parsed));
}

exports.getAllProducts = async (req, res) => {
  try {
    const query = req.query && typeof req.query === "object" ? req.query : {};
    const {
      q: rawQ,
      category: rawCategory,
      inStock: rawInStock,
      sort: rawSort,
      page: rawPage,
      limit: rawLimit,
    } = query;

    const rawMinPrice = extractPriceQueryParam(query, "minPrice");
    const rawMaxPrice = extractPriceQueryParam(query, "maxPrice");

    const minParsed = parsePriceParam(rawMinPrice, "minPrice");
    if (minParsed.error) {
      return res.status(400).json({ success: false, message: minParsed.error });
    }
    const maxParsed = parsePriceParam(rawMaxPrice, "maxPrice");
    if (maxParsed.error) {
      return res.status(400).json({ success: false, message: maxParsed.error });
    }

    const limit = parseBoundedInt(rawLimit, DEFAULT_LIMIT, 1, MAX_LIMIT);
    const page = parseBoundedInt(rawPage, 1, 1, MAX_PAGE);

    const minPrice = minParsed.value;
    const maxPrice = maxParsed.value;
    if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
      return res.status(200).json({
        items: [],
        total: 0,
        page: 1,
        pages: 0,
        limit,
      });
    }

    const extraClauses = [];

    const q = typeof rawQ === "string" ? rawQ.trim().slice(0, MAX_QUERY_LEN) : "";
    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      extraClauses.push({
        $or: [{ name: rx }, { description: rx }, { category: rx }],
      });
    }

    const category =
      typeof rawCategory === "string"
        ? rawCategory.trim().slice(0, MAX_QUERY_LEN)
        : "";
    if (category && category.toLowerCase() !== "all") {
      extraClauses.push(buildCategoryFilter(category));
    }

    if (minPrice !== null || maxPrice !== null) {
      const priceFilter = {};
      if (minPrice !== null) priceFilter.$gte = minPrice;
      if (maxPrice !== null) priceFilter.$lte = maxPrice;
      extraClauses.push({ price: priceFilter });
    }

    if (
      typeof rawInStock === "string" &&
      rawInStock.trim().toLowerCase() === "true"
    ) {
      extraClauses.push({ stock: { $gt: 0 } });
    }

    const sortKey =
      typeof rawSort === "string" ? rawSort.trim().toLowerCase() : "newest";
    const sortSpec = Object.prototype.hasOwnProperty.call(SORT_MAP, sortKey)
      ? SORT_MAP[sortKey]
      : SORT_MAP.newest;

    const filter =
      extraClauses.length > 0
        ? { $and: [PUBLIC_PRODUCT_FILTER, ...extraClauses] }
        : PUBLIC_PRODUCT_FILTER;

    const [total, docs] = await Promise.all([
      Product.countDocuments(filter),
      Product.find(filter)
        .sort(sortSpec)
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("ownerId", PUBLIC_OWNER_FIELDS)
        .lean(),
    ]);

    return res.status(200).json({
      items: docs.map(serializePublicProduct),
      total,
      page,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
      limit,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch products", error: error.message });
  }
};

exports.getProductCategories = async (req, res) => {
  try {
    const query = req.query && typeof req.query === "object" ? req.query : {};
    const inStockOnly =
      typeof query.inStock === "string" &&
      query.inStock.trim().toLowerCase() === "true";

    const filter = inStockOnly
      ? { $and: [PUBLIC_PRODUCT_FILTER, { stock: { $gt: 0 } }] }
      : PUBLIC_PRODUCT_FILTER;

    const docs = await Product.find(filter)
      .select("category")
      .sort({ _id: 1 })
      .lean();

    const buckets = new Map();
    for (const doc of docs) {
      const trimmed =
        typeof doc.category === "string" ? doc.category.trim() : "";
      const candidate = trimmed || "general";
      const key = candidate.toLowerCase();

      const existing = buckets.get(key);
      if (!existing) {
        buckets.set(key, { category: candidate, count: 1 });
      } else {
        existing.count += 1;
        if (!/^[A-Z]/.test(existing.category) && /^[A-Z]/.test(candidate)) {
          existing.category = candidate;
        }
      }
    }

    const categories = Array.from(buckets.values()).sort((a, b) =>
      a.category.localeCompare(b.category, undefined, { sensitivity: "base" })
    );

    return res.status(200).json({
      categories,
      totalProducts: docs.length,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch product categories",
      error: error.message,
    });
  }
};

exports.getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Product not found" });
    }

    const product = await Product.findOne({ _id: id, ...PUBLIC_PRODUCT_FILTER })
      .populate("ownerId", PUBLIC_OWNER_FIELDS)
      .lean();
    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const rawCategory =
      typeof product.category === "string"
        ? product.category.trim().slice(0, MAX_QUERY_LEN)
        : "";
    const effectiveCategory = rawCategory || "general";
    const relatedFilter = {
      $and: [
        PUBLIC_PRODUCT_FILTER,
        { _id: { $ne: product._id } },
        buildCategoryFilter(effectiveCategory),
      ],
    };

    const relatedDocs = await Product.find(relatedFilter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(RELATED_LIMIT)
      .populate("ownerId", PUBLIC_OWNER_FIELDS)
      .lean();

    return res.status(200).json({
      ...serializePublicProduct(product),
      related: relatedDocs.map(serializePublicProduct),
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch product", error: error.message });
  }
};

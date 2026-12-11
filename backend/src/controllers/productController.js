const Product = require("../models/product");
const InventoryHistory = require("../models/InventoryHistory");
const uploadToCloudinary = require("../utils/uploadToCloudinary");
const { createRoleNotification } = require("../services/notificationService");
const { isLowStock } = require("../utils/inventory");

const DEFAULT_PRODUCT_IMAGE =
  "https://images.unsplash.com/photo-1580894908361-967195033215";

const PRODUCT_NAME_MAX_LENGTH = 200;
const PRODUCT_DESCRIPTION_MAX_LENGTH = 2000;
const PRODUCT_CATEGORY_MAX_LENGTH = 100;
const PRODUCT_SKU_MAX_LENGTH = 64;
const PRODUCT_IMAGE_URL_MAX_LENGTH = 2048;
const PRODUCT_MAX_IMAGES = 10;
const MAX_OWNER_SEARCH_LEN = 100;

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseFiniteQueryNumber(value) {
  if (
    value === undefined ||
    value === null ||
    Array.isArray(value) ||
    typeof value === "object" ||
    typeof value === "boolean"
  ) {
    return null;
  }
  if (typeof value === "string" && value.trim() === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function getRequestBodyObject(body) {
  if (body === undefined) {
    return { valid: true, body: {} };
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, error: "Request body must be an object" };
  }
  return { valid: true, body };
}

function parseNonNegativeNumber(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    return value === 0 ? 0 : value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || /^0[xbo]/i.test(trimmed)) return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return num === 0 ? 0 : num;
  }
  return null;
}

function parseNonNegativeInteger(value) {
  const num = parseNonNegativeNumber(value);
  if (num === null || !Number.isInteger(num)) {
    return null;
  }
  return num;
}

function validateStringField(value, label, { maxLength, required = false } = {}) {
  if (typeof value !== "string") {
    return { error: `${label} must be a string` };
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    return { error: `${label} is required` };
  }
  if (trimmed.length > maxLength) {
    return { error: `${label} must be ${maxLength} characters or fewer` };
  }
  return { value: trimmed };
}

function isValidImageUrl(val) {
  if (val.startsWith("/") && !val.startsWith("//")) {
    return true;
  }
  if (!val.startsWith("http://") && !val.startsWith("https://")) {
    return false;
  }
  if (val.startsWith("http:///") || val.startsWith("https:///")) {
    return false;
  }
  try {
    const parsed = new URL(val);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function validateAndExtractImageInputs(body) {
  const extracted = {
    imageUrl: "",
    image: "",
    imagesProvided: false,
    images: [],
  };

  for (const key of ["imageUrl", "image"]) {
    if (hasOwn(body, key) && body[key] !== undefined) {
      const res = validateStringField(body[key], key, {
        maxLength: PRODUCT_IMAGE_URL_MAX_LENGTH,
      });
      if (res.error) return { error: res.error };
      if (res.value && !isValidImageUrl(res.value)) {
        return {
          error: "Image URL must be an http://, https://, or relative / path",
        };
      }
      extracted[key] = res.value;
    }
  }

  if (hasOwn(body, "images") && body.images !== undefined) {
    if (!Array.isArray(body.images)) {
      return { error: "images must be an array of strings" };
    }
    if (body.images.length > PRODUCT_MAX_IMAGES) {
      return { error: "At most 10 product images are allowed" };
    }
    extracted.imagesProvided = true;
    for (const item of body.images) {
      const res = validateStringField(item, "Image URL", {
        maxLength: PRODUCT_IMAGE_URL_MAX_LENGTH,
      });
      if (res.error) return { error: res.error };
      if (res.value) {
        if (!isValidImageUrl(res.value)) {
          return {
            error: "Image URL must be an http://, https://, or relative / path",
          };
        }
        extracted.images.push(res.value);
      }
    }
  }

  return extracted;
}

async function resolveSingleImageUrl(trimmedUrl, contextLabel) {
  if (trimmedUrl.startsWith("http://") || trimmedUrl.startsWith("https://")) {
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.hostname === "res.cloudinary.com") {
        return trimmedUrl;
      }
    } catch {}
    try {
      return await uploadToCloudinary(trimmedUrl, "logitrack/products");
    } catch (uploadErr) {
      console.warn(
        `Cloudinary import from URL failed on ${contextLabel}, using URL fallback:`,
        uploadErr.message
      );
      return trimmedUrl;
    }
  }
  return trimmedUrl;
}

/**
 * Resolve product images from uploaded file or validated body image inputs.
 */
async function resolveProductImages(
  file,
  imageInputs,
  { fallbackToDefault = false, contextLabel = "create" } = {}
) {
  if (file) {
    const secureUrl = await uploadToCloudinary(
      file.buffer,
      "logitrack/products"
    );
    return [secureUrl];
  }

  const singleRaw = imageInputs.imageUrl || imageInputs.image;
  if (singleRaw) {
    const resolved = await resolveSingleImageUrl(singleRaw, contextLabel);
    return [resolved];
  }

  if (imageInputs.imagesProvided) {
    if (imageInputs.images.length > 0) {
      const resolvedImages = [];
      for (const entry of imageInputs.images) {
        resolvedImages.push(await resolveSingleImageUrl(entry, contextLabel));
      }
      return resolvedImages;
    }
    return fallbackToDefault ? [DEFAULT_PRODUCT_IMAGE] : [];
  }

  return fallbackToDefault ? [DEFAULT_PRODUCT_IMAGE] : undefined;
}

async function findActiveProductBySku(ownerId, sku, excludeProductId = null) {
  const query = {
    ownerId,
    sku,
    isActive: true,
  };
  if (excludeProductId) {
    query._id = { $ne: excludeProductId };
  }
  return Product.findOne(query);
}

/**
 * Validate allowlisted product fields shared by createProduct and updateProduct.
 */
function validateCommonProductFields(body, { requireNamePrice = false } = {}) {
  const fields = {};

  if (hasOwn(body, "name") && body.name !== undefined) {
    const res = validateStringField(body.name, "Product name", {
      maxLength: PRODUCT_NAME_MAX_LENGTH,
      required: true,
    });
    if (res.error) return { error: res.error };
    fields.name = res.value;
  } else if (requireNamePrice) {
    return { error: "Product name is required" };
  }

  if (hasOwn(body, "description") && body.description !== undefined) {
    const res = validateStringField(body.description, "Description", {
      maxLength: PRODUCT_DESCRIPTION_MAX_LENGTH,
    });
    if (res.error) return { error: res.error };
    fields.description = res.value;
  }

  if (hasOwn(body, "price") && body.price !== undefined) {
    const parsedPrice = parseNonNegativeNumber(body.price);
    if (parsedPrice === null) {
      return { error: "Valid non-negative price is required" };
    }
    fields.price = parsedPrice;
  } else if (requireNamePrice) {
    return { error: "Valid non-negative price is required" };
  }

  if (hasOwn(body, "category") && body.category !== undefined) {
    const res = validateStringField(body.category, "Category", {
      maxLength: PRODUCT_CATEGORY_MAX_LENGTH,
    });
    if (res.error) return { error: res.error };
    fields.category = res.value || "general";
  }

  if (hasOwn(body, "minStock") && body.minStock !== undefined) {
    const parsedMinStock = parseNonNegativeInteger(body.minStock);
    if (parsedMinStock === null) {
      return { error: "Minimum stock must be a non-negative integer" };
    }
    fields.minStock = parsedMinStock;
  }

  if (hasOwn(body, "sku") && body.sku !== undefined) {
    const res = validateStringField(body.sku, "SKU", {
      maxLength: PRODUCT_SKU_MAX_LENGTH,
    });
    if (res.error) return { error: res.error };
    fields.sku = res.value;
  }

  const imageInputs = validateAndExtractImageInputs(body);
  if (imageInputs.error) {
    return { error: imageInputs.error };
  }

  return { fields, imageInputs };
}

async function sendRoleNotificationSafely(contextLabel, payload) {
  try {
    await createRoleNotification(payload);
  } catch (notifyErr) {
    console.warn(
      `[${contextLabel}] Notification creation failed:`,
      notifyErr?.message || notifyErr
    );
  }
}

function generateSkuString(name = "PRD") {
  const cleanPrefix =
    name.trim().replace(/[^a-zA-Z0-9]/g, "").slice(0, 3).toUpperCase() || "PRD";
  const chars = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let randomPart = "";
  for (let i = 0; i < 6; i++) {
    randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${cleanPrefix}-${randomPart}`;
}

// Generate a unique SKU for a business owner
exports.generateSku = async (req, res, next) => {
  try {
    const { name, prefix } = req.query;
    let basePrefix =
      prefix ||
      (name ? name.trim().replace(/[^a-zA-Z0-9]/g, "").slice(0, 3).toUpperCase() : "PRD");
    if (!basePrefix) basePrefix = "PRD";

    let generated = "";
    let isUnique = false;
    let attempts = 0;

    while (!isUnique && attempts < 10) {
      generated = generateSkuString(basePrefix);
      const existing = await Product.findOne({
        ownerId: req.user.id,
        sku: generated,
        isActive: true,
      });
      if (!existing) {
        isUnique = true;
      }
      attempts++;
    }

    res.json({ success: true, sku: generated });
  } catch (err) {
    next(err);
  }
};

// Upload a product image from file or URL to Cloudinary
exports.uploadProductImage = async (req, res, next) => {
  try {
    if (req.file) {
      const secureUrl = await uploadToCloudinary(
        req.file.buffer,
        "logitrack/products"
      );
      return res.json({ success: true, url: secureUrl });
    }

    const { imageUrl } = req.body;
    if (
      imageUrl &&
      (imageUrl.startsWith("http://") || imageUrl.startsWith("https://"))
    ) {
      // If already a Cloudinary asset, reuse directly
      if (imageUrl.includes("res.cloudinary.com")) {
        return res.json({ success: true, url: imageUrl });
      }

      const secureUrl = await uploadToCloudinary(
        imageUrl,
        "logitrack/products"
      );
      return res.json({ success: true, url: secureUrl });
    }

    return res.status(400).json({
      success: false,
      message: "Please upload an image file or provide a valid image URL",
    });
  } catch (err) {
    next(err);
  }
};

// Create a new product
exports.createProduct = async (req, res, next) => {
  try {
    const bodyCheck = getRequestBodyObject(req.body);
    if (!bodyCheck.valid) {
      return res
        .status(400)
        .json({ success: false, message: bodyCheck.error });
    }
    const { body } = bodyCheck;

    const validation = validateCommonProductFields(body, {
      requireNamePrice: true,
    });
    if (validation.error) {
      return res
        .status(400)
        .json({ success: false, message: validation.error });
    }

    let finalStock = 0;
    if (hasOwn(body, "stock") && body.stock !== undefined) {
      finalStock = parseNonNegativeInteger(body.stock);
      if (finalStock === null) {
        return res.status(400).json({
          success: false,
          message: "Stock must be a non-negative integer",
        });
      }
    }

    // Process and validate SKU
    let finalSku = validation.fields.sku || "";
    if (finalSku) {
      const existingSku = await findActiveProductBySku(req.user.id, finalSku);
      if (existingSku) {
        return res.status(400).json({
          success: false,
          message: `SKU '${finalSku}' already exists in your inventory. Please choose a unique SKU.`,
        });
      }
    } else {
      // Auto-generate a unique SKU
      let attempts = 0;
      let isUnique = false;
      while (!isUnique && attempts < 10) {
        finalSku = generateSkuString(validation.fields.name);
        const existing = await findActiveProductBySku(req.user.id, finalSku);
        if (!existing) {
          isUnique = true;
        }
        attempts++;
      }
    }

    // Process product images (file upload or validated URLs via Cloudinary)
    const finalImages = await resolveProductImages(
      req.file,
      validation.imageInputs,
      { fallbackToDefault: true, contextLabel: "create" }
    );

    const product = new Product({
      name: validation.fields.name,
      description: validation.fields.description ?? "",
      price: validation.fields.price,
      images: finalImages,
      category: validation.fields.category ?? "general",
      sku: finalSku,
      stock: finalStock,
      minStock: validation.fields.minStock ?? 5,
      ownerId: req.user.id,
    });

    await product.save();

    await InventoryHistory.create({
      ownerId: req.user.id,
      productId: product._id,
      productName: product.name,
      action: `Created product ${product.name}`,
      quantity: product.stock || 0,
      details: "New product added to inventory",
    });

    await sendRoleNotificationSafely("createProduct", {
      recipient: req.user.id,
      recipientRole: "Business Owner",
      type: "product-added",
      title: "Product added",
      message: `${product.name} was added to your catalog with SKU ${finalSku}.`,
      orderId: null,
      orderCode: null,
      metadata: {
        status: isLowStock(product.stock, product.minStock)
          ? "low-stock"
          : "active",
        sku: finalSku,
      },
    });

    if (isLowStock(product.stock, product.minStock)) {
      await sendRoleNotificationSafely("createProduct", {
        recipient: req.user.id,
        recipientRole: "Business Owner",
        type: "product-stock-low",
        title: "Product stock low",
        message: `${product.name} is below the minimum stock threshold.`,
        metadata: {
          stock: product.stock,
          minStock: product.minStock,
        },
      });
    }

    res.status(201).json({ success: true, data: product });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "Duplicate product attribute detected. Please check SKU.",
      });
    }
    next(err);
  }
};

// Get list of products with optional query filters
exports.getProducts = async (req, res, next) => {
  try {
    const { q, category, minPrice, maxPrice, inStock } = req.query || {};
    const filter = {};

    if (typeof q === "string") {
      const cleanQ = q.trim().slice(0, MAX_OWNER_SEARCH_LEN);
      if (cleanQ) {
        const searchRegex = new RegExp(escapeRegex(cleanQ), "i");
        filter.$or = [{ name: searchRegex }, { description: searchRegex }];
      }
    }
    if (typeof category === "string") {
      const cleanCategory = category.trim();
      if (cleanCategory) {
        filter.category = cleanCategory;
      }
    }
    const parsedMinPrice = parseFiniteQueryNumber(minPrice);
    if (parsedMinPrice !== null) {
      filter.price = { ...(filter.price || {}), $gte: parsedMinPrice };
    }
    const parsedMaxPrice = parseFiniteQueryNumber(maxPrice);
    if (parsedMaxPrice !== null) {
      filter.price = { ...(filter.price || {}), $lte: parsedMaxPrice };
    }
    if (inStock === "true") filter.stock = { $gt: 0 };

    const products = await Product.find({
      ...filter,
      ownerId: req.user.id,
      isActive: true,
    }).sort({ createdAt: -1 });
    res.json({ success: true, count: products.length, data: products });
  } catch (err) {
    next(err);
  }
};

// Get single product by id
exports.getProductById = async (req, res, next) => {
  try {
    const product = await Product.findOne({
      _id: req.params.id,
      ownerId: req.user.id,
    });
    if (!product)
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
};

// Update product
exports.updateProduct = async (req, res, next) => {
  try {
    const original = await Product.findOne({
      _id: req.params.id,
      ownerId: req.user.id,
    });
    if (!original) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    const bodyCheck = getRequestBodyObject(req.body);
    if (!bodyCheck.valid) {
      return res
        .status(400)
        .json({ success: false, message: bodyCheck.error });
    }

    const validation = validateCommonProductFields(bodyCheck.body, {
      requireNamePrice: false,
    });
    if (validation.error) {
      return res
        .status(400)
        .json({ success: false, message: validation.error });
    }

    const updates = {};
    for (const key of ["name", "description", "price", "category", "minStock"]) {
      if (hasOwn(validation.fields, key)) {
        updates[key] = validation.fields[key];
      }
    }

    if (hasOwn(validation.fields, "sku")) {
      const trimmedSku = validation.fields.sku;
      const hasOriginalSku =
        typeof original.sku === "string" && original.sku.trim().length > 0;

      if (!trimmedSku) {
        if (hasOriginalSku) {
          return res.status(400).json({
            success: false,
            message: "SKU cannot be empty",
          });
        }
      } else {
        if (trimmedSku !== original.sku) {
          const existingSku = await findActiveProductBySku(
            req.user.id,
            trimmedSku,
            req.params.id
          );
          if (existingSku) {
            return res.status(400).json({
              success: false,
              message: `SKU '${trimmedSku}' already exists in your inventory. Please choose a unique SKU.`,
            });
          }
        }
        updates.sku = trimmedSku;
      }
    }

    const resolvedImages = await resolveProductImages(
      req.file,
      validation.imageInputs,
      { fallbackToDefault: false, contextLabel: "update" }
    );
    if (resolvedImages !== undefined) {
      updates.images = resolvedImages;
    }

    if (Object.keys(updates).length === 0) {
      return res.json({ success: true, data: original });
    }

    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, ownerId: req.user.id },
      { $set: updates },
      { returnDocument: "after", runValidators: true }
    );
    if (!product) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    const originalLowStock = isLowStock(original.stock, original.minStock);
    const updatedLowStock = isLowStock(product.stock, product.minStock);

    if (updates.name && updates.name !== original.name) {
      await InventoryHistory.create({
        ownerId: req.user.id,
        productId: product._id,
        productName: product.name,
        action: `Renamed product from ${original.name} to ${product.name}`,
        quantity: 0,
        details: "Product metadata updated",
      });
    }

    await sendRoleNotificationSafely("updateProduct", {
      recipient: req.user.id,
      recipientRole: "Business Owner",
      type: "product-updated",
      title: "Product updated",
      message: `${product.name} was updated successfully.`,
      metadata: {
        updatedFields: Object.keys(updates),
      },
    });

    if (!originalLowStock && updatedLowStock) {
      await sendRoleNotificationSafely("updateProduct", {
        recipient: req.user.id,
        recipientRole: "Business Owner",
        type: "product-stock-low",
        title: "Product stock low",
        message: `${product.name} is below the minimum stock threshold.`,
        metadata: {
          stock: product.stock,
          minStock: product.minStock,
        },
      });
    }

    res.json({ success: true, data: product });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "Duplicate product attribute detected. Please check SKU.",
      });
    }
    next(err);
  }
};

// Delete product (soft-delete)
exports.deleteProduct = async (req, res, next) => {
  try {
    const product = await Product.findOne({
      _id: req.params.id,
      ownerId: req.user.id,
    });
    if (!product)
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });

    // soft delete to preserve history
    product.isActive = false;
    await product.save();

    await InventoryHistory.create({
      ownerId: req.user.id,
      productId: product._id,
      productName: product.name,
      action: `Deleted product ${product.name}`,
      quantity: 0,
      details: "Product removed from inventory",
    });

    res.json({ success: true, message: "Product removed" });
  } catch (err) {
    next(err);
  }
};

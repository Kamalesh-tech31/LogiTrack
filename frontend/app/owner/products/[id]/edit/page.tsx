"use client";

import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import {
  Upload,
  Link as LinkIcon,
  Sparkles,
  ArrowLeft,
  X,
  CheckCircle2,
  AlertCircle,
  Package,
  Image as ImageIcon,
} from "lucide-react";
import {
  fetchOwnerProductById,
  updateOwnerProduct,
  generateOwnerSku,
  uploadOwnerProductImage,
} from "@/lib/api";

const DEFAULT_IMAGE =
  "https://images.unsplash.com/photo-1580894908361-967195033215";

const PRODUCT_CATEGORIES = [
  { value: "Electronics", label: "Electronics" },
  { value: "Groceries", label: "Groceries & Food" },
  { value: "Clothing", label: "Apparel & Fashion" },
  { value: "Home & Kitchen", label: "Home & Kitchen" },
  { value: "Healthcare", label: "Healthcare & Pharmacy" },
  { value: "Automotive", label: "Automotive" },
  { value: "General", label: "General Goods" },
] as const;

function normalizeCategory(raw?: string | null): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "General";
  const matched = PRODUCT_CATEGORIES.find(
    (option) => option.value.toLowerCase() === trimmed.toLowerCase(),
  );
  return matched ? matched.value : trimmed;
}

function buildFallbackSku(productName: string): string {
  const prefix =
    productName
      .trim()
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(0, 3)
      .toUpperCase() || "PRD";
  const chars = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let rand = "";
  for (let i = 0; i < 6; i++) {
    rand += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${prefix}-${rand}`;
}

export default function EditProductPage() {
  const router = useRouter();
  const params = useParams();
  const rawId = params?.id;
  const id = Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const blobUrlRef = useRef<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generatingSku, setGeneratingSku] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState<number | string>(0);
  const [minStock, setMinStock] = useState<number | string>(5);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("General");

  const [imageInputMode, setImageInputMode] = useState<"device" | "url">("device");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [imageUrl, setImageUrl] = useState<string>("");
  const [initialImageUrl, setInitialImageUrl] = useState<string>("");

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!id) {
      setError("Missing product ID.");
      setLoading(false);
      return;
    }

    (async function load() {
      setLoading(true);
      setError(null);
      try {
        const p = await fetchOwnerProductById(id);
        if (!active) return;

        setName(p.name ?? "");
        setSku(p.sku ?? "");
        setPrice(p.price != null ? String(p.price) : "");
        setStock(
          typeof p.stock === "number" && Number.isFinite(p.stock)
            ? p.stock
            : Number(p.stock) || 0,
        );
        setMinStock(
          typeof p.minStock === "number" && Number.isFinite(p.minStock)
            ? p.minStock
            : 5,
        );
        setDescription(p.description ?? "");
        setCategory(normalizeCategory(p.category));

        const initialImg =
          Array.isArray(p.images) && p.images.length ? p.images[0] : "";
        if (initialImg) {
          setPreviewUrl(initialImg);
          setImageUrl(initialImg);
          setInitialImageUrl(initialImg);
        }
      } catch (err: unknown) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load product");
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [id]);

  async function handleGenerateSku() {
    setGeneratingSku(true);
    setError(null);
    try {
      const res = await generateOwnerSku(name);
      const nextSku = res?.sku || buildFallbackSku(name);
      setSku(nextSku);
      toast.success(`Generated SKU: ${nextSku}`);
    } catch {
      const localSku = buildFallbackSku(name);
      setSku(localSku);
      toast.success(`Generated SKU: ${localSku}`);
    } finally {
      setGeneratingSku(false);
    }
  }

  function revokeBlobPreview() {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const validTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!validTypes.includes(file.type)) {
      const msg = "Please select a valid image file (JPEG, PNG, or WEBP).";
      setError(msg);
      toast.error(msg);
      e.target.value = "";
      return;
    }

    if (file.size > 3 * 1024 * 1024) {
      const msg = "Image file size exceeds 3MB limit.";
      setError(msg);
      toast.error(msg);
      e.target.value = "";
      return;
    }

    setError(null);
    revokeBlobPreview();
    setSelectedFile(file);
    const localPreview = URL.createObjectURL(file);
    blobUrlRef.current = localPreview;
    setPreviewUrl(localPreview);
  }

  function handleClearImage() {
    revokeBlobPreview();
    setSelectedFile(null);
    setPreviewUrl("");
    setImageUrl("");
    setInitialImageUrl("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!id) return;

    if (!name.trim()) {
      setError("Product name is required.");
      return;
    }

    const rawPrice = String(price).trim();
    const numPrice = Number(rawPrice);
    if (!rawPrice || isNaN(numPrice) || numPrice < 0) {
      setError("Please specify a valid price.");
      return;
    }

    const rawMinStock = String(minStock).trim();
    const numMinStock = Number(rawMinStock);
    if (
      rawMinStock === "" ||
      !Number.isFinite(numMinStock) ||
      !Number.isInteger(numMinStock) ||
      numMinStock < 0
    ) {
      setError("Please specify a valid whole-number minimum stock threshold.");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      let finalImageUrl =
        previewUrl && !previewUrl.startsWith("blob:") ? previewUrl : "";

      if (imageInputMode === "device" && selectedFile) {
        const validTypes = ["image/jpeg", "image/png", "image/webp"];
        if (!validTypes.includes(selectedFile.type)) {
          throw new Error("Please select a valid image file (JPEG, PNG, or WEBP).");
        }
        if (selectedFile.size > 3 * 1024 * 1024) {
          throw new Error("Image file size exceeds 3MB limit.");
        }
        toast.loading("Uploading image to Cloudinary...", { id: "upload-toast" });
        const uploadRes = await uploadOwnerProductImage(selectedFile);
        toast.dismiss("upload-toast");

        if (!uploadRes?.url) {
          throw new Error("Failed to upload image to Cloudinary.");
        }
        finalImageUrl = uploadRes.url;
      } else if (imageInputMode === "url") {
        const trimmedUrl = imageUrl.trim();
        if (trimmedUrl) {
          if (
            !trimmedUrl.startsWith("http://") &&
            !trimmedUrl.startsWith("https://")
          ) {
            throw new Error(
              "Please enter a valid http:// or https:// image URL.",
            );
          }

          if (trimmedUrl.includes("res.cloudinary.com")) {
            finalImageUrl = trimmedUrl;
          } else if (trimmedUrl !== initialImageUrl) {
            toast.loading("Importing image to Cloudinary...", {
              id: "upload-toast",
            });
            const uploadRes = await uploadOwnerProductImage(trimmedUrl);
            toast.dismiss("upload-toast");

            if (!uploadRes?.url) {
              throw new Error("Failed to import image to Cloudinary.");
            }
            finalImageUrl = uploadRes.url;
          } else {
            finalImageUrl = trimmedUrl;
          }
        } else {
          finalImageUrl = "";
        }
      }

      const payload = {
        name: name.trim(),
        sku: sku.trim(),
        price: numPrice,
        minStock: numMinStock,
        description: description.trim(),
        category: category.trim() || "General",
        images: finalImageUrl ? [finalImageUrl] : [DEFAULT_IMAGE],
      };

      await updateOwnerProduct(id, payload);
      toast.success("Product updated successfully!");
      router.push("/owner/products");
    } catch (err: unknown) {
      toast.dismiss("upload-toast");
      const message =
        err instanceof Error ? err.message : "Failed to update product";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  const displayedPreview = imageInputMode === "url" ? imageUrl.trim() : previewUrl;
  const hasCustomCategory =
    category.trim() !== "" &&
    !PRODUCT_CATEGORIES.some((option) => option.value === category);

  if (loading) {
    return (
      <div className="p-8 text-center text-sm text-[#A1A1AA]">
        <span className="inline-block h-4 w-4 rounded-full border-2 border-[#F97316] border-t-transparent animate-spin mr-2" />
        <span>Loading product details...</span>
      </div>
    );
  }

  return (
    <div className="p-6 sm:p-8 max-w-4xl mx-auto space-y-8 min-w-0">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#2A2B30] min-w-0">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => router.back()}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#A1A1AA] hover:text-white transition mb-2 cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span>Back to Products</span>
          </button>
          <h1 className="text-3xl font-extrabold text-white font-display tracking-tight break-words">
            Edit Product
          </h1>
          <p className="text-xs text-[#A1A1AA] mt-1 break-words">
            Update product catalog information, pricing, and Cloudinary media.
          </p>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-8 min-w-0">
        {/* Main Form Cards */}
        <div className="grid gap-6 md:grid-cols-[1.2fr_0.8fr] min-w-0">
          {/* Left Column: Product Information */}
          <div className="space-y-5 rounded-3xl bg-[#1A1B1E] border border-[#2A2B30] p-6 shadow-sm min-w-0 overflow-hidden">
            <h2 className="text-base font-bold text-white font-display flex items-center gap-2 min-w-0">
              <Package size={18} className="text-[#F97316] shrink-0" />
              <span className="truncate">Product Details</span>
            </h2>

            {/* Product Name */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA] mb-2">
                Product Name *
              </label>
              <input
                type="text"
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full min-w-0 bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-sm text-[#F4F4F5] outline-none focus:border-[#F97316] transition"
              />
            </div>

            {/* SKU Input + Auto-Generator */}
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 mb-2 min-w-0">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA] truncate">
                  Stock Keeping Unit (SKU)
                </label>
                <button
                  type="button"
                  onClick={handleGenerateSku}
                  disabled={generatingSku}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FDBA74] hover:text-[#F97316] transition cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                >
                  <Sparkles size={13} className={generatingSku ? "animate-spin" : ""} />
                  <span>{generatingSku ? "Generating..." : "Generate SKU"}</span>
                </button>
              </div>
              <div className="relative flex items-center min-w-0">
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value.toUpperCase())}
                  className="w-full min-w-0 bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-sm font-mono text-[#F4F4F5] outline-none focus:border-[#F97316] transition pr-28"
                />
                <button
                  type="button"
                  onClick={handleGenerateSku}
                  disabled={generatingSku}
                  className="absolute right-2 px-3 py-1.5 rounded-xl bg-[#F97316]/15 hover:bg-[#F97316]/25 border border-[#F97316]/30 text-xs font-semibold text-[#FDBA74] transition cursor-pointer whitespace-nowrap"
                >
                  Auto-SKU
                </button>
              </div>
            </div>

            {/* Price & Stock Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
              <div className="min-w-0">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA] mb-2">
                  Price (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  required
                  className="w-full min-w-0 bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-sm text-[#F4F4F5] outline-none focus:border-[#F97316] transition font-mono"
                />
              </div>

              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA]">
                    Stock Quantity
                  </label>
                  <span className="text-[10px] uppercase tracking-wider text-[#71717A] font-semibold">
                    Read-only
                  </span>
                </div>
                <div
                  aria-readonly="true"
                  data-testid="readonly-stock"
                  className="w-full min-w-0 bg-[#111214]/60 border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-sm text-[#A1A1AA] font-mono cursor-not-allowed"
                >
                  {stock}
                </div>
                <p className="text-[11px] text-[#A1A1AA] mt-1.5 break-words">
                  Change stock from the{" "}
                  <Link
                    href="/owner/inventory"
                    className="text-[#FDBA74] hover:text-[#F97316] underline underline-offset-2 transition"
                  >
                    Inventory page
                  </Link>{" "}
                  (Restock or Adjust)
                </p>
              </div>
            </div>

            {/* Min Stock & Category Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
              <div className="min-w-0">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA] mb-2">
                  Low Stock Threshold
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                  required
                  className="w-full min-w-0 bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-sm text-[#F4F4F5] outline-none focus:border-[#F97316] transition font-mono"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA] mb-2">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-w-0 bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-sm text-[#F4F4F5] outline-none focus:border-[#F97316] transition cursor-pointer"
                >
                  {PRODUCT_CATEGORIES.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                  {hasCustomCategory && (
                    <option value={category}>{category}</option>
                  )}
                </select>
              </div>
            </div>

            {/* Description */}
            <div className="min-w-0">
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA] mb-2">
                Description
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full min-w-0 bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-sm text-[#F4F4F5] outline-none focus:border-[#F97316] transition resize-none break-words"
              />
            </div>
          </div>

          {/* Right Column: Product Image */}
          <div className="space-y-5 rounded-3xl bg-[#1A1B1E] border border-[#2A2B30] p-6 shadow-sm flex flex-col justify-between min-w-0 overflow-hidden">
            <div className="space-y-4 min-w-0">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#2A2B30]/60 min-w-0">
                <h2 className="text-base font-bold text-white font-display flex items-center gap-2 min-w-0">
                  <ImageIcon size={18} className="text-[#F97316] shrink-0" />
                  <span className="truncate">Product Image</span>
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#F97316]/10 border border-[#F97316]/25 text-[#FDBA74] shrink-0 whitespace-nowrap">
                  Cloudinary CDN
                </span>
              </div>

              {/* Two Input Methods Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-[#111214] border border-[#2A2B30] min-w-0">
                <button
                  type="button"
                  onClick={() => setImageInputMode("device")}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition cursor-pointer min-w-0 whitespace-nowrap ${
                    imageInputMode === "device"
                      ? "bg-[#F97316] text-white shadow-[0_0_12px_rgba(249,115,22,0.3)]"
                      : "text-[#A1A1AA] hover:text-white"
                  }`}
                >
                  <Upload size={14} className="shrink-0" />
                  <span className="truncate">Upload Device</span>
                </button>

                <button
                  type="button"
                  onClick={() => setImageInputMode("url")}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition cursor-pointer min-w-0 whitespace-nowrap ${
                    imageInputMode === "url"
                      ? "bg-[#F97316] text-white shadow-[0_0_12px_rgba(249,115,22,0.3)]"
                      : "text-[#A1A1AA] hover:text-white"
                  }`}
                >
                  <LinkIcon size={14} className="shrink-0" />
                  <span className="truncate">Image URL</span>
                </button>
              </div>

              {/* Option A: Upload from Device */}
              {imageInputMode === "device" && (
                <div className="space-y-3 min-w-0">
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />

                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-[#2A2B30] hover:border-[#F97316]/60 rounded-2xl p-6 text-center cursor-pointer transition bg-[#111214]/60 hover:bg-[#111214] group overflow-hidden"
                  >
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1A1B1E] border border-[#2A2B30] text-[#F97316] mx-auto mb-3 group-hover:scale-105 transition">
                      <Upload size={20} />
                    </div>
                    <p className="text-xs font-bold text-white break-words">
                      Click to replace image from device
                    </p>
                    <p className="text-[11px] text-[#A1A1AA] mt-1 break-words">
                      JPEG, PNG, WEBP up to 3MB
                    </p>
                  </div>
                </div>
              )}

              {/* Option B: Image URL */}
              {imageInputMode === "url" && (
                <div className="space-y-3 min-w-0">
                  <input
                    type="url"
                    placeholder="https://example.com/product-image.jpg"
                    value={imageUrl}
                    onChange={(e) => {
                      setImageUrl(e.target.value);
                      setPreviewUrl(e.target.value.trim());
                      if (selectedFile) {
                        revokeBlobPreview();
                        setSelectedFile(null);
                        if (fileInputRef.current) {
                          fileInputRef.current.value = "";
                        }
                      }
                    }}
                    className="w-full min-w-0 bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-3.5 text-xs text-[#F4F4F5] outline-none focus:border-[#F97316] transition"
                  />
                  <p className="text-[11px] text-[#A1A1AA] break-words">
                    Remote images are validated and securely imported to Cloudinary CDN.
                  </p>
                </div>
              )}

              {/* Image Preview Canvas */}
              {displayedPreview && (
                <div className="space-y-2 pt-2 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#A1A1AA] min-w-0">
                    <span className="font-semibold text-white truncate">Preview</span>
                    <button
                      type="button"
                      onClick={handleClearImage}
                      className="inline-flex items-center gap-1 text-[11px] text-red-400 hover:text-red-300 transition cursor-pointer shrink-0"
                    >
                      <X size={12} />
                      <span>Remove</span>
                    </button>
                  </div>

                  <div className="relative h-48 w-full rounded-2xl bg-black/40 border border-[#2A2B30] overflow-hidden flex items-center justify-center">
                    <img
                      src={displayedPreview || DEFAULT_IMAGE}
                      alt="Product preview"
                      className="w-full h-full object-contain"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Error Message */}
            {error && (
              <div className="p-3.5 rounded-2xl bg-red-950/40 border border-red-800/40 text-red-300 text-xs flex items-start gap-2 min-w-0 overflow-hidden">
                <AlertCircle size={16} className="shrink-0 text-red-400 mt-0.5" />
                <span className="min-w-0 break-words">{error}</span>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-wrap sm:flex-nowrap gap-3 pt-4 border-t border-[#2A2B30] min-w-0">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 min-w-0 py-3.5 px-6 rounded-2xl bg-[#F97316] hover:bg-[#EA580C] text-white font-bold text-sm transition cursor-pointer shadow-[0_0_20px_rgba(249,115,22,0.3)] disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <CheckCircle2 size={16} className="shrink-0" />
                <span>{saving ? "Saving Changes..." : "Save Changes"}</span>
              </button>

              <button
                type="button"
                onClick={() => router.back()}
                className="shrink-0 py-3.5 px-5 rounded-2xl bg-[#111214] hover:bg-[#2A2B30] border border-[#2A2B30] text-[#A1A1AA] hover:text-white text-sm font-semibold transition cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}

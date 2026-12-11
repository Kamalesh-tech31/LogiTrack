"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  History,
  Package,
  PackagePlus,
  Search,
  AlertCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  fetchOwnerInventory,
  fetchOwnerInventoryHistory,
  restockOwnerProduct,
  adjustOwnerStock,
  type InventoryProduct,
  type InventoryHistoryEntry,
} from "@/lib/api";
import { isLowStock } from "@/lib/inventory";

type StockDialogMode = "restock" | "adjust";

export default function InventoryPage() {
  const [query, setQuery] = useState("");
  const [inventory, setInventory] = useState<InventoryProduct[]>([]);
  const [historyEntries, setHistoryEntries] = useState<InventoryHistoryEntry[]>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedProduct, setSelectedProduct] =
    useState<InventoryProduct | null>(null);
  const [dialogMode, setDialogMode] = useState<StockDialogMode>("restock");
  const [quantityInput, setQuantityInput] = useState("1");
  const [noteInput, setNoteInput] = useState("");
  const [newStockInput, setNewStockInput] = useState("0");
  const [reasonInput, setReasonInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    let isFetching = false;

    async function fetchInventory(showLoading = true) {
      if (isFetching) return;
      isFetching = true;
      if (showLoading) {
        setLoading(true);
        setError(null);
      }

      try {
        const [products, history] = await Promise.all([
          fetchOwnerInventory(),
          fetchOwnerInventoryHistory(),
        ]);

        if (!isMounted) return;
        setInventory(Array.isArray(products) ? products : []);
        setHistoryEntries(Array.isArray(history) ? history : []);
      } catch (err: unknown) {
        if (isMounted && showLoading) {
          setError(
            err instanceof Error ? err.message : "Unable to load inventory data",
          );
        }
      } finally {
        isFetching = false;
        if (isMounted && showLoading) {
          setLoading(false);
        }
      }
    }

    void fetchInventory(true);

    const handleFocus = () => {
      void fetchInventory(false);
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      isMounted = false;
      window.removeEventListener("focus", handleFocus);
    };
  }, []);

  const openRestockDialog = (product: InventoryProduct) => {
    setSelectedProduct(product);
    setDialogMode("restock");
    setQuantityInput("1");
    setNoteInput("");
    setNewStockInput(String(product.stock));
    setReasonInput("");
    setFormError(null);
  };

  const closeDialog = () => {
    if (submitting) return;
    setSelectedProduct(null);
    setFormError(null);
  };

  const switchMode = (mode: StockDialogMode) => {
    setDialogMode(mode);
    setFormError(null);
    if (mode === "adjust" && selectedProduct) {
      setNewStockInput(String(selectedProduct.stock));
    }
  };

  const trimmedQty = quantityInput.trim();
  const parsedQty = /^\d+$/.test(trimmedQty) ? Number(trimmedQty) : NaN;
  const isQtyValid =
    Number.isInteger(parsedQty) && parsedQty >= 1 && parsedQty <= 100000;
  const trimmedNote = noteInput.trim();
  const isNoteValid = trimmedNote.length <= 200;

  const trimmedNewStock = newStockInput.trim();
  const parsedNewStock = /^\d+$/.test(trimmedNewStock)
    ? Number(trimmedNewStock)
    : NaN;
  const isNewStockValid =
    Number.isSafeInteger(parsedNewStock) && parsedNewStock >= 0;
  const trimmedReason = reasonInput.trim();
  const isReasonValid =
    trimmedReason.length >= 3 && trimmedReason.length <= 200;

  const restockPreviewStock =
    selectedProduct && isQtyValid ? selectedProduct.stock + parsedQty : null;
  const adjustNetDelta =
    selectedProduct && isNewStockValid
      ? parsedNewStock - selectedProduct.stock
      : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProduct || submitting) return;

    setFormError(null);

    if (dialogMode === "restock") {
      if (!isQtyValid) {
        setFormError("Enter a whole number between 1 and 100,000.");
        return;
      }
      if (!isNoteValid) {
        setFormError("Note must be 200 characters or fewer.");
        return;
      }
    } else {
      if (!isNewStockValid) {
        setFormError("Enter a non-negative whole number for new stock.");
        return;
      }
      if (!isReasonValid) {
        setFormError("Adjustment reason must be between 3 and 200 characters.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const result =
        dialogMode === "restock"
          ? await restockOwnerProduct(selectedProduct._id, {
              quantity: parsedQty,
              ...(trimmedNote ? { note: trimmedNote } : {}),
            })
          : await adjustOwnerStock(selectedProduct._id, {
              newStock: parsedNewStock,
              reason: trimmedReason,
            });

      setInventory((prev) =>
        prev.map((item) =>
          item._id === result.product._id
            ? { ...item, ...result.product }
            : item,
        ),
      );

      if (result.history) {
        setHistoryEntries((prev) => [
          result.history,
          ...prev.filter((entry) => entry._id !== result.history._id),
        ]);
      }

      toast.success(
        dialogMode === "restock"
          ? `Restocked ${result.product.name} (+${parsedQty})`
          : `Adjusted ${result.product.name} stock to ${result.product.stock}`,
      );

      setSelectedProduct(null);
      setFormError(null);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to update inventory stock";
      setFormError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const totalItems = inventory.reduce(
    (total, item) => total + (item.stock || 0),
    0,
  );
  const lowStockCount = inventory.filter(
    (item) => item.stock > 0 && isLowStock(item.stock, item.minStock),
  ).length;
  const outOfStockCount = inventory.filter((item) => item.stock === 0).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return inventory;
    return inventory.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.category && item.category.toLowerCase().includes(q)) ||
        (item.sku && item.sku.toLowerCase().includes(q)),
    );
  }, [inventory, query]);

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <p className="text-[11px] font-mono font-semibold uppercase tracking-[0.25em] text-[#A1A1AA]">
          Supply Chain Control
        </p>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight mt-1">
          Inventory Levels
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-2xl leading-relaxed">
          Track warehouse reserves, minimum safety stock thresholds, and recent stock adjustments.
        </p>
      </div>

      {/* 3 Metric Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Total Units in Stock
            </p>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#111214] border border-[#2A2B30] text-[#F97316]">
              <Package size={18} />
            </div>
          </div>
          <p className="mt-2 text-3xl font-extrabold text-white font-display truncate">
            {totalItems.toLocaleString()}
          </p>
          <p className="mt-3 text-xs text-[#A1A1AA]/80 border-t border-[#2A2B30]/60 pt-3 truncate">
            Across {inventory.length} listed SKUs
          </p>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Low Stock Warnings
            </p>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#111214] border border-[#2A2B30] text-amber-400">
              <AlertTriangle size={18} />
            </div>
          </div>
          <p className="mt-2 text-3xl font-extrabold text-white font-display truncate">
            {lowStockCount}
          </p>
          <p className="mt-3 text-xs text-[#A1A1AA]/80 border-t border-[#2A2B30]/60 pt-3 truncate">
            Items nearing minimum threshold
          </p>
        </div>

        <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A1A1AA] truncate">
              Out of Stock
            </p>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#111214] border border-[#2A2B30] text-red-400">
              <AlertCircle size={18} />
            </div>
          </div>
          <p className="mt-2 text-3xl font-extrabold text-white font-display truncate">
            {outOfStockCount}
          </p>
          <p className="mt-3 text-xs text-[#A1A1AA]/80 border-t border-[#2A2B30]/60 pt-3 truncate">
            Depleted items requiring replenishment
          </p>
        </div>
      </div>

      {/* Stock Levels Table Container */}
      <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-[#2A2B30]/60">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white font-display truncate">
              SKU Stock Breakdown
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5 truncate">
              Current storage quantity vs minimum reorder levels
            </p>
          </div>

          <div className="relative shrink-0">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]" />
            <input
              type="text"
              placeholder="Search by product name or SKU..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full sm:w-72 pl-10 pr-4 py-2 bg-[#111214] border border-[#2A2B30] rounded-2xl text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-xs text-[#A1A1AA]">
            Loading inventory records...
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-16 text-center space-y-2">
            <AlertCircle size={24} className="text-red-400" />
            <p className="text-sm font-bold text-white">Unable to load inventory</p>
            <p className="text-xs text-[#A1A1AA] break-words max-w-md">{error}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="bg-[#111214] border-b border-[#2A2B30] text-[#A1A1AA] uppercase tracking-wider font-semibold">
                <tr>
                  <th className="p-3.5 pl-4">Product Name</th>
                  <th className="p-3.5">Category</th>
                  <th className="p-3.5">Current Stock</th>
                  <th className="p-3.5">Min Safety Level</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2B30]/60">
                {filtered.map((item) => {
                  const isOut = item.stock === 0;
                  const isLow = item.stock > 0 && isLowStock(item.stock, item.minStock);

                  return (
                    <tr key={item._id} className="hover:bg-[#111214]/60 transition">
                      <td className="p-3.5 pl-4 max-w-[240px]">
                        <div className="min-w-0">
                          <p
                            className="font-bold text-white font-display truncate"
                            title={item.name}
                          >
                            {item.name}
                          </p>
                          {item.sku ? (
                            <p
                              className="text-[10px] font-mono text-[#A1A1AA] truncate mt-0.5"
                              title={item.sku}
                            >
                              SKU: {item.sku}
                            </p>
                          ) : null}
                        </div>
                      </td>
                      <td
                        className="p-3.5 text-[#A1A1AA] font-mono max-w-[150px] truncate"
                        title={item.category || "General"}
                      >
                        {item.category || "General"}
                      </td>
                      <td className="p-3.5 font-extrabold text-white font-display whitespace-nowrap">
                        {item.stock} units
                      </td>
                      <td className="p-3.5 text-[#A1A1AA] font-mono whitespace-nowrap">
                        {item.minStock} units
                      </td>
                      <td className="p-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                            isOut
                              ? "bg-red-500/10 text-red-400 border border-red-500/30"
                              : isLow
                                ? "bg-amber-500/10 text-amber-400 border border-amber-500/30"
                                : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isOut
                                ? "bg-red-400"
                                : isLow
                                  ? "bg-amber-400 animate-pulse"
                                  : "bg-emerald-400"
                            }`}
                          />
                          <span>{isOut ? "Out of Stock" : isLow ? "Low Stock" : "Optimal"}</span>
                        </span>
                      </td>
                      <td className="p-3.5 pr-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openRestockDialog(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F97316]/15 border border-[#F97316]/40 text-[11px] font-bold text-[#F97316] hover:bg-[#F97316] hover:text-white transition cursor-pointer shrink-0"
                        >
                          <PackagePlus size={13} />
                          <span>Restock</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {filtered.length === 0 && (
              <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-10 text-center text-[#A1A1AA] space-y-2 mt-4">
                <Package size={24} className="mx-auto text-[#A1A1AA]/40" />
                <p className="text-sm font-bold text-white">No inventory items matched</p>
                <p className="text-xs text-[#A1A1AA]">Adjust your search query.</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inventory History Section */}
      <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-2 pb-4 border-b border-[#2A2B30]/60">
          <History size={17} className="text-[#F97316] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white font-display truncate">
              Recent Inventory Adjustments
            </h2>
            <p className="text-xs text-[#A1A1AA] truncate">
              Audit trail of warehouse stock changes
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {historyEntries.slice(0, 10).map((entry) => {
            const entryTypeLabel =
              entry.type === "restock"
                ? "Restock"
                : entry.type === "adjustment"
                  ? "Adjustment"
                  : entry.type === "legacy"
                    ? "Legacy"
                    : null;
            const entryTypeBadgeClass =
              entry.type === "restock"
                ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                : entry.type === "adjustment"
                  ? "bg-blue-500/10 text-blue-400 border-blue-500/30"
                  : "bg-[#1A1B1E] text-[#A1A1AA] border-[#2A2B30]";
            const hasStockTransition =
              typeof entry.previousStock === "number" &&
              typeof entry.newStock === "number";
            const qty = Number(entry.quantity || 0);
            const qtyColorClass =
              qty > 0
                ? "text-emerald-400"
                : qty < 0
                  ? "text-red-400"
                  : "text-[#A1A1AA]";
            const qtyText = qty > 0 ? `+${qty}` : String(qty);
            const description =
              entry.note?.trim() ||
              entry.details?.trim() ||
              "Stock quantity updated";
            const dateValue = entry.timestamp || entry.createdAt;

            return (
              <div
                key={entry._id}
                className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <p
                      className="text-xs font-bold text-white truncate max-w-full"
                      title={entry.productName}
                    >
                      {entry.productName}
                    </p>
                    {entryTypeLabel && (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${entryTypeBadgeClass}`}
                      >
                        {entryTypeLabel}
                      </span>
                    )}
                    {entry.action && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#1A1B1E] border border-[#2A2B30] text-[10px] font-mono text-[#A1A1AA] max-w-full truncate">
                        {entry.action}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#A1A1AA] break-words">
                    {description}
                  </p>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 text-xs shrink-0">
                  {hasStockTransition && (
                    <span className="font-mono text-[11px] text-[#A1A1AA] bg-[#1A1B1E] border border-[#2A2B30] px-2 py-0.5 rounded-lg shrink-0">
                      {entry.previousStock} → {entry.newStock}
                    </span>
                  )}
                  <span className={`font-mono font-bold shrink-0 ${qtyColorClass}`}>
                    {qtyText} units
                  </span>
                  <span className="text-[#A1A1AA] font-mono text-[10px] shrink-0">
                    {dateValue ? new Date(dateValue).toLocaleDateString() : "—"}
                  </span>
                </div>
              </div>
            );
          })}

          {historyEntries.length === 0 && (
            <div className="p-8 text-center text-xs text-[#A1A1AA]">
              No stock adjustment history on record yet.
            </div>
          )}
        </div>
      </div>

      {/* Restock & Adjust Stock Dialog */}
      <Dialog
        open={Boolean(selectedProduct)}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <DialogContent className="bg-[#1A1B1E] border border-[#2A2B30] text-[#F4F4F5] rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white font-display text-lg">
              {dialogMode === "restock" ? "Restock Inventory" : "Adjust Stock"}
            </DialogTitle>
            <DialogDescription className="text-xs text-[#A1A1AA]">
              Update inventory levels directly without re-entering product details.
            </DialogDescription>
          </DialogHeader>

          {selectedProduct && (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Product Summary */}
              <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] p-4 space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-3 min-w-0">
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-[#A1A1AA]">
                      Product
                    </p>
                    <p
                      className="text-sm font-bold text-white font-display truncate"
                      title={selectedProduct.name}
                    >
                      {selectedProduct.name}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-[#A1A1AA]">
                      Current Stock
                    </p>
                    <p className="text-sm font-extrabold text-white font-display">
                      {selectedProduct.stock}{" "}
                      {selectedProduct.stock === 1 ? "unit" : "units"}
                    </p>
                  </div>
                </div>
                <div className="pt-2 border-t border-[#2A2B30]/60 flex items-center justify-between gap-2 text-xs min-w-0">
                  <span className="text-[#A1A1AA] shrink-0">SKU</span>
                  <span
                    className="font-mono text-white truncate"
                    title={selectedProduct.sku?.trim() || "—"}
                  >
                    {selectedProduct.sku?.trim() || "—"}
                  </span>
                </div>
              </div>

              {/* Mode Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#111214] border border-[#2A2B30]">
                <button
                  type="button"
                  onClick={() => switchMode("restock")}
                  disabled={submitting}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                    dialogMode === "restock"
                      ? "bg-[#F97316] text-white shadow-sm"
                      : "text-[#A1A1AA] hover:text-white"
                  }`}
                >
                  Restock
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("adjust")}
                  disabled={submitting}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                    dialogMode === "adjust"
                      ? "bg-[#F97316] text-white shadow-sm"
                      : "text-[#A1A1AA] hover:text-white"
                  }`}
                >
                  Adjust stock
                </button>
              </div>

              {dialogMode === "restock" ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="restock-quantity"
                      className="block text-xs font-semibold text-[#F4F4F5]"
                    >
                      Quantity to add (1 – 100,000)
                    </label>
                    <input
                      id="restock-quantity"
                      type="number"
                      min={1}
                      max={100000}
                      step={1}
                      inputMode="numeric"
                      value={quantityInput}
                      onChange={(e) => setQuantityInput(e.target.value)}
                      disabled={submitting}
                      className="w-full bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-2.5 text-sm text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition"
                      placeholder="Enter units received"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="restock-note"
                        className="font-semibold text-[#F4F4F5]"
                      >
                        Note (optional)
                      </label>
                      <span className="text-[10px] font-mono text-[#A1A1AA]">
                        {trimmedNote.length}/200
                      </span>
                    </div>
                    <textarea
                      id="restock-note"
                      rows={2}
                      maxLength={200}
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      disabled={submitting}
                      placeholder="Supplier invoice, batch number, or restock note..."
                      className="w-full bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-2.5 text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition resize-none"
                    />
                  </div>

                  <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] px-4 py-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#A1A1AA]">
                      New stock:{" "}
                      <strong className="text-white font-display">
                        {restockPreviewStock !== null
                          ? `${restockPreviewStock} ${restockPreviewStock === 1 ? "unit" : "units"}`
                          : "—"}
                      </strong>
                    </span>
                    {isQtyValid && (
                      <span className="font-mono font-bold text-emerald-400 shrink-0">
                        +{parsedQty}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adjust-new-stock"
                      className="block text-xs font-semibold text-[#F4F4F5]"
                    >
                      New stock level
                    </label>
                    <input
                      id="adjust-new-stock"
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      value={newStockInput}
                      onChange={(e) => setNewStockInput(e.target.value)}
                      disabled={submitting}
                      className="w-full bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-2.5 text-sm text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition"
                      placeholder="Enter non-negative integer"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="adjust-reason"
                        className="font-semibold text-[#F4F4F5]"
                      >
                        Reason (required, 3–200 chars)
                      </label>
                      <span className="text-[10px] font-mono text-[#A1A1AA]">
                        {trimmedReason.length}/200
                      </span>
                    </div>
                    <textarea
                      id="adjust-reason"
                      rows={2}
                      maxLength={200}
                      value={reasonInput}
                      onChange={(e) => setReasonInput(e.target.value)}
                      disabled={submitting}
                      placeholder="Cycle count reconciliation, damaged units, audit..."
                      className="w-full bg-[#111214] border border-[#2A2B30] rounded-2xl px-4 py-2.5 text-xs text-white placeholder-[#A1A1AA]/60 focus:outline-none focus:border-[#F97316]/60 transition resize-none"
                    />
                  </div>

                  <div className="rounded-2xl border border-[#2A2B30] bg-[#111214] px-4 py-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#A1A1AA]">
                      New stock:{" "}
                      <strong className="text-white font-display">
                        {isNewStockValid
                          ? `${parsedNewStock} ${parsedNewStock === 1 ? "unit" : "units"}`
                          : "—"}
                      </strong>
                    </span>
                    {adjustNetDelta !== null && (
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          adjustNetDelta > 0
                            ? "text-emerald-400"
                            : adjustNetDelta < 0
                              ? "text-red-400"
                              : "text-[#A1A1AA]"
                        }`}
                      >
                        {adjustNetDelta > 0
                          ? `+${adjustNetDelta}`
                          : adjustNetDelta}{" "}
                        net
                      </span>
                    )}
                  </div>
                </div>
              )}

              {formError && (
                <p className="text-xs text-red-400 break-words">{formError}</p>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeDialog}
                  disabled={submitting}
                  className="px-4 py-2.5 rounded-2xl bg-[#111214] border border-[#2A2B30] text-xs font-semibold text-[#A1A1AA] hover:text-white transition cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    (dialogMode === "restock"
                      ? !isQtyValid || !isNoteValid
                      : !isNewStockValid || !isReasonValid)
                  }
                  className="px-5 py-2.5 rounded-2xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_12px_rgba(249,115,22,0.3)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitting
                    ? "Saving..."
                    : dialogMode === "restock"
                      ? "Confirm Restock"
                      : "Save Adjustment"}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

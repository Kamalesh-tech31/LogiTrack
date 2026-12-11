const mongoose = require("mongoose");
const Product = require("../models/product");
const InventoryHistory = require("../models/InventoryHistory");
const { createRoleNotification } = require("../services/notificationService");
const { isLowStock } = require("../utils/inventory");

// Fetch inventory overview
exports.getInventory = async (req, res, next) => {
  try {
    const products = await Product.find({
      ownerId: req.user.id,
      isActive: true,
    }).select("name sku stock minStock price category");
    const totalItems = products.reduce((sum, p) => sum + p.stock, 0);
    res.json({
      success: true,
      count: products.length,
      totalItems,
      data: products.map((p) => ({
        ...p.toObject(),
        isLowStock: isLowStock(p.stock, p.minStock),
      })),
    });
  } catch (err) {
    next(err);
  }
};

// Fetch low stock items
exports.getLowStock = async (req, res, next) => {
  try {
    const products = await Product.find({
      ownerId: req.user.id,
      isActive: true,
    }).select("name stock minStock");
    const low = products.filter((p) => isLowStock(p.stock, p.minStock));
    res.json({ success: true, count: low.length, data: low });
  } catch (err) {
    next(err);
  }
};
// Fetch inventory history
exports.getHistory = async (req, res, next) => {
  try {
    const entries = await InventoryHistory.find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .select("productId productName type action quantity previousStock newStock note details timestamp createdAt");

    res.json({ success: true, count: entries.length, data: entries });
  } catch (err) {
    next(err);
  }
};

// Atomically restock a product
exports.restockProduct = async (req, res, next) => {
  try {
    const { productId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    const { quantity, note } = req.body || {};
    if (
      typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100000
    ) {
      return res.status(400).json({
        success: false,
        message: "Quantity must be an integer between 1 and 100000",
      });
    }

    let trimmedNote = "";
    if (note !== undefined && note !== null) {
      if (typeof note !== "string" || note.trim().length > 200) {
        return res.status(400).json({
          success: false,
          message: "Note must be a string up to 200 characters",
        });
      }
      trimmedNote = note.trim();
    }

    const updatedProduct = await Product.findOneAndUpdate(
      { _id: productId, ownerId: req.user.id, isActive: true },
      { $inc: { stock: quantity } },
      { returnDocument: "after" }
    );

    if (!updatedProduct) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    const newStock = updatedProduct.stock;
    const previousStock = newStock - quantity;
    const now = new Date();

    const historyEntry = await InventoryHistory.create({
      ownerId: req.user.id,
      productId: updatedProduct._id,
      productName: updatedProduct.name,
      type: "restock",
      action: `Restocked ${quantity}`,
      quantity,
      previousStock,
      newStock,
      note: trimmedNote,
      details: trimmedNote || `Restocked ${quantity} unit(s)`,
      timestamp: now,
    });

    res.status(200).json({
      success: true,
      data: { product: updatedProduct, history: historyEntry },
      product: updatedProduct,
      history: historyEntry,
    });
  } catch (err) {
    next(err);
  }
};

// Atomically adjust product stock with a required reason
exports.adjustStock = async (req, res, next) => {
  try {
    const { productId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    const { newStock, reason } = req.body || {};
    if (
      typeof newStock !== "number" ||
      !Number.isInteger(newStock) ||
      !Number.isSafeInteger(newStock) ||
      newStock < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "newStock must be a non-negative integer",
      });
    }

    if (typeof reason !== "string") {
      return res.status(400).json({
        success: false,
        message: "Reason is required and must be 3 to 200 characters",
      });
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3 || trimmedReason.length > 200) {
      return res.status(400).json({
        success: false,
        message: "Reason is required and must be 3 to 200 characters",
      });
    }

    const prevProduct = await Product.findOneAndUpdate(
      { _id: productId, ownerId: req.user.id, isActive: true },
      { $set: { stock: newStock } },
      { returnDocument: "before" }
    );

    if (!prevProduct) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    const previousStock = prevProduct.stock;
    const delta = newStock - previousStock;

    if (
      !isLowStock(previousStock, prevProduct.minStock) &&
      isLowStock(newStock, prevProduct.minStock)
    ) {
      try {
        await createRoleNotification({
          recipient: req.user.id,
          recipientRole: "Business Owner",
          type: "product-stock-low",
          title: "Product stock low",
          message: `${prevProduct.name} is below the minimum stock threshold.`,
          metadata: {
            stock: newStock,
            minStock: prevProduct.minStock,
            action: `Adjusted stock to ${newStock}`,
          },
        });
      } catch (notifyErr) {
        console.warn(
          "[adjustStock] Notification creation failed:",
          notifyErr?.message || notifyErr
        );
      }
    }

    const now = new Date();
    const historyEntry = await InventoryHistory.create({
      ownerId: req.user.id,
      productId: prevProduct._id,
      productName: prevProduct.name,
      type: "adjustment",
      action: `Adjusted stock to ${newStock}`,
      quantity: delta,
      previousStock,
      newStock,
      note: trimmedReason,
      details: trimmedReason,
      timestamp: now,
    });

    const updatedProduct = { ...prevProduct.toObject(), stock: newStock };

    res.status(200).json({
      success: true,
      data: { product: updatedProduct, history: historyEntry },
      product: updatedProduct,
      history: historyEntry,
    });
  } catch (err) {
    next(err);
  }
};

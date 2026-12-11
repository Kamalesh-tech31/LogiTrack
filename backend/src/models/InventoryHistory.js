const mongoose = require("mongoose");

const inventoryHistorySchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    productName: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: ["restock", "adjustment", "legacy"],
      default: "legacy",
    },
    action: {
      type: String,
      required: true,
    },
    quantity: {
      type: Number,
      default: 0,
    },
    previousStock: {
      type: Number,
    },
    newStock: {
      type: Number,
    },
    note: {
      type: String,
      default: "",
    },
    details: {
      type: String,
      default: "",
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("InventoryHistory", inventoryHistorySchema);

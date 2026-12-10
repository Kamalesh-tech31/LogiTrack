const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/product");
const { isLowStock } = require("../utils/inventory");

const ACTIVE_ORDER_STATUS_FILTER = { $nin: ["cancelled", "failed", "returned"] };
const REVENUE_ORDER_STATUS_FILTER = { $in: ["delivered", "completed"] };
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Aggregate total, last-30-day, and previous-30-day order counts and revenue
 * for a single product owner using the supplied status filter and date expression.
 *
 * @param {mongoose.Types.ObjectId} ownerObjectId
 * @param {object} options
 * @param {object} options.statusFilter MongoDB match filter for Order.status
 * @param {string|object} options.periodDateExpr Aggregation expression for the order timestamp
 * @param {Date} options.last30Start Start of the recent 30-day window (inclusive)
 * @param {Date} options.prev30Start Start of the prior 30-day window (inclusive)
 * @returns {Promise<{
 *   totalRevenue: number,
 *   totalOrders: number,
 *   last30Revenue: number,
 *   last30Orders: number,
 *   prev30Revenue: number,
 *   prev30Orders: number,
 * }>}
 */
async function aggregateOrderWindowStats(
  ownerObjectId,
  { statusFilter, periodDateExpr, last30Start, prev30Start }
) {
  const isLast30 = { $gte: ["$periodDate", last30Start] };
  const isPrev30 = {
    $and: [
      { $gte: ["$periodDate", prev30Start] },
      { $lt: ["$periodDate", last30Start] },
    ],
  };

  const [stats] = await Order.aggregate([
    { $match: { status: statusFilter } },
    { $unwind: "$items" },
    {
      $lookup: {
        from: "products",
        localField: "items.product",
        foreignField: "_id",
        as: "product",
      },
    },
    { $unwind: "$product" },
    { $match: { "product.ownerId": ownerObjectId } },
    {
      $group: {
        _id: "$_id",
        orderRevenue: {
          $sum: { $multiply: ["$items.price", "$items.quantity"] },
        },
        periodDate: { $first: periodDateExpr },
      },
    },
    {
      $group: {
        _id: null,
        totalRevenue: { $sum: "$orderRevenue" },
        totalOrders: { $sum: 1 },
        last30Revenue: {
          $sum: { $cond: [isLast30, "$orderRevenue", 0] },
        },
        last30Orders: {
          $sum: { $cond: [isLast30, 1, 0] },
        },
        prev30Revenue: {
          $sum: { $cond: [isPrev30, "$orderRevenue", 0] },
        },
        prev30Orders: {
          $sum: { $cond: [isPrev30, 1, 0] },
        },
      },
    },
  ]);

  return {
    totalRevenue: stats?.totalRevenue || 0,
    totalOrders: stats?.totalOrders || 0,
    last30Revenue: stats?.last30Revenue || 0,
    last30Orders: stats?.last30Orders || 0,
    prev30Revenue: stats?.prev30Revenue || 0,
    prev30Orders: stats?.prev30Orders || 0,
  };
}

/**
 * Partition active products into mutually exclusive stock buckets.
 *
 * @param {Array<{ stock?: number, minStock?: number }>} products
 * @returns {{
 *   totalProducts: number,
 *   noStockCount: number,
 *   lowStockCount: number,
 *   healthyCount: number,
 * }}
 */
function summarizeProductStock(products) {
  let noStockCount = 0;
  let lowStockCount = 0;
  let healthyCount = 0;

  for (const product of products) {
    if (typeof product.stock !== "number") continue;
    if (product.stock <= 0) {
      noStockCount += 1;
    } else if (isLowStock(product.stock, product.minStock)) {
      lowStockCount += 1;
    } else {
      healthyCount += 1;
    }
  }

  return {
    totalProducts: products.length,
    noStockCount,
    lowStockCount,
    healthyCount,
  };
}

// Aggregated analytics
exports.getAnalytics = async (req, res, next) => {
  try {
    const ownerId = req.user?.id;
    if (!ownerId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const ownerObjectId = new mongoose.Types.ObjectId(ownerId);
    const now = new Date();
    const last30Start = new Date(now.getTime() - 30 * MS_PER_DAY);
    const prev30Start = new Date(now.getTime() - 60 * MS_PER_DAY);
    const effectiveDeliveredAt = { $ifNull: ["$deliveredAt", "$updatedAt"] };

    const [activeStats, deliveredStats, products] = await Promise.all([
      aggregateOrderWindowStats(ownerObjectId, {
        statusFilter: ACTIVE_ORDER_STATUS_FILTER,
        periodDateExpr: "$createdAt",
        last30Start,
        prev30Start,
      }),
      aggregateOrderWindowStats(ownerObjectId, {
        statusFilter: REVENUE_ORDER_STATUS_FILTER,
        periodDateExpr: effectiveDeliveredAt,
        last30Start,
        prev30Start,
      }),
      Product.find({ ownerId: ownerObjectId, isActive: true })
        .select("stock minStock")
        .lean(),
    ]);

    const lastRevenue = deliveredStats.last30Revenue;
    const prevRevenue = deliveredStats.prev30Revenue;
    let growth = 0;
    if (prevRevenue === 0) growth = lastRevenue === 0 ? 0 : 100;
    else growth = ((lastRevenue - prevRevenue) / prevRevenue) * 100;

    const { totalProducts, noStockCount, lowStockCount, healthyCount } =
      summarizeProductStock(products);

    res.json({
      success: true,
      data: {
        totalRevenue: deliveredStats.totalRevenue,
        totalOrders: activeStats.totalOrders,
        totalDeliveredOrders: deliveredStats.totalOrders,
        salesGrowthPercent: Number(growth.toFixed(2)),
        lowStockCount,
        totalProducts,
        healthyCount,
        noStockCount,
        last30Revenue: lastRevenue,
        prev30Revenue: prevRevenue,
        last30Orders: activeStats.last30Orders,
        prev30Orders: activeStats.prev30Orders,
        last30DeliveredOrders: deliveredStats.last30Orders,
        prev30DeliveredOrders: deliveredStats.prev30Orders,
      },
    });
  } catch (err) {
    next(err);
  }
};

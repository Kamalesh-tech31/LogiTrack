const Order = require("../models/Order")

const EXCLUDED_ORDER_STATUSES = new Set(["cancelled", "failed", "returned"])
const SPENDING_STATUSES = new Set(["delivered", "completed"])

function getMonthKey(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  return `${year}-${month}`
}

function getMonthLabel(monthKey) {
  const [year, month] = monthKey.split("-").map(Number)
  return new Date(year, month - 1, 1).toLocaleString("en-US", {
    month: "short",
    year: "2-digit",
  })
}

async function buildCustomerAnalyticsSummary(userId) {
  const orders = await Order.find({ customerId: userId }).sort({ createdAt: 1 })

  const activeOrders = orders.filter((order) => {
    const status = String(order.status || "").toLowerCase()
    return !EXCLUDED_ORDER_STATUSES.has(status)
  })
  const totalOrders = activeOrders.length
  const deliveredOrders = orders.filter((order) => {
    const status = String(order.status || "").toLowerCase()
    return status === "delivered"
  }).length
  const completedOrders = orders.filter((order) => {
    const status = String(order.status || "").toLowerCase()
    return status === "completed"
  }).length
  const pendingOrders = orders.filter((order) => {
    const status = String(order.status || "").toLowerCase()
    return status === "pending" || status === "processing" || status === "assigned"
  }).length
  const shippedOrders = orders.filter((order) => {
    const status = String(order.status || "").toLowerCase()
    return status === "shipped" || status === "out-for-delivery"
  }).length

  const totalSpending = orders.reduce((sum, order) => {
    const status = String(order.status || "").toLowerCase()
    return SPENDING_STATUSES.has(status) ? sum + Number(order.totalPrice || 0) : sum
  }, 0)

  const monthlyMap = new Map()
  const spendingMap = new Map()
  const statusMap = new Map([
    ["pending", 0],
    ["processing", 0],
    ["assigned", 0],
    ["shipped", 0],
    ["out-for-delivery", 0],
    ["delivered", 0],
    ["completed", 0],
    ["cancelled", 0],
    ["failed", 0],
    ["returned", 0],
  ])

  orders.forEach((order) => {
    const status = String(order.status || "pending").toLowerCase()
    statusMap.set(status, (statusMap.get(status) || 0) + 1)

    if (!EXCLUDED_ORDER_STATUSES.has(status)) {
      const createdAt = new Date(order.createdAt || order.updatedAt || Date.now())
      const monthKey = getMonthKey(createdAt)
      monthlyMap.set(monthKey, (monthlyMap.get(monthKey) || 0) + 1)
    }

    if (SPENDING_STATUSES.has(status)) {
      const spendDate = new Date(
        order.deliveredAt || order.updatedAt || order.createdAt || Date.now()
      )
      const spendMonthKey = getMonthKey(spendDate)
      spendingMap.set(
        spendMonthKey,
        (spendingMap.get(spendMonthKey) || 0) + Number(order.totalPrice || 0)
      )
    }
  })

  const lastSixMonths = []
  const cursor = new Date()
  cursor.setDate(1)
  cursor.setHours(0, 0, 0, 0)
  for (let index = 5; index >= 0; index -= 1) {
    const date = new Date(cursor.getFullYear(), cursor.getMonth() - index, 1)
    const monthKey = getMonthKey(date)
    lastSixMonths.push(monthKey)
  }

  const monthlyStats = lastSixMonths.map((monthKey) => ({
    month: getMonthLabel(monthKey),
    monthKey,
    orders: monthlyMap.get(monthKey) || 0,
    spending: spendingMap.get(monthKey) || 0,
  }))

  const orderStatusDistribution = Array.from(statusMap.entries())
    .filter(([, value]) => value > 0)
    .map(([name, value]) => ({
      name,
      value,
    }))

  return {
    totalOrders,
    deliveredOrders,
    completedOrders,
    pendingOrders,
    shippedOrders,
    totalSpending,
    monthlyStats,
    orderStatusDistribution,
  }
}

exports.getCustomerAnalyticsSummary = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id
    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    const summary = await buildCustomerAnalyticsSummary(userId)
    res.status(200).json(summary)
  } catch (error) {
    res.status(500).json({ message: "Failed to load customer analytics", error: error.message })
  }
}

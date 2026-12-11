const express = require("express");
const mongoose = require("mongoose");
const deliveryAgentRoutes = require("./routes/deliveryAgents");
const adminRoutes = require("./routes/adminRoutes");

/* =========================
   Middleware Imports
========================= */
const helmet = require("helmet");
const corsConfig = require("./middleware/corsConfig");
const errorHandler = require("./middleware/errorHandler");
const requestLogger = require("./middleware/requestLogger");
const { globalLimiter } = require("./middleware/rateLimiter");

/* =========================
   Customer Routes
========================= */
const customerProductRoutes = require("./routes/customerProductRoutes");
const customerOrderRoutes = require("./routes/customerOrderRoutes");
const deliveryTrackingRoutes = require("./routes/deliveryTrackingRoutes");
const customerAnalyticsRoutes = require("./routes/customerAnalyticsRoutes");

/* =========================
   Admin / Delivery Routes
========================= */
const productRoutes = require("./routes/productRoutes");
const orderRoutes = require("./routes/orderRoutes");
const inventoryRoutes = require("./routes/inventoryRoutes");
const deliveryRoutes = require("./routes/deliveries");
const analyticsRoutes = require("./routes/analyticsRoutes");
const authRoutes = require("./routes/authRoutes");
const notificationRoutes = require("./routes/notificationRoutes");

/* =========================
   App Setup
========================= */
const app = express();

function resolveTrustProxy(rawSetting) {
  const normalized = String(rawSetting ?? "").trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return 1;
  }
  if (
    normalized === "" ||
    normalized === "false" ||
    normalized === "0" ||
    normalized === "off"
  ) {
    return false;
  }
  const numericHops = Number(normalized);
  if (Number.isInteger(numericHops) && numericHops > 0) {
    return numericHops;
  }
  return String(rawSetting).trim();
}

// Trust proxy configuration for reverse proxies / load balancers (defaults to OFF)
app.set("trust proxy", resolveTrustProxy(process.env.TRUST_PROXY));
app.resolveTrustProxy = resolveTrustProxy;

/* =========================
   Global Middleware
========================= */
app.use(corsConfig);

app.use(helmet());

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

app.use(globalLimiter);

app.use(requestLogger);

/* =========================
   Health Routes
========================= */
app.get("/health", (req, res) => {
  if (mongoose.connection.readyState === 1) {
    return res.status(200).json({
      status: "ok",
      db: "connected",
      uptime: process.uptime(),
    });
  }
  return res.status(503).json({
    status: "degraded",
    db: "disconnected",
  });
});

app.get("/", (req, res) => {
  res.send("Backend Running");
});

/* =========================
   Authentication Routes
========================= */
app.use("/api/auth", authRoutes);

/* =========================
   Customer APIs
========================= */
app.use("/api/customer/products", customerProductRoutes);
app.use("/api/customer/orders", customerOrderRoutes);
app.use("/api/delivery", deliveryTrackingRoutes);
app.use("/api/customer/analytics", customerAnalyticsRoutes);

/* =========================
   Admin / Delivery APIs
========================= */
app.use("/api/products", productRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/deliveries", deliveryRoutes);
app.use("/api/delivery-agents", deliveryAgentRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/admin", adminRoutes);

/* =========================
   404 Handler
========================= */
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

/* =========================
   Error Handler
========================= */
app.use(errorHandler);

module.exports = app;

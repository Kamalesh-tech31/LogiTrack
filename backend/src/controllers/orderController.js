const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/product");
const User = require("../models/User");
const { createOrderEventNotifications } = require("../services/notificationService");
const { isBusinessOwner } = require("../services/deliveryOtpService");
const { geocodeAddress } = require("../services/geocodingService");

// Helper to generate orderId
const generateOrderId = () =>
  `ORD-${Date.now()}-${Math.floor(Math.random() * 9000) + 1000}`;

// Helper to restore reserved product stock at most once on failed order creation
const rollbackReservedItems = async (reservedItems) => {
  const toRestore = reservedItems.splice(0, reservedItems.length);
  for (const rolledItem of toRestore) {
    try {
      await Product.findByIdAndUpdate(rolledItem.productId, {
        $inc: { stock: rolledItem.quantity },
      });
    } catch (rollbackErr) {
      console.error(
        "[createOrder] Failed to rollback stock for product:",
        rolledItem.productId,
        rollbackErr?.message || rollbackErr,
      );
    }
  }
};

// Create order with automatic delivery creation
exports.createOrder = async (req, res, next) => {
  try {
    if (req.user?.role !== "Customer") {
      return res.status(403).json({
        success: false,
        message: "Only customers can create orders",
      });
    }

    const customerId = req.user?.id || req.user?._id;
    const body = req.body || {};
    const { items, deliveryAddress } = body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Items are required" });
    }

    const user = await User.findById(customerId);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    // Validate products and calculate total with atomic stock deduction & rollback safety
    const reservedItems = [];
    let savedOrder;

    try {
      let total = 0;
      const orderItems = [];
      let ownerId = null;

      for (const it of items) {
        const productId = it && it.productId;
        const rawQty = it && it.quantity;
        const quantity =
          typeof rawQty === "number" ||
          (typeof rawQty === "string" && rawQty.trim() !== "")
            ? Number(rawQty)
            : NaN;

        if (!productId || !Number.isInteger(quantity) || quantity < 1) {
          await rollbackReservedItems(reservedItems);
          return res
            .status(400)
            .json({ success: false, message: "Invalid item or quantity in order" });
        }

        // Atomic stock check & deduction (prevents race condition overselling)
        const updatedProduct = await Product.findOneAndUpdate(
          { _id: productId, stock: { $gte: quantity }, isActive: true },
          { $inc: { stock: -quantity } },
          { returnDocument: "after" },
        );

        if (!updatedProduct) {
          // Rollback any previously decremented items in this multi-item order
          await rollbackReservedItems(reservedItems);

          const existingProd = await Product.findById(productId);
          if (!existingProd) {
            return res
              .status(404)
              .json({ success: false, message: "Product not found" });
          }

          return res.status(400).json({
            success: false,
            message: `Insufficient stock for "${existingProd.name}". Available: ${existingProd.stock}, requested: ${quantity}`,
          });
        }

        reservedItems.push({ productId: updatedProduct._id, quantity });

        if (!ownerId) ownerId = updatedProduct.ownerId;

        const price = updatedProduct.price;
        total += price * quantity;
        orderItems.push({ product: updatedProduct._id, quantity, price });
      }

      // Process & enrich delivery address with fullAddress and geocoding if needed
      let processedAddress = { ...(deliveryAddress || {}) };
      const fullAddressStr =
        processedAddress.fullAddress ||
        [
          processedAddress.doorNo,
          processedAddress.street,
          processedAddress.area,
          processedAddress.city,
          processedAddress.state,
          processedAddress.postalCode,
        ]
          .filter(Boolean)
          .join(", ") ||
        processedAddress.street ||
        "";

      if (
        fullAddressStr &&
        (!processedAddress.latitude || !processedAddress.longitude)
      ) {
        try {
          const geo = await geocodeAddress(fullAddressStr);
          if (geo?.success && geo?.data) {
            processedAddress.latitude = geo.data.latitude;
            processedAddress.longitude = geo.data.longitude;
            if (!processedAddress.city && geo.data.city)
              processedAddress.city = geo.data.city;
            if (!processedAddress.state && geo.data.state)
              processedAddress.state = geo.data.state;
            if (!processedAddress.postalCode && geo.data.postalCode)
              processedAddress.postalCode = geo.data.postalCode;
          }
        } catch (geoErr) {
          console.warn(
            "[Geocoding on createOrder] Geo lookup warning:",
            geoErr.message,
          );
        }
      }

      processedAddress.fullAddress = fullAddressStr;
      if (!processedAddress.fullName && user.fullName) {
        processedAddress.fullName = user.fullName;
      }
      if (!processedAddress.phone && (user.phone || user.phoneNumber)) {
        processedAddress.phone = user.phone || user.phoneNumber;
      }

      // Snapshot Business Owner verified warehouse/shop location as pickupAddress
      let pickupAddress = null;
      if (ownerId) {
        const ownerUser = await User.findById(ownerId);
        if (
          ownerUser?.warehouseAddress &&
          (ownerUser.warehouseAddress.latitude != null ||
            ownerUser.warehouseAddress.fullAddress)
        ) {
          pickupAddress = {
            doorNo: ownerUser.warehouseAddress.doorNo || "",
            street: ownerUser.warehouseAddress.street || "",
            area: ownerUser.warehouseAddress.area || "",
            fullAddress:
              ownerUser.warehouseAddress.fullAddress ||
              ownerUser.businessAddress ||
              "Merchant Warehouse",
            fullName:
              ownerUser.warehouseAddress.businessName ||
              ownerUser.businessName ||
              ownerUser.fullName,
            phone: ownerUser.phone || "",
            city: ownerUser.warehouseAddress.city || "",
            state: ownerUser.warehouseAddress.state || "",
            postalCode: ownerUser.warehouseAddress.postalCode || "",
            country: ownerUser.warehouseAddress.country || "India",
            latitude: ownerUser.warehouseAddress.latitude || null,
            longitude: ownerUser.warehouseAddress.longitude || null,
          };
        } else if (ownerUser?.businessAddress) {
          pickupAddress = {
            fullAddress: ownerUser.businessAddress,
            fullName: ownerUser.businessName || ownerUser.fullName,
            phone: ownerUser.phone || "",
            city: "Chennai",
            country: "India",
          };
        }
      }

      // Optional: Save this address as customer's default/home address only if explicitly requested
      if (body.saveAsDefaultAddress || body.saveAsHome) {
        user.defaultAddress = {
          label: body.addressLabel || "Home",
          doorNo: processedAddress.doorNo || "",
          street: processedAddress.street || "",
          area: processedAddress.area || "",
          fullAddress: processedAddress.fullAddress || "",
          city: processedAddress.city || "",
          state: processedAddress.state || "",
          postalCode: processedAddress.postalCode || "",
          country: processedAddress.country || "India",
          latitude: processedAddress.latitude || null,
          longitude: processedAddress.longitude || null,
        };
        await user.save();
      }

      const orderId = generateOrderId();
      const order = new Order({
        orderId,
        customerId,
        ownerId,
        customerName: user.fullName,
        items: orderItems,
        totalPrice: total,
        pickupAddress: pickupAddress || undefined,
        deliveryAddress: processedAddress,
        status: "pending",
      });

      savedOrder = await order.save();
    } catch (reservationErr) {
      await rollbackReservedItems(reservedItems);
      return next(reservationErr);
    }

    try {
      await createOrderEventNotifications(savedOrder, "created");
    } catch (notifyErr) {
      console.warn(
        "[createOrder] Notification creation failed:",
        notifyErr?.message || notifyErr,
      );
    }

    res.status(201).json({ success: true, data: savedOrder });
  } catch (err) {
    next(err);
  }
};

// Get all orders scoped to authenticated user relationship
exports.getOrders = async (req, res, next) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const role = req.user?.role;
    const filter = {};

    if (role === "Customer") {
      filter.customerId = userId;
    } else if (isBusinessOwner(req.user)) {
      filter.ownerId = userId;
    } else if (role === "Delivery Agent") {
      filter.$or = [
        { assignedAgent: userId },
        { assignedAgent: { $exists: false } },
        { assignedAgent: null },
      ];
    } else {
      filter.$or = [
        { customerId: userId },
        { ownerId: userId },
        { assignedAgent: userId },
      ];
    }

    const orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .populate("items.product", "name price images")
      .populate("customerId", "fullName email phone phoneNumber");

    res.json({
      success: true,
      count: orders.length,
      data: orders,
    });
  } catch (err) {
    next(err);
  }
};

// Get business owner orders (for their products)
exports.getBusinessOrders = async (req, res, next) => {
  try {
    const ownerId = req.user?.id || req.user?._id;
    if (!ownerId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    if (!isBusinessOwner(req.user)) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const orders = await Order.find({ ownerId })
      .sort({ createdAt: -1 })
      .populate("items.product", "name price images ownerId")
      .populate("customerId", "fullName email phone phoneNumber");

    res.json({
      success: true,
      count: orders.length,
      data: orders,
    });
  } catch (err) {
    next(err);
  }
};

// Get order by id with relationship authorization
exports.getOrderById = async (req, res, next) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const order = await Order.findById(req.params.id)
      .populate("items.product", "name price images")
      .populate("customerId", "fullName email phone phoneNumber");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const role = req.user?.role;
    const orderCustomerId = order.customerId?._id
      ? String(order.customerId._id)
      : String(order.customerId || "");
    const orderOwnerId = order.ownerId?._id
      ? String(order.ownerId._id)
      : String(order.ownerId || "");
    const orderAssignedAgent = order.assignedAgent?._id
      ? String(order.assignedAgent._id)
      : String(order.assignedAgent || "");

    const isCustomer = orderCustomerId && orderCustomerId === String(userId);
    const isOwner = orderOwnerId && orderOwnerId === String(userId);
    const isAssignedAgent =
      orderAssignedAgent && orderAssignedAgent === String(userId);
    const isClaimableAgent =
      !order.assignedAgent && role === "Delivery Agent";

    if (!isCustomer && !isOwner && !isAssignedAgent && !isClaimableAgent) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    res.json({
      success: true,
      data: order,
    });
  } catch (err) {
    next(err);
  }
};

// Delete/Cancel order
exports.deleteOrder = async (req, res, next) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const orderIdParam = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(orderIdParam)) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const rawReason =
      typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const cancellationReason =
      rawReason.slice(0, 200) || "Cancelled by customer";

    const cancelledOrder = await Order.findOneAndUpdate(
      {
        _id: orderIdParam,
        customerId: userId,
        status: "pending",
        assignedAgent: null,
        claimedBy: null,
        deliveryStage: "UNCLAIMED",
      },
      {
        $set: {
          status: "cancelled",
          cancelledAt: new Date(),
          cancellationReason,
        },
      },
      { returnDocument: "after" }
    );

    if (cancelledOrder) {
      for (const it of cancelledOrder.items) {
        if (it.product && it.quantity) {
          await Product.findByIdAndUpdate(it.product, {
            $inc: { stock: it.quantity },
          });
        }
      }

      try {
        await createOrderEventNotifications(cancelledOrder, "cancelled");
      } catch (notifErr) {
        console.error("Failed to send order cancellation notification:", notifErr);
      }

      return res.status(200).json({
        success: true,
        message: "Order cancelled and stock restored successfully",
        data: cancelledOrder,
      });
    }

    const existingOrder = await Order.findOne({
      _id: orderIdParam,
      customerId: userId,
    });

    if (!existingOrder) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (existingOrder.status === "cancelled") {
      return res.status(409).json({
        success: false,
        message: "This order is already cancelled.",
      });
    }

    return res.status(409).json({
      success: false,
      message:
        "This order can no longer be cancelled because it has already been processed.",
    });
  } catch (err) {
    next(err);
  }
};

const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const Order = require("../src/models/Order");
const Product = require("../src/models/product");
const Notification = require("../src/models/Notification");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createProduct,
  createOrder,
} = require("./helpers/testData");

describe("Batch 8: Data Integrity & Business Rules", () => {
  describe("8.1 Order Creation Rollback", () => {
    it("restores all reserved stock and creates no order when Order.prototype.save fails", async () => {
      const customer = await createCustomer();
      const owner = await createBusinessOwner();
      const prodA = await createProduct(owner.user._id, {
        name: "Item A",
        price: 100,
        stock: 10,
        sku: "B81-A",
      });
      const prodB = await createProduct(owner.user._id, {
        name: "Item B",
        price: 50,
        stock: 8,
        sku: "B81-B",
      });

      const saveSpy = jest
        .spyOn(Order.prototype, "save")
        .mockRejectedValueOnce(new Error("Simulated DB save failure"));

      try {
        const res = await request(app)
          .post("/api/orders")
          .set("Authorization", `Bearer ${customer.token}`)
          .send({
            items: [
              { productId: prodA._id.toString(), quantity: 3 },
              { productId: prodB._id.toString(), quantity: 2 },
            ],
            deliveryAddress: {
              fullAddress: "10 Anna Salai, Chennai",
              latitude: 13.0569,
              longitude: 80.2425,
            },
          });

        expect(res.status).toBeGreaterThanOrEqual(500);
        expect(res.body.success).toBe(false);
        expect(saveSpy).toHaveBeenCalledTimes(1);
        expect(await Order.countDocuments()).toBe(0);

        const freshA = await Product.findById(prodA._id);
        const freshB = await Product.findById(prodB._id);
        expect(freshA.stock).toBe(10);
        expect(freshB.stock).toBe(8);
      } finally {
        saveSpy.mockRestore();
      }
    });

    it("does not roll back stock or fail order creation when post-save Notification.create rejects", async () => {
      const customer = await createCustomer();
      const owner = await createBusinessOwner();
      const prod = await createProduct(owner.user._id, {
        name: "PostSave Item",
        price: 120,
        stock: 10,
        sku: "B81-NOTIF",
      });

      const notifSpy = jest
        .spyOn(Notification, "create")
        .mockRejectedValue(new Error("Notification service down"));

      try {
        const res = await request(app)
          .post("/api/orders")
          .set("Authorization", `Bearer ${customer.token}`)
          .send({
            items: [{ productId: prod._id.toString(), quantity: 4 }],
            deliveryAddress: {
              fullAddress: "10 Anna Salai, Chennai",
              latitude: 13.0569,
              longitude: 80.2425,
            },
          });

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.data.totalPrice).toBe(480);
        expect(await Order.countDocuments()).toBe(1);
        expect((await Product.findById(prod._id)).stock).toBe(6);
      } finally {
        notifSpy.mockRestore();
      }
    });
  });

  describe("8.2 Low Stock Rule (stock <= minStock)", () => {
    it("treats stock === minStock as low stock across helper, inventory list/low, product creation, adjust, and analytics", async () => {
      const { isLowStock } = require("../src/utils/inventory");
      expect(typeof isLowStock).toBe("function");
      expect(isLowStock(5, 5)).toBe(true);
      expect(isLowStock(4, 5)).toBe(true);
      expect(isLowStock(6, 5)).toBe(false);
      expect(isLowStock(0, 0)).toBe(true);

      const owner = await createBusinessOwner();

      // Create product at exact boundary (stock === minStock) -> triggers product-stock-low
      const createRes = await request(app)
        .post("/api/products")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          name: "Boundary Create",
          price: 50,
          stock: 5,
          minStock: 5,
          sku: "B82-CREATE",
        });
      expect(createRes.status).toBe(201);

      const createLowNotifs = await Notification.find({
        recipient: owner.user._id,
        type: "product-stock-low",
      });
      expect(createLowNotifs).toHaveLength(1);

      // Healthy product (stock 10, minStock 5) adjusted down to boundary (5) -> triggers product-stock-low
      const healthyProd = await createProduct(owner.user._id, {
        name: "Healthy To Boundary",
        stock: 10,
        minStock: 5,
        sku: "B82-ADJ",
      });
      const trulyHealthy = await createProduct(owner.user._id, {
        name: "Still Healthy",
        stock: 6,
        minStock: 5,
        sku: "B82-OK",
      });

      const adjustRes = await request(app)
        .post(`/api/inventory/${healthyProd._id}/adjust`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ newStock: 5, reason: "Reached exact threshold" });
      expect(adjustRes.status).toBe(200);

      const allLowNotifs = await Notification.find({
        recipient: owner.user._id,
        type: "product-stock-low",
      });
      expect(allLowNotifs).toHaveLength(2);

      // GET /api/inventory/low includes stock === minStock items, excludes > minStock
      const lowListRes = await request(app)
        .get("/api/inventory/low")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(lowListRes.status).toBe(200);
      const lowIds = lowListRes.body.data.map((p) => p._id);
      expect(lowIds).toContain(createRes.body.data._id);
      expect(lowIds).toContain(healthyProd._id.toString());
      expect(lowIds).not.toContain(trulyHealthy._id.toString());

      // GET /api/inventory includes isLowStock flags
      const invRes = await request(app)
        .get("/api/inventory")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(invRes.status).toBe(200);
      const boundaryItem = invRes.body.data.find(
        (p) => p._id.toString() === healthyProd._id.toString()
      );
      const healthyItem = invRes.body.data.find(
        (p) => p._id.toString() === trulyHealthy._id.toString()
      );
      expect(boundaryItem.isLowStock).toBe(true);
      expect(healthyItem.isLowStock).toBe(false);

      // GET /api/analytics counts both stock === minStock items in lowStockCount and only 1 in healthyCount
      const analyticsRes = await request(app)
        .get("/api/analytics")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(analyticsRes.status).toBe(200);
      expect(analyticsRes.body.data.lowStockCount).toBe(2);
      expect(analyticsRes.body.data.healthyCount).toBe(1);
    });
  });

  describe("8.3 Revenue Definitions Across All Order Statuses", () => {
    it("counts only delivered and completed orders in total/30d/prev30d revenue using deliveredAt fallback updatedAt", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, {
        price: 100,
        stock: 200,
        minStock: 5,
        sku: "B83-REV",
      });

      const now = Date.now();
      const fortyDaysAgo = new Date(now - 40 * 24 * 60 * 60 * 1000);
      const fiveDaysAgo = new Date(now - 5 * 24 * 60 * 60 * 1000);

      // Seed orders in EVERY status in the Order schema enum
      // Non-delivered active statuses (included in totalOrders, excluded from revenue & deliveredOrders)
      for (const status of [
        "pending",
        "processing",
        "assigned",
        "shipped",
        "out-for-delivery",
      ]) {
        await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          quantity: 1, // 100 each
          assignedAgent: status === "pending" || status === "processing" ? null : agent.user,
          overrides: { status },
        });
      }

      // Excluded statuses (excluded from BOTH totalOrders and revenue)
      for (const status of ["cancelled", "failed", "returned"]) {
        await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          quantity: 5,
          overrides: { status },
        });
      }

      // Recent delivered (uses deliveredAt in last 30d even though createdAt was 40d ago): +300
      const recentDelivered = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 3,
        assignedAgent: agent.user,
        overrides: {
          status: "delivered",
          deliveryStage: "DELIVERED",
          deliveredAt: fiveDaysAgo,
        },
      });
      await Order.collection.updateOne(
        { _id: recentDelivered._id },
        { $set: { createdAt: fortyDaysAgo } }
      );

      // Recent completed without deliveredAt (falls back to updatedAt in last 30d): +300
      await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 3,
        assignedAgent: agent.user,
        overrides: {
          status: "completed",
          deliveryStage: "DELIVERED",
        },
      });

      // Previous 30d delivered (deliveredAt 40d ago, updatedAt recent): +200
      const prevDeliveredWithDeliveredAt = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 2,
        assignedAgent: agent.user,
        overrides: {
          status: "delivered",
          deliveryStage: "DELIVERED",
          deliveredAt: fortyDaysAgo,
        },
      });
      await Order.collection.updateOne(
        { _id: prevDeliveredWithDeliveredAt._id },
        { $set: { createdAt: fortyDaysAgo } }
      );

      // Previous 30d completed without deliveredAt (updatedAt 40d ago): +200
      const prevCompletedFallbackUpdatedAt = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 2,
        assignedAgent: agent.user,
        overrides: {
          status: "completed",
          deliveryStage: "DELIVERED",
        },
      });
      await Order.collection.updateOne(
        { _id: prevCompletedFallbackUpdatedAt._id },
        { $set: { createdAt: fortyDaysAgo, updatedAt: fortyDaysAgo } }
      );

      const res = await request(app)
        .get("/api/analytics")
        .set("Authorization", `Bearer ${owner.token}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(
        expect.objectContaining({
          totalRevenue: 1000, // 300 + 300 + 200 + 200 (excludes pending..out-for-delivery, cancelled, failed, returned)
          last30Revenue: 600, // 300 + 300
          prev30Revenue: 400, // 200 + 200
          salesGrowthPercent: 50, // (600 - 400) / 400 * 100
          totalOrders: 9, // 5 non-delivered active + 4 delivered/completed
          totalDeliveredOrders: 4,
          last30DeliveredOrders: 2,
          prev30DeliveredOrders: 2,
        })
      );
    });
  });

  describe("8.4 Legacy Inventory PUT Removal", () => {
    it("returns 404 for removed PUT /api/inventory/:productId", async () => {
      const owner = await createBusinessOwner();
      const product = await createProduct(owner.user._id, { stock: 10 });

      const res = await request(app)
        .put(`/api/inventory/${product._id}`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ delta: 5 });

      expect(res.status).toBe(404);
    });
  });

  describe("8.5 Notification Type Allowlists by Role", () => {
    it("allows every emitted notification type to be retrieved by each target role", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();

      const expectedByRole = {
        "Business Owner": [
          "order-placed",
          "order-assigned",
          "order-shipped",
          "order-claimed",
          "customer-verified",
          "order-delivered",
          "order-completed",
          "order-cancelled",
          "product-added",
          "product-updated",
          "product-stock-low",
          "delivery-agent-added",
        ],
        Customer: [
          "order-placed",
          "order-shipped",
          "order-claimed",
          "customer-verified",
          "order-delivered",
          "order-completed",
          "order-cancelled",
        ],
        "Delivery Agent": [
          "order-assigned",
          "order-claimed",
          "customer-verified",
          "order-cancelled",
        ],
      };

      const roleActors = {
        "Business Owner": owner,
        Customer: customer,
        "Delivery Agent": agent,
      };

      for (const [role, types] of Object.entries(expectedByRole)) {
        const actor = roleActors[role];
        for (const type of types) {
          await Notification.deleteMany({ recipient: actor.user._id });
          await Notification.create({
            recipient: actor.user._id,
            recipientRole: role,
            type,
            title: `Test ${type}`,
            message: `Message for ${type}`,
          });

          const res = await request(app)
            .get("/api/notifications")
            .set("Authorization", `Bearer ${actor.token}`);

          expect(res.status).toBe(200);
          const notifications = Array.isArray(res.body.data?.notifications)
            ? res.body.data.notifications
            : [];
          const returnedTypes = notifications.map((n) => n.type);
          expect(returnedTypes).toContain(type);
        }
      }
    });
  });
});

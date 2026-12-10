const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const Product = require("../src/models/product");
const InventoryHistory = require("../src/models/InventoryHistory");
const Notification = require("../src/models/Notification");
const inventoryController = require("../src/controllers/inventoryController");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createProduct,
  createOrder,
} = require("./helpers/testData");

describe("Inventory Restock, Adjust, Concurrency & History API (4.6)", () => {
  it("supports concurrent Promise.all restocks without lost updates and records accurate history", async () => {
    const owner = await createBusinessOwner();
    const product = await createProduct(owner.user._id, {
      name: "Concurrent Widget",
      sku: "CONC-001",
      stock: 10,
      minStock: 2,
    });

    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/inventory/${product._id}/restock`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ quantity: 5, note: "Batch A" }),
      request(app)
        .post(`/api/inventory/${product._id}/restock`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ quantity: 7, note: "  Batch B  " }),
    ]);

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res1.body.success).toBe(true);
    expect(res2.body.success).toBe(true);
    expect(res1.body.data.product).toBeDefined();
    expect(res1.body.product).toBeDefined();
    expect(res1.body.history).toBeDefined();

    const dbProduct = await Product.findById(product._id);
    expect(dbProduct.stock).toBe(22);

    const historyEntries = await InventoryHistory.find({
      productId: product._id,
      type: "restock",
    }).sort({ createdAt: 1, _id: 1 });

    expect(historyEntries).toHaveLength(2);
    const totalDelta = historyEntries.reduce((sum, e) => sum + e.quantity, 0);
    expect(totalDelta).toBe(12);
    expect(historyEntries.map((e) => e.quantity).sort((a, b) => a - b)).toEqual([5, 7]);
    expect(
      historyEntries.every(
        (e) =>
          e.type === "restock" &&
          typeof e.previousStock === "number" &&
          typeof e.newStock === "number" &&
          e.newStock - e.previousStock === e.quantity &&
          e.timestamp instanceof Date
      )
    ).toBe(true);

    const stocksReached = historyEntries.map((e) => e.newStock).sort((a, b) => a - b);
    expect(stocksReached[1]).toBe(22);

    const historyRes = await request(app)
      .get("/api/inventory/history")
      .set("Authorization", `Bearer ${owner.token}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data).toHaveLength(2);
    expect(historyRes.body.data[0]).toEqual(
      expect.objectContaining({
        productId: product._id.toString(),
        type: "restock",
        previousStock: expect.any(Number),
        newStock: expect.any(Number),
        note: expect.any(String),
        timestamp: expect.any(String),
      })
    );
  });

  it("includes sku in GET /api/inventory and excludes inactive products", async () => {
    const owner = await createBusinessOwner();
    await createProduct(owner.user._id, {
      name: "Active Item",
      sku: "SKU-ACTIVE-1",
      stock: 8,
    });
    await createProduct(owner.user._id, {
      name: "Soft Deleted Item",
      sku: "SKU-INACTIVE-1",
      stock: 5,
      isActive: false,
    });

    const res = await request(app)
      .get("/api/inventory")
      .set("Authorization", `Bearer ${owner.token}`);

    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    expect(res.body.data[0]).toEqual(
      expect.objectContaining({
        name: "Active Item",
        sku: "SKU-ACTIVE-1",
        stock: 8,
      })
    );
  });

  it("enforces ownership isolation, active product filter, and role gates on restock and adjust", async () => {
    const ownerA = await createBusinessOwner();
    const ownerB = await createBusinessOwner();
    const customer = await createCustomer();
    const agent = await createDeliveryAgent();

    const activeProduct = await createProduct(ownerA.user._id, {
      stock: 10,
      minStock: 3,
    });
    const inactiveProduct = await createProduct(ownerA.user._id, {
      stock: 10,
      isActive: false,
    });

    // Another Business Owner -> 404
    const crossRestock = await request(app)
      .post(`/api/inventory/${activeProduct._id}/restock`)
      .set("Authorization", `Bearer ${ownerB.token}`)
      .send({ quantity: 5 });
    expect(crossRestock.status).toBe(404);

    const crossAdjust = await request(app)
      .post(`/api/inventory/${activeProduct._id}/adjust`)
      .set("Authorization", `Bearer ${ownerB.token}`)
      .send({ newStock: 2, reason: "Unauthorized attempt" });
    expect(crossAdjust.status).toBe(404);

    // Inactive product -> 404
    const inactiveRestock = await request(app)
      .post(`/api/inventory/${inactiveProduct._id}/restock`)
      .set("Authorization", `Bearer ${ownerA.token}`)
      .send({ quantity: 5 });
    expect(inactiveRestock.status).toBe(404);

    const inactiveAdjust = await request(app)
      .post(`/api/inventory/${inactiveProduct._id}/adjust`)
      .set("Authorization", `Bearer ${ownerA.token}`)
      .send({ newStock: 5, reason: "Inactive adjust" });
    expect(inactiveAdjust.status).toBe(404);

    // Invalid ObjectId -> 404
    const badIdRestock = await request(app)
      .post("/api/inventory/not-an-object-id/restock")
      .set("Authorization", `Bearer ${ownerA.token}`)
      .send({ quantity: 5 });
    expect(badIdRestock.status).toBe(404);

    const badIdAdjust = await request(app)
      .post("/api/inventory/not-an-object-id/adjust")
      .set("Authorization", `Bearer ${ownerA.token}`)
      .send({ newStock: 5, reason: "Valid reason" });
    expect(badIdAdjust.status).toBe(404);

    // Role gates -> 403 for Customer and Delivery Agent, 401 for unauthenticated
    for (const actor of [customer, agent]) {
      const r1 = await request(app)
        .post(`/api/inventory/${activeProduct._id}/restock`)
        .set("Authorization", `Bearer ${actor.token}`)
        .send({ quantity: 5 });
      expect(r1.status).toBe(403);

      const r2 = await request(app)
        .post(`/api/inventory/${activeProduct._id}/adjust`)
        .set("Authorization", `Bearer ${actor.token}`)
        .send({ newStock: 5, reason: "Role check" });
      expect(r2.status).toBe(403);
    }

    const unauthRes = await request(app)
      .post(`/api/inventory/${activeProduct._id}/restock`)
      .send({ quantity: 5 });
    expect(unauthRes.status).toBe(401);

    const unchanged = await Product.findById(activeProduct._id);
    expect(unchanged.stock).toBe(10);
  });

  it("validates restock inputs strictly (float, 0, negative, 100001, NaN, string, note > 200)", async () => {
    const owner = await createBusinessOwner();
    const product = await createProduct(owner.user._id, { stock: 10 });

    const invalidBodies = [
      { quantity: 1.5 },
      { quantity: 0 },
      { quantity: -4 },
      { quantity: 100001 },
      { quantity: NaN },
      { quantity: "5" },
      {},
      { quantity: 5, note: "a".repeat(201) },
      { quantity: 5, note: 12345 },
    ];

    for (const body of invalidBodies) {
      const res = await request(app)
        .post(`/api/inventory/${product._id}/restock`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send(body);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    }

    // Direct controller check for actual JS NaN (JSON serializes NaN as null)
    const mockRes = {
      statusCode: 200,
      payload: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.payload = body;
        return this;
      },
    };
    await inventoryController.restockProduct(
      {
        params: { productId: product._id.toString() },
        body: { quantity: Number.NaN },
        user: { id: owner.user._id.toString() },
      },
      mockRes,
      jest.fn()
    );
    expect(mockRes.statusCode).toBe(400);
    expect(mockRes.payload.success).toBe(false);

    // Valid boundary: quantity 1 and note of 200 chars with surrounding whitespace
    const okRes = await request(app)
      .post(`/api/inventory/${product._id}/restock`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ quantity: 1, note: `  ${"x".repeat(200)}  ` });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.product.stock).toBe(11);
    expect(okRes.body.data.history.note).toBe("x".repeat(200));
  });

  it("validates adjust inputs, records exact previousStock/delta via returnDocument before, and fires low-stock alert when crossing minStock", async () => {
    const owner = await createBusinessOwner();
    const product = await createProduct(owner.user._id, {
      name: "Sensor Pack",
      stock: 20,
      minStock: 5,
    });

    const invalidAdjustBodies = [
      { newStock: -1, reason: "Negative stock" },
      { newStock: 4.5, reason: "Float stock" },
      { newStock: "4", reason: "String stock" },
      { newStock: Number.MAX_SAFE_INTEGER + 1, reason: "Unsafe integer" },
      { newStock: NaN, reason: "NaN stock" },
      { reason: "Missing stock" },
      { newStock: 4 },
      { newStock: 4, reason: "" },
      { newStock: 4, reason: "  ab  " },
      { newStock: 4, reason: "r".repeat(201) },
      { newStock: 4, reason: 999 },
    ];

    for (const body of invalidAdjustBodies) {
      const res = await request(app)
        .post(`/api/inventory/${product._id}/adjust`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send(body);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    }

    // Decrease from 20 -> 3 (crosses minStock 5: should emit low-stock notification)
    const downRes = await request(app)
      .post(`/api/inventory/${product._id}/adjust`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ newStock: 3, reason: "  Damaged during audit  " });

    expect(downRes.status).toBe(200);
    expect(downRes.body.success).toBe(true);
    expect(downRes.body.data.product.stock).toBe(3);
    expect(downRes.body.product.stock).toBe(3);
    expect(downRes.body.data.history).toEqual(
      expect.objectContaining({
        type: "adjustment",
        action: "Adjusted stock to 3",
        quantity: -17,
        previousStock: 20,
        newStock: 3,
        note: "Damaged during audit",
        details: "Damaged during audit",
      })
    );

    const lowNotifsAfterDrop = await Notification.find({
      recipient: owner.user._id,
      type: "product-stock-low",
    });
    expect(lowNotifsAfterDrop).toHaveLength(1);

    // Further decrease from 3 -> 0 (already below minStock, should NOT duplicate notification)
    const zeroRes = await request(app)
      .post(`/api/inventory/${product._id}/adjust`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ newStock: 0, reason: "Zeroed out after write-off" });

    expect(zeroRes.status).toBe(200);
    expect(zeroRes.body.data.product.stock).toBe(0);
    expect(zeroRes.body.data.history.previousStock).toBe(3);
    expect(zeroRes.body.data.history.newStock).toBe(0);
    expect(zeroRes.body.data.history.quantity).toBe(-3);

    const lowNotifsAfterZero = await Notification.find({
      recipient: owner.user._id,
      type: "product-stock-low",
    });
    expect(lowNotifsAfterZero).toHaveLength(1);

    // Positive adjustment 0 -> 14
    const upRes = await request(app)
      .post(`/api/inventory/${product._id}/adjust`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ newStock: 14, reason: "Recount found 14 units" });

    expect(upRes.status).toBe(200);
    expect(upRes.body.data.product.stock).toBe(14);
    expect(upRes.body.data.history.previousStock).toBe(0);
    expect(upRes.body.data.history.newStock).toBe(14);
    expect(upRes.body.data.history.quantity).toBe(14);

    const dbProduct = await Product.findById(product._id);
    expect(dbProduct.stock).toBe(14);
  });

  it("returns 404 on removed PUT /api/inventory/:productId and covers restock, adjust boundary (stock === minStock), and GET /api/inventory/low", async () => {
    const owner = await createBusinessOwner();
    const product = await createProduct(owner.user._id, {
      name: "Boundary Valve",
      stock: 10,
      minStock: 5,
    });

    const putRes = await request(app)
      .put(`/api/inventory/${product._id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ delta: 5 });

    expect(putRes.status).toBe(404);

    const restockRes = await request(app)
      .post(`/api/inventory/${product._id}/restock`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ quantity: 5, note: "Supplier delivery" });

    expect(restockRes.status).toBe(200);
    expect(restockRes.body.data.product.stock).toBe(15);

    const restockEntry = await InventoryHistory.findOne({
      productId: product._id,
      type: "restock",
    });
    expect(restockEntry).toBeTruthy();
    expect(restockEntry.quantity).toBe(5);
    expect(restockEntry.previousStock).toBe(10);
    expect(restockEntry.newStock).toBe(15);

    const adjustRes = await request(app)
      .post(`/api/inventory/${product._id}/adjust`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ newStock: 5, reason: "Cycle count at minStock boundary" });

    expect(adjustRes.status).toBe(200);
    expect(adjustRes.body.data.product.stock).toBe(5);

    const adjustEntry = await InventoryHistory.findOne({
      productId: product._id,
      type: "adjustment",
    });
    expect(adjustEntry).toBeTruthy();
    expect(adjustEntry.quantity).toBe(-10);
    expect(adjustEntry.previousStock).toBe(15);
    expect(adjustEntry.newStock).toBe(5);

    const lowNotifs = await Notification.find({
      recipient: owner.user._id,
      type: "product-stock-low",
    });
    expect(lowNotifs).toHaveLength(1);

    const lowRes = await request(app)
      .get("/api/inventory/low")
      .set("Authorization", `Bearer ${owner.token}`);

    expect(lowRes.status).toBe(200);
    expect(lowRes.body.count).toBe(1);
    expect(lowRes.body.data.map((p) => p._id)).toContain(product._id.toString());

    const invRes = await request(app)
      .get("/api/inventory")
      .set("Authorization", `Bearer ${owner.token}`);

    expect(invRes.status).toBe(200);
    expect(invRes.body.data[0].isLowStock).toBe(true);
  });
});

describe("Batch 4 Backend Integration (4.1, 4.2, 4.4)", () => {
  it("4.1 getProductById returns 404 on invalid ObjectId or inactive product, and 200 for active sold-out product", async () => {
    const owner = await createBusinessOwner();
    const soldOutActive = await createProduct(owner.user._id, {
      name: "Sold Out Active",
      stock: 0,
      isActive: true,
    });
    const inactiveProduct = await createProduct(owner.user._id, {
      name: "Inactive Product",
      stock: 15,
      isActive: false,
    });

    const badIdRes = await request(app).get("/api/customer/products/invalid-id");
    expect(badIdRes.status).toBe(404);
    expect(badIdRes.body.message).toBe("Product not found");

    const inactiveRes = await request(app).get(
      `/api/customer/products/${inactiveProduct._id}`
    );
    expect(inactiveRes.status).toBe(404);
    expect(inactiveRes.body.message).toBe("Product not found");

    const soldOutRes = await request(app).get(
      `/api/customer/products/${soldOutActive._id}`
    );
    expect(soldOutRes.status).toBe(200);
    expect(soldOutRes.body.stock).toBe(0);
    expect(soldOutRes.body.name).toBe("Sold Out Active");
  });

  it("4.2 getDeliveryByOrderId includes top-level orderId in both standby and claimed responses", async () => {
    const owner = await createBusinessOwner();
    const customer = await createCustomer();
    const agent = await createDeliveryAgent();
    const product = await createProduct(owner.user._id, { stock: 10 });

    const unclaimedOrder = await createOrder({
      customer: customer.user,
      owner: owner.user,
      product,
      overrides: {
        status: "pending",
        deliveryStage: "UNCLAIMED",
      },
    });

    const standbyRes = await request(app)
      .get(`/api/delivery/order/${unclaimedOrder._id}`)
      .set("Authorization", `Bearer ${customer.token}`);

    expect(standbyRes.status).toBe(200);
    expect(standbyRes.body.isClaimed).toBe(false);
    expect(standbyRes.body.orderId).toBe(unclaimedOrder.orderId);
    expect(standbyRes.body.order.orderId).toBe(unclaimedOrder.orderId);

    const claimedOrder = await createOrder({
      customer: customer.user,
      owner: owner.user,
      product,
      assignedAgent: agent.user,
      overrides: {
        status: "assigned",
        deliveryStage: "TO_WAREHOUSE",
      },
    });

    const claimedRes = await request(app)
      .get(`/api/delivery/order/${claimedOrder._id}`)
      .set("Authorization", `Bearer ${customer.token}`);

    expect(claimedRes.status).toBe(200);
    expect(claimedRes.body.isClaimed).toBe(true);
    expect(claimedRes.body.orderId).toBe(claimedOrder.orderId);
    expect(claimedRes.body.order.orderId).toBe(claimedOrder.orderId);
  });

  it("4.4 getAnalytics applies consistent exclusion of cancelled/failed/returned orders and excludes inactive products", async () => {
    const owner = await createBusinessOwner();
    const customer = await createCustomer();
    const agent = await createDeliveryAgent();

    const healthyProd = await createProduct(owner.user._id, {
      price: 100,
      stock: 10,
      minStock: 5,
      isActive: true,
    });
    const lowProd = await createProduct(owner.user._id, {
      price: 100,
      stock: 2,
      minStock: 5,
      isActive: true,
    });
    const zeroProd = await createProduct(owner.user._id, {
      price: 100,
      stock: 0,
      minStock: 5,
      isActive: true,
    });
    await createProduct(owner.user._id, {
      price: 100,
      stock: 0,
      minStock: 5,
      isActive: false,
    });

    // Active orders in last 30 days: pending(100), out-for-delivery(200), completed(300 - only delivered/completed count toward revenue)
    await createOrder({
      customer: customer.user,
      owner: owner.user,
      product: healthyProd,
      quantity: 1,
      overrides: { status: "pending", deliveryStage: "UNCLAIMED" },
    });
    await createOrder({
      customer: customer.user,
      owner: owner.user,
      product: healthyProd,
      quantity: 2,
      assignedAgent: agent.user,
      overrides: { status: "out-for-delivery", deliveryStage: "AT_CUSTOMER" },
    });
    await createOrder({
      customer: customer.user,
      owner: owner.user,
      product: lowProd,
      quantity: 3,
      assignedAgent: agent.user,
      overrides: { status: "completed", deliveryStage: "DELIVERED" },
    });

    // Excluded statuses in last 30 days and prev 30 days
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await createOrder({
      customer: customer.user,
      owner: owner.user,
      product: zeroProd,
      quantity: 5,
      overrides: { status: "cancelled" },
    });
    await createOrder({
      customer: customer.user,
      owner: owner.user,
      product: healthyProd,
      quantity: 5,
      overrides: { status: "failed" },
    });
    const returnedOrder = await createOrder({
      customer: customer.user,
      owner: owner.user,
      product: healthyProd,
      quantity: 5,
      overrides: { status: "returned" },
    });
    await mongoose.model("Order").collection.updateOne(
      { _id: returnedOrder._id },
      { $set: { createdAt: fortyDaysAgo } }
    );

    // Valid order in prev 30 days: 200
    const prevOrder = await createOrder({
      customer: customer.user,
      owner: owner.user,
      product: healthyProd,
      quantity: 2,
      assignedAgent: agent.user,
      overrides: { status: "delivered", deliveryStage: "DELIVERED" },
    });
    await mongoose.model("Order").collection.updateOne(
      { _id: prevOrder._id },
      { $set: { createdAt: fortyDaysAgo, deliveredAt: fortyDaysAgo } }
    );

    const res = await request(app)
      .get("/api/analytics")
      .set("Authorization", `Bearer ${owner.token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual(
      expect.objectContaining({
        totalRevenue: 500,
        totalOrders: 4,
        totalDeliveredOrders: 2,
        last30Revenue: 300,
        last30Orders: 3,
        last30DeliveredOrders: 1,
        prev30Revenue: 200,
        prev30Orders: 1,
        prev30DeliveredOrders: 1,
        salesGrowthPercent: 50,
        totalProducts: 3,
        healthyCount: 1,
        lowStockCount: 1,
        noStockCount: 1,
      })
    );
  });
});

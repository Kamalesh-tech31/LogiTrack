const request = require("supertest");
const app = require("../src/app");
const Order = require("../src/models/Order");
const Product = require("../src/models/product");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createProduct,
  createOrder,
} = require("./helpers/testData");

function getMonthKey(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

const TERMINAL_CASES = [
  { status: "cancelled", deliveryStage: "UNCLAIMED" },
  { status: "failed", deliveryStage: "AT_CUSTOMER" },
  { status: "returned", deliveryStage: "TO_CUSTOMER" },
  { status: "delivered", deliveryStage: "DELIVERED" },
  { status: "completed", deliveryStage: "DELIVERED" },
];

describe("Feature C: Cancelled-Order Accounting & Delivery Terminal Guards", () => {
  describe("C.1 Analytics Accounting Across All Order Statuses", () => {
    it("counts only delivered/completed in owner revenue & customer spending and excludes cancelled/failed/returned from order totals", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, {
        price: 100,
        stock: 500,
        minStock: 5,
        sku: "FC-ALL-STATUS",
      });

      const now = new Date();
      const fiveDaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
      const fortyDaysAgo = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);
      const twoMonthsAgoMid = new Date(now.getFullYear(), now.getMonth() - 2, 15);
      const currentMonthKey = getMonthKey(now);
      const twoMonthsAgoKey = getMonthKey(twoMonthsAgoMid);

      // 5 active non-delivered orders (qty 1 => 100 each = 500; created this month)
      // Included in totalOrders, excluded from revenue/spending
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
          quantity: 1,
          assignedAgent:
            status === "pending" || status === "processing" ? null : agent.user,
          overrides: { status },
        });
      }

      // 3 excluded terminal orders (qty 4 => 400 each = 1200)
      // Excluded from BOTH totalOrders and revenue/spending
      for (const status of ["cancelled", "failed", "returned"]) {
        await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          quantity: 4,
          assignedAgent: status === "cancelled" ? null : agent.user,
          overrides: {
            status,
            ...(status === "cancelled"
              ? {
                  cancelledAt: now,
                  cancellationReason: "Test cancellation",
                }
              : {}),
          },
        });
      }

      // Delivered order: created 2 months ago, delivered today (in last 30d & current month) => +300
      // Verifies customer monthlyStats[].orders uses createdAt while spending uses deliveredAt
      const deliveredCrossMonth = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 3,
        assignedAgent: agent.user,
        overrides: {
          status: "delivered",
          deliveryStage: "DELIVERED",
          deliveredAt: now,
        },
      });
      await Order.collection.updateOne(
        { _id: deliveredCrossMonth._id },
        { $set: { createdAt: twoMonthsAgoMid } },
      );

      // Completed order: no deliveredAt, updatedAt 5 days ago (in last 30d) => +200
      const completedRecent = await createOrder({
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
        { _id: completedRecent._id },
        { $set: { createdAt: fiveDaysAgo, updatedAt: fiveDaysAgo } },
      );

      // Previous 30d delivered order: deliveredAt 40 days ago, createdAt 40 days ago => +500
      const deliveredPrev30 = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 5,
        assignedAgent: agent.user,
        overrides: {
          status: "delivered",
          deliveryStage: "DELIVERED",
          deliveredAt: fortyDaysAgo,
        },
      });
      await Order.collection.updateOne(
        { _id: deliveredPrev30._id },
        { $set: { createdAt: fortyDaysAgo, updatedAt: fortyDaysAgo } },
      );

      // 1) Owner /api/analytics
      const ownerRes = await request(app)
        .get("/api/analytics")
        .set("Authorization", `Bearer ${owner.token}`);

      expect(ownerRes.status).toBe(200);
      expect(ownerRes.body.data).toEqual(
        expect.objectContaining({
          totalRevenue: 1000, // 300 + 200 + 500
          last30Revenue: 500, // 300 + 200
          prev30Revenue: 500, // 500
          totalOrders: 8, // 5 active + 3 delivered/completed (excludes cancelled/failed/returned)
          totalDeliveredOrders: 3,
        }),
      );

      // 2) Customer /api/customer/analytics/summary
      const custRes = await request(app)
        .get("/api/customer/analytics/summary")
        .set("Authorization", `Bearer ${customer.token}`);

      expect(custRes.status).toBe(200);
      expect(custRes.body.totalOrders).toBe(8);
      expect(custRes.body.deliveredOrders).toBe(2);
      expect(custRes.body.completedOrders).toBe(1);
      expect(custRes.body.pendingOrders).toBe(3); // pending, processing, assigned
      expect(custRes.body.shippedOrders).toBe(2); // shipped, out-for-delivery
      expect(custRes.body.totalSpending).toBe(1000); // 300 + 200 + 500

      // Monthly stats: current month orders exclude cancelled/failed/returned and deliveredCrossMonth (created 2mo ago)
      const currentMonthBucket = custRes.body.monthlyStats.find(
        (m) => m.monthKey === currentMonthKey,
      );
      const twoMonthsAgoBucket = custRes.body.monthlyStats.find(
        (m) => m.monthKey === twoMonthsAgoKey,
      );
      expect(currentMonthBucket).toBeDefined();
      expect(twoMonthsAgoBucket).toBeDefined();

      // Sum of all monthlyStats[].spending equals totalSpending (assuming all within last 6 months)
      const totalMonthlyOrders = custRes.body.monthlyStats.reduce(
        (sum, m) => sum + m.orders,
        0,
      );
      const totalMonthlySpending = custRes.body.monthlyStats.reduce(
        (sum, m) => sum + m.spending,
        0,
      );
      expect(totalMonthlyOrders).toBe(8);
      expect(totalMonthlySpending).toBe(1000);

      // deliveredCrossMonth was created 2 months ago (+1 order there), delivered today (+300 spending here)
      expect(twoMonthsAgoBucket.orders).toBeGreaterThanOrEqual(1);
      // Verify 300 from deliveredCrossMonth landed in currentMonthBucket.spending (not twoMonthsAgoBucket)
      const expectedFiveDaysAgoMonthKey = getMonthKey(fiveDaysAgo);
      const expectedFortyDaysAgoMonthKey = getMonthKey(fortyDaysAgo);
      const expectedCurrentSpending =
        300 +
        (expectedFiveDaysAgoMonthKey === currentMonthKey ? 200 : 0) +
        (expectedFortyDaysAgoMonthKey === currentMonthKey ? 500 : 0);
      expect(currentMonthBucket.spending).toBe(expectedCurrentSpending);

      // Status distribution retains all 10 statuses as log breakdown
      const distMap = Object.fromEntries(
        custRes.body.orderStatusDistribution.map((item) => [
          item.name,
          item.value,
        ]),
      );
      expect(distMap.cancelled).toBe(1);
      expect(distMap.failed).toBe(1);
      expect(distMap.returned).toBe(1);
      expect(distMap.delivered).toBe(2);
      expect(distMap.completed).toBe(1);
    });
  });

  describe("C.2 Customer Order History & Tracking for Closed Orders", () => {
    it("includes cancelledAt and cancellationReason (without cancelledBy) in GET /api/customer/orders", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const product = await createProduct(owner.user._id, {
        name: "Tracked Widget",
        price: 250,
        stock: 10,
      });

      const cancelTime = new Date("2026-12-01T10:30:00.000Z");
      const cancelledOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 2,
        overrides: {
          status: "cancelled",
          deliveryStage: "UNCLAIMED",
          cancelledAt: cancelTime,
          cancellationReason: "Ordered wrong size",
        },
      });

      await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 1,
        overrides: { status: "completed", deliveryStage: "DELIVERED" },
      });

      const res = await request(app)
        .get("/api/customer/orders")
        .set("Authorization", `Bearer ${customer.token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const found = res.body.data.find(
        (o) => o.id === cancelledOrder._id.toString(),
      );
      expect(found).toBeDefined();
      expect(found.status).toBe("cancelled");
      expect(new Date(found.cancelledAt).toISOString()).toBe(
        cancelTime.toISOString(),
      );
      expect(found.cancellationReason).toBe("Ordered wrong size");
      expect(found.cancelledBy).toBeUndefined();
    });

    it("returns closed status, cancelledAt/cancellationReason, and non-pending message on GET /api/delivery/order/:id for cancelled/failed/returned orders", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const cancelTime = new Date("2026-12-02T09:00:00.000Z");
      const cancelledWithReason = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          status: "cancelled",
          deliveryStage: "UNCLAIMED",
          assignedAgent: null,
          cancelledAt: cancelTime,
          cancellationReason: "Customer changed mind",
        },
      });

      const cancelledDefaultMsg = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          status: "cancelled",
          deliveryStage: "UNCLAIMED",
          assignedAgent: null,
          cancelledAt: cancelTime,
          cancellationReason: null,
        },
      });

      const failedOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent.user,
        overrides: {
          status: "failed",
          deliveryStage: "AT_CUSTOMER",
        },
      });

      const returnedOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          status: "returned",
          deliveryStage: "UNCLAIMED",
          assignedAgent: null,
        },
      });

      // Cancelled with reason
      const res1 = await request(app)
        .get(`/api/delivery/order/${cancelledWithReason._id}`)
        .set("Authorization", `Bearer ${customer.token}`);
      expect(res1.status).toBe(200);
      expect(res1.body.isClaimed).toBe(false);
      expect(res1.body.status).toBe("cancelled");
      expect(res1.body.order.status).toBe("cancelled");
      expect(res1.body.estimatedDelivery).toBe("Cancelled");
      expect(res1.body.cancellationReason).toBe("Customer changed mind");
      expect(res1.body.message).toBe("Customer changed mind");
      expect(new Date(res1.body.cancelledAt).toISOString()).toBe(
        cancelTime.toISOString(),
      );
      expect(res1.body.origin).toBeNull();
      expect(res1.body.destination).toBeNull();
      expect(res1.body.waypoints).toEqual([]);

      // Cancelled without reason
      const res2 = await request(app)
        .get(`/api/delivery/order/${cancelledDefaultMsg._id}`)
        .set("Authorization", `Bearer ${customer.token}`);
      expect(res2.status).toBe(200);
      expect(res2.body.status).toBe("cancelled");
      expect(res2.body.estimatedDelivery).toBe("Cancelled");
      expect(res2.body.cancellationReason).toBeNull();
      expect(res2.body.message).not.toMatch(/waiting for a delivery agent/i);

      // Failed order
      const res3 = await request(app)
        .get(`/api/delivery/order/${failedOrder._id}`)
        .set("Authorization", `Bearer ${customer.token}`);
      expect(res3.status).toBe(200);
      expect(res3.body.isClaimed).toBe(false);
      expect(res3.body.status).toBe("failed");
      expect(res3.body.order.status).toBe("failed");
      expect(res3.body.estimatedDelivery).toBe("Delivery Failed");
      expect(res3.body.message).not.toMatch(/waiting for a delivery agent/i);

      // Returned order (even if assignedAgent is null & UNCLAIMED)
      const res4 = await request(app)
        .get(`/api/delivery/order/${returnedOrder._id}`)
        .set("Authorization", `Bearer ${customer.token}`);
      expect(res4.status).toBe(200);
      expect(res4.body.isClaimed).toBe(false);
      expect(res4.body.status).toBe("returned");
      expect(res4.body.order.status).toBe("returned");
      expect(res4.body.estimatedDelivery).toBe("Returned");
      expect(res4.body.message).not.toMatch(/waiting for a delivery agent/i);
    });

    it("returns 404 without leaking cancellation metadata when an unauthorized user requests GET /api/delivery/order/:id on a cancelled order", async () => {
      const owner = await createBusinessOwner();
      const otherOwner = await createBusinessOwner();
      const customer = await createCustomer();
      const strangerCustomer = await createCustomer();
      const unassignedAgent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 10 });

      const cancelledOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          status: "cancelled",
          deliveryStage: "UNCLAIMED",
          assignedAgent: null,
          cancelledAt: new Date("2026-12-04T08:00:00.000Z"),
          cancellationReason: "Confidential customer reason",
        },
      });

      for (const unauthorizedActor of [
        strangerCustomer,
        unassignedAgent,
        otherOwner,
      ]) {
        const res = await request(app)
          .get(`/api/delivery/order/${cancelledOrder._id}`)
          .set("Authorization", `Bearer ${unauthorizedActor.token}`);

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: "Order not found" });
        expect(res.body.cancelledAt).toBeUndefined();
        expect(res.body.cancellationReason).toBeUndefined();
        expect(res.body.status).toBeUndefined();
        expect(res.body.order).toBeUndefined();
      }
    });
  });

  describe("C.3 Delivery Earnings, History & Dashboard", () => {
    it("excludes cancelled/failed/returned/active from earnings and includes cancelled with metadata in history", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const lowProd = await createProduct(owner.user._id, {
        price: 500,
        stock: 500,
      });
      const highProd = await createProduct(owner.user._id, {
        price: 6000,
        stock: 500,
      });

      // Active orders assigned to agent (MUST NOT be credited or in history)
      for (const status of ["pending", "processing", "assigned", "shipped", "out-for-delivery"]) {
        await createOrder({
          customer: customer.user,
          owner: owner.user,
          product: highProd,
          quantity: 1,
          assignedAgent: agent.user,
          overrides: { status },
        });
      }

      // Delivered (<= 5000 => 100) + Completed (> 5000 => 200) => 300 earned, 2 orders
      await createOrder({
        customer: customer.user,
        owner: owner.user,
        product: lowProd,
        quantity: 1,
        assignedAgent: agent.user,
        overrides: {
          status: "delivered",
          deliveryStage: "DELIVERED",
          deliveredAt: new Date(),
        },
      });
      await createOrder({
        customer: customer.user,
        owner: owner.user,
        product: highProd,
        quantity: 1,
        assignedAgent: agent.user,
        overrides: {
          status: "completed",
          deliveryStage: "DELIVERED",
          deliveredAt: new Date(),
        },
      });

      // Failed + Returned + Cancelled assigned to agent (MUST NOT be credited; MUST be in history)
      await createOrder({
        customer: customer.user,
        owner: owner.user,
        product: highProd,
        quantity: 1,
        assignedAgent: agent.user,
        overrides: { status: "failed", deliveryStage: "AT_CUSTOMER" },
      });
      await createOrder({
        customer: customer.user,
        owner: owner.user,
        product: highProd,
        quantity: 1,
        assignedAgent: agent.user,
        overrides: { status: "returned", deliveryStage: "TO_CUSTOMER" },
      });
      const cancelDate = new Date("2026-12-03T12:00:00.000Z");
      const cancelledOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product: highProd,
        quantity: 1,
        assignedAgent: agent.user,
        overrides: {
          status: "cancelled",
          deliveryStage: "TO_WAREHOUSE",
          cancelledAt: cancelDate,
          cancellationReason: "Account closed",
        },
      });

      const earnRes = await request(app)
        .get("/api/deliveries/earnings")
        .set("Authorization", `Bearer ${agent.token}`);

      expect(earnRes.status).toBe(200);
      expect(earnRes.body.data.orders).toBe(2);
      expect(earnRes.body.data.earned).toBe(300);
      expect(earnRes.body.data.totalWithBonus).toBe(300);

      const histRes = await request(app)
        .get("/api/deliveries/history")
        .set("Authorization", `Bearer ${agent.token}`);

      expect(histRes.status).toBe(200);
      expect(histRes.body.count).toBe(5);
      const statuses = histRes.body.data.map((d) => d.status);
      expect(statuses).toEqual(
        expect.arrayContaining([
          "delivered",
          "completed",
          "failed",
          "returned",
          "cancelled",
        ]),
      );

      const cancelledRow = histRes.body.data.find(
        (d) => d.id === cancelledOrder._id.toString(),
      );
      expect(cancelledRow).toBeDefined();
      expect(new Date(cancelledRow.cancelledAt).toISOString()).toBe(
        cancelDate.toISOString(),
      );
      expect(cancelledRow.cancellationReason).toBe("Account closed");
    });

    it("returns pendingClaimCount matching GET /api/deliveries claimable records and followUps for failed only", async () => {
      const owner1 = await createBusinessOwner();
      const owner2 = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const otherAgent = await createDeliveryAgent();
      const prod1 = await createProduct(owner1.user._id, { stock: 50 });
      const prod2 = await createProduct(owner2.user._id, { stock: 50 });

      // Claimable orders (3 total: 2 for owner1, 1 for owner2)
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        overrides: { status: "pending", assignedAgent: null, claimedBy: null },
      });
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        overrides: { status: "pending", assignedAgent: null, claimedBy: null },
      });
      await createOrder({
        customer: customer.user,
        owner: owner2.user,
        product: prod2,
        overrides: { status: "processing", assignedAgent: null, claimedBy: null },
      });

      // Unassigned but claimedBy != null -> NOT claimable
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        overrides: {
          status: "pending",
          assignedAgent: null,
          claimedBy: otherAgent.user._id,
        },
      });

      // Unassigned terminal orders -> MUST NOT be in pendingClaimCount
      for (const status of ["cancelled", "failed", "returned", "delivered", "completed"]) {
        await createOrder({
          customer: customer.user,
          owner: owner1.user,
          product: prod1,
          overrides: { status, assignedAgent: null, claimedBy: null },
        });
      }

      // Agent's active, completed, and failed deliveries
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        assignedAgent: agent.user,
        overrides: { status: "assigned", deliveryStage: "TO_WAREHOUSE" },
      });
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        assignedAgent: agent.user,
        overrides: { status: "shipped", deliveryStage: "TO_CUSTOMER" },
      });
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        assignedAgent: agent.user,
        overrides: { status: "delivered", deliveryStage: "DELIVERED", deliveredAt: new Date() },
      });
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        assignedAgent: agent.user,
        overrides: { status: "failed", deliveryStage: "AT_CUSTOMER" },
      });
      await createOrder({
        customer: customer.user,
        owner: owner2.user,
        product: prod2,
        assignedAgent: agent.user,
        overrides: { status: "failed", deliveryStage: "AT_CUSTOMER" },
      });

      // Other agent's failed order -> should NOT increment agent's followUps
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        assignedAgent: otherAgent.user,
        overrides: { status: "failed", deliveryStage: "AT_CUSTOMER" },
      });

      const [dashRes, listRes] = await Promise.all([
        request(app)
          .get("/api/deliveries/dashboard")
          .set("Authorization", `Bearer ${agent.token}`),
        request(app)
          .get("/api/deliveries")
          .set("Authorization", `Bearer ${agent.token}`),
      ]);

      expect(dashRes.status).toBe(200);
      expect(listRes.status).toBe(200);

      const claimableFromList = listRes.body.data.filter((d) => d.isClaimable);
      expect(claimableFromList).toHaveLength(3);
      expect(dashRes.body.data.pendingClaimCount).toBe(claimableFromList.length);
      expect(dashRes.body.data.followUps).toBe(2);
      expect(dashRes.body.data.activeDeliveries).toBe(2);
      expect(dashRes.body.data.completedDeliveries).toBe(1);

      // Business Owner dashboard scopes pendingClaimCount to ownerId
      const ownerDashRes = await request(app)
        .get("/api/deliveries/dashboard")
        .set("Authorization", `Bearer ${owner1.token}`);
      expect(ownerDashRes.status).toBe(200);
      expect(ownerDashRes.body.data.pendingClaimCount).toBe(2);
      expect(ownerDashRes.body.data.followUps).toBe(3); // unassigned failed + agent failed + otherAgent failed for owner1
    });

    it("includes cancelled orders in GET /api/deliveries/history when assignedAgent is null and claimedBy is set", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, {
        price: 1200,
        stock: 20,
      });

      const cancelDate = new Date("2026-12-05T14:30:00.000Z");
      const claimedCancelled = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          status: "cancelled",
          deliveryStage: "TO_WAREHOUSE",
          assignedAgent: null,
          claimedBy: agent.user._id,
          cancelledAt: cancelDate,
          cancellationReason: "Customer deleted account after claim",
        },
      });

      const histRes = await request(app)
        .get("/api/deliveries/history")
        .set("Authorization", `Bearer ${agent.token}`);

      expect(histRes.status).toBe(200);
      expect(histRes.body.count).toBe(1);
      expect(histRes.body.data[0].id).toBe(claimedCancelled._id.toString());
      expect(histRes.body.data[0].status).toBe("cancelled");
      expect(new Date(histRes.body.data[0].cancelledAt).toISOString()).toBe(
        cancelDate.toISOString(),
      );
      expect(histRes.body.data[0].cancellationReason).toBe(
        "Customer deleted account after claim",
      );

      const earnRes = await request(app)
        .get("/api/deliveries/earnings")
        .set("Authorization", `Bearer ${agent.token}`);
      expect(earnRes.status).toBe(200);
      expect(earnRes.body.data.orders).toBe(0);
      expect(earnRes.body.data.earned).toBe(0);
    });
  });

  describe("C.4 Terminal Status Guards in deliveryController", () => {
    it("reachedWarehouse rejects terminal orders (cancelled, failed, returned, delivered, completed) and leaves DB unchanged", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      for (const spec of TERMINAL_CASES) {
        const order = await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          assignedAgent: agent.user,
          overrides: {
            status: spec.status,
            deliveryStage: spec.deliveryStage,
          },
        });

        const res = await request(app)
          .post(`/api/deliveries/orders/${order._id}/reached-warehouse`)
          .set("Authorization", `Bearer ${agent.token}`);

        expect(res.status).toBe(409);
        expect(res.body.success).toBe(false);

        const fresh = await Order.findById(order._id);
        expect(fresh.status).toBe(spec.status);
        expect(fresh.deliveryStage).toBe(spec.deliveryStage);
      }
    });

    it("reachedCustomer rejects terminal orders (cancelled, failed, returned, delivered, completed) and leaves DB unchanged", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      for (const spec of TERMINAL_CASES) {
        const order = await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          assignedAgent: agent.user,
          overrides: {
            status: spec.status,
            deliveryStage: spec.deliveryStage,
          },
        });

        const res = await request(app)
          .post(`/api/deliveries/orders/${order._id}/reached-customer`)
          .set("Authorization", `Bearer ${agent.token}`);

        expect(res.status).toBe(409);
        expect(res.body.success).toBe(false);

        const fresh = await Order.findById(order._id);
        expect(fresh.status).toBe(spec.status);
        expect(fresh.deliveryStage).toBe(spec.deliveryStage);
      }
    });

    it("assignOrder rejects terminal orders (cancelled, failed, returned, delivered, completed) and leaves DB unchanged", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      for (const spec of TERMINAL_CASES) {
        const order = await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          overrides: {
            status: spec.status,
            deliveryStage: spec.deliveryStage,
            assignedAgent: null,
            claimedBy: null,
          },
        });

        const res = await request(app)
          .post(`/api/deliveries/orders/${order._id}/assign`)
          .set("Authorization", `Bearer ${owner.token}`)
          .send({ agentId: agent.user._id.toString() });

        expect(res.status).toBe(409);
        expect(res.body.success).toBe(false);

        const fresh = await Order.findById(order._id);
        expect(fresh.status).toBe(spec.status);
        expect(fresh.assignedAgent).toBeNull();
      }
    });

    it("addOrderToBatch rejects terminal orders (cancelled, failed, returned, delivered, completed) and leaves DB unchanged", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      for (const spec of TERMINAL_CASES) {
        const order = await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          overrides: {
            status: spec.status,
            deliveryStage: spec.deliveryStage,
            assignedAgent: spec.status === "cancelled" ? null : agent.user._id,
            claimedBy: spec.status === "cancelled" ? null : agent.user._id,
          },
        });

        const res = await request(app)
          .post(`/api/deliveries/orders/${order._id}/add-to-batch`)
          .set("Authorization", `Bearer ${agent.token}`);

        expect(res.status).toBe(409);
        expect(res.body.success).toBe(false);

        const fresh = await Order.findById(order._id);
        expect(fresh.status).toBe(spec.status);
        expect(fresh.batchId).toBeNull();
      }
    });

    it("updateDeliveryStatus rejects terminal orders and rejects setting status to 'cancelled'", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      // 1) Terminal orders rejected (including unassigned cancelled order!)
      for (const spec of TERMINAL_CASES) {
        const order = await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          overrides: {
            status: spec.status,
            deliveryStage: spec.deliveryStage,
            assignedAgent: spec.status === "cancelled" ? null : agent.user._id,
            claimedBy: spec.status === "cancelled" ? null : agent.user._id,
          },
        });

        const res = await request(app)
          .patch(`/api/deliveries/${order._id}/status`)
          .set("Authorization", `Bearer ${agent.token}`)
          .send({ status: "shipped" });

        expect(res.status).toBe(409);
        expect(res.body.success).toBe(false);

        const fresh = await Order.findById(order._id);
        expect(fresh.status).toBe(spec.status);
      }

      // 2) Active order cannot transition to 'cancelled' via updateDeliveryStatus
      const activeOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent.user,
        overrides: {
          status: "assigned",
          deliveryStage: "TO_WAREHOUSE",
        },
      });

      const cancelAttemptRes = await request(app)
        .patch(`/api/deliveries/${activeOrder._id}/status`)
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ status: "cancelled" });

      expect(cancelAttemptRes.status).toBe(400);
      expect((await Order.findById(activeOrder._id)).status).toBe("assigned");
    });

    it("returns ownership errors (403/404/409) before terminal guards for wrong owner or wrong agent on terminal orders", async () => {
      const owner = await createBusinessOwner();
      const otherOwner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const otherAgent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const assignedCancelled = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent.user,
        overrides: {
          status: "cancelled",
          deliveryStage: "TO_WAREHOUSE",
        },
      });

      const claimedOnlyCancelled = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          status: "cancelled",
          deliveryStage: "TO_WAREHOUSE",
          assignedAgent: null,
          claimedBy: agent.user._id,
        },
      });

      const deliveredOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent.user,
        overrides: {
          status: "delivered",
          deliveryStage: "DELIVERED",
          deliveredAt: new Date(),
        },
      });

      // 1) Wrong owner on assignOrder -> 403 (not 409 terminal)
      const wrongOwnerAssign = await request(app)
        .post(`/api/deliveries/orders/${deliveredOrder._id}/assign`)
        .set("Authorization", `Bearer ${otherOwner.token}`)
        .send({ agentId: otherAgent.user._id.toString() });
      expect(wrongOwnerAssign.status).toBe(403);
      expect(wrongOwnerAssign.body.message).toMatch(/not authorized/i);
      expect((await Order.findById(deliveredOrder._id)).status).toBe("delivered");

      // 2) Wrong agent on addOrderToBatch (both assignedAgent and claimedBy-only) -> 403
      for (const target of [assignedCancelled, claimedOnlyCancelled]) {
        const wrongBatch = await request(app)
          .post(`/api/deliveries/orders/${target._id}/add-to-batch`)
          .set("Authorization", `Bearer ${otherAgent.token}`);
        expect(wrongBatch.status).toBe(403);
        expect(wrongBatch.body.message).toMatch(/not assigned to you/i);
        expect((await Order.findById(target._id)).batchId).toBeNull();
      }

      // 3) Wrong agent on reachedWarehouse & reachedCustomer -> 404
      for (const target of [assignedCancelled, claimedOnlyCancelled]) {
        const wrongWh = await request(app)
          .post(`/api/deliveries/orders/${target._id}/reached-warehouse`)
          .set("Authorization", `Bearer ${otherAgent.token}`);
        expect(wrongWh.status).toBe(404);

        const wrongCust = await request(app)
          .post(`/api/deliveries/orders/${target._id}/reached-customer`)
          .set("Authorization", `Bearer ${otherAgent.token}`);
        expect(wrongCust.status).toBe(404);
      }

      // 4) Wrong agent on updateDeliveryStatus: assignedAgent -> 409, claimedBy-only -> 403
      const wrongStatusAssigned = await request(app)
        .patch(`/api/deliveries/${assignedCancelled._id}/status`)
        .set("Authorization", `Bearer ${otherAgent.token}`)
        .send({ status: "shipped" });
      expect(wrongStatusAssigned.status).toBe(409);
      expect(wrongStatusAssigned.body.message).toMatch(/another delivery agent/i);

      const wrongStatusClaimed = await request(app)
        .patch(`/api/deliveries/${claimedOnlyCancelled._id}/status`)
        .set("Authorization", `Bearer ${otherAgent.token}`)
        .send({ status: "shipped" });
      expect(wrongStatusClaimed.status).toBe(403);
      expect(wrongStatusClaimed.body.message).toMatch(/claimed by another/i);

      // 5) Empty body on updateDeliveryStatus does not throw 500 TypeError
      const emptyBodyRes = await request(app)
        .patch(`/api/deliveries/${assignedCancelled._id}/status`)
        .set("Authorization", `Bearer ${agent.token}`);
      expect(emptyBodyRes.status).toBe(409);
    });
  });

  describe("C.5 Customer Cancel (DELETE /api/orders/:id) Atomic Stock Restore", () => {
    it("restores stock once on cancel and returns 409 on concurrent/second cancel", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const product = await createProduct(owner.user._id, {
        name: "Atomic Cancel Item",
        price: 150,
        stock: 10,
      });

      const createRes = await request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          items: [{ productId: product._id.toString(), quantity: 3 }],
          deliveryAddress: {
            fullAddress: "10 Anna Salai, Chennai",
            latitude: 13.0569,
            longitude: 80.2425,
          },
        });

      expect(createRes.status).toBe(201);
      const orderId = createRes.body.data._id;
      expect((await Product.findById(product._id)).stock).toBe(7);

      const [resA, resB] = await Promise.all([
        request(app)
          .delete(`/api/orders/${orderId}`)
          .set("Authorization", `Bearer ${customer.token}`)
          .send({ reason: "No longer needed" }),
        request(app)
          .delete(`/api/orders/${orderId}`)
          .set("Authorization", `Bearer ${customer.token}`)
          .send({ reason: "Duplicate click" }),
      ]);

      expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([200, 409]);

      const retryRes = await request(app)
        .delete(`/api/orders/${orderId}`)
        .set("Authorization", `Bearer ${customer.token}`)
        .send({ reason: "Third attempt" });
      expect(retryRes.status).toBe(409);

      const dbProduct = await Product.findById(product._id);
      const dbOrder = await Order.findById(orderId);
      expect(dbProduct.stock).toBe(10);
      expect(dbOrder.status).toBe("cancelled");
      expect(dbOrder.cancelledAt).toBeTruthy();
      expect(typeof dbOrder.cancellationReason).toBe("string");
    });
  });
});

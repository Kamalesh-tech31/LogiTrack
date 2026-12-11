const request = require("supertest");
const app = require("../src/app");
const User = require("../src/models/User");
const Product = require("../src/models/product");
const Order = require("../src/models/Order");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createAdmin,
  createProduct,
  createOrder,
} = require("./helpers/testData");

describe("Pre-Fix Regression Tests (Batch 3.5: F1, F2, F3)", () => {
  describe("F1: authController cancelOpenOrders via DELETE /api/auth/account", () => {
    async function seedOrderMatrix({ customer, owner, driver }) {
      const specs = [
        { key: "pending", status: "pending", deliveryStage: "UNCLAIMED", agent: null, qty: 2 },
        { key: "processing", status: "processing", deliveryStage: "UNCLAIMED", agent: null, qty: 3 },
        { key: "assigned", status: "assigned", deliveryStage: "TO_WAREHOUSE", agent: driver.user, qty: 4 },
        { key: "shipped", status: "shipped", deliveryStage: "TO_CUSTOMER", agent: driver.user, qty: 2 },
        { key: "outForDelivery", status: "out-for-delivery", deliveryStage: "AT_CUSTOMER", agent: driver.user, qty: 3 },
        { key: "cancelled", status: "cancelled", deliveryStage: "UNCLAIMED", agent: null, qty: 5 },
        { key: "delivered", status: "delivered", deliveryStage: "DELIVERED", agent: driver.user, qty: 4 },
      ];

      const result = {};
      for (const spec of specs) {
        const product = await createProduct(owner.user._id, {
          name: `Product-${spec.key}`,
          stock: 10,
          price: 100,
        });
        const order = await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          quantity: spec.qty,
          assignedAgent: spec.agent,
          overrides: {
            status: spec.status,
            deliveryStage: spec.deliveryStage,
            ...(spec.status === "cancelled"
              ? { cancelledAt: new Date(Date.now() - 60000), cancellationReason: "Prior cancel" }
              : {}),
            ...(spec.status === "delivered"
              ? { deliveredAt: new Date(Date.now() - 60000) }
              : {}),
          },
        });
        result[spec.key] = { product, order, qty: spec.qty };
      }
      return result;
    }

    it("cancels customer open orders and restores stock ONLY for pending, processing, and assigned orders", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const driver = await createDeliveryAgent();

      const matrix = await seedOrderMatrix({ customer, owner, driver });

      const res = await request(app)
        .delete("/api/auth/account")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          currentPassword: customer.password,
          confirmText: "DELETE MY ACCOUNT",
        });

      expect(res.status).toBe(200);

      // Restored statuses: pending, processing, assigned
      for (const key of ["pending", "processing", "assigned"]) {
        const dbOrder = await Order.findById(matrix[key].order._id);
        const dbProduct = await Product.findById(matrix[key].product._id);
        expect(dbOrder.status).toBe("cancelled");
        expect(dbOrder.assignedAgent).toBeNull();
        expect(dbProduct.stock).toBe(10 + matrix[key].qty);
      }

      // Cancelled without stock restoration: shipped, out-for-delivery
      for (const key of ["shipped", "outForDelivery"]) {
        const dbOrder = await Order.findById(matrix[key].order._id);
        const dbProduct = await Product.findById(matrix[key].product._id);
        expect(dbOrder.status).toBe("cancelled");
        expect(dbOrder.assignedAgent).toBeNull();
        expect(dbProduct.stock).toBe(10);
      }

      // Already cancelled: no stock increment
      const dbCancelledOrder = await Order.findById(matrix.cancelled.order._id);
      const dbCancelledProduct = await Product.findById(matrix.cancelled.product._id);
      expect(dbCancelledOrder.status).toBe("cancelled");
      expect(dbCancelledProduct.stock).toBe(10);

      // Already delivered: stays delivered, no stock increment
      const dbDeliveredOrder = await Order.findById(matrix.delivered.order._id);
      const dbDeliveredProduct = await Product.findById(matrix.delivered.product._id);
      expect(dbDeliveredOrder.status).toBe("delivered");
      expect(dbDeliveredProduct.stock).toBe(10);
    });

    it("cancels business owner open orders on owner deletion and restores stock ONLY for pending, processing, and assigned orders", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const driver = await createDeliveryAgent();

      const matrix = await seedOrderMatrix({ customer, owner, driver });

      const res = await request(app)
        .delete("/api/auth/account")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          currentPassword: owner.password,
          confirmText: "DELETE MY ACCOUNT",
        });

      expect(res.status).toBe(200);

      for (const key of ["pending", "processing", "assigned"]) {
        const dbOrder = await Order.findById(matrix[key].order._id);
        const dbProduct = await Product.findById(matrix[key].product._id);
        expect(dbOrder.status).toBe("cancelled");
        expect(dbOrder.assignedAgent).toBeNull();
        expect(dbProduct.stock).toBe(10 + matrix[key].qty);
        expect(dbProduct.isActive).toBe(false);
      }

      for (const key of ["shipped", "outForDelivery"]) {
        const dbOrder = await Order.findById(matrix[key].order._id);
        const dbProduct = await Product.findById(matrix[key].product._id);
        expect(dbOrder.status).toBe("cancelled");
        expect(dbOrder.assignedAgent).toBeNull();
        expect(dbProduct.stock).toBe(10);
      }

      expect((await Product.findById(matrix.cancelled.product._id)).stock).toBe(10);
      expect((await Order.findById(matrix.delivered.order._id)).status).toBe("delivered");
      expect((await Product.findById(matrix.delivered.product._id)).stock).toBe(10);
    });
  });

  describe("F2: adminController approveUser via PATCH /api/admin/approve/:id", () => {
    it("rejects (400) approving a Business Owner when shopLicense is pending even if warehouseAddress and gstCertificate are approved", async () => {
      const admin = await createAdmin();
      const owner = await createBusinessOwner({
        status: "pending",
        documents: {
          gstCertificate: { path: "https://example.com/gst.pdf", status: "approved" },
          shopLicense: { path: "https://example.com/shop.pdf", status: "pending" },
        },
      });

      const res = await request(app)
        .patch(`/api/admin/approve/${owner.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res.status).toBe(400);
      const dbUser = await User.findById(owner.user._id);
      expect(dbUser.status).toBe("pending");
    });

    it("rejects (400) approving a Business Owner when warehouseAddress is pending or missing", async () => {
      const admin = await createAdmin();
      const ownerPendingWh = await createBusinessOwner({
        status: "pending",
        warehouseAddress: { status: "pending", isVerified: false },
      });

      const res1 = await request(app)
        .patch(`/api/admin/approve/${ownerPendingWh.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res1.status).toBe(400);
      expect((await User.findById(ownerPendingWh.user._id)).status).toBe("pending");

      const ownerMissingWh = await createBusinessOwner({
        status: "pending",
        warehouseAddress: null,
      });

      const res2 = await request(app)
        .patch(`/api/admin/approve/${ownerMissingWh.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res2.status).toBe(400);
      expect((await User.findById(ownerMissingWh.user._id)).status).toBe("pending");
    });

    it("approves (200) a Business Owner when gstCertificate, shopLicense, and warehouseAddress are all approved", async () => {
      const admin = await createAdmin();
      const owner = await createBusinessOwner({ status: "pending" });

      const res = await request(app)
        .patch(`/api/admin/approve/${owner.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res.status).toBe(200);
      expect(res.body.user.status).toBe("approved");
      const dbUser = await User.findById(owner.user._id);
      expect(dbUser.status).toBe("approved");
      expect(dbUser.warehouseAddress.isVerified).toBe(true);
    });

    it("rejects (400) approving a Delivery Agent when drivingLicense is pending or rejected", async () => {
      const admin = await createAdmin();
      const agentPending = await createDeliveryAgent({
        status: "pending",
        documents: {
          aadhaar: { path: "https://example.com/a1.pdf", status: "approved" },
          drivingLicense: { path: "https://example.com/d1.pdf", status: "pending" },
        },
      });

      const res1 = await request(app)
        .patch(`/api/admin/approve/${agentPending.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res1.status).toBe(400);
      expect((await User.findById(agentPending.user._id)).status).toBe("pending");

      const agentRejected = await createDeliveryAgent({
        status: "pending",
        documents: {
          aadhaar: { path: "https://example.com/a2.pdf", status: "approved" },
          drivingLicense: {
            path: "https://example.com/d2.pdf",
            status: "rejected",
            rejectionReason: "Blurry scan",
          },
        },
      });

      const res2 = await request(app)
        .patch(`/api/admin/approve/${agentRejected.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res2.status).toBe(400);
      expect((await User.findById(agentRejected.user._id)).status).toBe("pending");
    });

    it("approves (200) a Delivery Agent when both aadhaar and drivingLicense are approved", async () => {
      const admin = await createAdmin();
      const agent = await createDeliveryAgent({ status: "pending" });

      const res = await request(app)
        .patch(`/api/admin/approve/${agent.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res.status).toBe(200);
      expect(res.body.user.status).toBe("approved");
      expect((await User.findById(agent.user._id)).status).toBe("approved");
    });

    it('approves (200) a Customer account and keeps status "approved" unaffected by owner/driver doc gates', async () => {
      const admin = await createAdmin();
      const customer = await createCustomer();

      const res = await request(app)
        .patch(`/api/admin/approve/${customer.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(res.status).toBe(200);
      expect(res.body.user.status).toBe("approved");
      expect(res.body.user.role).toBe("Customer");
      expect((await User.findById(customer.user._id)).status).toBe("approved");
    });

    it("keeps rejectUser working (200) when all documents are reviewed and rejectionReason is supplied", async () => {
      const admin = await createAdmin();
      const owner = await createBusinessOwner({
        status: "pending",
        documents: {
          gstCertificate: { path: "https://example.com/gst.pdf", status: "approved" },
          shopLicense: {
            path: "https://example.com/shop.pdf",
            status: "rejected",
            rejectionReason: "Expired license",
          },
        },
      });

      const res = await request(app)
        .patch(`/api/admin/reject/${owner.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ rejectionReason: "Shop license expired" });

      expect(res.status).toBe(200);
      expect(res.body.user.status).toBe("rejected");
      expect(res.body.user.applicationRejectionReason).toBe("Shop license expired");
    });
  });

  describe("F3: deliveryController bulkClaimOrders via POST /api/deliveries/bulk-claim", () => {
    let fetchSpy;
    let originalFetch;

    beforeEach(() => {
      originalFetch = global.fetch;
      if (typeof global.fetch === "function") {
        fetchSpy = jest.spyOn(global, "fetch").mockImplementation((url, ...args) => {
          if (String(url).includes("router.project-osrm.org")) {
            return Promise.reject(new Error("Stubbed OSRM offline for Haversine fallback"));
          }
          return originalFetch(url, ...args);
        });
      } else {
        global.fetch = jest.fn().mockRejectedValue(new Error("Stubbed fetch"));
      }
    });

    afterEach(() => {
      if (fetchSpy) {
        fetchSpy.mockRestore();
        fetchSpy = null;
      } else {
        global.fetch = originalFetch;
      }
    });

    function interceptNextBulkFindAndClaim({ order, agent }) {
      const originalFind = Order.find.bind(Order);
      const state = { intercepted: false };
      const findSpy = jest.spyOn(Order, "find").mockImplementation(function (filter, ...rest) {
        const query = originalFind(filter, ...rest);
        if (
          !state.intercepted &&
          filter &&
          Array.isArray(filter.$or) &&
          filter.$or.some((clause) => clause && (clause._id || clause.orderId))
        ) {
          state.intercepted = true;
          const origThen = query.then.bind(query);
          query.then = (onFulfilled, onRejected) => {
            const promise = new Promise((resolve, reject) => {
              origThen(async (staleDocs) => {
                try {
                  const agentClaimRes = await request(app)
                    .post(`/api/deliveries/orders/${order._id}/claim`)
                    .set("Authorization", `Bearer ${agent.token}`)
                    .send({ latitude: 13.0827, longitude: 80.2707 });
                  if (agentClaimRes.status !== 200) {
                    throw new Error(`Expected agent claim 200, got ${agentClaimRes.status}`);
                  }
                  resolve(staleDocs);
                } catch (err) {
                  reject(err);
                }
              }, reject);
            });
            return promise.then(onFulfilled, onRejected);
          };
        }
        return query;
      });
      return { findSpy, state };
    }

    it("1) deterministic race test: does not overwrite order1 claimed by Agent 2 mid-flight and compacts sequenceOrder to 1", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent1 = await createDeliveryAgent();
      const agent2 = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      // order1 is closer to warehouse (13.0827, 80.2707) than order2 so initial route sequence assigns [order1=1, order2=2];
      // losing order1 must compact order2 to contiguous sequenceOrder === 1 (no [2] gap).
      const order1 = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          deliveryAddress: {
            fullAddress: "10 Near Warehouse Rd, Chennai, Tamil Nadu, 600002",
            fullName: customer.user.fullName,
            phone: customer.user.phone || "9000000000",
            city: "Chennai",
            state: "Tamil Nadu",
            postalCode: "600002",
            country: "India",
            latitude: 13.081,
            longitude: 80.27,
          },
        },
      });
      const order2 = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: {
          deliveryAddress: {
            fullAddress: "99 Far Anna Salai, Chennai, Tamil Nadu, 600002",
            fullName: customer.user.fullName,
            phone: customer.user.phone || "9000000000",
            city: "Chennai",
            state: "Tamil Nadu",
            postalCode: "600002",
            country: "India",
            latitude: 13.05,
            longitude: 80.24,
          },
        },
      });

      const { findSpy, state } = interceptNextBulkFindAndClaim({
        order: order1,
        agent: agent2,
      });

      let bulkRes;
      try {
        bulkRes = await request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent1.token}`)
          .send({
            orderIds: [order1._id.toString(), order2._id.toString()],
            latitude: 13.0827,
            longitude: 80.2707,
          });
      } finally {
        findSpy.mockRestore();
      }

      expect(state.intercepted).toBe(true);

      const dbOrder1 = await Order.findById(order1._id);
      const dbOrder2 = await Order.findById(order2._id);

      // order1 MUST STILL belong to Agent 2 (ZERO overwrite by Agent 1)
      expect(String(dbOrder1.assignedAgent)).toBe(String(agent2.user._id));
      expect(dbOrder1.status).toBe("assigned");

      // Agent 1 wins order2 with compacted contiguous sequenceOrder === 1 (no [2] gap)
      expect(bulkRes.status).toBe(200);
      expect(bulkRes.body.success).toBe(true);
      expect(bulkRes.body.count).toBe(1);
      expect(Array.isArray(bulkRes.body.data)).toBe(true);
      expect(bulkRes.body.data).toHaveLength(1);
      expect(String(bulkRes.body.data[0].id)).toBe(String(order2._id));
      expect(bulkRes.body.data[0].sequenceOrder).toBe(1);

      expect(String(dbOrder2.assignedAgent)).toBe(String(agent1.user._id));
      expect(dbOrder2.status).toBe("assigned");
      expect(dbOrder2.sequenceOrder).toBe(1);
    });

    it("2) enforces batch cap of 10 active deliveries (rejects 8+3 and 11; allows 8+2=10)", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 50 });

      const activeSpecs = [
        { status: "assigned", deliveryStage: "TO_WAREHOUSE" },
        { status: "assigned", deliveryStage: "TO_WAREHOUSE" },
        { status: "assigned", deliveryStage: "TO_WAREHOUSE" },
        { status: "shipped", deliveryStage: "TO_CUSTOMER" },
        { status: "shipped", deliveryStage: "TO_CUSTOMER" },
        { status: "shipped", deliveryStage: "TO_CUSTOMER" },
        { status: "out-for-delivery", deliveryStage: "AT_CUSTOMER" },
        { status: "out-for-delivery", deliveryStage: "AT_CUSTOMER" },
      ];
      for (const spec of activeSpecs) {
        await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          assignedAgent: agent.user,
          overrides: spec,
        });
      }

      const pending3 = [];
      for (let i = 0; i < 3; i++) {
        pending3.push(
          await createOrder({
            customer: customer.user,
            owner: owner.user,
            product,
          })
        );
      }

      // 8 + 3 = 11 -> rejected (400 or 403), none claimed
      const overCapRes = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({
          orderIds: pending3.map((o) => o._id.toString()),
          latitude: 13.0827,
          longitude: 80.2707,
        });

      expect([400, 403]).toContain(overCapRes.status);
      for (const o of pending3) {
        const dbO = await Order.findById(o._id);
        expect(dbO.assignedAgent).toBeNull();
        expect(dbO.status).toBe("pending");
        expect(dbO.deliveryStage).toBe("UNCLAIMED");
      }

      // 8 + 2 = 10 -> succeeds (200) with sequenceOrder set
      const exactCapRes = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({
          orderIds: [pending3[0]._id.toString(), pending3[1]._id.toString()],
          latitude: 13.0827,
          longitude: 80.2707,
        });

      expect(exactCapRes.status).toBe(200);
      expect(exactCapRes.body.success).toBe(true);
      expect(typeof exactCapRes.body.batchId).toBe("string");
      expect(exactCapRes.body.batchId.length).toBeGreaterThan(0);
      expect(exactCapRes.body.count).toBe(2);
      expect(Array.isArray(exactCapRes.body.data)).toBe(true);
      expect(exactCapRes.body.data).toHaveLength(2);

      const seqs = exactCapRes.body.data.map((d) => d.sequenceOrder).sort((a, b) => a - b);
      expect(seqs).toEqual([1, 2]);

      // Fresh agent attempting 11 orders -> rejected
      const freshAgent = await createDeliveryAgent();
      const pending11 = [];
      for (let i = 0; i < 11; i++) {
        pending11.push(
          await createOrder({
            customer: customer.user,
            owner: owner.user,
            product,
          })
        );
      }

      const elevenRes = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${freshAgent.token}`)
        .send({
          orderIds: pending11.map((o) => o._id.toString()),
          latitude: 13.0827,
          longitude: 80.2707,
        });

      expect([400, 403]).toContain(elevenRes.status);
      for (const o of pending11) {
        const dbO = await Order.findById(o._id);
        expect(dbO.assignedAgent).toBeNull();
        expect(dbO.status).toBe("pending");
        expect(dbO.deliveryStage).toBe("UNCLAIMED");
      }
    });

    it("3) fails to overwrite orders that are not status 'pending', stage 'UNCLAIMED', and assignedAgent null", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const otherAgent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const processingOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: { status: "processing", deliveryStage: "UNCLAIMED", assignedAgent: null },
      });

      const wrongStageOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: { status: "pending", deliveryStage: "TO_WAREHOUSE", assignedAgent: null },
      });

      const sameAgentShippedOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent.user,
        overrides: { status: "shipped", deliveryStage: "TO_CUSTOMER" },
      });

      const otherAgentOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: otherAgent.user,
        overrides: { status: "assigned", deliveryStage: "TO_WAREHOUSE" },
      });

      for (const targetOrder of [
        processingOrder,
        wrongStageOrder,
        sameAgentShippedOrder,
        otherAgentOrder,
      ]) {
        const res = await request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent.token}`)
          .send({
            orderIds: [targetOrder._id.toString()],
            latitude: 13.0827,
            longitude: 80.2707,
          });
        expect(res.status).toBeGreaterThanOrEqual(400);
      }

      const dbProcessing = await Order.findById(processingOrder._id);
      expect(dbProcessing.status).toBe("processing");
      expect(dbProcessing.assignedAgent).toBeNull();

      const dbWrongStage = await Order.findById(wrongStageOrder._id);
      expect(dbWrongStage.status).toBe("pending");
      expect(dbWrongStage.deliveryStage).toBe("TO_WAREHOUSE");
      expect(dbWrongStage.assignedAgent).toBeNull();

      const dbSameAgent = await Order.findById(sameAgentShippedOrder._id);
      expect(dbSameAgent.status).toBe("shipped");
      expect(dbSameAgent.deliveryStage).toBe("TO_CUSTOMER");
      expect(String(dbSameAgent.assignedAgent)).toBe(String(agent.user._id));
      expect(dbSameAgent.batchId).toBeNull();

      const dbOtherAgent = await Order.findById(otherAgentOrder._id);
      expect(dbOtherAgent.status).toBe("assigned");
      expect(String(dbOtherAgent.assignedAgent)).toBe(String(otherAgent.user._id));
    });

    it("4) deterministic all-lost race test: returns 409 and does not set agentStatus to on-delivery when all orders are claimed mid-flight by Agent 2", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent1 = await createDeliveryAgent({ agentStatus: "available" });
      const agent2 = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const order1 = await createOrder({ customer: customer.user, owner: owner.user, product });

      const { findSpy, state } = interceptNextBulkFindAndClaim({
        order: order1,
        agent: agent2,
      });

      let bulkRes;
      try {
        bulkRes = await request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent1.token}`)
          .send({
            orderIds: [order1._id.toString()],
            latitude: 13.0827,
            longitude: 80.2707,
          });
      } finally {
        findSpy.mockRestore();
      }

      expect(state.intercepted).toBe(true);
      expect(bulkRes.status).toBe(409);
      expect(bulkRes.body.success).toBe(false);

      const dbOrder1 = await Order.findById(order1._id);
      expect(String(dbOrder1.assignedAgent)).toBe(String(agent2.user._id));
      expect(dbOrder1.status).toBe("assigned");

      const dbAgent1 = await User.findById(agent1.user._id);
      expect(dbAgent1.agentStatus).toBe("available");
      expect(dbAgent1.agentStatus).not.toBe("on-delivery");
    });

    it("5) enforces BATCH_CAP = 10 under same-agent concurrent bulk-claim requests (6 + 6 via Promise.all)", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent1 = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 50 });

      const batch1 = [];
      const batch2 = [];
      for (let i = 0; i < 6; i++) {
        batch1.push(await createOrder({ customer: customer.user, owner: owner.user, product }));
        batch2.push(await createOrder({ customer: customer.user, owner: owner.user, product }));
      }

      const [res1, res2] = await Promise.all([
        request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent1.token}`)
          .send({
            orderIds: batch1.map((o) => o._id.toString()),
            latitude: 13.0827,
            longitude: 80.2707,
          }),
        request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent1.token}`)
          .send({
            orderIds: batch2.map((o) => o._id.toString()),
            latitude: 13.0827,
            longitude: 80.2707,
          }),
      ]);

      expect([res1.status, res2.status].sort((a, b) => a - b)).toEqual([200, 403]);

      const winningRes = res1.status === 200 ? res1 : res2;
      expect(winningRes.body.success).toBe(true);
      expect(winningRes.body.count).toBe(6);
      expect(winningRes.body.data).toHaveLength(6);

      const activeClaimedOrders = await Order.find({
        assignedAgent: agent1.user._id,
        status: { $in: ["assigned", "shipped", "out-for-delivery"] },
      });
      expect(activeClaimedOrders).toHaveLength(6);
      expect(activeClaimedOrders.length).toBeLessThanOrEqual(10);

      const remainingPending = await Order.find({
        _id: { $in: [...batch1, ...batch2].map((o) => o._id) },
        assignedAgent: null,
        status: "pending",
        deliveryStage: "UNCLAIMED",
      });
      expect(remainingPending).toHaveLength(6);
    });
  });
});

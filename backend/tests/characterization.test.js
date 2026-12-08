const request = require("supertest");
const app = require("../src/app");
const Product = require("../src/models/product");
const Order = require("../src/models/Order");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createProduct,
  createOrder,
} = require("./helpers/testData");

describe("Backend Characterization Tests", () => {
  describe("(i) Order Creation & Multi-Item Stock Rollback", () => {
    it("creates an order with coordinates in deliveryAddress (201) and decrements product stock", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const product = await createProduct(owner.user._id, {
        name: "Widget Alpha",
        price: 250,
        stock: 10,
      });

      const res = await request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          items: [{ productId: product._id.toString(), quantity: 3 }],
          deliveryAddress: {
            fullAddress: "10 Anna Salai, Chennai, Tamil Nadu, 600002",
            street: "Anna Salai",
            city: "Chennai",
            state: "Tamil Nadu",
            postalCode: "600002",
            country: "India",
            latitude: 13.0569,
            longitude: 80.2425,
          },
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeDefined();
      expect(res.body.data.status).toBe("pending");
      expect(res.body.data.totalPrice).toBe(750);

      const updatedProduct = await Product.findById(product._id);
      expect(updatedProduct.stock).toBe(7);
    });

    it("rejects multi-item order with insufficient stock on item 2 (400) and leaves item 1 stock un-decremented", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const prod1 = await createProduct(owner.user._id, {
        name: "In-Stock Item",
        price: 100,
        stock: 10,
      });
      const prod2 = await createProduct(owner.user._id, {
        name: "Low-Stock Item",
        price: 200,
        stock: 2,
      });

      const res = await request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          items: [
            { productId: prod1._id.toString(), quantity: 4 },
            { productId: prod2._id.toString(), quantity: 5 },
          ],
          deliveryAddress: {
            fullAddress: "12 Cathedral Road, Chennai, Tamil Nadu, 600086",
            city: "Chennai",
            state: "Tamil Nadu",
            postalCode: "600086",
            latitude: 13.0485,
            longitude: 80.255,
          },
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/insufficient stock/i);

      const dbProd1 = await Product.findById(prod1._id);
      const dbProd2 = await Product.findById(prod2._id);
      expect(dbProd1.stock).toBe(10);
      expect(dbProd2.stock).toBe(2);
      expect(await Order.countDocuments()).toBe(0);
    });
  });

  describe("(ii) Order Cancellation Idempotency, Claimed Guard & Ownership", () => {
    it("cancels a pending UNCLAIMED order once (200), blocks duplicate cancel (409), blocks cancel after driver claim (409), and blocks cancel by another customer (404)", async () => {
      const owner = await createBusinessOwner();
      const customer1 = await createCustomer();
      const customer2 = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, {
        name: "Cancellable Item",
        price: 150,
        stock: 10,
      });

      // Order 1: place via API (stock: 10 -> 7)
      const createRes1 = await request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${customer1.token}`)
        .send({
          items: [{ productId: product._id.toString(), quantity: 3 }],
          deliveryAddress: {
            fullAddress: "10 Anna Salai, Chennai",
            latitude: 13.0569,
            longitude: 80.2425,
          },
        });
      expect(createRes1.status).toBe(201);
      const order1Id = createRes1.body.data._id;
      expect((await Product.findById(product._id)).stock).toBe(7);

      // 1st cancel by customer1 -> 200 and stock restored once (7 -> 10)
      const cancel1 = await request(app)
        .delete(`/api/orders/${order1Id}`)
        .set("Authorization", `Bearer ${customer1.token}`)
        .send({ reason: "Changed mind" });

      expect(cancel1.status).toBe(200);
      expect(cancel1.body.success).toBe(true);
      expect((await Product.findById(product._id)).stock).toBe(10);

      // 2nd cancel on same order -> 409 /already cancelled/i and NO double-restore
      const cancel2 = await request(app)
        .delete(`/api/orders/${order1Id}`)
        .set("Authorization", `Bearer ${customer1.token}`)
        .send({ reason: "Retry cancel" });

      expect(cancel2.status).toBe(409);
      expect(cancel2.body.message).toMatch(/already cancelled/i);
      expect((await Product.findById(product._id)).stock).toBe(10);

      // Order 2: place via API (stock: 10 -> 8), then claim by driver, then cancel attempt -> 409
      const createRes2 = await request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${customer1.token}`)
        .send({
          items: [{ productId: product._id.toString(), quantity: 2 }],
          deliveryAddress: {
            fullAddress: "15 OMR, Chennai",
            latitude: 12.9716,
            longitude: 80.2432,
          },
        });
      expect(createRes2.status).toBe(201);
      const order2Id = createRes2.body.data._id;
      expect((await Product.findById(product._id)).stock).toBe(8);

      const claimRes = await request(app)
        .post(`/api/deliveries/orders/${order2Id}/claim`)
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ latitude: 13.0827, longitude: 80.2707 });
      expect(claimRes.status).toBe(200);

      const cancelClaimed = await request(app)
        .delete(`/api/orders/${order2Id}`)
        .set("Authorization", `Bearer ${customer1.token}`);
      expect(cancelClaimed.status).toBe(409);
      expect((await Product.findById(product._id)).stock).toBe(8);

      // Order 3: pending order, another customer attempts cancel -> 404
      const order3 = await createOrder({
        customer: customer1.user,
        owner: owner.user,
        product,
        quantity: 1,
      });

      const cancelOther = await request(app)
        .delete(`/api/orders/${order3._id}`)
        .set("Authorization", `Bearer ${customer2.token}`);
      expect(cancelOther.status).toBe(404);
      expect((await Order.findById(order3._id)).status).toBe("pending");
    });
  });

  describe("(iii) Concurrent Delivery Agent Claim Race", () => {
    it("allows only one of two concurrent approved Delivery Agents to claim the same pending order ([200, 409])", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent1 = await createDeliveryAgent();
      const agent2 = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 5 });

      const order = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        quantity: 1,
      });

      const [res1, res2] = await Promise.all([
        request(app)
          .post(`/api/deliveries/orders/${order._id}/claim`)
          .set("Authorization", `Bearer ${agent1.token}`)
          .send({ latitude: 13.0827, longitude: 80.2707 }),
        request(app)
          .post(`/api/deliveries/orders/${order._id}/claim`)
          .set("Authorization", `Bearer ${agent2.token}`)
          .send({ latitude: 13.083, longitude: 80.271 }),
      ]);

      const sortedStatuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(sortedStatuses).toEqual([200, 409]);

      const dbOrder = await Order.findById(order._id);
      expect(dbOrder.status).toBe("assigned");
      expect(dbOrder.deliveryStage).toBe("TO_WAREHOUSE");
      expect([
        agent1.user._id.toString(),
        agent2.user._id.toString(),
      ]).toContain(String(dbOrder.assignedAgent));
    });
  });

  describe("(iv) Role & Authentication Gates", () => {
    const protectedEndpoints = [
      "/api/deliveries",
      "/api/products",
      "/api/inventory",
      "/api/analytics",
    ];

    it("returns 401 for unauthenticated calls on deliveries, products, inventory, and analytics", async () => {
      for (const endpoint of protectedEndpoints) {
        const res = await request(app).get(endpoint);
        expect(res.status).toBe(401);
      }
    });

    it("returns 403 for Customer on deliveries, products, inventory, and analytics", async () => {
      const customer = await createCustomer();
      for (const endpoint of protectedEndpoints) {
        const res = await request(app)
          .get(endpoint)
          .set("Authorization", `Bearer ${customer.token}`);
        expect(res.status).toBe(403);
      }
    });
  });

  describe("(v) Tracking Endpoint Authorization", () => {
    it("allows creator Customer, Owner, and assigned Agent (200) while returning 404 to unrelated customer and unassigned driver", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const strangerCustomer = await createCustomer();
      const assignedAgent = await createDeliveryAgent();
      const unassignedAgent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 5 });

      const order = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: assignedAgent.user,
        overrides: {
          status: "assigned",
          deliveryStage: "TO_WAREHOUSE",
          agentLocation: {
            latitude: 13.0827,
            longitude: 80.2707,
            updatedAt: new Date(),
          },
        },
      });

      const identifiers = [order._id.toString(), order.orderId];
      for (const identifier of identifiers) {
        const custRes = await request(app)
          .get(`/api/delivery/order/${identifier}`)
          .set("Authorization", `Bearer ${customer.token}`);
        expect(custRes.status).toBe(200);
        expect(custRes.body.isClaimed).toBe(true);

        const ownerRes = await request(app)
          .get(`/api/delivery/order/${identifier}`)
          .set("Authorization", `Bearer ${owner.token}`);
        expect(ownerRes.status).toBe(200);

        const agentRes = await request(app)
          .get(`/api/delivery/order/${identifier}`)
          .set("Authorization", `Bearer ${assignedAgent.token}`);
        expect(agentRes.status).toBe(200);

        const strangerRes = await request(app)
          .get(`/api/delivery/order/${identifier}`)
          .set("Authorization", `Bearer ${strangerCustomer.token}`);
        expect(strangerRes.status).toBe(404);

        const otherDriverRes = await request(app)
          .get(`/api/delivery/order/${identifier}`)
          .set("Authorization", `Bearer ${unassignedAgent.token}`);
        expect(otherDriverRes.status).toBe(404);
      }
    });
  });
});

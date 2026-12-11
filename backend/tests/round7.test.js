const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const Order = require("../src/models/Order");
const Product = require("../src/models/product");
const requestLogger = require("../src/middleware/requestLogger");
const connectDB = require("../src/config/db");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createProduct,
  createOrder,
} = require("./helpers/testData");

describe("Round 7: Bulk-Claim Fix & Deployment Hardening", () => {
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
    jest.restoreAllMocks();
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

  describe("Item A: Bulk-Claim Anchor + Extras Flow", () => {
    it("allows claimOrder anchor + pending extras to form one shared batchId with contiguous sequenceOrder and accurate BATCH_CAP accounting", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 50 });

      const anchor = await createOrder({ customer: customer.user, owner: owner.user, product });
      const extra1 = await createOrder({ customer: customer.user, owner: owner.user, product });
      const extra2 = await createOrder({ customer: customer.user, owner: owner.user, product });

      // Step 1: Agent claims anchor via NearbyBulkModal trigger path
      const claimRes = await request(app)
        .post(`/api/deliveries/orders/${anchor._id}/claim`)
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ latitude: 13.0827, longitude: 80.2707 });

      expect(claimRes.status).toBe(200);
      expect(claimRes.body.data.status).toBe("assigned");

      // Step 2: Confirm bulk delivery with [anchor, extra1, extra2]
      const bulkRes = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({
          orderIds: [anchor._id.toString(), extra1._id.toString(), extra2._id.toString()],
          latitude: 13.0827,
          longitude: 80.2707,
        });

      expect(bulkRes.status).toBe(200);
      expect(bulkRes.body.success).toBe(true);
      expect(typeof bulkRes.body.batchId).toBe("string");
      expect(bulkRes.body.count).toBe(3);
      expect(bulkRes.body.data).toHaveLength(3);

      const batchId = bulkRes.body.batchId;
      const seqs = bulkRes.body.data.map((d) => d.sequenceOrder).sort((a, b) => a - b);
      expect(seqs).toEqual([1, 2, 3]);

      for (const ord of [anchor, extra1, extra2]) {
        const dbOrd = await Order.findById(ord._id);
        expect(dbOrd.batchId).toBe(batchId);
        expect(dbOrd.status).toBe("assigned");
        expect(dbOrd.deliveryStage).toBe("TO_WAREHOUSE");
        expect(String(dbOrd.assignedAgent)).toBe(String(agent.user._id));
      }

      // Cap check without double-counting anchor: 3 active now; add 5 more => 8 active, claim 1 anchor (9), bulk-claim [anchor2, extraCap1] => 10 succeeds
      for (let i = 0; i < 5; i++) {
        await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          assignedAgent: agent.user,
          overrides: { status: "shipped", deliveryStage: "TO_CUSTOMER" },
        });
      }
      const anchor2 = await createOrder({ customer: customer.user, owner: owner.user, product });
      const capClaim = await request(app)
        .post(`/api/deliveries/orders/${anchor2._id}/claim`)
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ latitude: 13.0827, longitude: 80.2707 });
      expect(capClaim.status).toBe(200);

      const extraCap1 = await createOrder({ customer: customer.user, owner: owner.user, product });
      const extraCap2 = await createOrder({ customer: customer.user, owner: owner.user, product });

      // 9 active + 2 pending = 11 -> rejected (403)
      const overCapRes = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({
          orderIds: [anchor2._id.toString(), extraCap1._id.toString(), extraCap2._id.toString()],
          latitude: 13.0827,
          longitude: 80.2707,
        });
      expect(overCapRes.status).toBe(403);
      expect((await Order.findById(anchor2._id)).batchId).toBeNull();
      expect((await Order.findById(extraCap1._id)).status).toBe("pending");

      // 9 active + 1 pending = 10 -> succeeds (200) without double-counting anchor2
      const exactCapRes = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({
          orderIds: [anchor2._id.toString(), extraCap1._id.toString()],
          latitude: 13.0827,
          longitude: 80.2707,
        });
      expect(exactCapRes.status).toBe(200);
      expect(exactCapRes.body.count).toBe(2);
      expect((await Order.findById(anchor2._id)).batchId).toBe(exactCapRes.body.batchId);
      expect((await Order.findById(extraCap1._id)).batchId).toBe(exactCapRes.body.batchId);
    });

    it("ensures a second identical bulk request (sequential or concurrent) does not corrupt the batch", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const anchor = await createOrder({ customer: customer.user, owner: owner.user, product });
      const extra = await createOrder({ customer: customer.user, owner: owner.user, product });

      await request(app)
        .post(`/api/deliveries/orders/${anchor._id}/claim`)
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ latitude: 13.0827, longitude: 80.2707 });

      const payload = {
        orderIds: [anchor._id.toString(), extra._id.toString()],
        latitude: 13.0827,
        longitude: 80.2707,
      };

      const [res1, res2] = await Promise.all([
        request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent.token}`)
          .send(payload),
        request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent.token}`)
          .send(payload),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses[0]).toBe(200);
      expect(statuses[1]).toBeGreaterThanOrEqual(400);

      const winner = res1.status === 200 ? res1 : res2;
      const originalBatchId = winner.body.batchId;
      const dbAnchorBefore = await Order.findById(anchor._id);
      const dbExtraBefore = await Order.findById(extra._id);
      expect(dbAnchorBefore.batchId).toBe(originalBatchId);
      expect(dbExtraBefore.batchId).toBe(originalBatchId);

      // Third explicit sequential replay also fails cleanly with zero mutation
      const seqReplay = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent.token}`)
        .send(payload);
      expect(seqReplay.status).toBeGreaterThanOrEqual(400);

      const dbAnchorAfter = await Order.findById(anchor._id);
      const dbExtraAfter = await Order.findById(extra._id);
      expect(dbAnchorAfter.batchId).toBe(originalBatchId);
      expect(dbAnchorAfter.sequenceOrder).toBe(dbAnchorBefore.sequenceOrder);
      expect(dbExtraAfter.batchId).toBe(originalBatchId);
      expect(dbExtraAfter.sequenceOrder).toBe(dbExtraBefore.sequenceOrder);
    });

    it("when every extra order is lost to a mid-flight race, leaves anchor unmodified (batchId stays null)", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent1 = await createDeliveryAgent();
      const agent2 = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const anchor = await createOrder({ customer: customer.user, owner: owner.user, product });
      const extra = await createOrder({ customer: customer.user, owner: owner.user, product });

      const claimRes = await request(app)
        .post(`/api/deliveries/orders/${anchor._id}/claim`)
        .set("Authorization", `Bearer ${agent1.token}`)
        .send({ latitude: 13.0827, longitude: 80.2707 });
      expect(claimRes.status).toBe(200);

      const { findSpy, state } = interceptNextBulkFindAndClaim({ order: extra, agent: agent2 });
      let bulkRes;
      try {
        bulkRes = await request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent1.token}`)
          .send({
            orderIds: [anchor._id.toString(), extra._id.toString()],
            latitude: 13.0827,
            longitude: 80.2707,
          });
      } finally {
        findSpy.mockRestore();
      }

      expect(state.intercepted).toBe(true);
      expect(bulkRes.status).toBe(409);

      const dbAnchor = await Order.findById(anchor._id);
      expect(dbAnchor.batchId).toBeNull();
      expect(dbAnchor.sequenceOrder).toBeNull();
      expect(dbAnchor.status).toBe("assigned");
      expect(dbAnchor.deliveryStage).toBe("TO_WAREHOUSE");
      expect(String(dbAnchor.assignedAgent)).toBe(String(agent1.user._id));

      const dbExtra = await Order.findById(extra._id);
      expect(String(dbExtra.assignedAgent)).toBe(String(agent2.user._id));
      expect(dbExtra.batchId).toBeNull();
    });

    it("reports extra already taken by another agent without claiming pending extras or mutating anchor", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent1 = await createDeliveryAgent();
      const agent2 = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const anchor = await createOrder({ customer: customer.user, owner: owner.user, product });
      const freeExtra = await createOrder({ customer: customer.user, owner: owner.user, product });
      const takenExtra = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent2.user,
        overrides: { status: "assigned", deliveryStage: "TO_WAREHOUSE" },
      });

      await request(app)
        .post(`/api/deliveries/orders/${anchor._id}/claim`)
        .set("Authorization", `Bearer ${agent1.token}`)
        .send({ latitude: 13.0827, longitude: 80.2707 });

      const res = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent1.token}`)
        .send({
          orderIds: [
            anchor._id.toString(),
            freeExtra._id.toString(),
            takenExtra._id.toString(),
          ],
          latitude: 13.0827,
          longitude: 80.2707,
        });

      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/already assigned to another agent/i);
      expect((await Order.findById(anchor._id)).batchId).toBeNull();
      expect((await Order.findById(freeExtra._id)).status).toBe("pending");
      expect((await Order.findById(freeExtra._id)).assignedAgent).toBeNull();
      expect(String((await Order.findById(takenExtra._id)).assignedAgent)).toBe(
        String(agent2.user._id)
      );
    });

    it("rejects cancelled and terminal orders as well as another agent's anchor", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent1 = await createDeliveryAgent();
      const agent2 = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 20 });

      const anchor = await createOrder({ customer: customer.user, owner: owner.user, product });
      await request(app)
        .post(`/api/deliveries/orders/${anchor._id}/claim`)
        .set("Authorization", `Bearer ${agent1.token}`)
        .send({ latitude: 13.0827, longitude: 80.2707 });

      for (const terminalStatus of ["cancelled", "delivered", "completed", "failed", "returned"]) {
        const termOrd = await createOrder({
          customer: customer.user,
          owner: owner.user,
          product,
          overrides: { status: terminalStatus },
        });
        const res = await request(app)
          .post("/api/deliveries/bulk-claim")
          .set("Authorization", `Bearer ${agent1.token}`)
          .send({
            orderIds: [anchor._id.toString(), termOrd._id.toString()],
            latitude: 13.0827,
            longitude: 80.2707,
          });
        expect(res.status).toBe(400);
        expect((await Order.findById(anchor._id)).batchId).toBeNull();
      }

      const otherAnchor = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent2.user,
        overrides: { status: "assigned", deliveryStage: "TO_WAREHOUSE" },
      });
      const pendingExtra = await createOrder({ customer: customer.user, owner: owner.user, product });

      const crossRes = await request(app)
        .post("/api/deliveries/bulk-claim")
        .set("Authorization", `Bearer ${agent1.token}`)
        .send({
          orderIds: [otherAnchor._id.toString(), pendingExtra._id.toString()],
          latitude: 13.0827,
          longitude: 80.2707,
        });
      expect(crossRes.status).toBe(409);
      expect(String((await Order.findById(otherAnchor._id)).assignedAgent)).toBe(
        String(agent2.user._id)
      );
      expect((await Order.findById(pendingExtra._id)).assignedAgent).toBeNull();
    });
  });

  describe("Item B: CORS Production Allowlist", () => {
    const savedEnv = {};

    beforeEach(() => {
      savedEnv.NODE_ENV = process.env.NODE_ENV;
      savedEnv.FRONTEND_URL = process.env.FRONTEND_URL;
      savedEnv.CORS_ORIGINS = process.env.CORS_ORIGINS;
    });

    afterEach(() => {
      if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = savedEnv.NODE_ENV;
      if (savedEnv.FRONTEND_URL === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = savedEnv.FRONTEND_URL;
      if (savedEnv.CORS_ORIGINS === undefined) delete process.env.CORS_ORIGINS;
      else process.env.CORS_ORIGINS = savedEnv.CORS_ORIGINS;
    });

    it("enforces strict FRONTEND_URL + CORS_ORIGINS allowlist in production and blocks unknown & localhost origins with callback(null, false)", async () => {
      process.env.NODE_ENV = "production";
      process.env.FRONTEND_URL = "https://app.logitrack.example/";
      process.env.CORS_ORIGINS = "https://admin.logitrack.example, https://staging.logitrack.example/";

      const allowedPrimary = await request(app)
        .get("/health")
        .set("Origin", "https://app.logitrack.example");
      expect(allowedPrimary.status).toBe(200);
      expect(allowedPrimary.headers["access-control-allow-origin"]).toBe(
        "https://app.logitrack.example"
      );
      expect(allowedPrimary.headers["access-control-allow-credentials"]).toBe("true");

      const allowedExtra = await request(app)
        .get("/health")
        .set("Origin", "https://staging.logitrack.example");
      expect(allowedExtra.headers["access-control-allow-origin"]).toBe(
        "https://staging.logitrack.example"
      );

      const blockedEvil = await request(app)
        .get("/health")
        .set("Origin", "https://evil.example");
      expect(blockedEvil.status).toBe(200);
      expect(blockedEvil.headers["access-control-allow-origin"]).toBeUndefined();

      const blockedLocalhostProd = await request(app)
        .get("/health")
        .set("Origin", "http://localhost:3000");
      expect(blockedLocalhostProd.status).toBe(200);
      expect(blockedLocalhostProd.headers["access-control-allow-origin"]).toBeUndefined();

      const noOrigin = await request(app).get("/health");
      expect(noOrigin.status).toBe(200);
      expect(noOrigin.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("allows http://localhost:3000 when NODE_ENV is not production", async () => {
      process.env.NODE_ENV = "development";
      delete process.env.FRONTEND_URL;
      delete process.env.CORS_ORIGINS;

      const localRes = await request(app)
        .get("/health")
        .set("Origin", "http://localhost:3000");
      expect(localRes.status).toBe(200);
      expect(localRes.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    });
  });

  describe("Item C: Secret-Free Logging", () => {
    it("connectDB never logs MongoDB URI or credentials", async () => {
      const origUri = process.env.MONGO_URI;
      const logs = [];
      const errors = [];
      const logSpy = jest.spyOn(console, "log").mockImplementation((...args) => {
        logs.push(args.join(" "));
      });
      const errSpy = jest.spyOn(console, "error").mockImplementation((...args) => {
        errors.push(args.join(" "));
      });
      const connectSpy = jest.spyOn(mongoose, "connect").mockResolvedValue({ connection: {} });

      try {
        process.env.MONGO_URI =
          "mongodb+srv:" + "//dbuser:SuperSecretPass123@cluster.example.mongodb.net/logitrack";
        await connectDB();
      } finally {
        if (origUri === undefined) delete process.env.MONGO_URI;
        else process.env.MONGO_URI = origUri;
        connectSpy.mockRestore();
        logSpy.mockRestore();
        errSpy.mockRestore();
      }

      const combined = [...logs, ...errors].join("\n");
      expect(combined).toContain("MongoDB connected");
      expect(combined).not.toContain("SuperSecretPass123");
      expect(combined).not.toContain("dbuser");
      expect(combined).not.toContain("mongodb+srv://");
    });

    it("requestLogger excludes query strings so query tokens are never logged", () => {
      const logs = [];
      const logSpy = jest.spyOn(console, "log").mockImplementation((...args) => {
        logs.push(args.join(" "));
      });
      const finishHandlers = [];
      const fakeReq = {
        method: "GET",
        path: "/api/auth/me",
        originalUrl: "/api/auth/me?token=SensitiveJwtValue999",
      };
      const fakeRes = {
        statusCode: 200,
        on: (evt, cb) => {
          if (evt === "finish") finishHandlers.push(cb);
        },
      };

      try {
        requestLogger(fakeReq, fakeRes, () => {});
        finishHandlers.forEach((fn) => fn());
      } finally {
        logSpy.mockRestore();
      }

      const combined = logs.join("\n");
      expect(combined).toContain("/api/auth/me");
      expect(combined).not.toContain("SensitiveJwtValue999");
      expect(combined).not.toContain("?token=");
    });
  });

  describe("Item D: /health DB Readiness Check", () => {
    it("returns 200 { status: 'ok', db: 'connected', uptime } when DB connected and 503 { status: 'degraded', db: 'disconnected' } when disconnected", async () => {
      const okRes = await request(app).get("/health");
      expect(okRes.status).toBe(200);
      expect(okRes.body).toEqual({
        status: "ok",
        db: "connected",
        uptime: expect.any(Number),
      });

      const originalDescriptor = Object.getOwnPropertyDescriptor(
        mongoose.connection,
        "readyState"
      );
      Object.defineProperty(mongoose.connection, "readyState", {
        configurable: true,
        get: () => 0,
      });

      try {
        const downRes = await request(app).get("/health");
        expect(downRes.status).toBe(503);
        expect(downRes.body).toEqual({
          status: "degraded",
          db: "disconnected",
        });
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(mongoose.connection, "readyState", originalDescriptor);
        } else {
          delete mongoose.connection.readyState;
        }
      }
    });
  });

  describe("Item E & F & G: Shutdown, Env Validator & Proxy Normalization", () => {
    it("env validator validates required production vars (MONGO_URI or MONGODB_URI), rejects short/placeholder JWT_SECRET without printing secret values, and warns in dev", () => {
      const { validateEnv } = require("../src/config/env");

      const baseProd = {
        NODE_ENV: "production",
        MONGO_URI: "mongodb+srv:"+"//user:secret@cluster.example/db",
        JWT_SECRET: "a-very-long-production-secret-at-least-32-chars",
        FRONTEND_URL: "https://app.logitrack.example",
        BREVO_USER: "brevo-user",
        BREVO_PASS: "brevo-secret-pass",
        MAIL_FROM: "LogiTrack <noreply@logitrack.example>",
        CLOUDINARY_CLOUD_NAME: "cloud-name",
        CLOUDINARY_API_KEY: "api-key",
        CLOUDINARY_API_SECRET: "cloud-secret",
        GEOAPIFY_API_KEY: "geo-key",
        TRUST_PROXY: "1",
      };

      expect(() => validateEnv(baseProd)).not.toThrow();

      // MONGODB_URI alias satisfies Mongo requirement in production
      const mongoAlias = { ...baseProd, MONGODB_URI: baseProd.MONGO_URI };
      delete mongoAlias.MONGO_URI;
      expect(() => validateEnv(mongoAlias)).not.toThrow();

      // Missing required variable throws name only, never secret value
      const missingBrevo = { ...baseProd };
      delete missingBrevo.BREVO_USER;
      let errMsg = "";
      try {
        validateEnv(missingBrevo);
      } catch (e) {
        errMsg = e.message;
      }
      expect(errMsg).toContain("BREVO_USER");
      expect(errMsg).not.toContain("brevo-secret-pass");
      expect(errMsg).not.toContain("a-very-long-production-secret-at-least-32-chars");

      // Short JWT_SECRET or known placeholder rejected in production
      expect(() =>
        validateEnv({ ...baseProd, JWT_SECRET: "short-secret" })
      ).toThrow(/JWT_SECRET/);
      expect(() =>
        validateEnv({ ...baseProd, JWT_SECRET: "your_jwt_secret_here_your_jwt_secret_here" })
      ).toThrow(/JWT_SECRET/);

      // Optional vars warn in production without failing
      const warns = [];
      const warnSpy = jest.spyOn(console, "warn").mockImplementation((...args) => {
        warns.push(args.join(" "));
      });
      try {
        const noOptionals = { ...baseProd };
        delete noOptionals.GEOAPIFY_API_KEY;
        delete noOptionals.TRUST_PROXY;
        expect(() => validateEnv(noOptionals)).not.toThrow();
        expect(warns.join("\n")).toContain("GEOAPIFY_API_KEY");
        expect(warns.join("\n")).toContain("TRUST_PROXY");

        // Development mode warns instead of throwing
        warns.length = 0;
        expect(() => validateEnv({ NODE_ENV: "development" })).not.toThrow();
        expect(warns.join("\n")).toContain("JWT_SECRET");
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("server.js exports graceful shutdown handler cleanly without executing startServer under Jest", async () => {
      const serverPath = path.join(__dirname, "../src/server.js");
      const source = fs.readFileSync(serverPath, "utf8");
      expect(source).toContain("createShutdownHandler");

      const serverMod = require("../src/server");
      expect(typeof serverMod.createShutdownHandler).toBe("function");

      const close = jest.fn((cb) => cb && cb());
      const disconnectDB = jest.fn().mockResolvedValue(undefined);
      const exit = jest.fn();

      const shutdown = serverMod.createShutdownHandler({
        getServer: () => ({ close }),
        disconnectDB,
        exit,
      });

      await shutdown("SIGTERM");
      expect(close).toHaveBeenCalledTimes(1);
      expect(disconnectDB).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
    });

    it("normalizes mixed-case/whitespace TRUST_PROXY safely without throwing proxy-addr TypeError", () => {
      expect(typeof app.resolveTrustProxy).toBe("function");
      expect(app.resolveTrustProxy("False")).toBe(false);
      expect(app.resolveTrustProxy(" false ")).toBe(false);
      expect(app.resolveTrustProxy("true")).toBe(1);
      expect(app.resolveTrustProxy(" 1 ")).toBe(1);
      expect(app.resolveTrustProxy("2")).toBe(2);
    });
  });

  describe("Item H: assignOrder Driver Approval & Active Guard", () => {
    it("rejects pending, rejected, inactive Delivery Agents and non-driver users (400), and assigns approved active Delivery Agent (200)", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const pendingDriver = await createDeliveryAgent({ status: "pending" });
      const rejectedDriver = await createDeliveryAgent({ status: "rejected" });
      const inactiveDriver = await createDeliveryAgent({ status: "approved", isActive: false });
      const approvedDriver = await createDeliveryAgent({ status: "approved", isActive: true });
      const product = await createProduct(owner.user._id, { stock: 20 });

      const order = await createOrder({ customer: customer.user, owner: owner.user, product });

      for (const badTarget of [
        pendingDriver.user,
        rejectedDriver.user,
        inactiveDriver.user,
        customer.user,
      ]) {
        const res = await request(app)
          .post(`/api/deliveries/orders/${order._id}/assign`)
          .set("Authorization", `Bearer ${owner.token}`)
          .send({ agentId: badTarget._id.toString() });
        expect(res.status).toBe(400);
        expect((await Order.findById(order._id)).assignedAgent).toBeNull();
      }

      const okRes = await request(app)
        .post(`/api/deliveries/orders/${order._id}/assign`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ agentId: approvedDriver.user._id.toString() });

      expect(okRes.status).toBe(200);
      expect(okRes.body.success).toBe(true);
      expect(String((await Order.findById(order._id)).assignedAgent)).toBe(
        String(approvedDriver.user._id)
      );
    });
  });

  describe("Item I: Owner Product Search Regex Escaping & Length Cap", () => {
    it("escapes special regex characters, caps q at 100 chars, and ignores object query params safely", async () => {
      const owner = await createBusinessOwner();
      const specialName = "Widget (Pro)[v2]+*?\\";
      const longSuffix = "x".repeat(50);
      const longPrefix = "LongPrefixMatch_" + "a".repeat(84);

      const specialProd = await createProduct(owner.user._id, {
        name: specialName,
        sku: "SP-001",
      });
      await createProduct(owner.user._id, {
        name: "Normal Widget",
        sku: "NM-002",
      });
      const longProd = await createProduct(owner.user._id, {
        name: longPrefix + longSuffix,
        sku: "LG-003",
      });

      const specialRes = await request(app)
        .get("/api/products")
        .set("Authorization", `Bearer ${owner.token}`)
        .query({ q: "(Pro)[v2]+*?\\" });
      expect(specialRes.status).toBe(200);
      expect(specialRes.body.count).toBe(1);
      expect(specialRes.body.data[0]._id).toBe(specialProd._id.toString());

      // >100 chars q truncates to first 100 chars safely (matching longProd even if tail differs)
      const longRes = await request(app)
        .get("/api/products")
        .set("Authorization", `Bearer ${owner.token}`)
        .query({ q: longPrefix + "DIFFERENT_AFTER_100" });
      expect(longRes.status).toBe(200);
      expect(longRes.body.data.map((p) => p._id)).toContain(longProd._id.toString());

      // Express 5 object query parameter does not throw 500
      const objRes = await request(app)
        .get("/api/products?q[$ne]=nope&category[$ne]=foo")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(objRes.status).toBe(200);
      expect(objRes.body.count).toBe(3);
    });
  });
});

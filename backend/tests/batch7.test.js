const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const request = require("supertest");
const app = require("../src/app");
const User = require("../src/models/User");
const Product = require("../src/models/product");
const {
  DEFAULT_PASSWORD,
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createAdmin,
  createProduct,
  createOrder,
} = require("./helpers/testData");

describe("Batch 7: Security Fixes & Authorization Guards", () => {
  describe("7.1 Login, Pending/Rejected Accounts & authenticateToken", () => {
    it("returns identical 400 Invalid Credentials with no token for unknown email, wrong role, and wrong password (including pending/rejected)", async () => {
      const ownerApproved = await createBusinessOwner({ status: "approved" });
      const ownerPending = await createBusinessOwner({ status: "pending" });
      const ownerRejected = await createBusinessOwner({ status: "rejected" });

      const unknownRes = await request(app).post("/api/auth/login").send({
        email: "nobody@gmail.com",
        password: DEFAULT_PASSWORD,
        role: "Business Owner",
      });

      const wrongPassApprovedRes = await request(app).post("/api/auth/login").send({
        email: ownerApproved.user.email,
        password: "WrongPassword!1",
        role: "Business Owner",
      });

      const wrongPassPendingRes = await request(app).post("/api/auth/login").send({
        email: ownerPending.user.email,
        password: "WrongPassword!1",
        role: "Business Owner",
      });

      const wrongPassRejectedRes = await request(app).post("/api/auth/login").send({
        email: ownerRejected.user.email,
        password: "WrongPassword!1",
        role: "Business Owner",
      });

      const wrongRoleValidPassRes = await request(app).post("/api/auth/login").send({
        email: ownerApproved.user.email,
        password: DEFAULT_PASSWORD,
        role: "Customer",
      });

      const wrongRolePendingRes = await request(app).post("/api/auth/login").send({
        email: ownerPending.user.email,
        password: "WrongPassword!1",
        role: "Delivery Agent",
      });

      const responses = [
        unknownRes,
        wrongPassApprovedRes,
        wrongPassPendingRes,
        wrongPassRejectedRes,
        wrongRoleValidPassRes,
        wrongRolePendingRes,
      ];

      for (const res of responses) {
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ message: "Invalid Credentials" });
        expect(res.body.token).toBeUndefined();
      }
    });

    it("issues a token to a pending owner only on valid password and blocks every route except GET /api/auth/me", async () => {
      const ownerPending = await createBusinessOwner({ status: "pending" });

      const loginRes = await request(app).post("/api/auth/login").send({
        email: ownerPending.user.email,
        password: DEFAULT_PASSWORD,
        role: "Business Owner",
      });

      expect(loginRes.status).toBe(403);
      expect(loginRes.body.status).toBe("pending");
      expect(typeof loginRes.body.token).toBe("string");
      expect(loginRes.body.token.length).toBeGreaterThan(10);

      const pendingToken = loginRes.body.token;

      const meRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${pendingToken}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.success).toBe(true);
      expect(meRes.body.data.status).toBe("pending");

      const blockedPaths = [
        { method: "get", path: "/api/products" },
        { method: "get", path: "/api/orders" },
        { method: "get", path: "/api/deliveries" },
        { method: "put", path: "/api/auth/me/password" },
      ];

      for (const reqSpec of blockedPaths) {
        const res = await request(app)
          [reqSpec.method](reqSpec.path)
          .set("Authorization", `Bearer ${pendingToken}`)
          .send({});
        expect(res.status).toBe(403);
        expect(res.body).toEqual({
          message: "Account not approved",
          status: "pending",
        });
      }
    });

    it("issues a token to a rejected owner only on valid password and blocks every route except GET /api/auth/me", async () => {
      const ownerRejected = await createBusinessOwner({
        status: "rejected",
        applicationRejectionReason: "Invalid shop license",
      });

      const wrongPassRes = await request(app).post("/api/auth/login").send({
        email: ownerRejected.user.email,
        password: "WrongPassword!1",
        role: "Business Owner",
      });
      expect(wrongPassRes.status).toBe(400);
      expect(wrongPassRes.body).toEqual({ message: "Invalid Credentials" });
      expect(wrongPassRes.body.token).toBeUndefined();

      const loginRes = await request(app).post("/api/auth/login").send({
        email: ownerRejected.user.email,
        password: DEFAULT_PASSWORD,
        role: "Business Owner",
      });

      expect(loginRes.status).toBe(403);
      expect(loginRes.body.status).toBe("rejected");
      expect(typeof loginRes.body.token).toBe("string");
      expect(loginRes.body.token.length).toBeGreaterThan(10);

      const rejectedToken = loginRes.body.token;

      const meRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${rejectedToken}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.success).toBe(true);
      expect(meRes.body.data.status).toBe("rejected");

      const blockedPaths = [
        { method: "get", path: "/api/products" },
        { method: "get", path: "/api/orders" },
        { method: "get", path: "/api/deliveries" },
        { method: "put", path: "/api/auth/me/password" },
      ];

      for (const reqSpec of blockedPaths) {
        const res = await request(app)
          [reqSpec.method](reqSpec.path)
          .set("Authorization", `Bearer ${rejectedToken}`)
          .send({});
        expect(res.status).toBe(403);
        expect(res.body).toEqual({
          message: "Account not approved",
          status: "rejected",
        });
      }
    });

    it("returns 401 Invalid or expired token for expired and garbage JWTs", async () => {
      const customer = await createCustomer();
      const expiredToken = jwt.sign(
        { id: customer.user._id.toString(), userId: customer.user._id.toString(), role: "Customer" },
        process.env.JWT_SECRET,
        { expiresIn: "-10s" }
      );
      const garbageToken = "not-a-valid-jwt-token";

      for (const badToken of [expiredToken, garbageToken]) {
        const ordersRes = await request(app)
          .get("/api/orders")
          .set("Authorization", `Bearer ${badToken}`);
        expect(ordersRes.status).toBe(401);
        expect(ordersRes.body).toEqual({ message: "Invalid or expired token" });

        const meRes = await request(app)
          .get("/api/auth/me")
          .set("Authorization", `Bearer ${badToken}`);
        expect(meRes.status).toBe(401);
        expect(meRes.body).toEqual({ message: "Invalid or expired token" });
      }
    });

    it("keeps approved customer flows working and unlocks owner routes after admin approval", async () => {
      const customer = await createCustomer();
      const admin = await createAdmin();
      const pendingOwner = await createBusinessOwner({ status: "pending" });

      // Approved customer login + product/order access
      const custLogin = await request(app).post("/api/auth/login").send({
        email: customer.user.email,
        password: DEFAULT_PASSWORD,
        role: "Customer",
      });
      expect(custLogin.status).toBe(200);
      expect(typeof custLogin.body.token).toBe("string");

      const custProducts = await request(app)
        .get("/api/customer/products")
        .set("Authorization", `Bearer ${custLogin.body.token}`);
      expect(custProducts.status).toBe(200);

      // Pending owner gets token, is initially blocked on /api/products
      const pendingLogin = await request(app).post("/api/auth/login").send({
        email: pendingOwner.user.email,
        password: DEFAULT_PASSWORD,
        role: "Business Owner",
      });
      expect(pendingLogin.status).toBe(403);
      const pendingToken = pendingLogin.body.token;

      const blockedRes = await request(app)
        .get("/api/products")
        .set("Authorization", `Bearer ${pendingToken}`);
      expect(blockedRes.status).toBe(403);

      // Admin approves owner -> same token (since authenticateToken loads live DB user) now passes
      const approveRes = await request(app)
        .patch(`/api/admin/approve/${pendingOwner.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);
      expect(approveRes.status).toBe(200);

      const allowedRes = await request(app)
        .get("/api/products")
        .set("Authorization", `Bearer ${pendingToken}`);
      expect(allowedRes.status).toBe(200);

      const approvedLogin = await request(app).post("/api/auth/login").send({
        email: pendingOwner.user.email,
        password: DEFAULT_PASSWORD,
        role: "Business Owner",
      });
      expect(approvedLogin.status).toBe(200);
    });
  });

  describe("7.2 Product Create & Update Allowlist", () => {
    it("ignores disallowed fields on createProduct and validates price, stock, minStock, and name", async () => {
      const owner = await createBusinessOwner();
      const otherOwner = await createBusinessOwner();
      const spoofedId = new mongoose.Types.ObjectId();

      const createRes = await request(app)
        .post("/api/products")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          _id: spoofedId.toString(),
          ownerId: otherOwner.user._id.toString(),
          isActive: false,
          deletedAt: new Date().toISOString(),
          name: "  Safe Widget  ",
          description: "  Solid widget  ",
          price: 199.5,
          stock: 15,
          minStock: 4,
          category: "Hardware",
          sku: "SAFE-001",
          status: "In Stock",
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data._id).not.toBe(spoofedId.toString());
      expect(createRes.body.data.ownerId).toBe(owner.user._id.toString());
      expect(createRes.body.data.isActive).toBe(true);
      expect(createRes.body.data.deletedAt).toBeNull();
      expect(createRes.body.data.name).toBe("Safe Widget");
      expect(createRes.body.data.stock).toBe(15);
      expect(createRes.body.data.minStock).toBe(4);

      const invalidPayloads = [
        { name: "Bad Price", price: -5 },
        { name: "Float Stock", price: 10, stock: 2.5 },
        { name: "Neg Stock", price: 10, stock: -1 },
        { name: "Float MinStock", price: 10, minStock: 1.5 },
        { name: "   ", price: 10 },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .post("/api/products")
          .set("Authorization", `Bearer ${owner.token}`)
          .send(payload);
        expect(res.status).toBe(400);
      }
    });

    it("ignores ownerId, isActive false, and stock on updateProduct while updating allowed fields", async () => {
      const owner = await createBusinessOwner();
      const otherOwner = await createBusinessOwner();
      const product = await createProduct(owner.user._id, {
        name: "Original Widget",
        price: 100,
        stock: 20,
        minStock: 5,
        sku: "ORIG-001",
      });

      const updateRes = await request(app)
        .put(`/api/products/${product._id}`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          ownerId: otherOwner.user._id.toString(),
          isActive: false,
          deletedAt: new Date().toISOString(),
          stock: 999,
          name: "  Renamed Widget  ",
          description: "  Updated description  ",
          price: 149.99,
          category: "Electronics",
          minStock: 8,
          sku: "RENAMED-001",
          images: ["https://res.cloudinary.com/demo/image/upload/v1/widget.png"],
        });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.ownerId).toBe(owner.user._id.toString());
      expect(updateRes.body.data.isActive).toBe(true);
      expect(updateRes.body.data.deletedAt).toBeNull();
      expect(updateRes.body.data.stock).toBe(20);
      expect(updateRes.body.data.name).toBe("Renamed Widget");
      expect(updateRes.body.data.description).toBe("Updated description");
      expect(updateRes.body.data.price).toBe(149.99);
      expect(updateRes.body.data.category).toBe("Electronics");
      expect(updateRes.body.data.minStock).toBe(8);
      expect(updateRes.body.data.sku).toBe("RENAMED-001");

      const fresh = await Product.findById(product._id);
      expect(fresh.stock).toBe(20);
      expect(fresh.isActive).toBe(true);
      expect(fresh.ownerId.toString()).toBe(owner.user._id.toString());
    });

    it("returns 404 when updating another owner's product and 400 on negative price or invalid minStock", async () => {
      const ownerA = await createBusinessOwner();
      const ownerB = await createBusinessOwner();
      const productA = await createProduct(ownerA.user._id, { sku: "OWN-A-1" });

      const otherRes = await request(app)
        .put(`/api/products/${productA._id}`)
        .set("Authorization", `Bearer ${ownerB.token}`)
        .send({ name: "Hijacked" });
      expect(otherRes.status).toBe(404);

      const negPriceRes = await request(app)
        .put(`/api/products/${productA._id}`)
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({ price: -1 });
      expect(negPriceRes.status).toBe(400);

      const badMinStockRes = await request(app)
        .put(`/api/products/${productA._id}`)
        .set("Authorization", `Bearer ${ownerA.token}`)
        .send({ minStock: 3.5 });
      expect(badMinStockRes.status).toBe(400);
    });
  });

  describe("7.3 GSTIN on Profile Update (PUT /api/auth/me)", () => {
    it("validates and normalizes gstNumber for Business Owner, allows empty string to clear, and ignores for other roles", async () => {
      const owner = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();

      // Business Owner sending gstNumber to PUT /api/auth/me -> 400 "Use /api/auth/me/kyc"
      const meGstRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ gstNumber: "INVALID-GST" });
      expect(meGstRes.status).toBe(400);
      expect(meGstRes.body).toEqual({ success: false, message: "Use /api/auth/me/kyc" });
      expect((await User.findById(owner.user._id)).gstNumber).toBe("27AAACT2727Q1ZW");

      // Invalid GSTIN for Business Owner on PUT /api/auth/me/kyc -> 400
      const invalidRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ gstNumber: "INVALID-GST" });
      expect(invalidRes.status).toBe(400);
      expect((await User.findById(owner.user._id)).gstNumber).toBe("27AAACT2727Q1ZW");

      // Valid un-normalized GSTIN on PUT /api/auth/me/kyc -> 200 & normalized
      const validRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ gstNumber: " 27aaacr 5055k1z7 " });
      expect(validRes.status).toBe(200);
      expect(validRes.body.data.gstNumber).toBe("27AAACR5055K1Z7");

      // Re-approve owner before next KYC update
      await User.findByIdAndUpdate(owner.user._id, { status: "approved" });

      // Empty string clears it on PUT /api/auth/me/kyc
      const clearRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ gstNumber: "" });
      expect(clearRes.status).toBe(200);
      expect(clearRes.body.data.gstNumber).toBe("");
      expect((await User.findById(owner.user._id)).gstNumber).toBe("");

      // Customers ignore gstNumber on PUT /api/auth/me (neither fails on invalid nor writes it)
      const custRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({ fullName: "Updated Cust", gstNumber: "INVALID-GST" });
      expect(custRes.status).toBe(200);
      expect((await User.findById(customer.user._id)).gstNumber).toBeUndefined();

      // Agents sending gstNumber on PUT /api/auth/me get 400 "Use /api/auth/me/kyc"
      const agentRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ fullName: "Updated Agent", gstNumber: "27AAACT2727Q1ZW" });
      expect(agentRes.status).toBe(400);
      expect(agentRes.body).toEqual({ success: false, message: "Use /api/auth/me/kyc" });
      expect((await User.findById(agent.user._id)).gstNumber).toBeUndefined();
    });
  });

  describe("7.4 adminController.rejectUser Role Guard", () => {
    it("returns 400 and sends no email and changes no status when rejecting Customer or Admin", async () => {
      const admin = await createAdmin();
      const targetAdmin = await createAdmin();
      const customer = await createCustomer();
      const mockSendMail = nodemailer.createTransport().sendMail;

      const custRejectRes = await request(app)
        .patch(`/api/admin/reject/${customer.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ rejectionReason: "Should not work" });
      expect(custRejectRes.status).toBe(400);
      const custDb = await User.findById(customer.user._id);
      expect(custDb.status).toBe("approved");
      expect(custDb.applicationRejectionReason).toBe("");

      const adminRejectRes = await request(app)
        .patch(`/api/admin/reject/${targetAdmin.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ rejectionReason: "Should not work" });
      expect(adminRejectRes.status).toBe(400);
      const adminDb = await User.findById(targetAdmin.user._id);
      expect(adminDb.status).toBe("approved");
      expect(adminDb.applicationRejectionReason).toBe("");

      expect(mockSendMail).not.toHaveBeenCalled();
    });
  });

  describe("7.5 GET /api/orders/business Role Gate", () => {
    it("allows Business Owner (200) and rejects Customer, Delivery Agent, and Admin with 403", async () => {
      const owner = await createBusinessOwner();
      const otherOwner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const admin = await createAdmin();

      const prod1 = await createProduct(owner.user._id, { sku: "BIZ-1" });
      const prod2 = await createProduct(otherOwner.user._id, { sku: "BIZ-2" });
      await createOrder({ customer: customer.user, owner: owner.user, product: prod1, quantity: 1 });
      await createOrder({ customer: customer.user, owner: otherOwner.user, product: prod2, quantity: 1 });

      for (const nonOwner of [customer, agent, admin]) {
        const res = await request(app)
          .get("/api/orders/business")
          .set("Authorization", `Bearer ${nonOwner.token}`);
        expect(res.status).toBe(403);
      }

      const ownerRes = await request(app)
        .get("/api/orders/business")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(ownerRes.status).toBe(200);
      expect(ownerRes.body.success).toBe(true);
      expect(ownerRes.body.count).toBe(1);
      expect(ownerRes.body.data).toHaveLength(1);
      expect(ownerRes.body.data[0].ownerId).toBe(owner.user._id.toString());
    });
  });

  describe("7.x Additional Edge-Case & Hardening Coverage", () => {
    it("blocks Admin password login, inactive users with wrong password, and unapproved Delivery Agents / PUT me / DELETE account", async () => {
      const admin = await createAdmin();
      const inactiveUser = await createCustomer({ isActive: false });
      const pendingAgent = await createDeliveryAgent({ status: "pending" });

      // Admin login via password returns 400 Invalid Credentials
      const adminLoginRes = await request(app).post("/api/auth/login").send({
        email: admin.user.email,
        password: DEFAULT_PASSWORD,
        role: "Admin",
      });
      expect(adminLoginRes.status).toBe(400);
      expect(adminLoginRes.body).toEqual({ message: "Invalid Credentials" });

      // NoSQL object payload in email -> 400 Invalid Credentials
      const nosqlRes = await request(app).post("/api/auth/login").send({
        email: { $ne: null },
        password: DEFAULT_PASSWORD,
        role: "Customer",
      });
      expect(nosqlRes.status).toBe(400);
      expect(nosqlRes.body).toEqual({ message: "Invalid Credentials" });

      // Inactive user with WRONG password -> 400 Invalid Credentials (no account existence leak)
      const inactiveWrongRes = await request(app).post("/api/auth/login").send({
        email: inactiveUser.user.email,
        password: "WrongPassword!1",
        role: "Customer",
      });
      expect(inactiveWrongRes.status).toBe(400);
      expect(inactiveWrongRes.body).toEqual({ message: "Invalid Credentials" });

      // Inactive user token gets 401 on both authenticateToken and authenticateTokenAllowUnapproved
      const inactiveMeRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${inactiveUser.token}`);
      expect(inactiveMeRes.status).toBe(401);

      const inactiveOrdersRes = await request(app)
        .get("/api/orders")
        .set("Authorization", `Bearer ${inactiveUser.token}`);
      expect(inactiveOrdersRes.status).toBe(401);

      // Pending Delivery Agent: case/whitespace-normalized login succeeds in issuing pending token, blocked on routes except GET /me
      const agentLoginRes = await request(app).post("/api/auth/login").send({
        email: `  ${pendingAgent.user.email.toUpperCase()}  `,
        password: DEFAULT_PASSWORD,
        role: "Delivery Agent",
      });
      expect(agentLoginRes.status).toBe(403);
      expect(agentLoginRes.body.status).toBe("pending");
      const agentToken = agentLoginRes.body.token;
      expect(typeof agentToken).toBe("string");

      const agentMeRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${agentToken}`);
      expect(agentMeRes.status).toBe(200);

      for (const reqSpec of [
        { method: "get", path: "/api/deliveries", body: undefined },
        { method: "put", path: "/api/auth/me", body: { fullName: "Attempt" } },
        { method: "delete", path: "/api/auth/account", body: { confirmation: "DELETE MY ACCOUNT" } },
      ]) {
        const res = await request(app)
          [reqSpec.method](reqSpec.path)
          .set("Authorization", `Bearer ${agentToken}`)
          .send(reqSpec.body);
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: "Account not approved", status: "pending" });
      }
    });

    it("rejects unsafe image URLs, NoSQL payloads, and blank SKU on product create/update; guards warehouseAddress and rejectUser edge cases", async () => {
      const owner = await createBusinessOwner({
        warehouseAddress: {
          businessName: "SafeStore",
          fullAddress: "123 Street",
          status: "pending",
          isVerified: false,
        },
      });
      const product = await createProduct(owner.user._id, { sku: "GUARD-001" });

      // Reject javascript: URL, non-array images, and object name
      for (const badBody of [
        { name: "Bad Img", price: 10, images: ["javascript:alert(1)"] },
        { name: "Bad Img Type", price: 10, images: "https://example.com/a.jpg" },
        { name: { $ne: "" }, price: 10 },
      ]) {
        const res = await request(app)
          .post("/api/products")
          .set("Authorization", `Bearer ${owner.token}`)
          .send(badBody);
        expect(res.status).toBe(400);
      }

      // Reject clearing existing SKU on update
      const blankSkuRes = await request(app)
        .put(`/api/products/${product._id}`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ sku: "   " });
      expect(blankSkuRes.status).toBe(400);

      // Business Owner PUT /api/auth/me rejects warehouseAddress; PUT /api/auth/me/kyc cannot overwrite warehouseAddress.status or isVerified
      const meWhRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          warehouseAddress: {
            fullAddress: "Updated 456 Street",
            status: "approved",
            isVerified: true,
          },
          role: "Admin",
        });
      expect(meWhRes.status).toBe(400);
      expect(meWhRes.body).toEqual({ success: false, message: "Use /api/auth/me/kyc" });

      const whRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          warehouseAddress: {
            fullAddress: "Updated 456 Street",
            status: "approved",
            isVerified: true,
          },
          role: "Admin",
        });
      expect(whRes.status).toBe(200);
      const refreshedOwner = await User.findById(owner.user._id);
      expect(refreshedOwner.role).toBe("Business Owner");
      expect(refreshedOwner.warehouseAddress.fullAddress).toBe("Updated 456 Street");
      expect(refreshedOwner.warehouseAddress.status).toBe("pending");
      expect(refreshedOwner.warehouseAddress.isVerified).toBe(false);

      // rejectUser requires string rejectionReason and works on reviewed Business Owner
      const admin = await createAdmin();
      const ownerForReject = await createBusinessOwner({
        status: "pending",
        documents: {
          gstCertificate: { path: "https://example.com/gst.pdf", status: "approved" },
          shopLicense: { path: "https://example.com/shop.pdf", status: "rejected", rejectionReason: "Blurry" },
        },
      });

      const nonStrReason = await request(app)
        .patch(`/api/admin/reject/${ownerForReject.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ rejectionReason: 12345 });
      expect(nonStrReason.status).toBe(400);

      const goodReject = await request(app)
        .patch(`/api/admin/reject/${ownerForReject.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ rejectionReason: "  Documents incomplete  " });
      expect(goodReject.status).toBe(200);
      expect(goodReject.body.user.applicationRejectionReason).toBe("Documents incomplete");
    });
  });
});

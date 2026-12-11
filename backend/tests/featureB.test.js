jest.mock("../src/utils/uploadToCloudinary", () =>
  jest.fn(async (_buffer, folderName) => `https://res.cloudinary.com/demo/image/upload/v1/${folderName}/mock-doc.pdf`)
);

const request = require("supertest");
const app = require("../src/app");
const User = require("../src/models/User");
const uploadToCloudinary = require("../src/utils/uploadToCloudinary");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createAdmin,
  createProduct,
  createOrder,
} = require("./helpers/testData");

const VALID_PDF_BUFFER = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const INVALID_FILE_BUFFER = Buffer.from("<script>alert('xss')</script>");

describe("Feature B: Profile Allowlist & KYC Re-Verification Flow", () => {
  beforeEach(() => {
    uploadToCloudinary.mockClear();
  });

  describe("PUT /api/auth/me allowlist & validation", () => {
    it("ignores email, role, status, passwordHash, and _id while validating phone, fullName, businessName, businessAddress, and defaultAddress", async () => {
      const customer = await createCustomer({ phone: "9000000001" });
      const originalPasswordHash = (await User.findById(customer.user._id)).password;

      // Ignores privileged/disallowed fields and validates valid phone + defaultAddress
      const updateRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          _id: "507f1f77bcf86cd799439011",
          email: "hacked@gmail.com",
          role: "Admin",
          status: "rejected",
          password: "HackedPassword!1",
          passwordHash: "fakehash",
          isActive: false,
          applicationRejectionReason: "Spoofed",
          fullName: "  Alice Updated  ",
          phone: " +91 98765-43210 ",
          businessName: "  Alice Trading  ",
          businessAddress: "  12 Bazaar St  ",
          defaultAddress: {
            label: "  Work  ",
            fullAddress: "  12 Bazaar St, Chennai  ",
            city: "  Chennai  ",
            latitude: 13.0827,
            longitude: 80.2707,
          },
        });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.success).toBe(true);
      expect(updateRes.body.data.fullName).toBe("Alice Updated");
      expect(updateRes.body.data.phone).toBe("+91 98765-43210");
      expect(updateRes.body.data.businessName).toBe("Alice Trading");
      expect(updateRes.body.data.businessAddress).toBe("12 Bazaar St");
      expect(updateRes.body.data.defaultAddress.label).toBe("Work");
      expect(updateRes.body.data.defaultAddress.fullAddress).toBe("12 Bazaar St, Chennai");
      expect(updateRes.body.data.email).toBe(customer.user.email);
      expect(updateRes.body.data.role).toBe("Customer");
      expect(updateRes.body.data.status).toBe("approved");

      const dbUser = await User.findById(customer.user._id);
      expect(dbUser._id.toString()).toBe(customer.user._id.toString());
      expect(dbUser.email).toBe(customer.user.email);
      expect(dbUser.role).toBe("Customer");
      expect(dbUser.status).toBe("approved");
      expect(dbUser.isActive).toBe(true);
      expect(dbUser.password).toBe(originalPasswordHash);

      // Replacing defaultAddress with null/empty coordinates clears stale coords and preserves label if sent
      const nullCoordsRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          defaultAddress: {
            label: "Office",
            fullAddress: "14 Null Coord Ave, Chennai",
            latitude: null,
            longitude: null,
          },
        });

      expect(nullCoordsRes.status).toBe(200);
      expect(nullCoordsRes.body.data.defaultAddress.label).toBe("Office");
      expect(nullCoordsRes.body.data.defaultAddress.fullAddress).toBe("14 Null Coord Ave, Chennai");
      expect(nullCoordsRes.body.data.defaultAddress.city).toBeUndefined();
      expect(nullCoordsRes.body.data.defaultAddress.latitude).toBeUndefined();
      expect(nullCoordsRes.body.data.defaultAddress.longitude).toBeUndefined();

      const afterNullCoordsDb = await User.findById(customer.user._id);
      expect(afterNullCoordsDb.defaultAddress.city).toBeUndefined();
      expect(afterNullCoordsDb.defaultAddress.latitude).toBeUndefined();
      expect(afterNullCoordsDb.defaultAddress.longitude).toBeUndefined();

      // Exact 10-digit and 15-digit phones succeed
      for (const validPhone of ["9876543210", "+123 456-789-012345"]) {
        const okPhoneRes = await request(app)
          .put("/api/auth/me")
          .set("Authorization", `Bearer ${customer.token}`)
          .send({ phone: validPhone });
        expect(okPhoneRes.status).toBe(200);
        expect(okPhoneRes.body.data.phone).toBe(validPhone);
      }

      // Empty phone clears user.phone and null clears defaultAddress
      const clearRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          phone: "   ",
          defaultAddress: null,
        });

      expect(clearRes.status).toBe(200);
      expect(clearRes.body.data.phone).toBe("");
      expect(clearRes.body.data.defaultAddress).toBeUndefined();
      const clearedDb = await User.findById(customer.user._id);
      expect(clearedDb.phone).toBe("");
      expect(clearedDb.defaultAddress?.fullAddress).toBeUndefined();
      expect(clearedDb.defaultAddress?.city).toBeUndefined();
      expect(clearedDb.defaultAddress?.latitude).toBeUndefined();

      // Invalid phones, fullName, businessName, defaultAddress -> 400
      const invalidPayloads = [
        { phone: 9876543210 },
        { phone: "12345" },
        { phone: "98765-abc-10" },
        { phone: "98765+43210" },
        { phone: "++919876543210" },
        { phone: "+91 (987) 654-3210" },
        { phone: "1234567890123456" },
        { phone: `+${"1".repeat(31)}` },
        { fullName: "   " },
        { fullName: 12345 },
        { fullName: "A".repeat(101) },
        { businessName: 123 },
        { businessName: "B".repeat(151) },
        { businessAddress: "C".repeat(301) },
        { defaultAddress: "not-an-object" },
        { defaultAddress: { latitude: "13.08" } },
        { defaultAddress: { latitude: 95 } },
        { defaultAddress: { city: 123 } },
      ];

      for (const payload of invalidPayloads) {
        const badRes = await request(app)
          .put("/api/auth/me")
          .set("Authorization", `Bearer ${customer.token}`)
          .send(payload);
        expect(badRes.status).toBe(400);
      }
    });

    it("rejects Owner and Agent sending KYC fields to PUT /api/auth/me with 400 'Use /api/auth/me/kyc' and rejects Customer on /api/auth/me/kyc with 403", async () => {
      const owner = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });
      const agent = await createDeliveryAgent();
      const customer = await createCustomer();
      const admin = await createAdmin();

      const ownerBlockedFields = [
        { gstNumber: "27AAACR5055K1Z7" },
        { gstin: "27AAACR5055K1Z7" },
        { warehouseAddress: { fullAddress: "New Warehouse" } },
        { businessAddress: "New Address" },
        { documents: {} },
        { aadhaar: "url" },
        { drivingLicense: "url" },
        { gstCertificate: "url" },
        { shopLicense: "url" },
        { aadhaarUrl: "https://example.com/a.pdf" },
        { drivingLicenseUrl: "https://example.com/d.pdf" },
        { gstCertificateUrl: "https://example.com/g.pdf" },
        { shopLicenseUrl: "https://example.com/s.pdf" },
      ];

      for (const payload of ownerBlockedFields) {
        const res = await request(app)
          .put("/api/auth/me")
          .set("Authorization", `Bearer ${owner.token}`)
          .send(payload);
        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          success: false,
          message: "Use /api/auth/me/kyc",
        });
      }

      const agentBlockedFields = ownerBlockedFields.filter(
        (item) => !Object.prototype.hasOwnProperty.call(item, "businessAddress")
      );

      for (const payload of agentBlockedFields) {
        const res = await request(app)
          .put("/api/auth/me")
          .set("Authorization", `Bearer ${agent.token}`)
          .send(payload);
        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          success: false,
          message: "Use /api/auth/me/kyc",
        });
      }

      // Agent CAN update allowed non-KYC profile fields on PUT /api/auth/me
      const agentProfileOk = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ fullName: "Agent Safe Name", phone: "+91 91234-56789" });
      expect(agentProfileOk.status).toBe(200);
      expect(agentProfileOk.body.data.fullName).toBe("Agent Safe Name");

      // Customer & Admin cannot call PUT /api/auth/me/kyc -> 403
      const custKycRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({ gstNumber: "27AAACT2727Q1ZW" });
      expect(custKycRes.status).toBe(403);

      const adminKycRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ gstNumber: "27AAACT2727Q1ZW" });
      expect(adminKycRes.status).toBe(403);
    });

    it("prevents a driver from updating another user even when userId or _id is included in req.body", async () => {
      const driverA = await createDeliveryAgent({ fullName: "Driver Alpha" });
      const driverB = await createDeliveryAgent({ fullName: "Driver Beta" });

      const meRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${driverA.token}`)
        .send({
          _id: driverB.user._id.toString(),
          userId: driverB.user._id.toString(),
          fullName: "Driver Alpha Renamed",
        });

      expect(meRes.status).toBe(200);
      expect(meRes.body.data._id).toBe(driverA.user._id.toString());
      expect(meRes.body.data.fullName).toBe("Driver Alpha Renamed");

      const freshB = await User.findById(driverB.user._id);
      expect(freshB.fullName).toBe("Driver Beta");

      const kycRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${driverA.token}`)
        .field("_id", driverB.user._id.toString())
        .field("userId", driverB.user._id.toString())
        .attach("drivingLicense", VALID_PDF_BUFFER, "dl.pdf");

      expect(kycRes.status).toBe(200);
      expect(kycRes.body.data._id).toBe(driverA.user._id.toString());

      const freshB2 = await User.findById(driverB.user._id);
      expect(freshB2.status).toBe("approved");
      expect(freshB2.documents.drivingLicense.path).not.toContain("mock-doc.pdf");
    });

    it("keeps Customer profile updates (with empty gstNumber/businessAddress) and customer routes working cleanly", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const product = await createProduct(owner.user._id, {
        name: "Customer Safe Item",
        price: 250,
        stock: 10,
      });

      const profileRes = await request(app)
        .put("/api/auth/me")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          fullName: "Customer One",
          phone: "9876543210",
          businessName: "",
          gstNumber: "",
          businessAddress: "",
          documents: { aadhaar: { path: "ignored" } },
          warehouseAddress: { fullAddress: "ignored" },
          defaultAddress: {
            label: "Home",
            fullAddress: "25 Marina Beach Rd, Chennai",
            city: "Chennai",
            state: "Tamil Nadu",
            postalCode: "600001",
            country: "India",
            latitude: 13.05,
            longitude: 80.28,
          },
        });

      expect(profileRes.status).toBe(200);
      expect(profileRes.body.data.status).toBe("approved");
      expect(profileRes.body.data.gstNumber).toBeUndefined();
      expect(profileRes.body.data.defaultAddress.city).toBe("Chennai");

      const custDb = await User.findById(customer.user._id);
      expect(custDb.gstNumber).toBeUndefined();
      expect(custDb.documents?.aadhaar?.path).toBe("");
      expect(custDb.warehouseAddress?.fullAddress).toBeUndefined();

      const productsRes = await request(app)
        .get("/api/customer/products")
        .set("Authorization", `Bearer ${customer.token}`);
      expect(productsRes.status).toBe(200);

      const orderRes = await request(app)
        .post("/api/orders")
        .set("Authorization", `Bearer ${customer.token}`)
        .send({
          items: [{ productId: product._id.toString(), quantity: 1 }],
          deliveryAddress: {
            fullAddress: "25 Marina Beach Rd, Chennai",
            latitude: 13.05,
            longitude: 80.28,
          },
        });
      expect(orderRes.status).toBe(201);
    });
  });

  describe("PUT /api/auth/me/kyc re-approval & admin review flow", () => {
    it("sets Owner to pending on GSTIN/warehouseAddress/document updates, blocks /api/products while allowing GET /api/auth/me, and restores access after Admin re-approval", async () => {
      const admin = await createAdmin();
      const owner = await createBusinessOwner({
        gstNumber: "27AAACT2727Q1ZW",
        applicationRejectionReason: "Old reason",
      });

      const kycRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .field("gstNumber", " 27aaacr 5055k1z7 ")
        .field(
          "warehouseAddress",
          JSON.stringify({
            fullAddress: "  99 Industrial Estate, Chennai  ",
            city: "Chennai",
            latitude: 13.01,
            longitude: 80.21,
            status: "approved",
            isVerified: true,
          })
        )
        .attach("gstCertificate", VALID_PDF_BUFFER, "gst.pdf");

      expect(kycRes.status).toBe(200);
      expect(kycRes.body.success).toBe(true);
      expect(kycRes.body.requiresReapproval).toBe(true);
      expect(kycRes.body.status).toBe("pending");
      expect(kycRes.body.data.gstNumber).toBe("27AAACR5055K1Z7");
      expect(kycRes.body.data.businessAddress).toBe("99 Industrial Estate, Chennai");
      expect(kycRes.body.data.warehouseAddress.fullAddress).toBe("99 Industrial Estate, Chennai");
      expect(kycRes.body.data.warehouseAddress.status).toBe("pending");
      expect(kycRes.body.data.warehouseAddress.isVerified).toBe(false);
      expect(kycRes.body.data.documents.gstCertificate.status).toBe("pending");
      expect(kycRes.body.data.documents.gstCertificate.path).toContain("gst-certificate");
      expect(kycRes.body.data.applicationRejectionReason).toBe("");
      expect(uploadToCloudinary).toHaveBeenCalledTimes(1);

      // Old token blocked on protected routes (403 Account not approved)
      const productsBlocked = await request(app)
        .get("/api/products")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(productsBlocked.status).toBe(403);
      expect(productsBlocked.body).toEqual({
        message: "Account not approved",
        status: "pending",
      });

      // Old token still works on GET /api/auth/me
      const meRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.status).toBe("pending");

      // Admin sees re-pending owner in GET /api/admin/pending
      const pendingListRes = await request(app)
        .get("/api/admin/pending")
        .set("Authorization", `Bearer ${admin.token}`);
      expect(pendingListRes.status).toBe(200);
      const pendingDto = pendingListRes.body.find(
        (u) => u._id === owner.user._id.toString()
      );
      expect(pendingDto).toBeDefined();
      expect(pendingDto.gstNumber).toBe("27AAACR5055K1Z7");

      // Admin reviews updated document & location, then approves owner
      const docReview = await request(app)
        .patch(`/api/admin/${owner.user._id}/document`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ documentName: "gstCertificate", status: "approved" });
      expect(docReview.status).toBe(200);

      const locReview = await request(app)
        .patch(`/api/admin/${owner.user._id}/location`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ status: "approved" });
      expect(locReview.status).toBe(200);

      const approveRes = await request(app)
        .patch(`/api/admin/approve/${owner.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.user.status).toBe("approved");

      // Owner's old token regains access
      const productsAllowed = await request(app)
        .get("/api/products")
        .set("Authorization", `Bearer ${owner.token}`);
      expect(productsAllowed.status).toBe(200);

      // Updating warehouseAddress via JSON clears verifiedAt & rejectionReason and syncs businessAddress
      await User.findByIdAndUpdate(owner.user._id, {
        "warehouseAddress.verifiedAt": new Date(),
        "warehouseAddress.rejectionReason": "Old loc reason",
      });
      const whJsonRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          warehouseAddress: {
            fullAddress: "42 Harbor Rd, Chennai",
            city: "Chennai",
            latitude: 0,
            longitude: 0,
          },
        });
      expect(whJsonRes.status).toBe(200);
      expect(whJsonRes.body.status).toBe("pending");
      expect(whJsonRes.body.data.businessAddress).toBe("42 Harbor Rd, Chennai");
      expect(whJsonRes.body.data.warehouseAddress.status).toBe("pending");
      expect(whJsonRes.body.data.warehouseAddress.isVerified).toBe(false);
      expect(whJsonRes.body.data.warehouseAddress.rejectionReason).toBe("");
      expect(whJsonRes.body.data.warehouseAddress.verifiedAt).toBeUndefined();
      expect(whJsonRes.body.data.warehouseAddress.latitude).toBe(0);

      // Re-approve and update businessAddress string alone via JSON (clears stale coords/subfields)
      await User.findByIdAndUpdate(owner.user._id, { status: "approved" });
      const bizAddrRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ businessAddress: "  77 Dockyard Lane, Chennai  " });
      expect(bizAddrRes.status).toBe(200);
      expect(bizAddrRes.body.status).toBe("pending");
      expect(bizAddrRes.body.data.businessAddress).toBe("77 Dockyard Lane, Chennai");
      expect(bizAddrRes.body.data.warehouseAddress.fullAddress).toBe("77 Dockyard Lane, Chennai");
      expect(bizAddrRes.body.data.warehouseAddress.businessName).toBe(owner.user.businessName);
      expect(bizAddrRes.body.data.warehouseAddress.status).toBe("pending");
      expect(bizAddrRes.body.data.warehouseAddress.isVerified).toBe(false);
      expect(bizAddrRes.body.data.warehouseAddress.city).toBeUndefined();
      expect(bizAddrRes.body.data.warehouseAddress.latitude).toBeUndefined();
      expect(bizAddrRes.body.data.warehouseAddress.longitude).toBeUndefined();

      // Re-approve and verify gstin alias works on /me/kyc
      await User.findByIdAndUpdate(owner.user._id, { status: "approved" });
      const gstinAliasRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ gstin: " 27aaact2727q1zw " });
      expect(gstinAliasRes.status).toBe(200);
      expect(gstinAliasRes.body.data.gstNumber).toBe("27AAACT2727Q1ZW");
      expect(gstinAliasRes.body.status).toBe("pending");
    });

    it("sets Delivery Agent to pending on document upload, blocks /api/deliveries while allowing GET /api/auth/me, and restores access after Admin approval", async () => {
      const admin = await createAdmin();
      const agent = await createDeliveryAgent();

      const kycRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${agent.token}`)
        .attach("aadhaar", VALID_PNG_BUFFER, "aadhaar.png");

      expect(kycRes.status).toBe(200);
      expect(kycRes.body.requiresReapproval).toBe(true);
      expect(kycRes.body.status).toBe("pending");
      expect(kycRes.body.data.documents.aadhaar.status).toBe("pending");
      expect(kycRes.body.data.documents.aadhaar.path).toContain("aadhaar");
      expect(uploadToCloudinary).toHaveBeenCalledTimes(1);

      const deliveriesBlocked = await request(app)
        .get("/api/deliveries")
        .set("Authorization", `Bearer ${agent.token}`);
      expect(deliveriesBlocked.status).toBe(403);
      expect(deliveriesBlocked.body).toEqual({
        message: "Account not approved",
        status: "pending",
      });

      const meRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${agent.token}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.status).toBe("pending");

      const pendingListRes = await request(app)
        .get("/api/admin/pending")
        .set("Authorization", `Bearer ${admin.token}`);
      expect(pendingListRes.status).toBe(200);
      expect(
        pendingListRes.body.some((u) => u._id === agent.user._id.toString())
      ).toBe(true);

      const docReview = await request(app)
        .patch(`/api/admin/${agent.user._id}/document`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ documentName: "aadhaar", status: "approved" });
      expect(docReview.status).toBe(200);

      const approveRes = await request(app)
        .patch(`/api/admin/approve/${agent.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);
      expect(approveRes.status).toBe(200);

      const deliveriesAllowed = await request(app)
        .get("/api/deliveries")
        .set("Authorization", `Bearer ${agent.token}`);
      expect(deliveriesAllowed.status).toBe(200);
    });
  });

  describe("PUT /api/auth/me/kyc active-order lock, validation, and rate limit", () => {
    it("refuses Delivery Agent KYC update with 409 when active orders exist and never calls uploadToCloudinary", async () => {
      const owner = await createBusinessOwner();
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const product = await createProduct(owner.user._id, { stock: 10 });

      const activeOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        assignedAgent: agent.user,
        overrides: { status: "out-for-delivery" },
      });

      const blockedRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${agent.token}`)
        .attach("drivingLicense", VALID_PDF_BUFFER, "dl.pdf");

      expect(blockedRes.status).toBe(409);
      expect(blockedRes.body.success).toBe(false);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      const freshAgent = await User.findById(agent.user._id);
      expect(freshAgent.status).toBe("approved");

      // Also checks claimedBy with assigned/shipped status
      activeOrder.assignedAgent = null;
      activeOrder.claimedBy = agent.user._id;
      activeOrder.status = "assigned";
      await activeOrder.save();

      const claimedBlockedRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${agent.token}`)
        .attach("aadhaar", VALID_PDF_BUFFER, "aadhaar.pdf");

      expect(claimedBlockedRes.status).toBe(409);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      // Once order is delivered, KYC update succeeds
      activeOrder.status = "delivered";
      await activeOrder.save();

      const allowedRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${agent.token}`)
        .attach("aadhaar", VALID_PDF_BUFFER, "aadhaar.pdf");

      expect(allowedRes.status).toBe(200);
      expect(uploadToCloudinary).toHaveBeenCalledTimes(1);
    });

    it("refuses Business Owner KYC update with 409 when active orders exist and never calls uploadToCloudinary", async () => {
      const owner = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });
      const customer = await createCustomer();
      const product = await createProduct(owner.user._id, { stock: 10 });

      const activeOrder = await createOrder({
        customer: customer.user,
        owner: owner.user,
        product,
        overrides: { status: "pending" },
      });

      const blockedRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .field("gstNumber", "27AAACR5055K1Z7")
        .attach("shopLicense", VALID_PDF_BUFFER, "shop.pdf");

      expect(blockedRes.status).toBe(409);
      expect(blockedRes.body.success).toBe(false);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      const freshOwner = await User.findById(owner.user._id);
      expect(freshOwner.status).toBe("approved");
      expect(freshOwner.gstNumber).toBe("27AAACT2727Q1ZW");

      // Once order is cancelled, KYC update succeeds
      activeOrder.status = "cancelled";
      await activeOrder.save();

      const allowedRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .field("gstNumber", "27AAACR5055K1Z7")
        .attach("shopLicense", VALID_PDF_BUFFER, "shop.pdf");

      expect(allowedRes.status).toBe(200);
      expect(uploadToCloudinary).toHaveBeenCalledTimes(1);
    });

    it("rejects invalid file content (400), invalid GSTIN (400), disallowed role fields (400), invalid warehouseAddress JSON (400), and empty payload (400) without calling uploadToCloudinary", async () => {
      const owner = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });
      const agent = await createDeliveryAgent();

      // Invalid magic bytes rejected by validateUploadedFiles
      const badFileRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .attach("gstCertificate", INVALID_FILE_BUFFER, "fake.pdf");
      expect(badFileRes.status).toBe(400);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      // Invalid GSTIN -> 400
      const badGstRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ gstNumber: "BADGSTIN123" });
      expect(badGstRes.status).toBe(400);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      // Owner uploading drivingLicense -> 400
      const ownerDlRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .attach("drivingLicense", VALID_PDF_BUFFER, "dl.pdf");
      expect(ownerDlRes.status).toBe(400);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      // Owner sending invalid warehouseAddress JSON string -> 400
      const badJsonWhRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .field("warehouseAddress", "{not-json")
        .attach("gstCertificate", VALID_PDF_BUFFER, "gst.pdf");
      expect(badJsonWhRes.status).toBe(400);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      // Owner sending non-finite coordinates -> 400
      const badLatRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ warehouseAddress: { fullAddress: "123 St", latitude: "not-num" } });
      expect(badLatRes.status).toBe(400);

      // Agent sending disallowed body/file fields -> 400
      const agentBadBodyRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${agent.token}`)
        .send({ gstNumber: "27AAACT2727Q1ZW" });
      expect(agentBadBodyRes.status).toBe(400);

      const agentBadFileRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${agent.token}`)
        .attach("gstCertificate", VALID_PDF_BUFFER, "gst.pdf");
      expect(agentBadFileRes.status).toBe(400);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      // Empty KYC payload -> 400
      const emptyRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({});
      expect(emptyRes.status).toBe(400);

      // warehouseAddress without fullAddress -> 400 (prevents admin location soft-lock)
      const missingFullAddrRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({ warehouseAddress: { city: "Chennai", latitude: 0 } });
      expect(missingFullAddrRes.status).toBe(400);

      // Multer unexpected file field -> 400 and >5MB file -> 413 without calling uploadToCloudinary
      const unexpectedFieldRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .attach("avatar", VALID_PNG_BUFFER, "avatar.png");
      expect(unexpectedFieldRes.status).toBe(400);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      const oversizedPdf = Buffer.concat([
        VALID_PDF_BUFFER,
        Buffer.alloc(5 * 1024 * 1024 + 128, 0x20),
      ]);
      const oversizedRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner.token}`)
        .attach("gstCertificate", oversizedPdf, "huge.pdf");
      expect(oversizedRes.status).toBe(413);
      expect(uploadToCloudinary).not.toHaveBeenCalled();
    });

    it("handles multi-vendor orders, 0-product owners, non-blocking pending orders for agents, and blocks pending/rejected callers on /me/kyc", async () => {
      const owner1 = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });
      const owner2 = await createBusinessOwner({ gstNumber: "27AAACR5055K1Z7" });
      const zeroProductOwner = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });
      const customer = await createCustomer();
      const agent = await createDeliveryAgent();
      const pendingOwner = await createBusinessOwner({ status: "pending" });
      const rejectedAgent = await createDeliveryAgent({
        status: "rejected",
        applicationRejectionReason: "Blurry DL",
      });

      const prod1 = await createProduct(owner1.user._id, { stock: 10 });
      const prod2 = await createProduct(owner2.user._id, { stock: 10 });

      // Multi-vendor order with item 2 belonging to owner2 blocks owner2 with 409
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        overrides: {
          status: "pending",
          items: [
            { product: prod1._id, quantity: 1, price: 100 },
            { product: prod2._id, quantity: 1, price: 100 },
          ],
        },
      });

      const owner2Blocked = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner2.token}`)
        .attach("shopLicense", VALID_PDF_BUFFER, "shop.pdf");
      expect(owner2Blocked.status).toBe(409);
      expect(uploadToCloudinary).not.toHaveBeenCalled();

      // Owner with 0 products is not blocked
      const zeroProdOk = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${zeroProductOwner.token}`)
        .send({ gstNumber: "27AAACR5055K1Z7" });
      expect(zeroProdOk.status).toBe(200);

      // Delivery Agent is NOT blocked by a pending order
      await createOrder({
        customer: customer.user,
        owner: owner1.user,
        product: prod1,
        assignedAgent: agent.user,
        overrides: { status: "pending" },
      });

      const agentOk = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${agent.token}`)
        .attach("drivingLicense", VALID_PDF_BUFFER, "dl.pdf");
      expect(agentOk.status).toBe(200);
      expect(uploadToCloudinary).toHaveBeenCalledTimes(1);

      // Pending and rejected callers get 403 Account not approved on /me/kyc
      const pendingCallerRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${pendingOwner.token}`)
        .send({ gstNumber: "27AAACT2727Q1ZW" });
      expect(pendingCallerRes.status).toBe(403);
      expect(pendingCallerRes.body).toEqual({
        message: "Account not approved",
        status: "pending",
      });

      const rejectedCallerRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${rejectedAgent.token}`)
        .attach("aadhaar", VALID_PDF_BUFFER, "aadhaar.pdf");
      expect(rejectedCallerRes.status).toBe(403);
      expect(rejectedCallerRes.body).toEqual({
        message: "Account not approved",
        status: "rejected",
      });
    });

    it("enforces profileKycUploadLimiter (10 requests/hour per verified userId) and isolates quotas across users", async () => {
      const owner1 = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });
      const owner2 = await createBusinessOwner({ gstNumber: "27AAACT2727Q1ZW" });

      for (let i = 0; i < 10; i += 1) {
        const res = await request(app)
          .put("/api/auth/me/kyc")
          .set("Authorization", `Bearer ${owner1.token}`)
          .send({});
        expect(res.status).toBe(400);
      }

      const limitedRes = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner1.token}`)
        .send({ gstNumber: "27AAACR5055K1Z7" });
      expect(limitedRes.status).toBe(429);
      expect(limitedRes.body.success).toBe(false);

      // Separate user has independent rate-limit quota
      const owner2Res = await request(app)
        .put("/api/auth/me/kyc")
        .set("Authorization", `Bearer ${owner2.token}`)
        .send({ gstNumber: "27AAACR5055K1Z7" });
      expect(owner2Res.status).toBe(200);
    });
  });
});

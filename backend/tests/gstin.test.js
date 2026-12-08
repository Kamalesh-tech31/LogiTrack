process.env.RATE_LIMIT_REGISTER_UPLOADS_MAX = "100";

const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const User = require("../src/models/User");
const RegistrationOtp = require("../src/models/RegistrationOtp");
const {
  GSTIN_FORMAT_REGEX,
  normalizeGstin,
  validateGstinFormat,
  computeGstinCheckDigit,
  verifyGstinCheckDigit,
} = require("../src/utils/gstin");
const {
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createAdmin,
} = require("./helpers/testData");

async function createVerifiedRegistrationToken(email) {
  const normalizedEmail = email.trim().toLowerCase();
  const registrationToken = jwt.sign(
    { email: normalizedEmail, otpId: `otp-${Date.now()}` },
    process.env.REGISTRATION_TOKEN_SECRET || process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
  const registrationTokenHash = await bcrypt.hash(registrationToken, 10);

  await RegistrationOtp.create({
    email: normalizedEmail,
    otp: "verified",
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    verified: true,
    verifiedAt: new Date(),
    usedAt: null,
    attempts: 0,
    registrationTokenHash,
  });

  return registrationToken;
}

describe("Batch 5: GSTIN Utility, Registration Format Gate, & Admin KYC Scoping", () => {
  describe("5.2 Unit Tests: backend/src/utils/gstin.js", () => {
    it("accepts valid published sample GSTINs in both validateGstinFormat and verifyGstinCheckDigit", () => {
      const samples = ["27AAACT2727Q1ZW", "27AAACR5055K1Z7"];

      for (const gstin of samples) {
        expect(GSTIN_FORMAT_REGEX.test(gstin)).toBe(true);
        expect(validateGstinFormat(gstin)).toEqual({
          valid: true,
          normalized: gstin,
        });
        expect(verifyGstinCheckDigit(gstin)).toBe(true);
      }

      expect(computeGstinCheckDigit("27AAACT2727Q1Z")).toBe("W");
      expect(computeGstinCheckDigit("27AAACR5055K1Z")).toBe("7");
    });

    it("passes validateGstinFormat but fails verifyGstinCheckDigit when 15th check digit is wrong", () => {
      const mismatchedSamples = ["27AAACT2727Q1ZX", "27AAACR5055K1Z0"];

      for (const gstin of mismatchedSamples) {
        const formatRes = validateGstinFormat(gstin);
        expect(formatRes.valid).toBe(true);
        expect(formatRes.normalized).toBe(gstin);
        expect(verifyGstinCheckDigit(gstin)).toBe(false);
      }
    });

    it("normalizes lowercase and whitespace around/inside GSTIN", () => {
      expect(normalizeGstin(" 27aaact 2727q1zw ")).toBe("27AAACT2727Q1ZW");

      const formatRes = validateGstinFormat(" 27aaact2727q1zw ");
      expect(formatRes).toEqual({
        valid: true,
        normalized: "27AAACT2727Q1ZW",
      });
      expect(verifyGstinCheckDigit(" 27aaact2727q1zw ")).toBe(true);
    });

    it("rejects malformed GSTINs with clear error messages and returns null from computeGstinCheckDigit on bad 14-char input", () => {
      const invalidCases = [
        undefined,
        null,
        "",
        "   ",
        "27AAACT2727Q1Z",
        "27AAACT2727Q1ZWW",
        "00AAACT2727Q1ZW",
        "39AAACT2727Q1ZW",
        "27123452727Q1ZW",
        "27AAACTABCDQ1ZW",
        "27AAACT272711ZW",
        "27AAACT2727Q0ZW",
        "27AAACT2727Q1AW",
        "27AAACT2727Q1Z-",
      ];

      for (const raw of invalidCases) {
        const res = validateGstinFormat(raw);
        expect(res.valid).toBe(false);
        expect(typeof res.error).toBe("string");
        expect(res.error.length).toBeGreaterThan(0);
        expect(verifyGstinCheckDigit(raw)).toBe(false);
      }

      // Special valid state codes 97 (Other Territory) and 99 (Centre Jurisdiction) pass format check
      expect(validateGstinFormat("97AAACT2727Q1Z0").valid).toBe(true);
      expect(validateGstinFormat("99AAACT2727Q1Z0").valid).toBe(true);

      expect(computeGstinCheckDigit("27AAACT2727Q1")).toBeNull();
      expect(computeGstinCheckDigit("27AAACT2727Q1ZW")).toBeNull();
      expect(computeGstinCheckDigit("27AAACT2727Q1!")).toBeNull();
      expect(computeGstinCheckDigit("")).toBeNull();
      expect(computeGstinCheckDigit(null)).toBeNull();
    });
  });

  describe("5.1 Integration: Admin lists & stats include ONLY Business Owners & Delivery Agents", () => {
    it("excludes Customers (approved & bypassed-pending) and Admins from /pending, /approved, /rejected, and /stats", async () => {
      const admin = await createAdmin();
      const approvedCustomer = await createCustomer();

      // Bypass User pre('save') Customer auto-approve hook to verify pending filter also excludes Customers
      const hashedPassword = await bcrypt.hash("Password@123", 10);
      await User.collection.insertOne({
        fullName: "Bypassed Pending Customer",
        email: "bypassed.customer@gmail.com",
        password: hashedPassword,
        role: "Customer",
        status: "pending",
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const pendingOwner = await createBusinessOwner({
        status: "pending",
        gstNumber: "27AAACT2727Q1ZW",
      });
      const approvedOwner = await createBusinessOwner({
        status: "approved",
        gstNumber: "27AAACR5055K1Z7",
      });
      const rejectedOwner = await createBusinessOwner({
        status: "rejected",
        gstNumber: "27AAACT2727Q1ZX",
      });
      await createBusinessOwner({
        status: "approved",
        isActive: false,
        gstNumber: "27AAACT2727Q1ZW",
      });

      const pendingAgent = await createDeliveryAgent({ status: "pending" });
      const approvedAgent = await createDeliveryAgent({ status: "approved" });
      const rejectedAgent = await createDeliveryAgent({ status: "rejected" });

      const [pendingRes, approvedRes, rejectedRes, statsRes] = await Promise.all([
        request(app)
          .get("/api/admin/pending")
          .set("Authorization", `Bearer ${admin.token}`),
        request(app)
          .get("/api/admin/approved")
          .set("Authorization", `Bearer ${admin.token}`),
        request(app)
          .get("/api/admin/rejected")
          .set("Authorization", `Bearer ${admin.token}`),
        request(app)
          .get("/api/admin/stats")
          .set("Authorization", `Bearer ${admin.token}`),
      ]);

      expect(pendingRes.status).toBe(200);
      expect(pendingRes.body).toHaveLength(2);
      expect(pendingRes.body.map((u) => u._id).sort()).toEqual(
        [pendingOwner.user._id.toString(), pendingAgent.user._id.toString()].sort()
      );
      expect(
        pendingRes.body.every((u) =>
          ["Business Owner", "Delivery Agent"].includes(u.role)
        )
      ).toBe(true);

      expect(approvedRes.status).toBe(200);
      expect(approvedRes.body).toHaveLength(2);
      expect(approvedRes.body.map((u) => u._id).sort()).toEqual(
        [approvedOwner.user._id.toString(), approvedAgent.user._id.toString()].sort()
      );
      expect(
        approvedRes.body.some(
          (u) =>
            u.role === "Customer" ||
            u.role === "Admin" ||
            u._id === approvedCustomer.user._id.toString()
        )
      ).toBe(false);

      expect(rejectedRes.status).toBe(200);
      expect(rejectedRes.body).toHaveLength(2);
      expect(rejectedRes.body.map((u) => u._id).sort()).toEqual(
        [rejectedOwner.user._id.toString(), rejectedAgent.user._id.toString()].sort()
      );
      expect(
        rejectedRes.body.every((u) =>
          ["Business Owner", "Delivery Agent"].includes(u.role)
        )
      ).toBe(true);

      expect(statsRes.status).toBe(200);
      expect(statsRes.body).toEqual({
        totalUsers: 6,
        pendingUsers: 2,
        approvedUsers: 2,
        rejectedUsers: 2,
      });
    });
  });

  describe("5.2 Integration: Business Owner GSTIN validation on registration & Admin checkDigitValid metadata", () => {
    it("returns 400 when Business Owner registers with missing or malformed gstNumber", async () => {
      const missingEmail = "missing.gst@gmail.com";
      const missingToken = await createVerifiedRegistrationToken(missingEmail);

      const missingRes = await request(app)
        .post("/api/auth/register")
        .send({
          registrationToken: missingToken,
          fullName: "Missing GST Owner",
          email: missingEmail,
          password: "Password@123",
          confirmPassword: "Password@123",
          role: "Business Owner",
          businessName: "Missing GST Biz",
        });

      expect(missingRes.status).toBe(400);
      expect(missingRes.body.message).toMatch(/GSTIN/i);
      expect(await User.findOne({ email: missingEmail })).toBeNull();

      const badEmail = "bad.gst@gmail.com";
      const badToken = await createVerifiedRegistrationToken(badEmail);

      const badRes = await request(app)
        .post("/api/auth/register")
        .send({
          registrationToken: badToken,
          fullName: "Bad GST Owner",
          email: badEmail,
          password: "Password@123",
          confirmPassword: "Password@123",
          role: "Business Owner",
          businessName: "Bad GST Biz",
          gstNumber: "00AAACT2727Q1ZW",
        });

      expect(badRes.status).toBe(400);
      expect(badRes.body.message).toMatch(/state code/i);
      expect(await User.findOne({ email: badEmail })).toBeNull();
    });

    it("allows Business Owner registration with valid format & mismatched check digit, never exposes checkDigitValid on /api/auth/*, and surfaces checkDigitValid on Admin endpoints", async () => {
      const admin = await createAdmin();

      // 1. Register owner with valid format + mismatched check digit (lowercase + spaces to test normalization)
      const mismatchEmail = "mismatch.gst@gmail.com";
      const mismatchToken = await createVerifiedRegistrationToken(mismatchEmail);

      const mismatchRes = await request(app)
        .post("/api/auth/register")
        .send({
          registrationToken: mismatchToken,
          fullName: "Mismatch Check Digit Owner",
          email: mismatchEmail,
          password: "Password@123",
          confirmPassword: "Password@123",
          role: "Business Owner",
          businessName: "Mismatch Logistics",
          gstNumber: " 27aaact2727q1zx ",
        });

      expect(mismatchRes.status).toBe(201);
      expect(mismatchRes.body.user.gstNumber).toBe("27AAACT2727Q1ZX");
      expect(mismatchRes.body).not.toHaveProperty("checkDigitValid");
      expect(mismatchRes.body.user).not.toHaveProperty("checkDigitValid");
      expect(mismatchRes.body.user).not.toHaveProperty("gstFormatValid");

      // 2. Register owner with valid format + matching check digit (via gstin alias)
      const validEmail = "valid.gst@gmail.com";
      const validToken = await createVerifiedRegistrationToken(validEmail);

      const validRes = await request(app)
        .post("/api/auth/register")
        .send({
          registrationToken: validToken,
          fullName: "Valid Check Digit Owner",
          email: validEmail,
          password: "Password@123",
          confirmPassword: "Password@123",
          role: "Business Owner",
          businessName: "Tata Partner Logistics",
          gstin: "27AAACT2727Q1ZW",
        });

      expect(validRes.status).toBe(201);
      expect(validRes.body.user.gstNumber).toBe("27AAACT2727Q1ZW");
      expect(validRes.body.user).not.toHaveProperty("checkDigitValid");

      // 3. Register Delivery Agent without gstNumber -> unaffected
      const agentEmail = "driver.nogst@gmail.com";
      const agentToken = await createVerifiedRegistrationToken(agentEmail);

      const agentRes = await request(app)
        .post("/api/auth/register")
        .send({
          registrationToken: agentToken,
          fullName: "Driver No GST",
          email: agentEmail,
          password: "Password@123",
          confirmPassword: "Password@123",
          role: "Delivery Agent",
        });

      expect(agentRes.status).toBe(201);

      // 4. Register Customer without gstNumber -> unaffected
      const customerEmail = "customer.nogst@gmail.com";
      const customerToken = await createVerifiedRegistrationToken(customerEmail);

      const customerRes = await request(app)
        .post("/api/auth/register")
        .send({
          registrationToken: customerToken,
          fullName: "Customer No GST",
          email: customerEmail,
          password: "Password@123",
          confirmPassword: "Password@123",
          role: "Customer",
        });

      expect(customerRes.status).toBe(201);

      // 5. Verify /api/auth/login and /api/auth/me NEVER contain checkDigitValid
      const pendingLoginRes = await request(app)
        .post("/api/auth/login")
        .send({
          email: mismatchEmail,
          password: "Password@123",
          role: "Business Owner",
        });

      expect(pendingLoginRes.status).toBe(403);
      expect(pendingLoginRes.body).not.toHaveProperty("checkDigitValid");
      expect(pendingLoginRes.body.user).not.toHaveProperty("checkDigitValid");

      const meRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${mismatchRes.body.token}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body.data.gstNumber).toBe("27AAACT2727Q1ZX");
      expect(meRes.body.data).not.toHaveProperty("checkDigitValid");

      // 6. Verify Admin GET /api/admin/pending attaches checkDigitValid and gstFormatValid
      const pendingListRes = await request(app)
        .get("/api/admin/pending")
        .set("Authorization", `Bearer ${admin.token}`);

      expect(pendingListRes.status).toBe(200);
      const mismatchOwnerDto = pendingListRes.body.find(
        (u) => u.email === mismatchEmail
      );
      const validOwnerDto = pendingListRes.body.find(
        (u) => u.email === validEmail
      );
      const driverDto = pendingListRes.body.find(
        (u) => u.email === agentEmail
      );

      expect(mismatchOwnerDto).toBeDefined();
      expect(mismatchOwnerDto.gstFormatValid).toBe(true);
      expect(mismatchOwnerDto.checkDigitValid).toBe(false);

      expect(validOwnerDto).toBeDefined();
      expect(validOwnerDto.gstFormatValid).toBe(true);
      expect(validOwnerDto.checkDigitValid).toBe(true);

      expect(driverDto).toBeDefined();
      expect(driverDto.checkDigitValid).toBeNull();

      // 7. Verify Admin mutation endpoints (document, location, approve, reject) attach metadata
      const seededOwner = await createBusinessOwner({
        status: "pending",
        gstNumber: "27AAACT2727Q1ZX",
        warehouseAddress: { status: "pending", isVerified: false },
        documents: {
          gstCertificate: { path: "https://example.com/gst.pdf", status: "pending" },
          shopLicense: { path: "https://example.com/shop.pdf", status: "approved" },
        },
      });

      const docRes = await request(app)
        .patch(`/api/admin/${seededOwner.user._id}/document`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ documentName: "gstCertificate", status: "approved" });

      expect(docRes.status).toBe(200);
      expect(docRes.body.user.gstFormatValid).toBe(true);
      expect(docRes.body.user.checkDigitValid).toBe(false);
      expect(docRes.body.user.password).toBeUndefined();

      const locRes = await request(app)
        .patch(`/api/admin/${seededOwner.user._id}/location`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ status: "approved" });

      expect(locRes.status).toBe(200);
      expect(locRes.body.user.gstFormatValid).toBe(true);
      expect(locRes.body.user.checkDigitValid).toBe(false);
      expect(locRes.body.user.password).toBeUndefined();

      const approveRes = await request(app)
        .patch(`/api/admin/approve/${seededOwner.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`);

      expect(approveRes.status).toBe(200);
      expect(approveRes.body.user.gstFormatValid).toBe(true);
      expect(approveRes.body.user.checkDigitValid).toBe(false);
      expect(approveRes.body.user.password).toBeUndefined();

      const approvedLoginRes = await request(app)
        .post("/api/auth/login")
        .send({
          email: seededOwner.user.email,
          password: seededOwner.password,
          role: "Business Owner",
        });

      expect(approvedLoginRes.status).toBe(200);
      expect(approvedLoginRes.body.user).not.toHaveProperty("checkDigitValid");

      const rejectableOwner = await createBusinessOwner({
        status: "pending",
        gstNumber: "27AAACT2727Q1ZW",
        documents: {
          gstCertificate: { path: "https://example.com/gst2.pdf", status: "approved" },
          shopLicense: {
            path: "https://example.com/shop2.pdf",
            status: "rejected",
            rejectionReason: "Unclear copy",
          },
        },
      });

      const rejectRes = await request(app)
        .patch(`/api/admin/reject/${rejectableOwner.user._id}`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ rejectionReason: "Shop license unreadable" });

      expect(rejectRes.status).toBe(200);
      expect(rejectRes.body.user.gstFormatValid).toBe(true);
      expect(rejectRes.body.user.checkDigitValid).toBe(true);
      expect(rejectRes.body.user.password).toBeUndefined();
    });
  });
});

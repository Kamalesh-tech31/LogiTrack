const request = require("supertest");
const nodemailer = require("nodemailer");
const app = require("../src/app");
const Order = require("../src/models/Order");
const {
  createAdmin,
  createBusinessOwner,
  createDeliveryAgent,
  createCustomer,
  createProduct,
  createOrder,
} = require("./helpers/testData");

const TEST_MAIL_FROM = "LogiTrack Verified <verified-sender@example.com>";
const sharedSendMail = nodemailer.createTransport().sendMail;

describe("Environment-based MAIL_FROM email sender behavior", () => {
  const originalEnv = {
    MAIL_FROM: process.env.MAIL_FROM,
    BREVO_USER: process.env.BREVO_USER,
    BREVO_PASS: process.env.BREVO_PASS,
    GMAIL_USER: process.env.GMAIL_USER,
    GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD,
  };

  afterEach(() => {
    for (const [key, val] of Object.entries(originalEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
    delete globalThis.__logitrackMailFromWarned;
  });

  function assertAllCallsUseExpectedFrom(expectedFrom) {
    expect(sharedSendMail).toHaveBeenCalled();
    for (const [mailOptions] of sharedSendMail.mock.calls) {
      expect(mailOptions.from).toBe(expectedFrom);
      expect(JSON.stringify(mailOptions)).not.toMatch(/logitrack862/i);
    }
  }

  it("logs one clear console.warn per process (not per email) without throwing when MAIL_FROM is unset", async () => {
    delete process.env.MAIL_FROM;
    delete globalThis.__logitrackMailFromWarned;
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const otpRes = await request(app)
        .post("/api/auth/register/request-otp")
        .send({ email: "warncheck1@gmail.com" });
      expect(otpRes.status).toBe(200);

      const { token: adminToken } = await createAdmin();
      const { user: pendingOwner } = await createBusinessOwner({
        status: "pending",
      });

      const approveRes = await request(app)
        .patch(`/api/admin/approve/${pendingOwner._id}`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(approveRes.status).toBe(200);

      const mailWarnings = warnSpy.mock.calls.filter(([msg]) =>
        String(msg).includes("MAIL_FROM"),
      );
      expect(mailWarnings).toHaveLength(1);
      const joined = mailWarnings.map(([msg]) => String(msg)).join(" ");
      expect(joined).not.toContain("test-key");
      expect(joined).not.toContain("test-user");
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("uses process.env.MAIL_FROM for the registration / admin OTP email and never uses logitrack862", async () => {
    process.env.MAIL_FROM = TEST_MAIL_FROM;
    sharedSendMail.mockClear();

    const res = await request(app)
      .post("/api/auth/register/request-otp")
      .send({ email: "mailfrom.otp@gmail.com" });

    expect(res.status).toBe(200);
    expect(sharedSendMail).toHaveBeenCalledTimes(1);
    assertAllCallsUseExpectedFrom(TEST_MAIL_FROM);
  });

  it("uses process.env.MAIL_FROM for the admin approve email and never uses logitrack862", async () => {
    process.env.MAIL_FROM = TEST_MAIL_FROM;
    sharedSendMail.mockClear();

    const { token: adminToken } = await createAdmin();
    const { user: pendingOwner } = await createBusinessOwner({
      status: "pending",
    });

    const res = await request(app)
      .patch(`/api/admin/approve/${pendingOwner._id}`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(sharedSendMail).toHaveBeenCalledTimes(1);
    assertAllCallsUseExpectedFrom(TEST_MAIL_FROM);
  });

  it("uses process.env.MAIL_FROM for the admin reject email and never uses logitrack862", async () => {
    process.env.MAIL_FROM = TEST_MAIL_FROM;
    sharedSendMail.mockClear();

    const { token: adminToken } = await createAdmin();
    const { user: pendingAgent } = await createDeliveryAgent({
      status: "pending",
      documents: {
        aadhaar: {
          status: "rejected",
          rejectionReason: "Blurry scan",
        },
        drivingLicense: {
          status: "approved",
          rejectionReason: "",
        },
      },
    });

    const res = await request(app)
      .patch(`/api/admin/reject/${pendingAgent._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ rejectionReason: "Invalid KYC scan" });

    expect(res.status).toBe(200);
    expect(sharedSendMail).toHaveBeenCalledTimes(1);
    assertAllCallsUseExpectedFrom(TEST_MAIL_FROM);
  });

  it("uses MAIL_FROM at Brevo level in deliveryOtpService, falls back to GMAIL_USER only, and keeps Gmail sender on GMAIL_USER", async () => {
    const { user: customer } = await createCustomer();
    const { user: owner } = await createBusinessOwner();
    const { user: agent, token: agentToken } = await createDeliveryAgent();
    const product = await createProduct(owner._id, { stock: 10 });

    const order = await createOrder({
      customer,
      owner,
      product,
      assignedAgent: agent,
      overrides: {
        orderId: "ORD-MAILFROM-1",
        status: "out-for-delivery",
        deliveryStage: "AT_CUSTOMER",
      },
    });

    // 1) Brevo primary with MAIL_FROM set
    process.env.BREVO_USER = "brevo-user";
    process.env.BREVO_PASS = "brevo-pass";
    process.env.GMAIL_USER = "driver-gmail@gmail.com";
    process.env.MAIL_FROM = TEST_MAIL_FROM;
    sharedSendMail.mockClear();

    const brevoRes = await request(app)
      .post(`/api/deliveries/orders/${order._id}/generate-otp`)
      .set("Authorization", `Bearer ${agentToken}`)
      .send({});
    expect(brevoRes.status).toBe(200);
    expect(sharedSendMail).toHaveBeenCalledTimes(1);
    assertAllCallsUseExpectedFrom(TEST_MAIL_FROM);

    // 2) Brevo primary with MAIL_FROM unset -> falls back to GMAIL_USER without logitrack862
    delete process.env.MAIL_FROM;
    await Order.findByIdAndUpdate(order._id, {
      "deliveryOtp.createdAt": new Date(Date.now() - 60 * 1000),
    });
    sharedSendMail.mockClear();
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const fallbackRes = await request(app)
        .post(`/api/deliveries/orders/${order._id}/generate-otp`)
        .set("Authorization", `Bearer ${agentToken}`)
        .send({});
      expect(fallbackRes.status).toBe(200);
      expect(sharedSendMail).toHaveBeenCalledTimes(1);
      assertAllCallsUseExpectedFrom('"LogiTrack Delivery" <driver-gmail@gmail.com>');
    } finally {
      warnSpy.mockRestore();
    }

    // 3) Secondary Gmail transporter stays on GMAIL_USER even when MAIL_FROM is set
    delete process.env.BREVO_USER;
    delete process.env.BREVO_PASS;
    process.env.GMAIL_APP_PASSWORD = "gmail-app-password";
    process.env.MAIL_FROM = TEST_MAIL_FROM;
    await Order.findByIdAndUpdate(order._id, {
      "deliveryOtp.createdAt": new Date(Date.now() - 60 * 1000),
    });
    sharedSendMail.mockClear();

    const gmailRes = await request(app)
      .post(`/api/deliveries/orders/${order._id}/generate-otp`)
      .set("Authorization", `Bearer ${agentToken}`)
      .send({});
    expect(gmailRes.status).toBe(200);
    expect(sharedSendMail).toHaveBeenCalledTimes(1);
    assertAllCallsUseExpectedFrom('"LogiTrack Delivery" <driver-gmail@gmail.com>');
  });
});

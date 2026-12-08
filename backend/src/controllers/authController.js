const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const User = require("../models/User");
const RegistrationOtp = require("../models/RegistrationOtp");
const Order = require("../models/Order");
const Product = require("../models/product");
const uploadToCloudinary = require("../utils/uploadToCloudinary");
const { normalizeGstin, validateGstinFormat } = require("../utils/gstin");
const {
  isGmailAddress,
  normalizeEmail,
  upsertOtpDocument,
  verifyOtpCode,
  completeRegistration: completeRegistrationFlow,
} = require("../services/registrationOtpService");

const PASSWORD_RULES = [
  {
    test: (p) => p.length >= 8,
    message: "Password must be at least 8 characters",
  },
  {
    test: (p) => /[A-Z]/.test(p),
    message: "Password must include an uppercase letter",
  },
  {
    test: (p) => /[a-z]/.test(p),
    message: "Password must include a lowercase letter",
  },
  { test: (p) => /\d/.test(p), message: "Password must include a number" },
  {
    test: (p) => /[!@#$%^&*]/.test(p),
    message: "Password must include a special character (!@#$%^&*)",
  },
];

function validatePassword(password) {
  if (!password || typeof password !== "string") {
    return "Password is required";
  }

  const failedRule = PASSWORD_RULES.find((rule) => !rule.test(password));
  return failedRule ? failedRule.message : null;
}

const normalizeUserResponse = (user) => {
  if (!user) {
    return null;
  }

  const payload = user.toObject ? user.toObject() : { ...user };
  delete payload.password;
  return payload;
};

function applyProfileUpdates(targetUser, payload) {
  const fields = [
    "fullName",
    "phone",
    "businessName",
    "gstNumber",
    "businessAddress",
    "defaultAddress",
    "warehouseAddress",
  ];

  fields.forEach((field) => {
    if (payload[field] !== undefined) {
      targetUser[field] = payload[field];
    }
  });
}

const DELETION_CONFIRMATION = "DELETE MY ACCOUNT";

const OPEN_STATUSES = [
  "pending",
  "processing",
  "assigned",
  "shipped",
  "out-for-delivery",
];

const STOCK_RESTORABLE_STATUSES = new Set([
  "pending",
  "processing",
  "assigned",
]);

async function cancelOpenOrders(filter, reason) {
  const candidateOrders = await Order.find({
    ...filter,
    status: { $in: OPEN_STATUSES },
  })
    .select("_id")
    .lean();

  const summary = {
    cancelledCount: 0,
    stockRestoredOrders: 0,
    unStockRestoredShippedOrOutCount: 0,
  };

  if (!candidateOrders.length) {
    return summary;
  }

  const now = new Date();

  for (const ord of candidateOrders) {
    const prevOrder = await Order.findOneAndUpdate(
      {
        _id: ord._id,
        ...filter,
        status: { $in: OPEN_STATUSES },
      },
      {
        $set: {
          status: "cancelled",
          cancellationReason: reason,
          cancelledAt: now,
          assignedAgent: null,
        },
      },
      { returnDocument: "before" },
    );

    if (!prevOrder) {
      continue;
    }

    summary.cancelledCount += 1;

    if (STOCK_RESTORABLE_STATUSES.has(prevOrder.status)) {
      if (Array.isArray(prevOrder.items)) {
        for (const item of prevOrder.items) {
          if (
            item &&
            item.product &&
            Number.isFinite(item.quantity) &&
            item.quantity > 0
          ) {
            await Product.findByIdAndUpdate(item.product, {
              $inc: { stock: item.quantity },
            });
          }
        }
      }
      summary.stockRestoredOrders += 1;
    } else {
      summary.unStockRestoredShippedOrOutCount += 1;
    }
  }

  return summary;
}

async function softDeleteUser(user) {
  const deletedAt = new Date();
  const deletedEmail = `deleted-${user._id.toString()}@logitrack.local`;

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        isActive: false,
        deletedAt,
        email: deletedEmail,
      },
    },
  );
}

// ================= REGISTER =================

const register = async (req, res) => {
  try {
    const {
      registrationToken,
      fullName,
      email,
      password,
      confirmPassword = req.body.confirm_password,
      role,
      businessName,
      businessAddress,
    } = req.body;

    const rawGstNumber = req.body.gstNumber ?? req.body.gstin;
    const gstCheck =
      role === "Business Owner" ? validateGstinFormat(rawGstNumber) : null;

    if (gstCheck && !gstCheck.valid) {
      return res.status(400).json({
        message: gstCheck.error,
      });
    }

    let warehouseAddress = req.body.warehouseAddress;
    if (typeof warehouseAddress === "string") {
      try {
        warehouseAddress = JSON.parse(warehouseAddress);
      } catch {}
    }

    let defaultAddress = req.body.defaultAddress;
    if (typeof defaultAddress === "string") {
      try {
        defaultAddress = JSON.parse(defaultAddress);
      } catch {}
    }

    const files = req.files || {};

    const aadhaarUrl = files.aadhaar?.[0]
      ? await uploadToCloudinary(files.aadhaar[0].buffer, "aadhaar")
      : "";

    const drivingLicenseUrl = files.drivingLicense?.[0]
      ? await uploadToCloudinary(files.drivingLicense[0].buffer, "driving-license")
      : "";

    const gstCertificateUrl = files.gstCertificate?.[0]
      ? await uploadToCloudinary(files.gstCertificate[0].buffer, "gst-certificate")
      : "";

    const shopLicenseUrl = files.shopLicense?.[0]
      ? await uploadToCloudinary(files.shopLicense[0].buffer, "shop-license")
      : "";

    const user = await completeRegistrationFlow({
      registrationToken,
      fullName,
      email,
      password,
      confirmPassword,
      role,
      businessName,
      gstNumber:
        role === "Business Owner"
          ? gstCheck.normalized
          : rawGstNumber
            ? normalizeGstin(rawGstNumber)
            : "",
      businessAddress,
      warehouseAddress,
      defaultAddress,
      passwordValidator: validatePassword,

      documents: {
        aadhaar: aadhaarUrl,
        drivingLicense: drivingLicenseUrl,
        gstCertificate: gstCertificateUrl,
        shopLicense: shopLicenseUrl,
      },
    });

    // CREATE TOKEN
    const token = jwt.sign(
      { id: user._id, userId: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.status(201).json({
      message: "User Registered Successfully",
      token,
      status: user.status,
      user: normalizeUserResponse(user),
    });
  } catch (error) {
    console.log(error);

    res.status(error.statusCode || 500).json({
      message: error.message,
    });
  }
};

// ================= LOGIN =================

const login = async (req, res) => {
  try {
    const { email, password, role } = req.body;

    // FIND USER
    const user = await User.findOne({ email });

    if (!user) {
      return res.status(400).json({
        message: "Invalid Credentials",
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        message: "Account has been deleted",
      });
    }

    if (user.role === "Admin" || role === "Admin") {
      return res.status(400).json({
        message: "Invalid Credentials",
      });
    }

    if (user.role !== role) {
      return res.status(400).json({
        message: "Invalid role selected",
      });
    }

    // Role-specific verification: Only Business Owner & Delivery Agent require admin KYC approval
    if (user.role !== "Customer") {
      if (user.status === "pending") {
        const token = jwt.sign(
          {
            id: user._id,
            userId: user._id,
            role: user.role,
          },
          process.env.JWT_SECRET,
          { expiresIn: "7d" }
        );

        return res.status(403).json({
          message: "Your account is awaiting approval",
          status: "pending",
          token,
          user: normalizeUserResponse(user),
        });
      }

      if (user.status === "rejected") {
        return res.status(403).json({
          message: "Your account has been rejected",
          status: "rejected",
        });
      }
    } else if (user.status !== "approved") {
      // Auto-heal customer status if previously set to pending/rejected
      user.status = "approved";
      await user.save();
    }

    // CHECK PASSWORD
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(400).json({
        message: "Invalid Credentials",
      });
    }

    // TOKEN
    const token = jwt.sign(
      {
        id: user._id,
        _id: user._id,
        userId: user._id,
        role: user.role,
        email: user.email,
      },
      process.env.JWT_SECRET,
      {
        expiresIn: "7d",
      },
    );

    res.status(200).json({
      message: "Login Successful",
      token,
      user: normalizeUserResponse(user),
    });
  } catch (error) {
    console.log(error);

    res.status(500).json({
      message: error.message,
    });
  }
};

const requestRegistrationOtp = async (req, res) => {
  try {
    const { email } = req.body || {};
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || !isGmailAddress(normalizedEmail)) {
      return res.status(400).json({
        message: "Please enter a valid Gmail address",
      });
    }

    const existingUser = await User.findOne({
      email: normalizedEmail,
      isActive: { $ne: false },
    });

    if (existingUser && existingUser.role === "Admin") {
      // Admin guard: bypass registration restrictions; proceed directly to send OTP
    } else if (existingUser) {
      if (existingUser.role !== "Customer" && existingUser.status === "pending") {
        return res.status(403).json({
          message: "Your account is awaiting approval",
          status: "pending",
        });
      }

      if (existingUser.status === "approved" || existingUser.role === "Customer") {
        return res.status(400).json({
          message: "An account with this email already exists",
        });
      }

      if (existingUser.status === "rejected") {
        await User.deleteOne({
          _id: existingUser._id,
        });
      }
    }

    
    const result = await upsertOtpDocument(normalizedEmail);

    res.status(200).json({
      message: "OTP sent to your Gmail address",
      email: result.email,
      resendAfterSeconds: result.resendAfterSeconds,
      expiresAt: result.expiresAt,
    });
  } catch (error) {
    console.error("requestRegistrationOtp error:", error);
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to send OTP",
      ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
    });
  }
};

const verifyRegistrationOtp = async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || !isGmailAddress(normalizedEmail)) {
      return res.status(400).json({
        message: "Please enter a valid Gmail address",
      });
    }

    if (!otp || String(otp).trim().length !== 6) {
      return res.status(400).json({
        message: "Enter the 6-digit OTP",
      });
    }

    const result = await verifyOtpCode(normalizedEmail, otp);

    const user = await User.findOne({
      email: normalizedEmail,
      isActive: { $ne: false },
    });

    if (user && user.role === "Admin") {
      if (user.status !== "approved") {
        return res.status(403).json({
          message: "Admin account is not approved or inactive",
        });
      }

      await RegistrationOtp.updateOne(
        { email: normalizedEmail },
        {
          $set: {
            usedAt: new Date(),
            registrationTokenHash: null,
            verified: false,
          },
        }
      );

      const sessionTtl = process.env.ADMIN_SESSION_TTL || "24h";
      const token = jwt.sign(
        {
          id: user._id,
          _id: user._id,
          userId: user._id,
          role: user.role,
          email: user.email,
        },
        process.env.JWT_SECRET,
        {
          expiresIn: sessionTtl,
        }
      );

      return res.status(200).json({
        message: "Admin Login Successful",
        isAdmin: true,
        token,
        adminToken: token,
        role: "Admin",
        user: normalizeUserResponse(user),
      });
    }

    return res.status(200).json({
      message: "Email verified successfully",
      email: result.email,
      registrationToken: result.registrationToken,
    });
  } catch (error) {
    console.error("verifyRegistrationOtp error:", error);
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to verify OTP",
    });
  }
};

const deleteAccount = async (req, res) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const { currentPassword, confirmText } = req.body || {};

    if (!currentPassword || typeof currentPassword !== "string") {
      return res.status(400).json({
        message: "Current password is required",
      });
    }

    if (confirmText !== DELETION_CONFIRMATION) {
      return res.status(400).json({
        message: `Type ${DELETION_CONFIRMATION} to confirm account deletion`,
      });
    }

    const freshUser = await User.findById(user._id);
    if (!freshUser || freshUser.isActive === false) {
      return res
        .status(401)
        .json({ message: "Account has already been deleted" });
    }

    const passwordMatches = await bcrypt.compare(
      currentPassword,
      freshUser.password,
    );
    if (!passwordMatches) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }

    const now = new Date();

    if (freshUser.role === "Business Owner") {
      await Product.updateMany(
        { ownerId: freshUser._id },
        {
          $set: {
            isActive: false,
            deletedAt: now,
          },
        },
      );

      await cancelOpenOrders(
        { ownerId: freshUser._id },
        "Business owner account deleted.",
      );
    }

    if (freshUser.role === "Customer") {
      await cancelOpenOrders(
        { customerId: freshUser._id },
        "Customer account deleted.",
      );
    }

    if (freshUser.role === "Delivery Agent") {
      await Order.updateMany(
        {
          assignedAgent: freshUser._id,
          status: { $nin: ["completed", "delivered", "cancelled"] },
        },
        {
          $set: {
            assignedAgent: null,
          },
        },
      );
    }

    await softDeleteUser(freshUser);

    return res.status(200).json({
      message: `${freshUser.role} account deleted successfully`,
      role: freshUser.role,
    });
  } catch (error) {
    console.error("deleteAccount error:", error);
    return res.status(500).json({ message: error.message });
  }
};

const getCurrentUser = async (req, res) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    return res.status(200).json({
      success: true,
      data: normalizeUserResponse(user),
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

const updateCurrentUser = async (req, res) => {
  try {
    const user = await User.findById(req.user?._id || req.user?.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    applyProfileUpdates(user, req.body || {});
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: normalizeUserResponse(user),
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

const updateCurrentPassword = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const { currentPassword, newPassword, confirmPassword } = req.body || {};

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({
        message: "Current password, new password, and confirmation are required",
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ message: "Passwords do not match" });
    }

    const passwordError = validatePassword(newPassword);
    if (passwordError) {
      return res.status(400).json({ message: passwordError });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Password updated successfully",
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

module.exports = {
  register,
  login,
  deleteAccount,
  requestRegistrationOtp,
  verifyRegistrationOtp,
  getCurrentUser,
  updateCurrentUser,
  updateCurrentPassword,
};

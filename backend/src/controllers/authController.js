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

const DUMMY_PASSWORD_HASH =
  "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

function signUserToken(user) {
  return jwt.sign(
    {
      id: user._id,
      _id: user._id,
      userId: user._id,
      role: user.role,
      email: user.email,
    },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

const normalizeUserResponse = (user) => {
  if (!user) {
    return null;
  }

  const payload = user.toObject ? user.toObject() : { ...user };
  delete payload.password;
  return payload;
};

const SAFE_WAREHOUSE_ADDRESS_FIELDS = [
  "businessName",
  "fullAddress",
  "street",
  "doorNo",
  "area",
  "city",
  "state",
  "postalCode",
  "country",
  "latitude",
  "longitude",
];

const SAFE_WAREHOUSE_ADDRESS_STRING_FIELDS = SAFE_WAREHOUSE_ADDRESS_FIELDS.filter(
  (field) => field !== "latitude" && field !== "longitude"
);

const SAFE_DEFAULT_ADDRESS_STRING_FIELDS = [
  "label",
  "fullAddress",
  "street",
  "doorNo",
  "area",
  "city",
  "state",
  "postalCode",
  "country",
];

const ADDRESS_STRING_FIELD_MAX_LENGTHS = {
  label: 100,
  businessName: 150,
  fullAddress: 300,
  street: 150,
  doorNo: 100,
  area: 150,
  city: 150,
  state: 150,
  postalCode: 30,
  country: 150,
};

const AGENT_PROFILE_KYC_BLOCKED_KEYS = [
  "gstNumber",
  "gstin",
  "warehouseAddress",
  "documents",
  "aadhaar",
  "drivingLicense",
  "gstCertificate",
  "shopLicense",
  "aadhaarUrl",
  "drivingLicenseUrl",
  "gstCertificateUrl",
  "shopLicenseUrl",
];

const OWNER_PROFILE_KYC_BLOCKED_KEYS = [
  ...AGENT_PROFILE_KYC_BLOCKED_KEYS,
  "businessAddress",
];

const KYC_ALLOWED_FILES_BY_ROLE = {
  "Business Owner": new Set(["aadhaar", "gstCertificate", "shopLicense"]),
  "Delivery Agent": new Set(["aadhaar", "drivingLicense"]),
};

const AGENT_DISALLOWED_KYC_BODY_KEYS = [
  "gstNumber",
  "gstin",
  "warehouseAddress",
  "businessAddress",
  "gstCertificate",
  "shopLicense",
];

const KYC_DOCUMENT_FOLDERS = {
  aadhaar: "aadhaar",
  drivingLicense: "driving-license",
  gstCertificate: "gst-certificate",
  shopLicense: "shop-license",
};

const AGENT_ACTIVE_ORDER_STATUSES = ["assigned", "shipped", "out-for-delivery"];
const OWNER_ACTIVE_ORDER_STATUSES = [
  "pending",
  "assigned",
  "shipped",
  "out-for-delivery",
];

function hasOwn(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Validates and sanitizes an address object against allowlisted string and coordinate fields.
 */
function sanitizeAddressObject(rawAddress, allowedStringFields, fieldLabel) {
  if (!rawAddress || typeof rawAddress !== "object" || Array.isArray(rawAddress)) {
    return { error: `${fieldLabel} must be an object` };
  }

  const sanitized = {};

  for (const key of allowedStringFields) {
    if (hasOwn(rawAddress, key) && rawAddress[key] !== undefined) {
      if (typeof rawAddress[key] !== "string") {
        return { error: `${fieldLabel}.${key} must be a string` };
      }
      const trimmed = rawAddress[key].trim();
      const maxLen = ADDRESS_STRING_FIELD_MAX_LENGTHS[key] || 150;
      if (trimmed.length > maxLen) {
        return { error: `${fieldLabel}.${key} must be at most ${maxLen} characters` };
      }
      sanitized[key] = trimmed;
    }
  }

  for (const { key, min, max } of [
    { key: "latitude", min: -90, max: 90 },
    { key: "longitude", min: -180, max: 180 },
  ]) {
    if (hasOwn(rawAddress, key) && rawAddress[key] !== undefined) {
      const coord = rawAddress[key];
      if (coord !== null && (typeof coord !== "string" || coord.trim() !== "")) {
        if (
          typeof coord !== "number" ||
          !Number.isFinite(coord) ||
          coord < min ||
          coord > max
        ) {
          return {
            error: `${fieldLabel}.${key} must be a finite number between ${min} and ${max}`,
          };
        }
        sanitized[key] = coord;
      }
    }
  }

  return { value: sanitized };
}

/**
 * Validates and applies strictly allowlisted non-KYC profile updates to targetUser.
 */
function applyProfileUpdates(targetUser, payload) {
  if (payload === undefined) {
    return null;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { error: "Invalid request body" };
  }

  if (targetUser.role === "Business Owner") {
    if (OWNER_PROFILE_KYC_BLOCKED_KEYS.some((key) => hasOwn(payload, key))) {
      return { error: "Use /api/auth/me/kyc" };
    }
  } else if (targetUser.role === "Delivery Agent") {
    if (AGENT_PROFILE_KYC_BLOCKED_KEYS.some((key) => hasOwn(payload, key))) {
      return { error: "Use /api/auth/me/kyc" };
    }
  }

  const updates = {};

  if (hasOwn(payload, "fullName") && payload.fullName !== undefined) {
    if (typeof payload.fullName !== "string") {
      return { error: "Full name must be a string" };
    }
    const trimmed = payload.fullName.trim();
    if (!trimmed) {
      return { error: "Full name cannot be empty" };
    }
    if (trimmed.length > 100) {
      return { error: "Full name must be at most 100 characters" };
    }
    updates.fullName = trimmed;
  }

  if (hasOwn(payload, "phone") && payload.phone !== undefined) {
    if (typeof payload.phone !== "string") {
      return { error: "Phone number must be a string" };
    }
    const rawTrimmed = payload.phone.trim();
    if (!rawTrimmed) {
      updates.phone = "";
    } else {
      if (rawTrimmed.length > 30) {
        return { error: "Phone number must be at most 30 characters" };
      }
      const normalizedDigits = rawTrimmed.replace(/^\+/, "").replace(/[\s-]+/g, "");
      if (!/^\d{10,15}$/.test(normalizedDigits)) {
        return { error: "Phone number must contain 10 to 15 digits" };
      }
      updates.phone = rawTrimmed;
    }
  }

  if (hasOwn(payload, "businessName") && payload.businessName !== undefined) {
    if (typeof payload.businessName !== "string") {
      return { error: "Business name must be a string" };
    }
    const trimmed = payload.businessName.trim();
    if (trimmed.length > 150) {
      return { error: "Business name must be at most 150 characters" };
    }
    updates.businessName = trimmed;
  }

  if (
    targetUser.role !== "Business Owner" &&
    hasOwn(payload, "businessAddress") &&
    payload.businessAddress !== undefined
  ) {
    if (typeof payload.businessAddress !== "string") {
      return { error: "Business address must be a string" };
    }
    const trimmed = payload.businessAddress.trim();
    if (trimmed.length > 300) {
      return { error: "Business address must be at most 300 characters" };
    }
    updates.businessAddress = trimmed;
  }

  let hasDefaultAddressUpdate = false;
  let defaultAddressClear = false;
  let defaultAddressSanitized = null;

  if (hasOwn(payload, "defaultAddress") && payload.defaultAddress !== undefined) {
    hasDefaultAddressUpdate = true;
    if (payload.defaultAddress === null) {
      defaultAddressClear = true;
    } else {
      const addrCheck = sanitizeAddressObject(
        payload.defaultAddress,
        SAFE_DEFAULT_ADDRESS_STRING_FIELDS,
        "defaultAddress"
      );
      if (addrCheck.error) {
        return { error: addrCheck.error };
      }
      defaultAddressSanitized = addrCheck.value;
    }
  }

  Object.assign(targetUser, updates);

  if (hasDefaultAddressUpdate) {
    if (defaultAddressClear) {
      targetUser.defaultAddress = undefined;
    } else {
      targetUser.defaultAddress = defaultAddressSanitized;
    }
  }

  return null;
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
    console.error("register error:", error?.message || "Unknown error");

    res.status(error.statusCode || 500).json({
      message: error.message,
    });
  }
};

// ================= LOGIN =================

const login = async (req, res) => {
  try {
    const { email, password, role } = req.body || {};
    const normalizedEmail =
      typeof email === "string" ? email.trim().toLowerCase() : "";
    const candidatePassword = typeof password === "string" ? password : "";

    // FIND USER
    const user = normalizedEmail
      ? await User.findOne({ email: normalizedEmail })
      : null;

    // Constant-time password comparison regardless of whether user exists or has a stored hash
    const hasStoredPassword = Boolean(
      user && typeof user.password === "string" && user.password.length > 0
    );
    const hashToCompare = hasStoredPassword
      ? user.password
      : DUMMY_PASSWORD_HASH;
    const passwordValid = await bcrypt.compare(
      candidatePassword,
      hashToCompare
    );
    const isMatch = Boolean(
      user &&
        hasStoredPassword &&
        candidatePassword.length > 0 &&
        passwordValid
    );

    if (
      !user ||
      !isMatch ||
      user.role === "Admin" ||
      role === "Admin" ||
      user.role !== role
    ) {
      return res.status(400).json({
        message: "Invalid Credentials",
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        message: "Account has been deleted",
      });
    }

    // Role-specific verification: Only Business Owner & Delivery Agent require admin KYC approval
    if (user.role !== "Customer") {
      if (user.status !== "approved") {
        const statusMessages = {
          pending: "Your account is awaiting approval",
          rejected: "Your account has been rejected",
        };
        const token = signUserToken(user);

        return res.status(403).json({
          message: statusMessages[user.status] || "Account not approved",
          status: user.status,
          token,
          user: normalizeUserResponse(user),
        });
      }
    } else if (user.status !== "approved") {
      // Auto-heal customer status if previously set to pending/rejected
      user.status = "approved";
      await user.save();
    }

    const token = signUserToken(user);

    res.status(200).json({
      message: "Login Successful",
      token,
      user: normalizeUserResponse(user),
    });
  } catch (error) {
    console.error("login error:", error?.message || "Unknown error");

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
    console.error("deleteAccount error:", error?.message || "Unknown error");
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
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const updateError = applyProfileUpdates(user, req.body);
    if (updateError) {
      return res.status(400).json({ success: false, message: updateError.error });
    }

    await user.save();

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: normalizeUserResponse(user),
    });
  } catch (error) {
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Updates KYC-sensitive fields and documents for Business Owners and Delivery Agents,
 * locking updates during active orders and transitioning the account back to pending review.
 */
const updateKycProfile = async (req, res) => {
  try {
    const callerRole = req.user?.role;
    if (callerRole !== "Business Owner" && callerRole !== "Delivery Agent") {
      return res.status(403).json({
        success: false,
        message: "KYC updates are only available for Business Owners and Delivery Agents",
      });
    }

    const user = await User.findById(req.user?._id || req.user?.id);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    if (user.role !== "Business Owner" && user.role !== "Delivery Agent") {
      return res.status(403).json({
        success: false,
        message: "KYC updates are only available for Business Owners and Delivery Agents",
      });
    }

    // Check active orders BEFORE validating/uploading any files to Cloudinary
    if (user.role === "Delivery Agent") {
      const hasActiveOrder = await Order.exists({
        $or: [{ assignedAgent: user._id }, { claimedBy: user._id }],
        status: { $in: AGENT_ACTIVE_ORDER_STATUSES },
      });
      if (hasActiveOrder) {
        return res.status(409).json({
          success: false,
          message: "Cannot update KYC details while you have active deliveries",
        });
      }
    } else if (user.role === "Business Owner") {
      const ownerProductIds = await Product.find({ ownerId: user._id }).distinct("_id");
      if (ownerProductIds.length > 0) {
        const hasActiveOrder = await Order.exists({
          "items.product": { $in: ownerProductIds },
          status: { $in: OWNER_ACTIVE_ORDER_STATUSES },
        });
        if (hasActiveOrder) {
          return res.status(409).json({
            success: false,
            message: "Cannot update KYC details while you have active orders",
          });
        }
      }
    }

    const body = req.body ?? {};
    if (typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ success: false, message: "Invalid request body" });
    }

    // Validate uploaded file fields per role BEFORE uploading to Cloudinary
    const allowedFiles = KYC_ALLOWED_FILES_BY_ROLE[user.role];
    const filesObj = req.files && typeof req.files === "object" ? req.files : {};
    const filesToUpload = [];

    for (const [field, fileList] of Object.entries(filesObj)) {
      if (Array.isArray(fileList) && fileList.length > 0) {
        if (!allowedFiles.has(field)) {
          return res.status(400).json({
            success: false,
            message: `Document field '${field}' is not allowed for ${user.role}`,
          });
        }
        filesToUpload.push({ field, file: fileList[0] });
      }
    }

    // Validate body KYC fields per role BEFORE uploading to Cloudinary
    let hasKycBodyUpdate = false;
    let nextGstNumber;
    let nextWarehouseFields = null;
    let nextBusinessAddress;

    if (user.role === "Delivery Agent") {
      if (AGENT_DISALLOWED_KYC_BODY_KEYS.some((key) => hasOwn(body, key))) {
        return res.status(400).json({
          success: false,
          message: "Requested KYC field is not applicable to Delivery Agents",
        });
      }
    } else if (user.role === "Business Owner") {
      if (hasOwn(body, "drivingLicense") && body.drivingLicense !== undefined) {
        return res.status(400).json({
          success: false,
          message: "drivingLicense is not applicable to Business Owners",
        });
      }

      const hasGstKey = hasOwn(body, "gstNumber") || hasOwn(body, "gstin");
      const rawGstInput =
        hasOwn(body, "gstNumber") && body.gstNumber !== undefined
          ? body.gstNumber
          : body.gstin;
      if (hasGstKey && rawGstInput !== undefined) {
        if (typeof rawGstInput !== "string") {
          return res.status(400).json({
            success: false,
            message: "GSTIN must be a string",
          });
        }
        const trimmedGst = rawGstInput.trim();
        if (trimmedGst === "") {
          nextGstNumber = "";
        } else {
          const gstCheck = validateGstinFormat(trimmedGst);
          if (!gstCheck.valid) {
            return res.status(400).json({
              success: false,
              message: gstCheck.error,
            });
          }
          nextGstNumber = gstCheck.normalized;
        }
        hasKycBodyUpdate = true;
      }

      if (hasOwn(body, "warehouseAddress") && body.warehouseAddress !== undefined) {
        let rawWarehouse = body.warehouseAddress;
        if (typeof rawWarehouse === "string") {
          try {
            rawWarehouse = JSON.parse(rawWarehouse);
          } catch {
            return res.status(400).json({
              success: false,
              message: "Invalid warehouseAddress JSON",
            });
          }
        }

        const warehouseCheck = sanitizeAddressObject(
          rawWarehouse,
          SAFE_WAREHOUSE_ADDRESS_STRING_FIELDS,
          "warehouseAddress"
        );
        if (warehouseCheck.error) {
          return res.status(400).json({
            success: false,
            message: warehouseCheck.error,
          });
        }

        if (!warehouseCheck.value.fullAddress) {
          return res.status(400).json({
            success: false,
            message: "warehouseAddress.fullAddress is required",
          });
        }

        nextWarehouseFields = warehouseCheck.value;
        hasKycBodyUpdate = true;
      }

      if (hasOwn(body, "businessAddress") && body.businessAddress !== undefined) {
        if (typeof body.businessAddress !== "string") {
          return res.status(400).json({
            success: false,
            message: "Business address must be a string",
          });
        }
        const trimmedBizAddr = body.businessAddress.trim();
        if (!trimmedBizAddr) {
          return res.status(400).json({
            success: false,
            message: "Business address cannot be empty",
          });
        }
        if (trimmedBizAddr.length > 300) {
          return res.status(400).json({
            success: false,
            message: "Business address must be at most 300 characters",
          });
        }
        nextBusinessAddress = trimmedBizAddr;
        hasKycBodyUpdate = true;
      }
    }

    if (!hasKycBodyUpdate && filesToUpload.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one KYC field or document file is required",
      });
    }

    // Upload validated files to Cloudinary
    const uploadedDocuments = {};
    for (const { field, file } of filesToUpload) {
      const secureUrl = await uploadToCloudinary(
        file.buffer,
        KYC_DOCUMENT_FOLDERS[field]
      );
      uploadedDocuments[field] = {
        path: secureUrl,
        status: "pending",
        rejectionReason: "",
      };
    }

    // Apply all validated KYC updates
    if (nextGstNumber !== undefined) {
      user.gstNumber = nextGstNumber;
    }

    if (nextWarehouseFields) {
      user.warehouseAddress = {
        ...nextWarehouseFields,
        status: "pending",
        isVerified: false,
        rejectionReason: "",
        verifiedAt: undefined,
      };
      user.businessAddress = nextWarehouseFields.fullAddress;
    } else if (nextBusinessAddress !== undefined) {
      user.businessAddress = nextBusinessAddress;
      user.warehouseAddress = {
        fullAddress: nextBusinessAddress,
        businessName: user.businessName,
        status: "pending",
        isVerified: false,
        rejectionReason: "",
        verifiedAt: undefined,
      };
    }

    if (Object.keys(uploadedDocuments).length > 0) {
      if (!user.documents) {
        user.documents = {};
      }
      for (const [field, docMeta] of Object.entries(uploadedDocuments)) {
        user.documents[field] = docMeta;
      }
    }

    user.status = "pending";
    user.applicationRejectionReason = "";
    await user.save();

    return res.status(200).json({
      success: true,
      message: "KYC details updated. Your account is pending admin review.",
      requiresReapproval: true,
      status: user.status,
      data: normalizeUserResponse(user),
    });
  } catch (error) {
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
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
  updateKycProfile,
  updateCurrentPassword,
};

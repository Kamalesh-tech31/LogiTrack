const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../../src/models/User");
const Product = require("../../src/models/product");
const Order = require("../../src/models/Order");

let seq = 0;
const nextSeq = () => ++seq;

const DEFAULT_PASSWORD = "Password@123";

function signToken(user) {
  return jwt.sign(
    {
      id: user._id.toString(),
      _id: user._id.toString(),
      userId: user._id.toString(),
      role: user.role,
      email: user.email,
    },
    process.env.JWT_SECRET,
    { expiresIn: "1d" }
  );
}

async function hashPassword(password = DEFAULT_PASSWORD) {
  return bcrypt.hash(password, 10);
}

async function createCustomer(overrides = {}) {
  const n = nextSeq();
  const password = overrides.passwordPlain || DEFAULT_PASSWORD;
  const hashedPassword = await hashPassword(password);

  const payload = {
    fullName: `Customer ${n}`,
    email: `customer${n}@gmail.com`,
    phone: `900000${String(n).padStart(4, "0")}`,
    password: hashedPassword,
    role: "Customer",
    status: "approved",
    isActive: true,
    defaultAddress: {
      label: "Home",
      fullAddress: "10 Anna Salai, Chennai, Tamil Nadu, 600002",
      street: "Anna Salai",
      city: "Chennai",
      state: "Tamil Nadu",
      postalCode: "600002",
      country: "India",
      latitude: 13.0569,
      longitude: 80.2425,
    },
    ...overrides,
  };
  delete payload.passwordPlain;

  const user = await User.create(payload);
  return { user, token: signToken(user), password };
}

async function createBusinessOwner(overrides = {}) {
  const n = nextSeq();
  const password = overrides.passwordPlain || DEFAULT_PASSWORD;
  const hashedPassword = await hashPassword(password);

  const {
    warehouseAddress: warehouseOverrides,
    documents: documentsOverrides,
    ...rest
  } = overrides;
  delete rest.passwordPlain;

  const payload = {
    fullName: `Owner ${n}`,
    email: `owner${n}@gmail.com`,
    phone: `910000${String(n).padStart(4, "0")}`,
    password: hashedPassword,
    role: "Business Owner",
    status: "approved",
    businessName: `LogiStore ${n}`,
    businessAddress: "45 Mount Road, Chennai, Tamil Nadu, 600002",
    isActive: true,
    ...rest,
  };

  if (warehouseOverrides !== null) {
    payload.warehouseAddress = {
      businessName: payload.businessName,
      fullAddress: "45 Mount Road, Chennai, Tamil Nadu, 600002",
      street: "Mount Road",
      city: "Chennai",
      state: "Tamil Nadu",
      postalCode: "600002",
      country: "India",
      latitude: 13.0827,
      longitude: 80.2707,
      status: "approved",
      isVerified: true,
      ...warehouseOverrides,
    };
  }

  payload.documents = {
    gstCertificate: {
      path: `https://example.com/docs/gst-${n}.pdf`,
      status: "approved",
      rejectionReason: "",
      ...(documentsOverrides?.gstCertificate || {}),
    },
    shopLicense: {
      path: `https://example.com/docs/shop-${n}.pdf`,
      status: "approved",
      rejectionReason: "",
      ...(documentsOverrides?.shopLicense || {}),
    },
    aadhaar: {
      path: "",
      status: "pending",
      rejectionReason: "",
      ...(documentsOverrides?.aadhaar || {}),
    },
    drivingLicense: {
      path: "",
      status: "pending",
      rejectionReason: "",
      ...(documentsOverrides?.drivingLicense || {}),
    },
  };

  const user = await User.create(payload);
  return { user, token: signToken(user), password };
}

async function createDeliveryAgent(overrides = {}) {
  const n = nextSeq();
  const password = overrides.passwordPlain || DEFAULT_PASSWORD;
  const hashedPassword = await hashPassword(password);

  const { documents: documentsOverrides, ...rest } = overrides;
  delete rest.passwordPlain;

  const payload = {
    fullName: `Agent ${n}`,
    email: `agent${n}@gmail.com`,
    phone: `920000${String(n).padStart(4, "0")}`,
    password: hashedPassword,
    role: "Delivery Agent",
    status: "approved",
    isActive: true,
    agentStatus: "available",
    documents: {
      aadhaar: {
        path: `https://example.com/docs/aadhaar-${n}.pdf`,
        status: "approved",
        rejectionReason: "",
        ...(documentsOverrides?.aadhaar || {}),
      },
      drivingLicense: {
        path: `https://example.com/docs/dl-${n}.pdf`,
        status: "approved",
        rejectionReason: "",
        ...(documentsOverrides?.drivingLicense || {}),
      },
      gstCertificate: {
        path: "",
        status: "pending",
        rejectionReason: "",
        ...(documentsOverrides?.gstCertificate || {}),
      },
      shopLicense: {
        path: "",
        status: "pending",
        rejectionReason: "",
        ...(documentsOverrides?.shopLicense || {}),
      },
    },
    ...rest,
  };

  const user = await User.create(payload);
  return { user, token: signToken(user), password };
}

async function createAdmin(overrides = {}) {
  const n = nextSeq();
  const user = await User.create({
    fullName: `Admin ${n}`,
    email: `admin${n}@gmail.com`,
    role: "Admin",
    status: "approved",
    isActive: true,
    ...overrides,
  });

  return { user, token: signToken(user) };
}

async function createProduct(ownerId, overrides = {}) {
  const n = nextSeq();
  return Product.create({
    ownerId,
    name: `Test Product ${n}`,
    description: "Test product description",
    price: 100,
    sku: `SKU-${n}-${Date.now()}`,
    stock: 10,
    minStock: 2,
    isActive: true,
    ...overrides,
  });
}

async function createOrder({
  customer,
  owner,
  product,
  quantity = 1,
  assignedAgent = null,
  overrides = {},
} = {}) {
  const n = nextSeq();
  const unitPrice = product?.price ?? 100;
  const items = overrides.items || [
    {
      product: product._id,
      quantity,
      price: unitPrice,
    },
  ];
  const totalPrice =
    overrides.totalPrice ??
    items.reduce((sum, item) => sum + item.price * item.quantity, 0);

  return Order.create({
    orderId: `ORD-TEST-${n}-${Date.now()}`,
    customerId: customer._id,
    ownerId: owner?._id || product?.ownerId,
    customerName: customer.fullName,
    items,
    totalPrice,
    pickupAddress: {
      fullAddress: "45 Mount Road, Chennai, Tamil Nadu, 600002",
      fullName: owner?.businessName || "Test Warehouse",
      city: "Chennai",
      state: "Tamil Nadu",
      postalCode: "600002",
      country: "India",
      latitude: 13.0827,
      longitude: 80.2707,
    },
    deliveryAddress: {
      fullAddress: `${10 + n} Anna Salai, Chennai, Tamil Nadu, 600002`,
      fullName: customer.fullName,
      phone: customer.phone || "9000000000",
      city: "Chennai",
      state: "Tamil Nadu",
      postalCode: "600002",
      country: "India",
      latitude: 13.0569 + n * 0.001,
      longitude: 80.2425 + n * 0.001,
    },
    status: "pending",
    deliveryStage: "UNCLAIMED",
    assignedAgent: assignedAgent ? assignedAgent._id || assignedAgent : null,
    claimedBy: assignedAgent ? assignedAgent._id || assignedAgent : null,
    ...overrides,
  });
}

module.exports = {
  DEFAULT_PASSWORD,
  signToken,
  createCustomer,
  createBusinessOwner,
  createDeliveryAgent,
  createAdmin,
  createProduct,
  createOrder,
};

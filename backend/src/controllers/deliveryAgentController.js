const User = require("../models/User");
const { isBusinessOwner } = require("../services/deliveryOtpService");

const getAllDeliveryAgents = async (req, res, next) => {
  try {
    if (!isBusinessOwner(req.user)) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }
    const userAgents = await User.find({
      role: "Delivery Agent",
      status: "approved",
      isActive: true,
    }).lean();
    const formattedUserAgents = userAgents.map((user) => ({
      _id: user._id,
      name: user.fullName,
      contact: user.email || user.phone || "",
      isAvailable: true,
      vehicle: "",
    }));

    res.json({
      success: true,
      count: formattedUserAgents.length,
      data: formattedUserAgents,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getAllDeliveryAgents,
};

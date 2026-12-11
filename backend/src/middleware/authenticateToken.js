const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/User");

/**
 * Creates an authentication middleware that validates Bearer JWTs and loads the live DB user.
 * @param {{ allowUnapproved?: boolean }} [options]
 */
function createAuthenticateMiddleware({ allowUnapproved = false } = {}) {
  return async (req, res, next) => {
    try {
      const authHeader = req.headers["authorization"];
      if (typeof authHeader !== "string" || !authHeader.trim()) {
        return res.status(401).json({
          message: "Access token required",
        });
      }

      const parts = authHeader.trim().split(/\s+/);
      const token =
        parts.length === 2 && /^Bearer$/i.test(parts[0]) ? parts[1] : null;

      if (!token) {
        return res.status(401).json({
          message:
            parts.length === 1 && /^Bearer$/i.test(parts[0])
              ? "Access token required"
              : "Invalid or expired token",
        });
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch (err) {
        return res.status(401).json({
          message: "Invalid or expired token",
        });
      }

      // decoded should contain { id: user._id } per authController
      const userId = decoded?.id || decoded?._id || decoded?.userId;
      const isValidObjectId =
        typeof userId === "string"
          ? /^[0-9a-fA-F]{24}$/.test(userId)
          : Boolean(userId && mongoose.Types.ObjectId.isValid(userId));

      if (!userId || !isValidObjectId) {
        return res.status(401).json({
          message: "Invalid or expired token",
        });
      }

      const user = await User.findById(userId).select("-password");

      if (!user) {
        return res.status(401).json({
          message: "User not found",
        });
      }

      if (user.isActive === false) {
        return res.status(401).json({
          message: "Account has been deleted",
        });
      }

      if (!allowUnapproved && user.status !== "approved") {
        return res.status(403).json({
          message: "Account not approved",
          status: user.status,
        });
      }

      req.user = user;
      req.user.id = user._id.toString();

      next();
    } catch (error) {
      return next(error);
    }
  };
}

const authenticateToken = createAuthenticateMiddleware({ allowUnapproved: false });
authenticateToken.authenticateTokenAllowUnapproved = createAuthenticateMiddleware({
  allowUnapproved: true,
});

module.exports = authenticateToken;

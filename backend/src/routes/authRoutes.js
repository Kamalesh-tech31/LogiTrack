const express = require("express");
const authenticateToken = require("../middleware/authenticateToken");
const { authenticateTokenAllowUnapproved } = authenticateToken;
const { documentUpload } = require("../config/multer");
const {
  DOCUMENT_FIELD_ALLOWED_TYPES,
  validateUploadedFiles,
} = require("../middleware/validateUpload");
const {
  loginIpLimiter,
  loginAccountLimiter,
  requestOtpIpLimiter,
  requestOtpEmailLimiter,
  verifyOtpIpLimiter,
  verifyOtpEmailLimiter,
  registerUploadLimiter,
  accountSensitiveLimiter,
  profileKycUploadLimiter,
} = require("../middleware/rateLimiter");

const {
	register,
	login,
	deleteAccount,
	requestRegistrationOtp,
	verifyRegistrationOtp,
	getCurrentUser,
	updateCurrentUser,
	updateKycProfile,
	updateCurrentPassword,
} = require("../controllers/authController");

const KYC_DOCUMENT_FIELDS = [
	{ name: "aadhaar", maxCount: 1 },
	{ name: "drivingLicense", maxCount: 1 },
	{ name: "gstCertificate", maxCount: 1 },
	{ name: "shopLicense", maxCount: 1 },
];

function requireKycRole(req, res, next) {
	const role = req.user?.role;
	if (role !== "Business Owner" && role !== "Delivery Agent") {
		return res.status(403).json({
			success: false,
			message: "KYC updates are only available for Business Owners and Delivery Agents",
		});
	}
	return next();
}

const router = express.Router();

router.post(
	"/register",
	registerUploadLimiter,
	documentUpload.fields(KYC_DOCUMENT_FIELDS),
	validateUploadedFiles(DOCUMENT_FIELD_ALLOWED_TYPES),
	register
  );
router.post(
	"/register/request-otp",
	requestOtpIpLimiter,
	requestOtpEmailLimiter,
	requestRegistrationOtp
);
router.post(
	"/register/verify-otp",
	verifyOtpIpLimiter,
	verifyOtpEmailLimiter,
	verifyRegistrationOtp
);
router.post("/login", loginIpLimiter, loginAccountLimiter, login);
router.get("/me", authenticateTokenAllowUnapproved, getCurrentUser);
router.put("/me", authenticateToken, updateCurrentUser);
router.put(
	"/me/kyc",
	authenticateToken,
	requireKycRole,
	profileKycUploadLimiter,
	documentUpload.fields(KYC_DOCUMENT_FIELDS),
	validateUploadedFiles(DOCUMENT_FIELD_ALLOWED_TYPES),
	updateKycProfile
);
router.put(
	"/me/password",
	authenticateToken,
	accountSensitiveLimiter,
	updateCurrentPassword
);
router.delete("/account", authenticateToken, accountSensitiveLimiter, deleteAccount);

module.exports = router;

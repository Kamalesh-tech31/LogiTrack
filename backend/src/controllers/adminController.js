const User = require("../models/User");
const nodemailer = require("nodemailer");
const {
    buildAccountApprovedEmail,
    buildAccountRejectedEmail,
    resolveMailFrom,
} = require("../utils/emailTemplate");
const {
    validateGstinFormat,
    verifyGstinCheckDigit,
} = require("../utils/gstin");

const transporter = nodemailer.createTransport({
    host: "smtp-relay.brevo.com",
    port: 2525,
    secure: false,
    auth: {
        user: process.env.BREVO_USER,
        pass: process.env.BREVO_PASS,
    },
});
const MAIL_FROM = process.env.MAIL_FROM;





const KYC_MANAGED_ROLES = ["Business Owner", "Delivery Agent"];

function attachKycCheckMetadata(userDoc) {
    if (!userDoc) {
        return null;
    }

    const user =
        typeof userDoc.toObject === "function"
            ? userDoc.toObject()
            : { ...userDoc };
    delete user.password;

    const hasGstNumber = Boolean(
        user.gstNumber && String(user.gstNumber).trim()
    );

    if (user.role === "Business Owner" || hasGstNumber) {
        if (!hasGstNumber) {
            user.gstFormatValid = false;
            user.checkDigitValid = null;
        } else {
            const formatCheck = validateGstinFormat(user.gstNumber);
            user.gstFormatValid = formatCheck.valid;
            user.checkDigitValid = formatCheck.valid
                ? verifyGstinCheckDigit(user.gstNumber)
                : false;
        }
    } else {
        user.gstFormatValid = null;
        user.checkDigitValid = null;
    }

    return user;
}

const getDashboardStats = async (req, res) => {
    try {
        const roleFilter = { $in: KYC_MANAGED_ROLES };

        const totalUsers = await User.countDocuments({
            role: roleFilter,
            isActive: true,
        });

        const pendingUsers = await User.countDocuments({
            role: roleFilter,
            status: "pending",
            isActive: true,
        });

        const approvedUsers = await User.countDocuments({
            role: roleFilter,
            status: "approved",
            isActive: true,
        });

        const rejectedUsers = await User.countDocuments({
            role: roleFilter,
            status: "rejected",
            isActive: true,
        });

        res.status(200).json({
            totalUsers,
            pendingUsers,
            approvedUsers,
            rejectedUsers,
        });

    } catch (error) {
        res.status(500).json({
            message: "Failed to load dashboard stats",
        });
    }
};
// GET all pending users
const getPendingUsers = async (req, res) => {
    try {
        const users = await User.find({
            role: { $in: KYC_MANAGED_ROLES },
            status: "pending",
            isActive: true,
        })
            .select("-password")
        .lean();
        res.status(200).json(users.map(attachKycCheckMetadata));
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Failed to fetch pending users",
        });
    }
};

// GET all approved users
const getApprovedUsers = async (req, res) => {
    try {
        const users = await User.find({
            role: { $in: KYC_MANAGED_ROLES },
            status: "approved",
            isActive: true,
        })
            .select("-password")
        .lean();

        res.status(200).json(users.map(attachKycCheckMetadata));
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to fetch approved users",
        });
    }
};

// GET all rejected users
const getRejectedUsers = async (req, res) => {
    try {
        const users = await User.find({
            role: { $in: KYC_MANAGED_ROLES },
            status: "rejected",
            isActive: true,
        })
            .select("-password")
        .lean();

        res.status(200).json(users.map(attachKycCheckMetadata));
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to fetch rejected users",
        });
    }
};

// APPROVE a user
const approveUser = async (req, res) => {
    try {
        const { id } = req.params;

        const user = await User.findById(id);

        if (!user) {
            return res.status(404).json({
                message: "User not found",
            });
        }

        if (user.role === "Business Owner") {
            const hasApprovedDocs =
                user.documents?.gstCertificate?.status === "approved" &&
                user.documents?.shopLicense?.status === "approved";

            if (!hasApprovedDocs) {
                return res.status(400).json({
                    message: "Cannot approve Business Owner: both GST certificate and shop license must be approved.",
                });
            }

            if (user.warehouseAddress?.status === "rejected") {
                return res.status(400).json({
                    message: "Cannot approve account: Business location has been rejected. Please resolve location first.",
                });
            }

            if (user.warehouseAddress?.status !== "approved") {
                return res.status(400).json({
                    message: "Cannot approve account: Business location must be approved before approving the user.",
                });
            }
        } else if (user.role === "Delivery Agent") {
            const hasApprovedDocs =
                user.documents?.aadhaar?.status === "approved" &&
                user.documents?.drivingLicense?.status === "approved";

            if (!hasApprovedDocs) {
                return res.status(400).json({
                    message: "Cannot approve Delivery Agent: both Aadhaar and driving license must be approved.",
                });
            }
        }

        user.status = "approved";
        if (user.warehouseAddress && user.warehouseAddress.status === "approved") {
            user.warehouseAddress.isVerified = true;
        }

        await user.save();

        if (!user) {
            return res.status(404).json({
                message: "User not found",
            });
        }

        try {
            await transporter.sendMail({
                from: resolveMailFrom(MAIL_FROM),
                to: user.email,
                subject: "LogiTrack Account Approved",
                html: buildAccountApprovedEmail(user),
            });
        } catch (emailError) {
            console.warn("Approval notification email could not be sent:", emailError.message);
        }

        res.status(200).json({
            message: "User approved successfully",
            user: attachKycCheckMetadata(user),
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Failed to approve user",
        });
    }
};

// REJECT a user
const rejectUser = async (req, res) => {
    try {
        const { id } = req.params;
        const { rejectionReason } = req.body || {};

        const user = await User.findById(id);

        if (!user) {
            return res.status(404).json({
                message: "User not found",
            });
        }

        if (!KYC_MANAGED_ROLES.includes(user.role)) {
            return res.status(400).json({
                message: "Only Business Owner and Delivery Agent accounts can be rejected",
            });
        }

        let docs = [];

        if (user.role === "Business Owner") {
            docs = [
                user.documents?.gstCertificate,
                user.documents?.shopLicense,
            ];
        }
        else if (user.role === "Delivery Agent") {
            docs = [
                user.documents?.aadhaar,
                user.documents?.drivingLicense,
            ];
        }

        // Every document must be reviewed first
        const allReviewed = docs.every(
            (doc) => doc?.status === "approved" || doc?.status === "rejected"
        );

        if (!allReviewed) {
            return res.status(400).json({
                message: "Review all documents before rejecting the user",
            });
        }


        if (typeof rejectionReason !== "string" || !rejectionReason.trim()) {
            return res.status(400).json({
                message: "Rejection reason is required",
            });
        }

        const trimmedReason = rejectionReason.trim();
        user.status = "rejected";
        user.applicationRejectionReason = trimmedReason;

        await user.save();



        try {
            await transporter.sendMail({
                from: resolveMailFrom(MAIL_FROM),
                to: user.email,
                subject: "LogiTrack Account Rejected",
                html: buildAccountRejectedEmail(user, trimmedReason),
            });
        } catch (emailError) {
            console.warn("Rejection notification email could not be sent:", emailError.message);
        }

        res.status(200).json({
            message: "User rejected successfully",
            user: attachKycCheckMetadata(user),
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Failed to reject user",
        });
    }
};

// APPROVE / REJECT A SINGLE DOCUMENT
const updateDocumentStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { documentName, status, rejectionReason } = req.body;

        const allowedDocuments = [
            "aadhaar",
            "gstCertificate",
            "shopLicense",
            "drivingLicense",
        ];

        if (!allowedDocuments.includes(documentName)) {
            return res.status(400).json({
                message: "Invalid document name",
            });
        }

        const existingUser = await User.findById(id);

        if (!existingUser) {
            return res.status(404).json({
                message: "User not found",
            });
        }

        if (!existingUser.documents[documentName].path) {
            return res.status(400).json({
                message: `${documentName} was not uploaded`,
            });
        }

        if (!["approved", "rejected"].includes(status)) {
            return res.status(400).json({
                message: "Invalid status",
            });
        }

        if (
            status === "rejected" &&
            (!rejectionReason || !rejectionReason.trim())
        ) {
            return res.status(400).json({
                message: "Rejection reason is required",
            });
        }

        const updateObject = {
            [`documents.${documentName}.status`]: status,
            [`documents.${documentName}.rejectionReason`]:
                status === "rejected"
                    ? rejectionReason || ""
                    : "",
        };

        const user = await User.findByIdAndUpdate(
            id,
            updateObject,
            { returnDocument: "after" }
        ).select("-password");

        if (!user) {
            return res.status(404).json({
                message: "User not found",
            });
        }

        res.status(200).json({
            message: `${documentName} ${status}`,
            user: attachKycCheckMetadata(user),
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to update document",
        });
    }
};

// APPROVE / REJECT BUSINESS LOCATION INDEPENDENTLY
const updateLocationStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, rejectionReason } = req.body;

        if (!["approved", "rejected"].includes(status)) {
            return res.status(400).json({
                message: "Invalid status. Must be approved or rejected.",
            });
        }

        if (status === "rejected" && (!rejectionReason || !rejectionReason.trim())) {
            return res.status(400).json({
                message: "Rejection reason is required when rejecting a location",
            });
        }

        const user = await User.findById(id);
        if (!user) {
            return res.status(404).json({
                message: "User not found",
            });
        }

        if (!user.warehouseAddress || (!user.warehouseAddress.latitude && !user.warehouseAddress.fullAddress)) {
            return res.status(400).json({
                message: "User has no business location record to review",
            });
        }

        user.warehouseAddress.status = status;
        user.warehouseAddress.isVerified = (status === "approved");
        user.warehouseAddress.rejectionReason = status === "rejected" ? rejectionReason.trim() : "";
        user.warehouseAddress.verifiedAt = new Date();

        await user.save();

        res.status(200).json({
            message: `Business location marked as ${status}`,
            user: attachKycCheckMetadata(user),
        });
    } catch (error) {
        console.error("Location status update error:", error);
        res.status(500).json({
            message: "Failed to update location status",
        });
    }
};

// GET current admin profile
const getAdminMe = async (req, res) => {
    try {
        const user = req.user;
        if (!user || user.role !== "Admin") {
            return res.status(403).json({
                success: false,
                message: "Forbidden: Admin access required",
            });
        }

        return res.status(200).json({
            success: true,
            data: {
                id: user._id,
                _id: user._id,
                email: user.email,
                role: user.role,
                fullName: user.fullName || "Administrator",
            },
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message,
        });
    }
};

module.exports = {
    attachKycCheckMetadata,
    getAdminMe,
    getPendingUsers,
    getApprovedUsers,
    getRejectedUsers,
    approveUser,
    rejectUser,
    updateDocumentStatus,
    updateLocationStatus,
    getDashboardStats,
};
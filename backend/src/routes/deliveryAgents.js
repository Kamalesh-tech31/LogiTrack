const express = require("express");
const authenticateToken = require("../middleware/authenticateToken");
const { getAllDeliveryAgents } = require("../controllers/deliveryAgentController");

const router = express.Router();
router.use(authenticateToken);

router.get("/", getAllDeliveryAgents);

module.exports = router;

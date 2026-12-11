const express = require("express")
const router = express.Router()
const {
  getAllProducts,
  getProductCategories,
  getProductById,
} = require("../controllers/customerProductController")

router.get("/", getAllProducts)
router.get("/categories", getProductCategories)
router.get("/:id", getProductById)

module.exports = router

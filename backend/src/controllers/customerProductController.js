const Product = require("../models/product");

exports.getAllProducts = async (req, res) => {
  try {
    // Only return products that are active and have stock > 0 for customers
    const products = await Product.find({
      isActive: true,
      stock: { $gt: 0 },
    }).sort({ createdAt: -1 });
    res.status(200).json(products);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to fetch products", error: error.message });
  }
};

exports.getProductById = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }
    res.status(200).json(product);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to fetch product", error: error.message });
  }
};

/**
 * Low stock threshold rule: stock is low when stock <= minStock.
 * @param {number} stock
 * @param {number} minStock
 * @returns {boolean}
 */
function isLowStock(stock, minStock) {
  return (
    typeof stock === "number" &&
    Number.isFinite(stock) &&
    typeof minStock === "number" &&
    Number.isFinite(minStock) &&
    stock <= minStock
  );
}

module.exports = {
  isLowStock,
};

/**
 * Low stock threshold rule: stock is low when stock <= minStock.
 */
export function isLowStock(stock: number, minStock: number): boolean {
  return (
    typeof stock === "number" &&
    Number.isFinite(stock) &&
    typeof minStock === "number" &&
    Number.isFinite(minStock) &&
    stock <= minStock
  );
}

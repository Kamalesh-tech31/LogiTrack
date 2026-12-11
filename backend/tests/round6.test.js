const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const Product = require("../src/models/product");
const customerProductController = require("../src/controllers/customerProductController");
const { createBusinessOwner, createProduct } = require("./helpers/testData");

describe("Round 6 Phase 2: Customer Marketplace Backend, Indexes & API", () => {
  describe("Product schema indexes", () => {
    it("defines sku index plus strictly the 4 customer marketplace compound indexes", () => {
      const indexSpecs = Product.schema.indexes().map(([spec]) => spec);

      expect(indexSpecs).toHaveLength(5);
      expect(indexSpecs).toEqual(
        expect.arrayContaining([
          { sku: 1 },
          { isActive: 1, deletedAt: 1, createdAt: -1, stock: 1 },
          { isActive: 1, deletedAt: 1, category: 1, createdAt: -1, stock: 1 },
          { isActive: 1, deletedAt: 1, price: 1, stock: 1 },
          { isActive: 1, deletedAt: 1, name: 1 },
        ])
      );

      // Explicitly ensure disallowed indexes 4 (text) and 6 (ownerId compound) were not added
      const hasTextIndex = indexSpecs.some((spec) =>
        Object.values(spec).includes("text")
      );
      const hasOwnerCompound = indexSpecs.some((spec) =>
        Object.prototype.hasOwnProperty.call(spec, "ownerId")
      );
      expect(hasTextIndex).toBe(false);
      expect(hasOwnerCompound).toBe(false);
    });
  });

  describe("GET /api/customer/products", () => {
    it("allows unauthenticated access, returns paginated shape without data key, includes active out-of-stock items, and excludes inactive/deleted items", async () => {
      const owner = await createBusinessOwner({
        businessName: "Owner Fallback Co",
        warehouseAddress: { businessName: "  Prime Hub Store  " },
      });

      const inStock = await createProduct(owner.user._id, {
        name: "In Stock Box",
        price: 120,
        stock: 5,
        category: "Packaging",
        tags: ["heavy", "box"],
        images: ["https://example.com/box.png"],
        isActive: true,
        deletedAt: null,
      });

      const soldOut = await createProduct(owner.user._id, {
        name: "Sold Out Crate",
        price: 200,
        stock: 0,
        category: "Packaging",
        isActive: true,
        deletedAt: null,
      });

      // Simulate legacy document where deletedAt field does not exist at all
      const legacyInsert = await Product.collection.insertOne({
        ownerId: owner.user._id,
        name: "Legacy Unset DeletedAt",
        description: "Legacy desc",
        price: 75,
        images: [],
        category: "general",
        sku: "LEG-001",
        tags: [],
        stock: 3,
        minStock: 1,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await createProduct(owner.user._id, {
        name: "Inactive Hidden Item",
        price: 50,
        stock: 10,
        isActive: false,
      });

      await createProduct(owner.user._id, {
        name: "Soft Deleted Item",
        price: 60,
        stock: 10,
        isActive: true,
        deletedAt: new Date(),
      });

      const res = await request(app).get("/api/customer/products");

      expect(res.status).toBe(200);
      expect(res.body).not.toHaveProperty("data");
      expect(res.body).toEqual(
        expect.objectContaining({
          total: 3,
          page: 1,
          pages: 1,
          limit: 12,
        })
      );
      expect(Array.isArray(res.body.items)).toBe(true);
      expect(res.body.items).toHaveLength(3);

      const returnedIds = res.body.items.map((item) => item._id);
      expect(returnedIds).toContain(inStock._id.toString());
      expect(returnedIds).toContain(soldOut._id.toString());
      expect(returnedIds).toContain(legacyInsert.insertedId.toString());

      const inStockRes = await request(app).get("/api/customer/products?inStock=true");
      expect(inStockRes.status).toBe(200);
      expect(inStockRes.body.total).toBe(2);
      expect(inStockRes.body.items.map((i) => i._id)).not.toContain(
        soldOut._id.toString()
      );
    });

    it("derives sellerName cleanly and strips ownerId and all owner PII", async () => {
      const ownerWarehouse = await createBusinessOwner({
        fullName: "Full Warehouse Owner",
        businessName: "Biz Warehouse",
        email: "secret-warehouse@gmail.com",
        phone: "9999900001",
        gstNumber: "27AAACT2727Q1ZW",
        warehouseAddress: { businessName: "  Metro Warehouse  " },
      });
      const ownerBiz = await createBusinessOwner({
        fullName: "Full Biz Owner",
        businessName: "  Sunrise Traders  ",
        email: "secret-biz@gmail.com",
        phone: "9999900002",
        gstNumber: "27AAACR5055K1Z7",
        warehouseAddress: null,
      });
      const ownerFullName = await createBusinessOwner({
        fullName: "  Anita Sharma  ",
        businessName: "   ",
        email: "secret-anita@gmail.com",
        phone: "9999900003",
        warehouseAddress: null,
      });

      const p1 = await createProduct(ownerWarehouse.user._id, { name: "P1 Warehouse" });
      const p2 = await createProduct(ownerBiz.user._id, { name: "P2 Biz" });
      const p3 = await createProduct(ownerFullName.user._id, { name: "P3 FullName" });
      const p4 = await createProduct(new mongoose.Types.ObjectId(), {
        name: "P4 Orphan",
      });

      const res = await request(app).get("/api/customer/products");
      expect(res.status).toBe(200);

      const byId = new Map(res.body.items.map((item) => [item._id, item]));
      expect(byId.get(p1._id.toString()).sellerName).toBe("Metro Warehouse");
      expect(byId.get(p2._id.toString()).sellerName).toBe("Sunrise Traders");
      expect(byId.get(p3._id.toString()).sellerName).toBe("Anita Sharma");
      expect(byId.get(p4._id.toString()).sellerName).toBeNull();

      for (const item of res.body.items) {
        expect(item).not.toHaveProperty("ownerId");
        expect(item).not.toHaveProperty("email");
        expect(item).not.toHaveProperty("password");
        expect(item).not.toHaveProperty("gstNumber");
        expect(item).not.toHaveProperty("phone");
        expect(item).not.toHaveProperty("warehouseAddress");
        expect(item).toEqual(
          expect.objectContaining({
            _id: expect.any(String),
            name: expect.any(String),
            description: expect.any(String),
            price: expect.any(Number),
            images: expect.any(Array),
            category: expect.any(String),
            sku: expect.any(String),
            tags: expect.any(Array),
            stock: expect.any(Number),
            minStock: expect.any(Number),
            isActive: true,
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
          })
        );
      }
    });

    it("searches across name, description, and category, escapes regex chars, and caps q at 100 chars", async () => {
      const owner = await createBusinessOwner();
      const longPrefix = "X".repeat(100);

      const matchName = await createProduct(owner.user._id, {
        name: "Widget (v2) [Pro] $10 + 50% ^test.*?\\",
        description: "Standard item",
        category: "Hardware",
      });
      const matchDesc = await createProduct(owner.user._id, {
        name: "Plain Bolt",
        description: "Includes copper-coil winding",
        category: "Hardware",
      });
      const matchCat = await createProduct(owner.user._id, {
        name: "Thermal Roll",
        description: "57mm paper",
        category: "Stationery",
      });
      const matchLong = await createProduct(owner.user._id, {
        name: `${longPrefix}SuffixA`,
        description: "Long prefix item",
        category: "Misc",
      });
      await createProduct(owner.user._id, {
        name: `${"X".repeat(99)}YSuffix`,
        description: "Should not match 100 X prefix",
        category: "Misc",
      });

      const rxRes = await request(app).get("/api/customer/products").query({
        q: "Widget (v2) [Pro] $10 + 50% ^test.*?\\",
      });
      expect(rxRes.status).toBe(200);
      expect(rxRes.body.total).toBe(1);
      expect(rxRes.body.items[0]._id).toBe(matchName._id.toString());

      const descRes = await request(app)
        .get("/api/customer/products")
        .query({ q: "COPPER-COIL" });
      expect(descRes.status).toBe(200);
      expect(descRes.body.items.map((i) => i._id)).toEqual([matchDesc._id.toString()]);

      const catRes = await request(app)
        .get("/api/customer/products")
        .query({ q: "stationery" });
      expect(catRes.status).toBe(200);
      expect(catRes.body.items.map((i) => i._id)).toEqual([matchCat._id.toString()]);

      const longRes = await request(app)
        .get("/api/customer/products")
        .query({ q: `${longPrefix}${"Z".repeat(50)}` });
      expect(longRes.status).toBe(200);
      expect(longRes.body.total).toBe(1);
      expect(longRes.body.items[0]._id).toBe(matchLong._id.toString());
    });

    it("filters by category case-insensitively with exact anchored match and treats 'all' as unfiltered", async () => {
      const owner = await createBusinessOwner();
      const elec = await createProduct(owner.user._id, {
        name: "Router",
        category: "Electronics",
      });
      await createProduct(owner.user._id, {
        name: "Router Cable",
        category: "Electronics Accessories",
      });
      await createProduct(owner.user._id, {
        name: "Notebook",
        category: "Stationery",
      });

      const filtered = await request(app)
        .get("/api/customer/products")
        .query({ category: "  ELECTRONICS  " });
      expect(filtered.status).toBe(200);
      expect(filtered.body.total).toBe(1);
      expect(filtered.body.items[0]._id).toBe(elec._id.toString());

      const allRes = await request(app)
        .get("/api/customer/products")
        .query({ category: "ALL" });
      expect(allRes.status).toBe(200);
      expect(allRes.body.total).toBe(3);
    });

    it("filters price ranges accurately, returns empty page when minPrice > maxPrice, rejects invalid/injection price params with 400, and ignores unknown query params", async () => {
      const owner1 = await createBusinessOwner();
      const owner2 = await createBusinessOwner();

      await createProduct(owner1.user._id, { name: "Budget", price: 50, isActive: true });
      const mid = await createProduct(owner2.user._id, {
        name: "Mid",
        price: 150,
        isActive: true,
      });
      await createProduct(owner1.user._id, {
        name: "Premium",
        price: 300,
        isActive: true,
      });
      await createProduct(owner1.user._id, {
        name: "Hidden Inactive",
        price: 150,
        isActive: false,
      });

      const rangeRes = await request(app)
        .get("/api/customer/products")
        .query({ minPrice: "100", maxPrice: "200" });
      expect(rangeRes.status).toBe(200);
      expect(rangeRes.body.total).toBe(1);
      expect(rangeRes.body.items[0]._id).toBe(mid._id.toString());

      const invertedRes = await request(app)
        .get("/api/customer/products")
        .query({ minPrice: "300", maxPrice: "100", limit: "15" });
      expect(invertedRes.status).toBe(200);
      expect(invertedRes.body).toEqual({
        items: [],
        total: 0,
        page: 1,
        pages: 0,
        limit: 15,
      });

      const badInputs = [
        { minPrice: "-5" },
        { minPrice: "-0" },
        { maxPrice: "-0" },
        { minPrice: "-0.00" },
        { maxPrice: "-0.01" },
        { minPrice: "abc" },
        { maxPrice: "1e500" },
        { minPrice: { $gt: "0" } },
        { maxPrice: ["10", "20"] },
      ];

      for (const query of badInputs) {
        const errRes = await request(app).get("/api/customer/products").query(query);
        expect(errRes.status).toBe(400);
        expect(errRes.body.success).toBe(false);
        expect(errRes.body.message).toMatch(/must be a non-negative number$/);
      }

      // Direct non-string object/array injection on req.query also returns 400
      for (const directQuery of [
        { minPrice: { $gt: 0 } },
        { maxPrice: { $lt: 100 } },
      ]) {
        const mockRes = {
          statusCode: 200,
          body: null,
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(payload) {
            this.body = payload;
            return this;
          },
        };
        await customerProductController.getAllProducts(
          { query: directQuery },
          mockRes
        );
        expect(mockRes.statusCode).toBe(400);
        expect(mockRes.body.success).toBe(false);
        expect(mockRes.body.message).toMatch(/must be a non-negative number$/);
      }

      // Unknown query params and non-string operator injections on other params are safely ignored
      const injectionRes = await request(app)
        .get("/api/customer/products")
        .query({
          isActive: "false",
          ownerId: owner1.user._id.toString(),
          q: { $ne: "" },
          category: ["Electronics", "Books"],
          inStock: { $ne: true },
          sort: { $gt: "1" },
        });
      expect(injectionRes.status).toBe(200);
      expect(injectionRes.body.total).toBe(3);
    });

    it("supports all 4 sort options and enforces pagination bounds", async () => {
      const owner = await createBusinessOwner();
      const baseTime = Date.now();

      await Product.create([
        {
          ownerId: owner.user._id,
          name: "Beta",
          price: 200,
          stock: 5,
          isActive: true,
          createdAt: new Date(baseTime - 3000),
          updatedAt: new Date(baseTime - 3000),
        },
        {
          ownerId: owner.user._id,
          name: "Alpha",
          price: 300,
          stock: 5,
          isActive: true,
          createdAt: new Date(baseTime - 2000),
          updatedAt: new Date(baseTime - 2000),
        },
        {
          ownerId: owner.user._id,
          name: "Gamma",
          price: 100,
          stock: 5,
          isActive: true,
          createdAt: new Date(baseTime - 1000),
          updatedAt: new Date(baseTime - 1000),
        },
      ]);

      const newestRes = await request(app)
        .get("/api/customer/products")
        .query({ sort: "newest" });
      expect(newestRes.status).toBe(200);
      expect(newestRes.body.items.map((i) => i.name)).toEqual([
        "Gamma",
        "Alpha",
        "Beta",
      ]);

      const priceAscRes = await request(app)
        .get("/api/customer/products")
        .query({ sort: "price_asc" });
      expect(priceAscRes.status).toBe(200);
      expect(priceAscRes.body.items.map((i) => i.name)).toEqual([
        "Gamma",
        "Beta",
        "Alpha",
      ]);

      const priceDescRes = await request(app)
        .get("/api/customer/products")
        .query({ sort: "price_desc" });
      expect(priceDescRes.status).toBe(200);
      expect(priceDescRes.body.items.map((i) => i.name)).toEqual([
        "Alpha",
        "Beta",
        "Gamma",
      ]);

      const nameRes = await request(app)
        .get("/api/customer/products")
        .query({ sort: "name" });
      expect(nameRes.status).toBe(200);
      expect(nameRes.body.items.map((i) => i.name)).toEqual([
        "Alpha",
        "Beta",
        "Gamma",
      ]);

      const page2Res = await request(app)
        .get("/api/customer/products")
        .query({ sort: "name", page: "2", limit: "2" });
      expect(page2Res.status).toBe(200);
      expect(page2Res.body.page).toBe(2);
      expect(page2Res.body.limit).toBe(2);
      expect(page2Res.body.pages).toBe(2);
      expect(page2Res.body.total).toBe(3);
      expect(page2Res.body.items.map((i) => i.name)).toEqual(["Gamma"]);

      const upperBoundRes = await request(app)
        .get("/api/customer/products")
        .query({ limit: "100" });
      expect(upperBoundRes.status).toBe(200);
      expect(upperBoundRes.body.limit).toBe(48);

      const lowerBoundRes = await request(app)
        .get("/api/customer/products")
        .query({ limit: "0", page: "-2" });
      expect(lowerBoundRes.status).toBe(200);
      expect(lowerBoundRes.body.limit).toBe(1);
      expect(lowerBoundRes.body.page).toBe(1);
      expect(lowerBoundRes.body.items).toHaveLength(1);
      expect(lowerBoundRes.body.pages).toBe(3);

      // Partial junk tokens like "10abc" fall back to defaults instead of parsing 10
      const partialJunkRes = await request(app)
        .get("/api/customer/products")
        .query({ page: "10abc", limit: "2xyz" });
      expect(partialJunkRes.status).toBe(200);
      expect(partialJunkRes.body.page).toBe(1);
      expect(partialJunkRes.body.limit).toBe(12);
      expect(partialJunkRes.body.items).toHaveLength(3);

      // Extreme page number is clamped safely without MongoDB .skip() int64 overflow
      const extremePageRes = await request(app)
        .get("/api/customer/products")
        .query({ page: "999999999999999999", limit: "48" });
      expect(extremePageRes.status).toBe(200);
      expect(extremePageRes.body.page).toBe(100000);
      expect(extremePageRes.body.items).toEqual([]);
    });

    it("reconciles untrimmed, blank, null, and missing categories with /categories general fallback", async () => {
      const owner = await createBusinessOwner();

      const blankCat = await createProduct(owner.user._id, {
        name: "Blank Cat",
        category: "   ",
      });
      const nullCat = await createProduct(owner.user._id, {
        name: "Null Cat",
        category: null,
      });
      const spacedGeneral = await createProduct(owner.user._id, {
        name: "Spaced General",
        category: "  General  ",
      });
      const missingCatInsert = await Product.collection.insertOne({
        ownerId: owner.user._id,
        name: "Missing Cat",
        description: "No category field",
        price: 50,
        images: [],
        sku: "MISS-CAT-1",
        tags: [],
        stock: 3,
        minStock: 1,
        isActive: true,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const spacedElec = await createProduct(owner.user._id, {
        name: "Spaced Electronics",
        category: "  Electronics  ",
      });
      await createProduct(owner.user._id, {
        name: "Other Audio",
        category: "Audio",
      });

      const generalRes = await request(app)
        .get("/api/customer/products")
        .query({ category: "general" });
      expect(generalRes.status).toBe(200);
      expect(generalRes.body.total).toBe(4);
      expect(generalRes.body.items.map((i) => i._id)).toEqual(
        expect.arrayContaining([
          blankCat._id.toString(),
          nullCat._id.toString(),
          spacedGeneral._id.toString(),
          missingCatInsert.insertedId.toString(),
        ])
      );

      const elecRes = await request(app)
        .get("/api/customer/products")
        .query({ category: "electronics" });
      expect(elecRes.status).toBe(200);
      expect(elecRes.body.total).toBe(1);
      expect(elecRes.body.items[0]._id).toBe(spacedElec._id.toString());
    });
  });

  describe("GET /api/customer/products/categories", () => {
    it("returns merged case-insensitive category counts excluding inactive/deleted and supports inStock=true", async () => {
      const owner = await createBusinessOwner();

      await createProduct(owner.user._id, {
        name: "E1",
        category: "electronics",
        stock: 5,
        isActive: true,
      });
      await createProduct(owner.user._id, {
        name: "E2",
        category: "  Electronics  ",
        stock: 0,
        isActive: true,
      });
      await createProduct(owner.user._id, {
        name: "G1",
        category: "   ",
        stock: 4,
        isActive: true,
      });
      await createProduct(owner.user._id, {
        name: "G2",
        category: null,
        stock: 2,
        isActive: true,
      });
      await createProduct(owner.user._id, {
        name: "G3",
        category: "General",
        stock: 0,
        isActive: true,
      });
      await createProduct(owner.user._id, {
        name: "B1",
        category: "Books",
        stock: 3,
        isActive: true,
      });
      await createProduct(owner.user._id, {
        name: "Hidden",
        category: "Secret",
        stock: 10,
        isActive: false,
      });
      await createProduct(owner.user._id, {
        name: "Deleted",
        category: "Archived",
        stock: 10,
        isActive: true,
        deletedAt: new Date(),
      });

      const res = await request(app).get("/api/customer/products/categories");
      expect(res.status).toBe(200);
      expect(res.body.totalProducts).toBe(6);
      expect(res.body.categories).toEqual([
        { category: "Books", count: 1 },
        { category: "Electronics", count: 2 },
        { category: "General", count: 3 },
      ]);

      const inStockRes = await request(app)
        .get("/api/customer/products/categories")
        .query({ inStock: "true" });
      expect(inStockRes.status).toBe(200);
      expect(inStockRes.body.totalProducts).toBe(4);
      expect(inStockRes.body.categories).toEqual([
        { category: "Books", count: 1 },
        { category: "electronics", count: 1 },
        { category: "general", count: 2 },
      ]);
    });
  });

  describe("GET /api/customer/products/:id", () => {
    it("returns full public detail without data wrapper, derives sellerName, strips ownerId/PII, and keeps 404 parity", async () => {
      const owner = await createBusinessOwner({
        fullName: "Secret Owner Name",
        businessName: "Public Biz Name",
        email: "owner-detail-secret@gmail.com",
        phone: "9888877777",
        gstNumber: "27AAACT2727Q1ZW",
        businessAddress: "99 Secret St, Mumbai",
        warehouseAddress: {
          businessName: "  Prime Detail Store  ",
          fullAddress: "Secret Warehouse Address",
        },
      });

      const activeProduct = await createProduct(owner.user._id, {
        name: "Detailed Router",
        description: "Dual-band gigabit router",
        price: 1499,
        images: ["https://example.com/router.png"],
        category: "Networking",
        sku: "NET-001",
        tags: ["wifi", "router"],
        stock: 8,
        minStock: 2,
        isActive: true,
        deletedAt: null,
      });

      const soldOut = await createProduct(owner.user._id, {
        name: "Sold Out Detail",
        category: "Audio",
        isActive: true,
        stock: 0,
      });

      const inactive = await createProduct(owner.user._id, {
        name: "Inactive Detail",
        isActive: false,
      });

      const deleted = await createProduct(owner.user._id, {
        name: "Deleted Detail",
        isActive: true,
        deletedAt: new Date(),
      });

      // Unauthenticated access (no Authorization header)
      const okRes = await request(app).get(
        `/api/customer/products/${activeProduct._id}`
      );
      expect(okRes.status).toBe(200);
      expect(okRes.body).not.toHaveProperty("data");
      expect(okRes.body).toEqual(
        expect.objectContaining({
          _id: activeProduct._id.toString(),
          name: "Detailed Router",
          description: "Dual-band gigabit router",
          price: 1499,
          images: ["https://example.com/router.png"],
          category: "Networking",
          sku: "NET-001",
          tags: ["wifi", "router"],
          stock: 8,
          minStock: 2,
          isActive: true,
          sellerName: "Prime Detail Store",
          related: [],
        })
      );
      expect(okRes.body).not.toHaveProperty("ownerId");
      expect(okRes.body).not.toHaveProperty("email");
      expect(okRes.body).not.toHaveProperty("password");
      expect(okRes.body).not.toHaveProperty("gstNumber");
      expect(okRes.body).not.toHaveProperty("phone");
      expect(okRes.body).not.toHaveProperty("documents");
      expect(okRes.body).not.toHaveProperty("address");
      expect(okRes.body).not.toHaveProperty("businessAddress");
      expect(okRes.body).not.toHaveProperty("warehouseAddress");

      // Active sold-out product returns 200
      const soldOutRes = await request(app).get(
        `/api/customer/products/${soldOut._id}`
      );
      expect(soldOutRes.status).toBe(200);
      expect(soldOutRes.body.name).toBe("Sold Out Detail");
      expect(soldOutRes.body.stock).toBe(0);
      expect(soldOutRes.body.sellerName).toBe("Prime Detail Store");
      expect(soldOutRes.body).not.toHaveProperty("ownerId");

      // Identical 404 parity across invalid ObjectId, nonexistent ObjectId, inactive, and deleted
      const nonexistentId = new mongoose.Types.ObjectId();
      const notFoundUrls = [
        "/api/customer/products/invalid-id",
        `/api/customer/products/${nonexistentId}`,
        `/api/customer/products/${inactive._id}`,
        `/api/customer/products/${deleted._id}`,
      ];

      for (const url of notFoundUrls) {
        const res = await request(app).get(url);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: "Product not found" });
      }
    });

    it("returns up to 6 newest same-category related products excluding self, inactive, and deleted, with sellerName and no ownerId", async () => {
      const owner1 = await createBusinessOwner({
        businessName: "Main Seller Co",
        warehouseAddress: null,
      });
      const owner2 = await createBusinessOwner({
        fullName: "Peer Owner",
        businessName: "  Peer Store  ",
        email: "peer-secret@gmail.com",
        phone: "9777766666",
        warehouseAddress: null,
      });

      const baseTime = Date.now();
      const main = await createProduct(owner1.user._id, {
        name: "Main Laptop",
        category: "  Electronics  ",
        price: 50000,
        stock: 3,
        createdAt: new Date(baseTime - 20000),
        updatedAt: new Date(baseTime - 20000),
      });

      // Create 8 active matching-category items (with varied case/whitespace)
      const createdRelated = [];
      for (let i = 1; i <= 8; i += 1) {
        const doc = await createProduct(owner2.user._id, {
          name: `Rel Elec ${i}`,
          category: i % 2 === 0 ? "electronics" : "  ELECTRONICS ",
          price: 1000 + i,
          stock: i === 8 ? 0 : i,
          createdAt: new Date(baseTime - (10 - i) * 1000),
          updatedAt: new Date(baseTime - (10 - i) * 1000),
        });
        createdRelated.push(doc);
      }

      // Should NOT appear in related: inactive, soft-deleted, other category
      await createProduct(owner2.user._id, {
        name: "Inactive Elec",
        category: "Electronics",
        isActive: false,
        createdAt: new Date(baseTime + 1000),
      });
      await createProduct(owner2.user._id, {
        name: "Deleted Elec",
        category: "Electronics",
        isActive: true,
        deletedAt: new Date(),
        createdAt: new Date(baseTime + 2000),
      });
      await createProduct(owner2.user._id, {
        name: "Other Category Book",
        category: "Books",
        isActive: true,
        createdAt: new Date(baseTime + 3000),
      });

      const res = await request(app).get(`/api/customer/products/${main._id}`);
      expect(res.status).toBe(200);
      expect(res.body.sellerName).toBe("Main Seller Co");
      expect(Array.isArray(res.body.related)).toBe(true);
      expect(res.body.related).toHaveLength(6);

      // Sorted newest first: Rel Elec 8 down to Rel Elec 3
      expect(res.body.related.map((r) => r.name)).toEqual([
        "Rel Elec 8",
        "Rel Elec 7",
        "Rel Elec 6",
        "Rel Elec 5",
        "Rel Elec 4",
        "Rel Elec 3",
      ]);

      for (const rel of res.body.related) {
        expect(rel._id).not.toBe(main._id.toString());
        expect(rel.sellerName).toBe("Peer Store");
        expect(rel).not.toHaveProperty("ownerId");
        expect(rel).not.toHaveProperty("email");
        expect(rel).not.toHaveProperty("phone");
        expect(rel).not.toHaveProperty("password");
      }
    });

    it("matches blank, null, and general related products when detail product has blank or null category", async () => {
      const owner = await createBusinessOwner({
        businessName: "General Seller",
        warehouseAddress: null,
      });

      const blankMain = await createProduct(owner.user._id, {
        name: "Blank Category Main",
        category: "",
      });
      const nullPeer = await createProduct(owner.user._id, {
        name: "Null Peer",
        category: null,
      });
      const generalPeer = await createProduct(owner.user._id, {
        name: "General Peer",
        category: "  General  ",
      });
      await createProduct(owner.user._id, {
        name: "Unrelated Hardware",
        category: "Hardware",
      });

      const res = await request(app).get(`/api/customer/products/${blankMain._id}`);
      expect(res.status).toBe(200);
      expect(res.body.related.map((r) => r._id)).toEqual(
        expect.arrayContaining([nullPeer._id.toString(), generalPeer._id.toString()])
      );
      expect(res.body.related).toHaveLength(2);
    });
  });
});

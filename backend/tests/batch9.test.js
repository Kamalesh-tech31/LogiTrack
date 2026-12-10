const request = require("supertest");
const app = require("../src/app");
const {
  createBusinessOwner,
  createDeliveryAgent,
  createCustomer,
} = require("./helpers/testData");

describe("Batch 9.1: Delivery Agents Option 1", () => {
  it("GET /api/delivery-agents returns only approved and active Delivery Agent users with expected shape", async () => {
    const owner = await createBusinessOwner();
    const customer = await createCustomer();

    const approvedActive = await createDeliveryAgent({
      fullName: "Approved Active Driver",
      email: "active.driver@gmail.com",
      status: "approved",
      isActive: true,
    });
    await createDeliveryAgent({
      fullName: "Pending Driver",
      email: "pending.driver@gmail.com",
      status: "pending",
      isActive: true,
    });
    await createDeliveryAgent({
      fullName: "Rejected Driver",
      email: "rejected.driver@gmail.com",
      status: "rejected",
      isActive: true,
    });
    await createDeliveryAgent({
      fullName: "Inactive Driver",
      email: "inactive.driver@gmail.com",
      status: "approved",
      isActive: false,
    });

    const forbiddenRes = await request(app)
      .get("/api/delivery-agents")
      .set("Authorization", `Bearer ${customer.token}`);
    expect(forbiddenRes.status).toBe(403);

    const res = await request(app)
      .get("/api/delivery-agents")
      .set("Authorization", `Bearer ${owner.token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.count).toBe(1);
    expect(res.body.data).toEqual([
      {
        _id: approvedActive.user._id.toString(),
        name: "Approved Active Driver",
        contact: "active.driver@gmail.com",
        isAvailable: true,
        vehicle: "",
      },
    ]);
  });

  it("POST /api/delivery-agents returns 404 after route removal", async () => {
    const owner = await createBusinessOwner();

    const res = await request(app)
      .post("/api/delivery-agents")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({
        name: "Manual Driver",
        contact: "manual@gmail.com",
        vehicle: "Van",
      });

    expect(res.status).toBe(404);
  });
});

const os = require("os");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

jest.mock("nodemailer", () => {
  const sendMail = jest.fn().mockResolvedValue({ messageId: "test-id" });
  return {
    createTransport: jest.fn(() => ({
      sendMail,
    })),
  };
});

let mongod;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();

  if (
    (!uri.startsWith("mongodb://127.0.0.1") &&
      !uri.startsWith("mongodb://localhost")) ||
    uri.startsWith("mongodb+srv://")
  ) {
    throw new Error(`Unsafe MongoMemoryServer URI detected: ${uri}`);
  }

  await mongoose.connect(uri, {
    runtimeAdapters: { os },
  });
}, 60000);

beforeEach(async () => {
  const { collections } = mongoose.connection;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
  }
});

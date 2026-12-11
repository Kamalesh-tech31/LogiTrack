const mongoose = require("mongoose");
const dotenv = require("dotenv");

dotenv.config();

const connectDB = async () => {
  try {
    const configuredUri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (process.env.NODE_ENV === "production" && !configuredUri) {
      throw new Error(
        "MongoDB connection string is missing in production environment variables",
      );
    }

    const mongoURI = configuredUri || "mongodb://localhost:27017/devfusion";

    if (!mongoURI) {
      throw new Error(
        "MongoDB connection string is missing in environment variables",
      );
    }
    console.log("Connecting to MongoDB...");

    await mongoose.connect(mongoURI, {
      autoIndex: true,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    console.log("MongoDB connected successfully");

    return mongoose.connection;
  } catch (error) {
    console.error(
      "MongoDB connection failed:",
      error?.message || "Unknown error",
    );
    process.exit(1);
  }
};

module.exports = connectDB;

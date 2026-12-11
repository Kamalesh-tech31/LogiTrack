require("dotenv").config();

const mongoose = require("mongoose");
const { validateEnv } = require("./config/env");
const connectDB = require("./config/db");
const app = require("./app");

const PORT = Number(process.env.PORT || 5000);
const SHUTDOWN_TIMEOUT_MS = 10000;

function createShutdownHandler({
  getServer = () => null,
  disconnectDB = () => mongoose.disconnect(),
  exit = (code) => process.exit(code),
  timeoutMs = SHUTDOWN_TIMEOUT_MS,
} = {}) {
  let shuttingDown = false;

  return async function shutdown(signal) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[Shutdown] Received ${signal}, closing HTTP server...`);

    const forceTimer = setTimeout(() => {
      console.error("[Shutdown] Forced exit after timeout");
      exit(1);
    }, timeoutMs);
    if (forceTimer && typeof forceTimer.unref === "function") {
      forceTimer.unref();
    }

    const finalize = async (closeErr) => {
      let exitCode = closeErr ? 1 : 0;
      try {
        await disconnectDB();
      } catch (dbErr) {
        console.error(
          "[Shutdown] Error disconnecting database:",
          dbErr?.message || "Unknown error",
        );
        exitCode = 1;
      } finally {
        clearTimeout(forceTimer);
      }
      exit(exitCode);
    };

    const server = typeof getServer === "function" ? getServer() : null;
    if (!server || typeof server.close !== "function") {
      await finalize(null);
      return;
    }

    await new Promise((resolve) => {
      server.close(async (closeErr) => {
        if (closeErr) {
          console.error(
            "[Shutdown] Error closing HTTP server:",
            closeErr?.message || "Unknown error",
          );
        }
        await finalize(closeErr);
        resolve();
      });
    });
  };
}

let activeServer = null;
let processHandlersRegistered = false;

function registerProcessHandlers() {
  if (processHandlersRegistered) return;
  processHandlersRegistered = true;

  const handleShutdown = createShutdownHandler({
    getServer: () => activeServer,
  });

  process.on("SIGTERM", () => {
    void handleShutdown("SIGTERM");
  });

  process.on("SIGINT", () => {
    void handleShutdown("SIGINT");
  });

  process.on("unhandledRejection", (reason) => {
    const message =
      reason instanceof Error ? reason.message : String(reason || "Unknown error");
    console.error("[Process] Unhandled promise rejection:", message);
  });

  process.on("uncaughtException", (err) => {
    console.error(
      "[Process] Uncaught exception:",
      err?.message || "Unknown error",
    );
    if (activeServer && typeof activeServer.close === "function") {
      const timeout = setTimeout(() => process.exit(1), 5000);
      if (typeof timeout.unref === "function") timeout.unref();
      activeServer.close(() => {
        mongoose
          .disconnect()
          .catch(() => {})
          .finally(() => {
            clearTimeout(timeout);
            process.exit(1);
          });
      });
    } else {
      process.exit(1);
    }
  });
}

/* =========================
   Start Server
========================= */
const startServer = async () => {
  try {
    validateEnv(process.env);
    await connectDB();

    const server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
      console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
    });
    activeServer = server;

    server.on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        console.error(
          `[CRITICAL] Port ${PORT} is already in use by another process. Please free port ${PORT} or update PORT in backend/.env`,
        );
      } else {
        console.error("[CRITICAL] Server error:", err?.message || "Unknown error");
      }
      process.exit(1);
    });

    return server;
  } catch (error) {
    console.error("Failed to start server:", error?.message || "Unknown error");
    process.exit(1);
  }
};

if (process.env.NODE_ENV !== "test" && !process.env.JEST_WORKER_ID) {
  registerProcessHandlers();
  startServer();
}

app.startServer = startServer;
app.createShutdownHandler = createShutdownHandler;
module.exports = app;

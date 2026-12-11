const KNOWN_JWT_PLACEHOLDERS = new Set([
  "your_jwt_secret",
  "your_jwt_secret_here",
  "your-secret-key",
  "changeme",
  "secret",
  "jwt_secret",
  "default",
  "placeholder",
  "test-secret",
  "dev-secret",
  "logitrack-jest-test-secret-only",
]);

function isKnownPlaceholderSecret(secret) {
  const lower = String(secret || "").trim().toLowerCase();
  if (!lower) return true;
  if (KNOWN_JWT_PLACEHOLDERS.has(lower)) return true;
  if (lower.includes("your_jwt_secret") || lower.includes("changeme")) {
    return true;
  }
  return false;
}

function hasNonEmpty(env, key) {
  return typeof env[key] === "string" && env[key].trim().length > 0;
}

/**
 * Validates environment variables at server startup without ever printing variable values.
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 */
function validateEnv(env = process.env) {
  const nodeEnv = typeof env.NODE_ENV === "string" ? env.NODE_ENV.trim() : "";
  const isProduction = nodeEnv === "production";

  const requiredNames = [
    "FRONTEND_URL",
    "BREVO_USER",
    "BREVO_PASS",
    "MAIL_FROM",
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
  ];
  const optionalNames = ["GEOAPIFY_API_KEY", "TRUST_PROXY"];

  const problems = [];

  if (!hasNonEmpty(env, "MONGO_URI") && !hasNonEmpty(env, "MONGODB_URI")) {
    problems.push("MONGO_URI (or MONGODB_URI)");
  }

  const rawJwt = typeof env.JWT_SECRET === "string" ? env.JWT_SECRET.trim() : "";
  if (!rawJwt) {
    problems.push("JWT_SECRET");
  } else if (isProduction && (rawJwt.length < 32 || isKnownPlaceholderSecret(rawJwt))) {
    problems.push("JWT_SECRET (must be at least 32 characters and not a placeholder)");
  }

  for (const key of requiredNames) {
    if (!hasNonEmpty(env, key)) {
      problems.push(key);
    }
  }

  const missingOptional = optionalNames.filter((key) => !hasNonEmpty(env, key));

  if (isProduction) {
    if (missingOptional.length > 0) {
      console.warn(
        `[Env] Optional production variables not configured: ${missingOptional.join(", ")}`,
      );
    }
    if (problems.length > 0) {
      throw new Error(
        `[Env] Missing or invalid required production environment variables: ${problems.join(", ")}`,
      );
    }
    return { valid: true, mode: "production", warnings: missingOptional };
  }

  const allDevMissing = [...problems, ...missingOptional];
  if (allDevMissing.length > 0) {
    console.warn(
      `[Env] Development environment variables not configured: ${allDevMissing.join(", ")}`,
    );
  }
  return { valid: problems.length === 0, mode: nodeEnv || "development", warnings: allDevMissing };
}

module.exports = {
  validateEnv,
  KNOWN_JWT_PLACEHOLDERS,
};

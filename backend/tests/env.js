process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "logitrack-jest-test-secret-only";
process.env.RATE_LIMIT_GLOBAL_MAX = "100000";
process.env.RATE_LIMIT_ACCOUNT_SENSITIVE_MAX = "100";
process.env.EMAIL_USER = "test@example.com";
process.env.BREVO_SMTP_KEY = "test-key";
process.env.BREVO_USER = "test-user";

delete process.env.MONGO_URI;
delete process.env.MONGODB_URI;

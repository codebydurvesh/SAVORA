/**
 * Vitest setup file - runs before every test file, BEFORE any app code is imported.
 * Forces a hermetic environment: no Atlas, no real Cloudinary, no real Groq.
 */
(process.env as Record<string, string>).NODE_ENV = 'test';

// Unreachable placeholder; setupTestDB() replaces it with the in-memory server URI.
process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/savora-test-unused';
process.env.MONGODB_DB_NAME = 'savora_test';

process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789abcdef0123456789abcdef';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-fedcba9876543210fedcba9876543210';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';

// Never let tests reach third parties (feature tests that need these set them explicitly).
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';
process.env.GROQ_API_KEY = '';

process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';

// Deterministic seed users for seed tests.
process.env.SEED_ADMIN_EMAIL = 'admin@test.savora';
process.env.SEED_ADMIN_PASSWORD = 'AdminPassword123!';
process.env.SEED_DEMO_EMAIL = 'demo@test.savora';
process.env.SEED_DEMO_PASSWORD = 'DemoPassword123!';

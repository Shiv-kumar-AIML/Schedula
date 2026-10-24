// Fixed values for the offline suite — no real database or ai-service is contacted
// (prisma and fetch are mocked per test).
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.INTERNAL_SERVICE_KEY = 'test-internal-service-key-0123456789abcdef';
process.env.AI_SERVICE_URL = 'http://ai-service.test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:password@localhost:5434/skedula_test';

import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll } from 'vitest';

/**
 * Registers beforeAll / afterEach / afterAll hooks that give the test file its own in-memory MongoDB:
 *  - beforeAll: start mongod (memory server), point MONGODB_URI at it and connect mongoose
 *  - afterEach: empty every collection (indexes stay)
 *  - afterAll:  disconnect and stop the server
 *
 * Call it once at the top level of a test file:  `setupTestDB();`
 * Import your models / route handlers normally - connectDB() reuses the open connection.
 */
export function setupTestDB(opts: { dbName?: string } = {}): void {
  let server: MongoMemoryServer | undefined;

  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    const uri = server.getUri();
    process.env.MONGODB_URI = uri;
    await mongoose.connect(uri, { dbName: opts.dbName ?? 'savora_test', bufferCommands: false });
    // Make sure unique indexes etc. exist before the first test runs.
    await Promise.all(Object.values(mongoose.models).map((m) => m.init().catch(() => undefined)));
  });

  afterEach(async () => {
    const collections = mongoose.connection.collections;
    await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await server?.stop();
  });
}

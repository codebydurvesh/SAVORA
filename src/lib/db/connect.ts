import mongoose from 'mongoose';

interface MongooseCache {
  promise: Promise<typeof mongoose> | null;
}

const g = globalThis as typeof globalThis & { __savoraMongoose?: MongooseCache };
const cache: MongooseCache = (g.__savoraMongoose ??= { promise: null });

/**
 * Connect to MongoDB (cached on globalThis so serverless invocations / hot reloads reuse the connection).
 * Nothing connects at import time - call this from route handlers (apiHandler does it for you).
 */
export async function connectDB(): Promise<typeof mongoose> {
  // Already connected (also the path tests take: setupTestDB connects to the in-memory server first).
  if (mongoose.connection.readyState === 1) return mongoose;

  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');

  // Safety net: automated tests must never talk to Atlas.
  if (process.env.NODE_ENV === 'test' && uri.startsWith('mongodb+srv')) {
    throw new Error('Refusing to connect to a mongodb+srv URI while NODE_ENV=test');
  }

  if (!cache.promise) {
    cache.promise = mongoose
      .connect(uri, {
        dbName: process.env.MONGODB_DB_NAME || 'savora',
        bufferCommands: false,
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 10_000,
      })
      .catch((err) => {
        cache.promise = null;
        throw err;
      });
  }
  return cache.promise;
}

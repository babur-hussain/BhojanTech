import mongoose from 'mongoose';
import { probeTransactionSupport } from '../utils/transaction';

export function resolveMongoAutoIndex(): boolean {
  if (process.env.MONGO_AUTO_INDEX === 'true') return true;
  if (process.env.MONGO_AUTO_INDEX === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

export const connectDB = async () => {
  const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/restaurant_db';
  const MAX_RETRIES = 10;
  const RETRY_DELAY_MS = 5000;

  const autoIndex = resolveMongoAutoIndex();
  mongoose.set('autoIndex', autoIndex);
  console.log(`[Mongo] autoIndex=${autoIndex} (NODE_ENV=${process.env.NODE_ENV || 'development'})`);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      await mongoose.connect(MONGODB_URI, {
        serverSelectionTimeoutMS: 20000, // Allow 20s for Atlas DNS/TLS handshake
        socketTimeoutMS: 45000,
        connectTimeoutMS: 20000,
        maxPoolSize: 25,
        minPoolSize: 5,
        maxIdleTimeMS: 60000,
        compressors: ['zstd', 'snappy', 'zlib'],
        autoIndex,
      });
      console.log('MongoDB Connected successfully.');
      await probeTransactionSupport();
      return;
    } catch (err: any) {
      const remaining = MAX_RETRIES - attempt;
      console.error(
        `MongoDB connection unsuccessful (attempt ${attempt}/${MAX_RETRIES}):`,
        err?.message ?? err
      );

      if (remaining === 0) {
        console.error(
          'MongoDB: all initial connection attempts exhausted. Server staying alive — Mongoose will retry automatically.'
        );
        return;
      }

      await new Promise((res) => setTimeout(res, RETRY_DELAY_MS));
    }
  }
};

import { config } from '../config.js';
import { MemoryRepo } from './memory.js';
import { MongoRepo, connectMongo } from './mongo.js';

/**
 * Pick a storage adapter.
 *   MONGODB_URI set   -> MongoDB (use Atlas in production)
 *   MONGODB_URI empty -> in-memory (resets on restart, zero setup)
 */
export async function createRepo() {
  if (!config.mongoUri) {
    console.warn('[db] MONGODB_URI is empty — using the in-memory store. Data will be lost on restart.');
    return { repo: new MemoryRepo(), kind: 'memory' };
  }

  const connection = await connectMongo(config.mongoUri);
  console.log(`[db] connected to MongoDB (${connection.name})`);
  return { repo: new MongoRepo(), kind: 'mongo' };
}

export { MemoryRepo, MongoRepo };

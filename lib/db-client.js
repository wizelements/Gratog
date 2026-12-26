/**
 * Database client wrapper
 * Re-exports from db-optimized for backward compatibility
 */

import { connectToDatabase } from './db-optimized';

/**
 * Get database instance
 */
export async function getDB() {
  const { db } = await connectToDatabase();
  return db;
}

/**
 * Get Turso client
 */
export async function getClient() {
  return connectToDatabase();
}

export { connectToDatabase };

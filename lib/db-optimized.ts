import { requestDatabase } from './commerce/request-database.mjs';
import { tursoStore } from './db/turso-store.mjs';

export async function connectToDatabase(): Promise<{ db: any; client: any }> {
  return tursoStore(requestDatabase());
}

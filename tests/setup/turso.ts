import { createClient } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tursoStore } from '../../lib/db/turso-store.mjs';

export function disposableStore() {
  const dir=mkdtempSync(join(tmpdir(),'tog-test-'));
  const sql=createClient({url:'file:'+join(dir,'orders.db')});
  return {...tursoStore(sql), close(){sql.close();rmSync(dir,{recursive:true,force:true})}};
}

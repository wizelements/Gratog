import { createHash } from 'node:crypto';

const schema = `CREATE TABLE IF NOT EXISTS tog_contact_messages (
  id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, name TEXT NOT NULL,
  email TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', notification_status TEXT NOT NULL DEFAULT 'pending',
  notification_id TEXT, created_at INTEGER NOT NULL
)`;

export async function ensureContactInbox(db) {
  // The protected preview uses a provisioned table and has no DDL grant.
  if (process.env.VERCEL_ENV === 'preview' && process.env.GRATOG_SCHEMA_READY === '1') return;
  await db.execute(schema);
}

export async function saveContactMessage(db, record) {
  const payload = JSON.stringify([record.name, record.email, record.subject, record.message]);
  const hash = createHash('sha256').update(payload).digest('hex');
  const result = await db.execute({
    sql: `INSERT INTO tog_contact_messages (id, request_hash, name, email, subject, message, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    args: [record.id, hash, record.name, record.email, record.subject, record.message, record.createdAt],
  });
  if (Number(result.rowsAffected) === 1) return { inserted: true };
  const found = await db.execute({ sql: 'SELECT request_hash FROM tog_contact_messages WHERE id=?', args: [record.id] });
  if (found.rows.length !== 1 || found.rows[0].request_hash !== hash) throw Error('CONTACT_REQUEST_CONFLICT');
  return { inserted: false };
}

/** @param {{at:number, id:string}|null} before */
export async function listContactMessages(db, limit = 100, before = null) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('CONTACT_LIMIT_INVALID');
  if (before && (!Number.isSafeInteger(before.at) || before.at < 0 || !/^[0-9a-f-]{36}$/i.test(before.id))) throw Error('CONTACT_CURSOR_INVALID');
  const filter = before ? 'WHERE created_at < ? OR (created_at = ? AND id < ?)' : '';
  const result = await db.execute({
    sql: `SELECT id, name, email, subject, message, status, notification_status, created_at FROM tog_contact_messages ${filter} ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: before ? [before.at, before.at, before.id, limit] : [limit],
  });
  return result.rows;
}

export async function setContactNotification(db, id, acceptedId) {
  const accepted = typeof acceptedId === 'string' && acceptedId.length > 0;
  await db.execute({ sql: 'UPDATE tog_contact_messages SET notification_status=?, notification_id=? WHERE id=?',
    args: [accepted ? 'accepted' : 'unavailable', accepted ? acceptedId : null, id] });
}

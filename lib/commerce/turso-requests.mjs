// The only records here are inquiries. No holds, charges or Square orders.
export async function ensureRequests(db) {
  if(process.env.VERCEL_ENV==='preview'&&process.env.GRATOG_SCHEMA_READY==='1')return;
  await db.batch([
    `CREATE TABLE IF NOT EXISTS tog_order_requests (
       id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, created_at INTEGER NOT NULL,
       payload TEXT NOT NULL CHECK(json_valid(payload) AND
         json_extract(payload,'$.paymentStatus') IS 'not_charged' AND
         json_type(payload,'$.capacityReserved') IS 'false'))`,
    'CREATE INDEX IF NOT EXISTS tog_requests_recent ON tog_order_requests(created_at DESC, id DESC)',
  ], 'write');
}

export async function saveRequest(db, record) {
  const { requestHash, ...payload } = record;
  const insert = await db.execute({
    sql: 'INSERT INTO tog_order_requests(id,request_hash,created_at,payload) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING',
    args: [record._id, requestHash, record.createdAt.getTime(), JSON.stringify({...payload, customerMessages: []})],
  });
  if (Number(insert.rowsAffected) === 1) return { inserted: true, status: record.status };
  const existing = await db.execute({
    sql: "SELECT request_hash, json_extract(payload,'$.status') AS status FROM tog_order_requests WHERE id=?",
    args: [record._id],
  });
  const row = existing.rows[0];
  if (!row) throw Error('REQUEST_NOT_PERSISTED');
  return { inserted: false, conflict: row.request_hash !== requestHash, status: row.status };
}

export async function setReceiptStatus(db, id, receipt) {
  await db.execute({
    sql: "UPDATE tog_order_requests SET payload=json_set(payload,'$.customerContact.email',json(?)) WHERE id=?",
    args: [JSON.stringify({...receipt, deliveryVerified: false, attemptedAt: new Date()}), id],
  });
}

// Only the twelve allowed slots are addressable. A scalar lookup keeps the
// scoped token confined to this table and avoids virtual table permissions.
const messageSlots = Array.from({length:12}, (_,n) =>
  "COALESCE(json_extract(payload,'$.customerMessages[" + n + "].messageId'),'')"
).join(',');

export async function appendCustomerMessage(db, {requestId, email, messageId, message}) {
  const now = new Date().toISOString();
  const entry = { messageId, message, createdAt: now, source: 'website_form', delivery: 'merchant_inbox', squareSmsSent: false };
  // One conditional write enforces both the bound and retry identity, even across workers.
  const update = await db.execute({
    sql: `UPDATE tog_order_requests
          SET payload=json_set(json_insert(payload,'$.customerMessages[#]',json(?)),'$.lastCustomerMessageAt',?,
              '$.status','awaiting_merchant_review','$.finalQuote',NULL,
              '$.reviewVersion',coalesce(json_extract(payload,'$.reviewVersion'),0)+1)
          WHERE id=? AND json_extract(payload,'$.customer.email')=?
          AND json_extract(payload,'$.status') IN ('awaiting_merchant_review','contacting_customer','awaiting_customer_changes','availability_checked','quoted')
          AND json_extract(payload,'$.paymentStatus')='not_charged' AND json_type(payload,'$.capacityReserved')='false'
          AND json_array_length(payload,'$.customerMessages') < 12
          AND ? NOT IN (${messageSlots})`,
    args: [JSON.stringify(entry), now, requestId, email, messageId],
  });
  if (Number(update.rowsAffected) === 1) return 'inserted';
  const existing = await db.execute({
    sql: `SELECT json_extract(payload,'$.customerMessages') AS messages, json_extract(payload,'$.status') AS state FROM tog_order_requests
          WHERE id=? AND json_extract(payload,'$.customer.email')=?`,
    args: [requestId, email],
  });
  if (!existing.rows.length) return 'missing';
  const messages = JSON.parse(existing.rows[0].messages);
  const previous = messages.find(item => item.messageId === messageId);
  if (previous) return previous.message === message ? 'duplicate' : 'conflict';
  if(existing.rows[0].state==='declined')return 'closed';
  return messages.length >= 12 ? 'limit' : 'conflict';
}

export async function listRequests(db, before) {
  const filter = before ? 'WHERE created_at < ? OR (created_at = ? AND id < ?)' : '';
  const rows = await db.execute({
    sql: `SELECT payload FROM tog_order_requests ${filter} ORDER BY created_at DESC, id DESC LIMIT 75`,
    args: before ? [before.at, before.at, before.id] : [],
  });
  return rows.rows.map(row => JSON.parse(row.payload));
}

export async function updateRequestStatus(db, id, status, actor) {
  if (!['contacting_customer','awaiting_customer_changes','declined'].includes(status)) return 'STATUS_REQUIRES_PAYMENT_VERIFICATION';
  const updated = await db.execute({
    sql: `UPDATE tog_order_requests
          SET payload=json_set(payload,'$.status',?,'$.lastMerchantActionAt',?,'$.lastMerchantActor',?)
          WHERE id=? AND json_extract(payload,'$.paymentStatus')='not_charged'
          AND json_type(payload,'$.capacityReserved')='false'
          AND (json_extract(payload,'$.status') IN ('awaiting_merchant_review','contacting_customer','awaiting_customer_changes')
               OR (json_extract(payload,'$.status')='declined' AND ?='declined'))`,
    args: [status, new Date().toISOString(), actor, id, status],
  });
  if (Number(updated.rowsAffected) === 1) return 'updated';
  const previous = await db.execute({sql: "SELECT json_extract(payload,'$.status') AS status FROM tog_order_requests WHERE id=?", args: [id]});
  if (!previous.rows.length) return 'REQUEST_NOT_FOUND';
  return previous.rows[0].status === 'declined' ? 'DECLINED_REQUEST_IS_FINAL' : 'PAYMENT_STATE_NOT_EDITABLE';
}

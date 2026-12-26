import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { ensureContactInbox, saveContactMessage, listContactMessages, setContactNotification } from '../../lib/contact/turso-inbox.mjs';

test('durable inquiry persists Serenbe and flavor, and retries do not duplicate it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'contact-inbox-test-'));
  const url = `file:${join(dir, 'contact.db')}`;
  let db = createClient({ url });
  try {
    await ensureContactInbox(db);
    const item = { id: '9b70d5f7-718e-4cdf-813e-2b6f95b516bb', name: 'Test customer',
      email: 'test@example.invalid', subject: 'Question about market availability',
      message: 'Is Gracious Roots available at Serenbe Farmers Market?', createdAt: 12345 };
    const attempts = await Promise.all(Array.from({ length: 20 }, () => saveContactMessage(db, item)));
    assert.equal(attempts.filter(x => x.inserted).length, 1);
    await assert.rejects(saveContactMessage(db, { ...item, message: 'Different market and size' }), /CONTACT_REQUEST_CONFLICT/);
    await setContactNotification(db, item.id, null);
    db.close(); db = createClient({ url });
    const rows = await listContactMessages(db);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].message, item.message);
    assert.equal(rows[0].notification_status, 'unavailable');
    await setContactNotification(db, item.id, 'test-provider-id');
    assert.equal((await listContactMessages(db))[0].notification_status, 'accepted');
    await assert.rejects(listContactMessages(db, 101), /CONTACT_LIMIT_INVALID/);
    for (let i = 1; i <= 103; i++) {
      await saveContactMessage(db, { ...item, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, createdAt: 20000 });
    }
    const first = await listContactMessages(db);
    assert.equal(first.length, 100);
    const last = first[first.length - 1];
    const older = await listContactMessages(db, 100, { at: Number(last.created_at), id: last.id });
    assert.equal(older.length, 4);
    assert.equal(new Set([...first, ...older].map(row => row.id)).size, 104);
    await assert.rejects(listContactMessages(db, 100, { at: 1, id: "' OR 1=1 --" }), /CONTACT_CURSOR_INVALID/);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  }
});

test('failed persistence is propagated and cannot report success', async () => {
  const broken = { execute: async () => { throw Error('DATABASE_UNAVAILABLE'); } };
  await assert.rejects(ensureContactInbox(broken), /DATABASE_UNAVAILABLE/);
  await assert.rejects(saveContactMessage(broken, { id: 'x', name: 'x', email: 'x', subject: '', message: 'x' }), /DATABASE_UNAVAILABLE/);
});

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createClient } from '@libsql/client';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ db: null as any, authorized: false, verified: false, send: vi.fn() }));
vi.mock('@/lib/commerce/request-database.mjs', () => ({
  requestDatabase: () => state.db, allowRequestNotifications: () => true,
}));
vi.mock('@/lib/auth/turso-admin-store.mjs', () => ({
  getTursoAdminClient: () => state.db,
  ensureTursoAdminSchema: async () => {},
  verifyAdminInTurso: async () => state.verified ? { id: 'admin', role: 'admin' } : null,
}));
vi.mock('@/lib/admin-session', () => ({ getAdminSession: async () => state.authorized ? { id: 'admin' } : null }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/lib/site-config', () => ({ CONTACT_EMAIL: 'contact@example.invalid', SUPPORT_EMAIL: 'support@example.invalid' }));
vi.mock('@/lib/email-config', () => ({ getFromAddress: () => 'sender@example.invalid' }));
vi.mock('resend', () => ({ Resend: class { emails = { send: state.send }; } }));

import { POST } from '@/app/api/contact/route';
import { GET } from '@/app/api/admin/contact-messages/route';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'contact-route-test-'));
  state.db = createClient({ url: `file:${join(dir, 'contact.db')}` });
});
afterAll(async () => { vi.unstubAllEnvs(); state.db.close(); await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }); });
beforeEach(() => { state.authorized = false; state.verified = false; state.send.mockReset(); vi.stubEnv('RESEND_API_KEY', 'test-key'); });

const valid = { requestId: '416c0a62-68ee-49a9-a5a7-34c58c2a2a91', name: 'Test', email: 'test@example.invalid', subject: 'Market', message: 'Gracious Roots at Serenbe?' };
function request(payload: unknown, ip: string) {
  return new NextRequest('http://localhost/api/contact', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(payload) });
}

describe('contact POST and authenticated inbox', () => {
  it('saves context and handles an unavailable notification truthfully, with idempotent retry', async () => {
    state.send.mockResolvedValue({ error: { message: 'unavailable' } });
    const response = await POST(request(valid, '1.1.1.1'));
    expect(response.status).toBe(200);
    expect((await response.json()).success).toBe(true);
    const retry = await POST(request(valid, '1.1.1.2'));
    expect(retry.status).toBe(200);
    expect(state.send).toHaveBeenCalledTimes(1);
    const conflict = await POST(request({ ...valid, message: 'Changed quantity' }, '1.1.1.3'));
    expect(conflict.status).toBe(409);
    const anon = await GET(new NextRequest('http://localhost/api/admin/contact-messages'));
    expect(anon.status).toBe(401);
    state.authorized = true;
    const revoked = await GET(new NextRequest('http://localhost/api/admin/contact-messages'));
    expect(revoked.status).toBe(401);
    state.verified = true;
    const inbox = await GET(new NextRequest('http://localhost/api/admin/contact-messages'));
    expect(inbox.status).toBe(200);
    const data = await inbox.json();
    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].message).toBe(valid.message);
    expect(data.messages[0].notification_status).toBe('unavailable');
    expect(inbox.headers.get('cache-control')).toBe('no-store');
  });
  it('does not report success or send email on failed persistence', async () => {
    const original = state.db;
    state.db = { execute: async () => { throw Error('unavailable'); } };
    try {
      const response = await POST(request({ ...valid, requestId: '75c58f78-90ce-48c1-a6ff-9a23e0a9d47c' }, '1.1.1.4'));
      expect(response.status).toBe(500);
      expect((await response.json()).success).toBe(false);
      expect(state.send).not.toHaveBeenCalled();
    } finally { state.db = original; }
  });
  it('records provider acceptance without claiming delivery', async () => {
    state.send.mockResolvedValue({ data: { id: 'test-provider-receipt' }, error: null });
    const response = await POST(request({ ...valid, requestId: 'e85c223f-75db-4b69-9c92-a2c7c9101899' }, '1.1.1.5'));
    expect(response.status).toBe(200);
    state.authorized = true; state.verified = true;
    const inbox = await GET(new NextRequest('http://localhost/api/admin/contact-messages'));
    const data = await inbox.json();
    expect(data.messages.find((row: any) => row.id === 'e85c223f-75db-4b69-9c92-a2c7c9101899').notification_status).toBe('accepted');
    expect(inbox.headers.get('cache-control')).toBe('no-store');
  });
});

import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ db: null as any, signed: false, active: false }));
vi.mock('@/lib/admin-session', () => ({ getAdminSession: async () => state.signed ? { id: 'operator' } : null }));
vi.mock('@/lib/auth/turso-admin-store.mjs', () => ({ verifyAdminInTurso: async () => state.active ? { id: 'operator' } : null }));
vi.mock('@/lib/commerce/request-database.mjs', () => ({ requestDatabase: () => state.db }));
import { GET as currentMenu } from '@/app/api/menus/current/route';
import { GET as publicMenuList } from '@/app/api/menus/route';
import { GET, POST } from '@/app/api/admin/menus/route';
import { POST as archive } from '@/app/api/admin/menus/archive/route';

let dir: string;
const token = 'a'.repeat(64);
const base = { title: 'Weekly menu', description: '', imageUrl: 'https://example.invalid/menu.png', marketId: '',
  weekStart: '2026-12-21', weekEnd: '2026-12-27', linkedProducts: ['calm-waters'], seasonalTags: [] };
function request(method: string, data?: unknown, csrf = true) {
  return new NextRequest('http://localhost/api/admin/menus', { method, headers: { 'content-type': 'application/json',
    cookie: `admin_csrf=${token}`, ...(csrf ? { 'x-csrf-token': token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
}
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T18:00:00Z'));
  dir = await mkdtemp(join(tmpdir(), 'weekly-api-test-'));
  state.db = createClient({ url: `file:${join(dir, 'menu.db')}` });
  await state.db.execute('CREATE TABLE markets (id TEXT PRIMARY KEY, name TEXT, slug TEXT, active INTEGER)');
  await state.db.executeMultiple(await readFile(new URL('../db/migrations/0031_weekly_menu_model.sql', import.meta.url), 'utf8'));
});
afterAll(async () => { state.db.close(); await rm(dir, { recursive: true, force: true }); vi.useRealTimers(); });

it('requires signed, live admin and CSRF for writes and never auto-publishes', async () => {
  expect((await GET(request('GET'))).status).toBe(401);
  state.signed = true;
  expect((await GET(request('GET'))).status).toBe(401);
  state.active = true;
  expect((await POST(request('POST', base, false))).status).toBe(403);
  expect((await POST(request('POST', { ...base, isActive: true }))).status).toBe(422);
  const created = await POST(request('POST', base));
  expect(created.status).toBe(201);
  const draft = (await created.json()).menu;
  expect(draft.isActive).toBe(false);
  const empty = await currentMenu();
  expect(empty.status).toBe(200);
  expect((await empty.json()).menu).toBeNull();
  expect((await (await publicMenuList()).json()).menus).toEqual([]);
  expect((await GET(request('GET'))).headers.get('cache-control')).toBe('no-store');
  const published = await POST(request('POST', { action: 'publish', menuId: draft.id, expectedUpdatedAt: draft.updatedAt }));
  expect(published.status).toBe(200);
  const active=(await published.json()).menu;
  expect(active.isActive).toBe(true);
  expect((await (await currentMenu()).json()).menu.linkedProducts).toEqual(['calm-waters']);
  const unpublished=await POST(request('POST',{action:'unpublish',menuId:active.id,expectedUpdatedAt:active.updatedAt}));
  expect(unpublished.status).toBe(200);
  expect((await (await publicMenuList()).json()).menus).toEqual([]);
  expect((await POST(request('POST',{action:'publish',menuId:draft.id,expectedUpdatedAt:draft.updatedAt}))).status).toBe(409);
  expect((await POST(request('POST',[]))).status).toBe(422);
});

it('legacy archive accepts only a signed current operator, CSRF and one matching draft version', async () => {
  state.signed = false;
  state.active = false;
  expect((await archive(request('POST', {}))).status).toBe(401);
  state.signed = true;
  expect((await archive(request('POST', {}))).status).toBe(401);
  state.active = true;
  expect((await archive(request('POST', {}, false))).status).toBe(403);
  expect((await archive(request('POST', {}))).status).toBe(409);
  const created = await POST(request('POST', { ...base, title:'Working copy', canvaUrl:'https://example.invalid/source' }));
  const draft = (await created.json()).menu;
  const identity = { menuId:draft.id, expectedUpdatedAt:draft.updatedAt };
  expect((await archive(request('POST', { ...identity, expectedUpdatedAt:'stale' }))).status).toBe(409);
  const archived = await archive(request('POST', identity));
  expect(archived.status).toBe(200);
  expect((await archived.json()).menu.isArchived).toBe(true);
  expect((await archive(request('POST', identity))).status).toBe(409);
  expect((await (await publicMenuList()).json()).menus).toEqual([]);
  const saved = (await (await GET(request('GET'))).json()).menus.find((row:any) => row.id === draft.id);
  expect(saved.canvaUrl).toBe('https://example.invalid/source');
  expect(saved.isArchived).toBe(true);
});

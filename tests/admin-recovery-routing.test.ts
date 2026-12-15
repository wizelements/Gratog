import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { readFileSync } from 'node:fs';
import { middleware } from '../middleware';
import { POST } from '../app/api/admin/auth/reset-password/route';

const fixture = vi.hoisted(() => ({
  users: [] as Record<string, unknown>[], insertOne: vi.fn(), sendEmail: vi.fn()
}));
vi.mock('@/lib/db-optimized', () => ({ connectToDatabase: async () => ({
  db: { collection: () => ({
    find: () => ({ limit: () => ({ toArray: async () => fixture.users }) }),
    insertOne: fixture.insertOne,
  }) }
}) }));
vi.mock('@/lib/resend-email', () => ({sendEmail:fixture.sendEmail}));
const req = (path: string) => new NextRequest('https://preview.example'+path);
const reset = () => POST(new NextRequest('https://preview.example/api/admin/auth/reset-password', {
  method:'POST',headers:{origin:'https://untrusted.invalid'},body:JSON.stringify({email:'operator@example.invalid'})
}));
describe('Admin recovery contract', () => {
  beforeEach(() => { vi.clearAllMocks(); fixture.users = []; });
  it('offers recovery before login and keeps protected routes closed', async () => {
    for (const path of ['/admin/forgot-password','/admin/reset-password','/api/admin/auth/reset-password']) {
      expect((await middleware(req(path))).headers.get('x-middleware-next')).toBe('1');
    }
    expect((await middleware(req('/api/admin/menus'))).status).toBe(401);
    expect((await middleware(req('/admin/menus'))).status).toBe(307);
    expect((await middleware(req('/admin/reset-password/child'))).status).toBe(307);
  });
  it('matches both browser forms to the two-phase handler', () => {
    expect(readFileSync('app/admin/forgot-password/page.js','utf8')).toContain('/api/admin/auth/reset-password');
    const finish = readFileSync('app/admin/reset-password/page.js','utf8');
    expect(finish).toContain('{ token, newPassword: password }');
    expect(finish).not.toContain("searchParams.get('email')");
  });
  const user = {_id:'fixture',email:'operator@example.invalid',role:'admin',active:true,tokenVersion:7};
  it('binds a link to one current identity and the configured site', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_URL','https://preview.example');
    try {
      fixture.users=[user];
      expect((await reset()).status).toBe(200);
      expect(fixture.insertOne).toHaveBeenCalledWith(expect.objectContaining({issuedVersion:7,adminMongoId:'fixture'}));
      expect(fixture.sendEmail.mock.calls[0][0].text).toContain('https://preview.example/admin/reset-password?token=');
    } finally { vi.unstubAllEnvs(); }
  });
  it('gives the same response without delivery for missing, disabled or ambiguous accounts', async () => {
    for(const rows of [[],[{...user,active:false}],[user,user]]) {
      fixture.users=rows;
      expect((await reset()).status).toBe(200);
    }
    expect(fixture.insertOne).not.toHaveBeenCalled();
    expect(fixture.sendEmail).not.toHaveBeenCalled();
  });
});

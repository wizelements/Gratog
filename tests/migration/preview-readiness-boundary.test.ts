import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { GET } from '@/app/api/certification/turso-ready/route';

const f = vi.hoisted(()=>({ guard:vi.fn(), ping:vi.fn(), catalog:vi.fn(), network:vi.fn() }));
vi.mock('@/lib/checkout/turso-preview-runtime.mjs',()=>({
  tursoPreviewSelected:()=>true, assertTursoPreviewEnvironment:f.guard,
  openTursoPreview:async()=>({ get:f.ping }), readTursoSandboxCatalogStatus:f.catalog
}));

beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv('VERCEL_ENV','preview');
  vi.stubEnv('SQUARE_LOCATION_ID','fixture');
  const claims=Buffer.from(JSON.stringify({ exp:1, sub:'private-subject' })).toString('base64url');
  vi.stubEnv('TURSO_STAGING_AUTH_TOKEN','header.'+claims+'.private-signature');
  vi.stubGlobal('fetch',f.network);
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it('never runs on production or inspects a credential before verifying isolation',async()=>{
  vi.stubEnv('VERCEL_ENV','production');
  expect((await GET()).status).toBe(404);
  expect(f.guard).not.toHaveBeenCalled();
  vi.stubEnv('VERCEL_ENV','preview');
  f.guard.mockImplementation(()=>{throw Error('private-detail');});
  const response=await GET();
  expect(response.status).toBe(503);
  const data=await response.json();
  expect(data.blockedAt).toBe('isolation');
  expect(data).not.toHaveProperty('stagingCredentialExpired');
  expect(f.ping).not.toHaveBeenCalled();
  expect(f.network).not.toHaveBeenCalled();
});
it('separates expired staging access from catalog schema errors without leaking provider details',async()=>{
  f.ping.mockRejectedValueOnce({status:401,message:'private-detail'});
  const res=await GET();
  expect(res.status).toBe(503);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const data=await res.json();
  expect(data).toEqual({ ready:false,code:'TURSO_PREVIEW_READINESS_BLOCKED',blockedAt:'turso_read',
    category:'AUTHENTICATION',stagingCredentialExpired:true,buyerCheckoutCertified:false,productionCutoverAuthorized:false });
  expect(f.ping).toHaveBeenCalledWith('SELECT 1 AS ready');
  expect(f.catalog).not.toHaveBeenCalled();
  f.ping.mockResolvedValue({ready:1});
  vi.stubEnv('TURSO_STAGING_AUTH_TOKEN','opaque');
  f.catalog.mockRejectedValueOnce(Error('no such table: private-name'));
  const second=await (await GET()).json();
  expect(second).toMatchObject({ready:false,blockedAt:'turso_catalog',category:'SCHEMA',stagingCredentialExpired:null});
  expect(JSON.stringify(second)).not.toContain('private');
  expect(f.network).not.toHaveBeenCalled();
});
it('requires a verified catalog and provider reads, with no checkout or cutover claim',async()=>{
  f.ping.mockResolvedValue({ready:1});
  f.catalog.mockResolvedValueOnce({catalogVerified:false});
  expect((await GET()).status).toBe(503);
  expect(f.network).not.toHaveBeenCalled();
  f.catalog.mockResolvedValue({catalogVerified:true});
  f.network.mockResolvedValueOnce({ok:true,json:async()=>({locations:[{id:'fixture',status:'ACTIVE'}]})})
    .mockResolvedValueOnce({status:200});
  const res=await GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ready:true,isolatedTursoRead:true,stagingTursoRead:true,
    credentialScopeCertified:false,buyerCheckoutCertified:false,productionCutoverAuthorized:false,
    signedSquareWebhookDelivered:false,orderEmailDelivered:false});
});

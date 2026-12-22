#!/usr/bin/env python3
"""Image-only Square catalog operations. Read README before using.

Only explicit item/variation IDs are addressed. No product data, prices, stock,
visibility, or catalog record is intentionally edited other than image_ids.
"""
from __future__ import annotations
import argparse, copy, datetime, hashlib, json, mimetypes, os, pathlib, re, sys, tempfile, urllib.error, urllib.parse, urllib.request, uuid

API_VERSION = '2026-12-16'
BASES = {'sandbox': 'https://connect.squareupsandbox.com', 'production': 'https://connect.squareup.com'}
DATA_KEYS = {'ITEM': 'item_data', 'ITEM_VARIATION': 'item_variation_data'}
MAX_SIZE = 15_000_000
class Stop(Exception): pass

def json_bytes(x): return json.dumps(x, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()
def digest(b): return hashlib.sha256(b).hexdigest()
def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def fail(message): raise Stop(message)
def write_private(path, data, exclusive=False):
    path = pathlib.Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if exclusive and path.exists(): fail(f'Refusing to overwrite existing file {path}')
    fd, tmp = tempfile.mkstemp(prefix='.square-', dir=path.parent)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'wb') as f:
            f.write(json.dumps(data, indent=2, ensure_ascii=False).encode() + b'\n')
            f.flush(); os.fsync(f.fileno())
        if exclusive:
            os.link(tmp, path); os.unlink(tmp)
        else: os.replace(tmp, path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def key(*args): return digest(json_bytes(args))
def image_data(path):
    p=pathlib.Path(path).resolve(strict=True)
    b=p.read_bytes()
    kind = ('image/png' if b.startswith(b'\x89PNG\r\n\x1a\n') else 'image/jpeg' if b.startswith(b'\xff\xd8\xff') else 'image/gif' if b[:6] in (b'GIF87a', b'GIF89a') else None)
    if not kind or not (0 < len(b) <= MAX_SIZE): fail('Image must be PNG, JPEG or GIF, at most 15 MB')
    return p,b,kind

def strip_metadata(obj):
    if isinstance(obj,list): return [strip_metadata(v) for v in obj]
    if isinstance(obj,dict):
        metadata = {'version', 'updated_at', 'created_at'} if 'id' in obj and 'type' in obj else set()
        return {k:strip_metadata(v) for k,v in obj.items() if k not in metadata}
    return obj

def body_without_images(obj):
    o=strip_metadata(copy.deepcopy(obj))
    o[DATA_KEYS[o['type']]].pop('image_ids', None)
    return o

def validate_object(obj, item_id, expected_name=None):
    typ=obj.get('type'); data=obj.get(DATA_KEYS.get(typ,''), {})
    if obj.get('id') != item_id or typ not in DATA_KEYS or obj.get('is_deleted') or not isinstance(obj.get('version'),int): fail(f'Not an active, versioned item or variation: {item_id}')
    if not isinstance(data,dict): fail(f'Missing item data: {item_id}')
    if expected_name is not None and data.get('name') != expected_name: fail(f'Name mismatch for {item_id}: {data.get("name")!r}')
    if typ == 'ITEM' and not isinstance(data.get('variations'), list): fail(f'Refusing full replacement without variations on {item_id}')
    if not isinstance(data.get('image_ids', []),list): fail(f'Invalid images on {item_id}')
    return data

class RejectRedirect(urllib.request.HTTPRedirectHandler):
    # Authorization belongs only on the original Square host. Never forward it.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

class Square:
    def __init__(self, environment, token):
        if environment not in BASES: fail('Unknown environment')
        if not token: fail('Set SQUARE_ACCESS_TOKEN in your environment')
        self.base=BASES[environment]; self.token=token; self.opener=urllib.request.build_opener(RejectRedirect())
    def request(self, method, path, body=None, content_type='application/json'):
        headers={'Authorization':'Bearer '+self.token,'Square-Version':API_VERSION,'Accept':'application/json'}
        if body is not None: headers['Content-Type']=content_type
        req=urllib.request.Request(self.base+path,data=body,headers=headers,method=method)
        try:
            with self.opener.open(req, timeout=35) as response: data=json.load(response)
        except urllib.error.HTTPError as e:
            # Do not print response bodies. Some services echo sensitive request data.
            fail(f'Square returned HTTP {e.code}. Nothing was retried automatically; inspect the saved receipt before retrying.')
        except (urllib.error.URLError,TimeoutError) as e:
            fail(f'Square request could not be completed ({type(e).__name__}). Outcome may be uncertain; inspect the saved receipt.')
        if data.get('errors'): fail('Square returned an API error. Inspect the saved receipt before retrying.')
        return data
    def merchant(self):
        d=self.request('GET','/v2/merchants/me')['merchant']
        if isinstance(d,list):
            if len(d)!=1: fail('Unable to identify exactly one merchant')
            d=d[0]
        return d['id']
    def item(self,item_id):
        return self.request('GET','/v2/catalog/object/'+urllib.parse.quote(item_id,safe='')+'?include_related_objects=true')['object']
    def create_image(self, idem, b, kind):
        boundary='square-image-'+uuid.uuid4().hex
        req={'idempotency_key':idem,'image':{'id':'#ivory','type':'IMAGE','image_data':{'name':'Taste of Gratitude product image'}}}
        filename={'image/png':'product.png','image/jpeg':'product.jpg','image/gif':'product.gif'}[kind]
        parts=[('--'+boundary+'\r\nContent-Disposition: form-data; name="request"\r\nContent-Type: application/json\r\n\r\n').encode(),json_bytes(req),b'\r\n',('--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="'+filename+'"\r\nContent-Type: '+kind+'\r\n\r\n').encode(),b,b'\r\n',('--'+boundary+'--\r\n').encode()]
        return self.request('POST','/v2/catalog/images',b''.join(parts),'multipart/form-data; boundary='+boundary)['image']['id']
    def upsert(self, idem, obj):
        return self.request('POST','/v2/catalog/object',json_bytes({'idempotency_key':idem,'object':obj}))

def plan(api, env, manifest):
    merchant=api.merchant()
    if merchant != manifest.get('merchant_id'): fail('Token merchant does not match the explicit manifest merchant')
    if not isinstance(manifest.get('products'),list) or not manifest['products']: fail('Manifest must contain at least one product')
    plan_id=uuid.uuid4().hex
    rows=[]; seen=set()
    for entry in manifest['products']:
        item_id=entry['id']; expected=entry['name']
        if not re.fullmatch('[A-Za-z0-9_-]{2,128}',item_id) or item_id in seen: fail('Invalid or duplicate item ID')
        seen.add(item_id)
        p,b,kind=image_data(entry['file']); obj=api.item(item_id); data=validate_object(obj,item_id,expected)
        rows.append({'item_id':item_id,'name':expected,'type':obj['type'],'version':obj['version'],'before':obj,'old_image_ids':data.get('image_ids',[]),'file':str(p),'image_sha256':digest(b),'image_bytes':len(b),'mime':kind,'create_key':key('create',plan_id,item_id,digest(b)),'upsert_key':key('upsert',plan_id,item_id,digest(b))})
    return {'schema':1,'id':plan_id,'created_at':now(),'square_version':API_VERSION,'environment':env,'merchant_id':merchant,'products':rows}

def same_before(a,b): return a == b

def after_matches(before, after, expected_images):
    return after.get('type') == before.get('type') and after.get('id') == before.get('id') and body_without_images(before) == body_without_images(after) and after[DATA_KEYS[after['type']]].get('image_ids',[]) == expected_images

def apply_one(api, row, journal_file, execute=False):
    p,b,kind=image_data(row['file'])
    if digest(b)!=row['image_sha256'] or len(b)!=row['image_bytes'] or kind!=row['mime']: fail(f'Image changed after planning: {p}')
    obj=api.item(row['item_id']);validate_object(obj,row['item_id'],row['name'])
    journal_file=pathlib.Path(journal_file)
    j=json.loads(journal_file.read_text()) if journal_file.exists() else {'item_id':row['item_id'],'old_image_ids':row['old_image_ids'],'before':row['before'],'image_sha256':row['image_sha256'],'create_key':row['create_key'],'upsert_key':row['upsert_key'],'stage':'planned'}
    if any(j.get(k)!=row[k] for k in ('item_id','image_sha256','create_key','upsert_key')): fail('Receipt does not match this plan')
    if j.get('image_id'):
        target=[j['image_id']]+[v for v in row['old_image_ids'] if v!=j['image_id']]
        if after_matches(row['before'],obj,target):
            if execute:
                j.update(stage='verified', verified_at=now(),after=obj); write_private(journal_file,j)
            return 'already applied and verified'
    if not same_before(obj,row['before']): fail(f'Item {row["item_id"]} changed since planning; create a new plan')
    if not execute: return 'ready (dry run)'
    write_private(journal_file,j)
    if not j.get('image_id'):
        # First create an unattached image. This avoids changing the item before the guarded upsert.
        j.update(stage='creating_image',attempted_at=now());write_private(journal_file,j)
        image_id=api.create_image(row['create_key'], b, kind)
        j.update(stage='image_uploaded',image_id=image_id);write_private(journal_file,j)
    image_id=j['image_id']; target=[image_id]+[v for v in row['old_image_ids'] if v!=image_id]
    # Re-read after image creation. Send the complete, current object, including variations.
    obj=api.item(row['item_id']);validate_object(obj,row['item_id'],row['name'])
    if not same_before(obj,row['before']): fail(f'Item {row["item_id"]} changed during upload; no item write sent. An image may be unattached.')
    updated=copy.deepcopy(obj);updated[DATA_KEYS[obj['type']]]['image_ids']=target
    j.update(stage='upsert_pending',target_image_ids=target,upsert_object=updated);write_private(journal_file,j)
    api.upsert(row['upsert_key'],updated)
    j.update(stage='upsert_returned',upsert_returned_at=now());write_private(journal_file,j)
    actual=api.item(row['item_id']);validate_object(actual,row['item_id'],row['name'])
    j['after']=actual
    if not after_matches(row['before'],actual,target):
        j['stage']='verification_failed';write_private(journal_file,j);fail(f'Item {row["item_id"]} readback differs; inspect before/after receipt')
    j.update(stage='verified', verified_at=now());write_private(journal_file,j)
    return 'verified'

def apply(api, plan_data, receipt_dir, execute=False):
    if plan_data['square_version'] != API_VERSION: fail('API version differs from the plan')
    if api.merchant()!=plan_data['merchant_id']: fail('Token merchant differs from the plan')
    result=[]
    for row in plan_data['products']:
        path=pathlib.Path(receipt_dir)/(plan_data['id']+'-'+row['item_id']+'.json')
        result.append((row['item_id'],apply_one(api,row,path,execute)))
    return result

def main(argv=None):
    p=argparse.ArgumentParser(description='Square image uploads using explicit, reviewed product IDs. Default apply mode is read-only.')
    sub=p.add_subparsers(dest='cmd',required=True)
    pp=sub.add_parser('plan');pp.add_argument('--environment',choices=BASES,required=True);pp.add_argument('--manifest',required=True);pp.add_argument('--out',required=True)
    aa=sub.add_parser('apply');aa.add_argument('--plan',required=True);aa.add_argument('--receipt-dir',required=True);aa.add_argument('--execute',action='store_true',help='perform image and catalog writes')
    args=p.parse_args(argv)
    if args.cmd=='plan':
        api=Square(args.environment,os.getenv('SQUARE_ACCESS_TOKEN',''));result=plan(api,args.environment,json.loads(pathlib.Path(args.manifest).read_text()));write_private(args.out,result,exclusive=True)
        for r in result['products']: print(f'{r["item_id"]} | {r["name"]} | version {r["version"]} | {r["image_bytes"]} bytes | existing images {len(r["old_image_ids"])}')
        print(f'Plan saved privately to {args.out}. No Square changes were made.')
    else:
        pl=json.loads(pathlib.Path(args.plan).read_text());api=Square(pl['environment'],os.getenv('SQUARE_ACCESS_TOKEN',''))
        for item,status in apply(api,pl,args.receipt_dir,args.execute): print(item+' | '+status)
        if not args.execute: print('Dry run only. No Square changes were made.')
if __name__=='__main__':
    try: main()
    except (Stop,KeyError,ValueError,OSError) as e: print('STOP: '+str(e),file=sys.stderr);sys.exit(1)

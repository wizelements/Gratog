import copy, json, pathlib, tempfile, unittest
from square_images import plan, apply, Stop

ITEM={'id':'ITEM11','type':'ITEM','version':3,'updated_at':'then','present_at_all_locations':False,
      'present_at_location_ids':['ABC'],'item_data':{'name':'Pineapple Basil','description':'Pineapple and basil',
      'is_archived':False,'tax_ids':['TAX1'],'image_ids':['OLD1','OLD2'],
      'variations':[{'id':'VAR1','type':'ITEM_VARIATION','version':4,'item_variation_data':{'name':'16 oz','sku':'PB-16','price_money':{'amount':1199,'currency':'USD'},'track_inventory':True}},
                    {'id':'VAR2','type':'ITEM_VARIATION','version':5,'item_variation_data':{'name':'32 oz','sku':'PB-32','price_money':{'amount':1999,'currency':'USD'},'track_inventory':True}}]}}
class Fake:
    def __init__(self):
        self.obj=copy.deepcopy(ITEM);self.calls=[];self.keys={};self.after_create=None;self.fail_upsert=False;self.bad_after=False;self.acc='MERCHANT1'
    def merchant(self): return self.acc
    def item(self,id):
        self.calls.append(('GET',id));return copy.deepcopy(self.obj)
    def create_image(self,k,b,kind):
        self.calls.append(('CREATE',k));self.keys.setdefault(k,'IMGNEW')
        if self.after_create:self.after_create()
        return self.keys[k]
    def upsert(self,k,obj):
        self.calls.append(('UPSERT',k)); assert obj['version']==self.obj['version'];self.obj=copy.deepcopy(obj);self.obj['version']+=1;self.obj['updated_at']='now'
        if self.bad_after:self.obj['item_data']['variations'][0]['item_variation_data']['price_money']['amount']=1
        if self.fail_upsert:raise Stop('connection closed after commit')
        return {'catalog_object':self.obj}

class TestSquareImageWorkflow(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.d=pathlib.Path(self.t.name)
        self.pic=self.d/'ivory.png';self.pic.write_bytes(b'\x89PNG\r\n\x1a\nTEST IMAGE')
        self.api=Fake(); self.manifest={'merchant_id':'MERCHANT1','products':[{'id':'ITEM11','name':'Pineapple Basil','file':str(self.pic)}]}
        self.p=plan(self.api,'sandbox',self.manifest)
    def tearDown(self):self.t.cleanup()
    def test_default_dry_run_is_read_only(self):
        self.assertEqual(apply(self.api,self.p,self.d/'receipts'),[('ITEM11','ready (dry run)')]);self.assertFalse(any(c[0] in ('CREATE','UPSERT') for c in self.api.calls));self.assertFalse((self.d/'receipts').exists())
    def test_full_item_preserved_and_old_images_retained(self):
        self.assertEqual(apply(self.api,self.p,self.d/'receipts',True),[('ITEM11','verified')])
        b=self.api.obj['item_data'];self.assertEqual(b['image_ids'],['IMGNEW','OLD1','OLD2'])
        self.assertEqual(b['variations'],ITEM['item_data']['variations']); self.assertEqual(b['description'],ITEM['item_data']['description']);self.assertEqual(b['tax_ids'],['TAX1']);self.assertEqual(self.api.obj['present_at_location_ids'],['ABC'])
        receipt=json.loads(next((self.d/'receipts').glob('*.json')).read_text());self.assertEqual(receipt['before'],ITEM);self.assertEqual(receipt['stage'],'verified')
        calls=len(self.api.calls);self.assertEqual(apply(self.api,self.p,self.d/'receipts',True),[('ITEM11','already applied and verified')]);self.assertEqual([c[0] for c in self.api.calls[calls:]],['GET'])
    def test_changed_item_stops_before_any_writes(self):
        self.api.obj['version']+=1;self.api.obj['item_data']['description']='Changed elsewhere'
        with self.assertRaisesRegex(Stop,'changed since planning'):apply(self.api,self.p,self.d/'receipts',True)
        self.assertFalse(any(c[0] in ('CREATE','UPSERT') for c in self.api.calls))
    def test_changed_during_upload_never_upserts(self):
        def change():self.api.obj['version']+=1;self.api.obj['item_data']['description']='Concurrent edit'
        self.api.after_create=change
        with self.assertRaisesRegex(Stop,'changed during upload'):apply(self.api,self.p,self.d/'receipts',True)
        self.assertFalse(any(c[0]=='UPSERT' for c in self.api.calls));receipt=json.loads(next((self.d/'receipts').glob('*.json')).read_text());self.assertEqual(receipt['image_id'],'IMGNEW')
    def test_uncertain_commit_recovers_via_readback(self):
        self.api.fail_upsert=True
        with self.assertRaisesRegex(Stop,'connection closed'):apply(self.api,self.p,self.d/'receipts',True)
        self.api.fail_upsert=False
        self.assertEqual(apply(self.api,self.p,self.d/'receipts',True),[('ITEM11','already applied and verified')]);self.assertEqual(len([c for c in self.api.calls if c[0]=='UPSERT']),1)
    def test_nonimage_difference_fails_verification_and_saves_evidence(self):
        self.api.bad_after=True
        with self.assertRaisesRegex(Stop,'readback differs'):apply(self.api,self.p,self.d/'receipts',True)
        self.assertEqual(json.loads(next((self.d/'receipts').glob('*.json')).read_text())['stage'],'verification_failed')
    def test_wrong_merchant_no_write(self):
        self.api.acc='OTHER'
        with self.assertRaisesRegex(Stop,'merchant differs'):apply(self.api,self.p,self.d/'receipts',True)
        self.assertFalse(any(c[0] in ('CREATE','UPSERT') for c in self.api.calls))
    def test_changed_file_no_write(self):
        self.pic.write_bytes(self.pic.read_bytes()+b'x')
        with self.assertRaisesRegex(Stop,'Image changed'):apply(self.api,self.p,self.d/'receipts',True)
        self.assertFalse(any(c[0] in ('CREATE','UPSERT') for c in self.api.calls))
    def test_missing_variations_blocks(self):
        del self.api.obj['item_data']['variations']
        with self.assertRaisesRegex(Stop,'without variations'):plan(self.api,'sandbox',self.manifest)
    def test_duplicate_item_ids_block(self):
        self.manifest['products']*=2
        with self.assertRaisesRegex(Stop,'duplicate'):plan(self.api,'sandbox',self.manifest)
if __name__=='__main__':unittest.main()

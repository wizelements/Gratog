import copy, email, email.policy, json, pathlib, tempfile, threading, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
import square_images as s
from test_square_images import ITEM

class Server(HTTPServer):
    def __init__(self):
        super().__init__(('127.0.0.1',0),Handler);self.obj=copy.deepcopy(ITEM);self.writes=[]
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,obj):
        data=json.dumps(obj).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
    def check_auth(self):
        assert self.headers['Authorization']=='Bearer test-only'
        assert self.headers['Square-Version']==s.API_VERSION
    def do_GET(self):
        self.check_auth()
        if self.path=='/v2/merchants/me':return self.send({'merchant':{'id':'MERCHANT1'}})
        if self.path=='/v2/catalog/object/ITEM11?include_related_objects=true':return self.send({'object':self.server.obj})
        self.send_error(404)
    def do_POST(self):
        self.check_auth();data=self.rfile.read(int(self.headers['Content-Length']))
        if self.path=='/v2/catalog/images':
            assert self.headers['Content-Type'].startswith('multipart/form-data; boundary=')
            mime=email.message_from_bytes(('Content-Type: '+self.headers['Content-Type']+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+data,policy=email.policy.default)
            parts={p.get_param('name',header='content-disposition'):p.get_payload(decode=True) for p in mime.iter_parts()}
            req=json.loads(parts['request']);assert req['image']['type']=='IMAGE' and 'object_id' not in req
            assert parts['file'].startswith(b'\x89PNG\r\n\x1a\n');self.server.writes.append(('image',req))
            return self.send({'image':{'id':'IMGNEW'}})
        if self.path=='/v2/catalog/object':
            req=json.loads(data);assert req['object']['version']==self.server.obj['version'];self.server.writes.append(('upsert',req))
            self.server.obj=req['object'];self.server.obj['version']+=1;self.server.obj['updated_at']='later'
            return self.send({'catalog_object':self.server.obj})
        self.send_error(404)
class WireTest(unittest.TestCase):
    def test_actual_http_multipart_and_readback(self):
        server=Server();th=threading.Thread(target=server.serve_forever,daemon=True);th.start();old=s.BASES['sandbox']
        try:
            s.BASES['sandbox']='http://127.0.0.1:'+str(server.server_port)
            with tempfile.TemporaryDirectory() as d:
                p=pathlib.Path(d)/'ivory.png';p.write_bytes(b'\x89PNG\r\n\x1a\nTEST')
                api=s.Square('sandbox','test-only');plan=s.plan(api,'sandbox',{'merchant_id':'MERCHANT1','products':[{'id':'ITEM11','name':'Pineapple Basil','file':str(p)}]})
                self.assertEqual(s.apply(api,plan,pathlib.Path(d)/'receipts',True),[('ITEM11','verified')]);self.assertEqual([x[0] for x in server.writes],['image','upsert'])
                self.assertEqual(server.obj['item_data']['image_ids'],['IMGNEW','OLD1','OLD2']);self.assertEqual(server.obj['item_data']['variations'],ITEM['item_data']['variations'])
        finally:
            s.BASES['sandbox']=old;server.shutdown();server.server_close();th.join()
class RedirectTest(unittest.TestCase):
    def test_redirect_does_not_forward_authorization(self):
        requests=[]
        class Destination(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):requests.append(dict(self.headers));self.send_response(200);self.end_headers()
        other=HTTPServer(('127.0.0.1',0),Destination)
        class Redirector(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):
                self.send_response(302);self.send_header('Location','http://127.0.0.1:'+str(other.server_port)+'/capture');self.end_headers()
        original=HTTPServer(('127.0.0.1',0),Redirector)
        threads=[threading.Thread(target=x.serve_forever,daemon=True) for x in (other,original)]
        for t in threads:t.start()
        old=s.BASES['sandbox'];s.BASES['sandbox']='http://127.0.0.1:'+str(original.server_port)
        try:
            with self.assertRaisesRegex(s.Stop,'HTTP 302'):s.Square('sandbox','test-only').merchant()
            self.assertEqual(requests,[])
        finally:
            s.BASES['sandbox']=old
            for server in (other,original):server.shutdown();server.server_close()
            for t in threads:t.join()
if __name__=='__main__':unittest.main()

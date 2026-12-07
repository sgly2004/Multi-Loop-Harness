import importlib.util,json,os,pathlib,threading,tempfile,unittest
from http.server import BaseHTTPRequestHandler,HTTPServer
spec=importlib.util.spec_from_file_location('harness',pathlib.Path(__file__).with_name('harness.py')); h=importlib.util.module_from_spec(spec); spec.loader.exec_module(h)
class Server(BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def do_POST(self):
  req=json.loads(self.rfile.read(int(self.headers['Content-Length']))); n=sum(1 for m in req['messages'] if m['role']=='tool'); steps=[('write_file',{'path':'progress.json','content':'{"phase":"started"}'}),('read_file',{'path':'sales.csv'}),('write_file',{'path':'progress.json','content':'{"phase":"input_read"}'}),('write_file',{'path':'answer.json','content':json.dumps(h.TASKS[0][3])}),('write_file',{'path':'progress.json','content':'{"phase":"complete"}'})]
  m={'role':'assistant','content':None,'tool_calls':[{'id':str(n),'type':'function','function':{'name':steps[n][0],'arguments':json.dumps(steps[n][1])}}]} if n<len(steps) else {'role':'assistant','content':'DONE'}
  body=json.dumps({'choices':[{'message':m,'finish_reason':'tool_calls' if n<len(steps) else 'stop'}],'usage':{'prompt_tokens':1,'completion_tokens':1}}).encode(); self.send_response(200); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
class TestHarness(unittest.TestCase):
 def test_protocol_trace_and_production(self):
  srv=HTTPServer(('127.0.0.1',0),Server); thread=threading.Thread(target=srv.serve_forever,daemon=True); thread.start()
  with tempfile.TemporaryDirectory() as tmp:
   h.ROOT=pathlib.Path(tmp); h.started_at='test'; os.environ['E4_TEST_KEY']='local-only'; c={'url':f'http://127.0.0.1:{srv.server_port}', 'model':'mock','key_env':'E4_TEST_KEY','max_turns':8,'max_tokens':100,'timeout':5}
   rec=h.trial('mock','P2',0,c); self.assertTrue(rec['all_three']); self.assertEqual(rec['tool_calls'],5); self.assertEqual(len(rec['usage']),6)
  srv.shutdown(); srv.server_close()
if __name__=='__main__': unittest.main()

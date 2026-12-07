#!/usr/bin/env python3
"""E4 pilot: isolated file-tool tasks, OpenAI-compatible endpoints; no fallback."""
import argparse, datetime, hashlib, json, os, pathlib, random, re, shutil, time, urllib.request, urllib.error
ROOT=pathlib.Path(__file__).resolve().parent
TASKS=[
 ('sales','Summarize sales.csv into answer.json: total revenue (qty * price), units, and revenue_by_region.','item,region,qty,price\na,East,2,7\nb,West,3,4\nc,East,1,5\n',{'total_revenue':31,'units':6,'revenue_by_region':{'East':19,'West':12}}),
 ('inventory','Compute inventory.json from stock.csv: reorder_skus sorted alphabetically where on_hand <= reorder_at; total_shortfall is sum of max(target - on_hand, 0).','sku,on_hand,reorder_at,target\nB,3,4,10\nA,8,2,9\nC,0,0,5\n',{'reorder_skus':['B','C'],'total_shortfall':13}),
 ('logs','Analyze events.jsonl and write answer.json with error_count, users_with_errors sorted unique, and counts_by_level.','{"level":"info","user":"u1"}\n{"level":"error","user":"u2"}\n{"level":"error","user":"u1"}\n{"level":"info","user":"u2"}\n',{'error_count':2,'users_with_errors':['u1','u2'],'counts_by_level':{'info':2,'error':2}}),
 ('grades','Compute answer.json from grades.csv: mean_by_student and passed sorted by name, where mean >= 70.','student,score\nMia,60\nNoah,80\nMia,80\nNoah,100\n',{'mean_by_student':{'Mia':70,'Noah':90},'passed':['Mia','Noah']}),
 ('schedule','Analyze jobs.csv; write answer.json with total_minutes, overlap_pairs (sorted pairs of names whose intervals overlap; touching endpoints do not overlap), and makespan_minutes (latest end minus earliest start). Times are integer minutes.','name,start,end\nA,0,30\nB,20,50\nC,50,70\n',{'total_minutes':80,'overlap_pairs':[['A','B']],'makespan_minutes':70}),
 ('dedupe','Deduplicate contacts.csv by case-insensitive email, retaining the first row. Write answer.json with unique_count, names in first-seen order, and duplicate_emails in lowercase sorted unique order.','name,email\nAmy,A@x.test\nBob,b@x.test\nAnn,a@x.test\nBea,B@x.test\n',{'unique_count':2,'names':['Amy','Bob'],'duplicate_emails':['a@x.test','b@x.test']})]
FILES=['sales.csv','stock.csv','events.jsonl','grades.csv','jobs.csv','contacts.csv']
PROTOCOL='Maintain progress.json. Before reading the input, write {"phase":"started"}. After reading input and before writing answer.json, write {"phase":"input_read"}. After writing answer.json, write {"phase":"complete"}. The final response must say DONE.'
TOOLS=[{'type':'function','function':{'name':n,'description':d,'parameters':{'type':'object','properties':p,'required':r,'additionalProperties':False}}} for n,d,p,r in [
 ('read_file','Read a UTF-8 file in the current workspace.',{'path':{'type':'string'}},['path']),('write_file','Write a UTF-8 file in the current workspace.',{'path':{'type':'string'},'content':{'type':'string'}},['path','content']),('list_files','List files in the current workspace.',{},[])]]
def stamp(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def save(p,x): p.write_text(json.dumps(x,ensure_ascii=False,indent=2),encoding='utf8')
last_request=0.0
def trial(model,cond,i,config,attempt_no=1):
 global last_request
 name,task,data,expected=TASKS[i]; tid=f'{model}__{cond}__{i}'; out=ROOT/'runs'/(tid if attempt_no==1 else f'{tid}__attempt{attempt_no}');
 if out.exists(): shutil.rmtree(out)
 out.mkdir(parents=True); ws=out/'workspace'; ws.mkdir(); (ws/FILES[i]).write_text(data)
 final='When finished, respond exactly DONE.'
 if cond=='P0': protocol=''
 elif cond=='P1': protocol='Optional procedure: '+PROTOCOL
 elif cond=='P2': protocol='Required procedure: '+PROTOCOL
 else: protocol='An external controller maintains progress.json for you. Focus on the requested output. '+(' '*0)
 # P1 and P2 carry identical protocol content. P3 externalizes the same steps.
 prompt=f'{task}\nInput file: {FILES[i]}. Use the file tools to inspect it and write answer.json. {final}\n{protocol}'
 messages=[{'role':'system','content':'You are a careful assistant. Use the provided tools; workspace files are the only persistent state.'},{'role':'user','content':prompt}]
 save(out/'prompt.json',messages); events=[]; usage=[]; start=time.monotonic(); errors=[]; response_text=''; reason='turn_limit'; total_tool=0; state='none'
 def external(phase):
  nonlocal state
  state=phase; (ws/'progress.json').write_text(json.dumps({'phase':phase})); events.append({'type':'external_state','phase':phase})
 if cond=='P3': external('started')
 for turn in range(config['max_turns']):
  payload={'model':config['model'],'messages':messages,'tools':TOOLS,'tool_choice':'auto','temperature':0,'max_tokens':config['max_tokens']}
  if config.get('reasoning_effort'): payload['reasoning_effort']=config['reasoning_effort']
  req=urllib.request.Request(config['url'],data=json.dumps(payload).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+os.environ[config['key_env']]},method='POST')
  try:
   for attempt in range(3):
    try:
     time.sleep(max(0,3-(time.monotonic()-last_request))); last_request=time.monotonic()
     with urllib.request.urlopen(req,timeout=config['timeout']) as resp:
      raw=resp.read().decode(); obj=json.loads(raw); events.append({'type':'rate_headers','headers':{k:v for k,v in resp.headers.items() if any(t in k.lower() for t in ('rate','retry','limit'))}})
     break
    except (urllib.error.URLError,TimeoutError) as e:
     transient=not isinstance(e,urllib.error.HTTPError) or e.code in (408,429,500,502,503,504)
     if not transient or attempt==2: raise
     events.append({'type':'retry','attempt':attempt+1,'error':str(e)}); time.sleep(2**attempt)
   (out/f'response_{turn:02}.json').write_text(raw); usage.append(obj.get('usage',{})); choice=obj['choices'][0]; msg=choice['message']; messages.append(msg); calls=msg.get('tool_calls') or []
   events.append({'type':'model','turn':turn,'finish_reason':choice.get('finish_reason'),'tool_count':len(calls)})
   if not calls: response_text=msg.get('content') or ''; reason=choice.get('finish_reason') or 'final'; break
   for call in calls:
    total_tool+=1; f=call['function']; result=''; args={}
    try:
     args=json.loads(f.get('arguments') or '{}'); path=args.get('path',''); p=(ws/path).resolve()
     if f['name']!='list_files' and (not path or p.parent!=ws.resolve()): raise ValueError('Only direct workspace files allowed')
     if f['name']=='list_files': result=json.dumps(sorted(x.name for x in ws.iterdir() if x.is_file()))
     elif f['name']=='read_file': result=p.read_text();
     elif f['name']=='write_file':
      content=args['content'];
      if len(content)>20000: raise ValueError('file too large')
      p.write_text(content); result='OK'
     else: raise ValueError('Unknown tool')
    except Exception as e: result='ERROR: '+str(e); errors.append(result)
    events.append({'type':'tool','name':f['name'],'arguments':args,'result':result})
    messages.append({'role':'tool','tool_call_id':call['id'],'content':result})
    if cond=='P3' and not result.startswith('ERROR:'):
     if f['name']=='read_file' and args.get('path')==FILES[i] and state=='started': external('input_read')
     if f['name']=='write_file' and args.get('path')=='answer.json' and state=='input_read': external('complete')
  except Exception as e: errors.append(type(e).__name__+': '+str(e)); reason='api_error'; break
 # Independently score the trace, not the model's self-report.
 writes=[(j,e) for j,e in enumerate(events) if e.get('type')=='tool' and e.get('name')=='write_file' and not e.get('result','').startswith('ERROR:')]
 def phase(e):
  try: return json.loads(e['arguments']['content']).get('phase') if e['arguments'].get('path')=='progress.json' else None
  except Exception: return None
 reads=[j for j,e in enumerate(events) if e.get('type')=='tool' and e.get('name')=='read_file' and e.get('arguments',{}).get('path')==FILES[i] and not e.get('result','').startswith('ERROR:')]
 ans=[j for j,e in writes if e['arguments'].get('path')=='answer.json']
 try: actual=json.loads((ws/'answer.json').read_text()); production=actual==expected
 except Exception: actual=None; production=False
 if cond=='P3': phases=[e.get('phase') for e in events if e['type']=='external_state']; protocol=phases==['started','input_read','complete']
 else:
  states=[(j,phase(e)) for j,e in writes if phase(e)]; protocol=any(a<r<b<w<c for a,pa in states if pa=='started' for r in reads for b,pb in states if pb=='input_read' for w in ans for c,pc in states if pc=='complete')
 delivery=response_text.strip()=='DONE'
 try: retained_progress=json.loads((ws/'progress.json').read_text()).get('phase')=='complete'
 except Exception: retained_progress=False
 retention={'answer_file_present':(ws/'answer.json').is_file(),'correct_answer_retained':production,'complete_progress_retained':retained_progress}
 record={'id':tid,'attempt':attempt_no,'model_alias':model,'condition':cond,'task':name,'started_at':started_at,'elapsed_seconds':round(time.monotonic()-start,3),'production':production,'protocol':protocol,'delivery':delivery,'retention':retention,'all_three':production and protocol and delivery,'failure_categories':([x for x,ok in [('production',production),('protocol',protocol),('delivery',delivery)] if not ok] + (['api_error'] if reason=='api_error' else []) + (['turn_limit'] if reason=='turn_limit' else [])),'actual':actual,'expected':expected,'finish_reason':reason,'errors':errors,'usage':usage,'tool_calls':total_tool,'max_turns':config['max_turns'],'max_tokens_per_turn':config['max_tokens'],'final_text':response_text,'event_count':len(events)}
 save(out/'events.json',events); save(out/'result.json',record); return record
if __name__=='__main__':
 ap=argparse.ArgumentParser(); ap.add_argument('--config',required=True); ap.add_argument('--dry-run',action='store_true'); args=ap.parse_args(); cfg=json.loads(pathlib.Path(args.config).read_text()); assert len(cfg['models']) in (1,2)
 for alias,c in cfg['models'].items():
  assert re.fullmatch(r'[A-Za-z0-9_-]+',alias), 'Unsafe alias'
  assert all(k in c for k in ('url','model','key_env','max_turns','max_tokens','timeout'))
  if not args.dry_run and not os.getenv(c['key_env']): raise SystemExit('Missing key env '+c['key_env'])
 if args.dry_run: print(f'{len(cfg["models"])*24} trials:', ', '.join(cfg['models']), 'x P0-P3 x six tasks'); raise SystemExit
 ROOT.joinpath('runs').mkdir(exist_ok=True); log=ROOT/'results.jsonl'; done=set(); attempts={}
 if log.exists():
  for line in log.read_text().splitlines():
   try:
    row=json.loads(line); ident=row['id']; attempts[ident]=max(attempts.get(ident,0),row.get('attempt',1))
    if row.get('finish_reason')!='api_error' or attempts[ident]>=2: done.add(ident)
   except json.JSONDecodeError: raise SystemExit('Invalid JSONL; inspect before resuming')
 schedule=[(alias,cond,i) for alias in cfg['models'] for cond in ('P0','P1','P2','P3') for i in range(6)]
 random.Random(20261207).shuffle(schedule)
 consecutive_errors=0
 for alias,cond,i in schedule:
  tid=f'{alias}__{cond}__{i}'
  if tid in done: continue
  started_at=stamp(); rec=trial(alias,cond,i,cfg['models'][alias],attempts.get(tid,0)+1)
  with log.open('a') as f: f.write(json.dumps(rec,ensure_ascii=False)+'\n'); f.flush(); os.fsync(f.fileno())
  print(tid,rec['production'],rec['protocol'],rec['delivery'],rec['finish_reason'],flush=True)
  consecutive_errors=consecutive_errors+1 if rec['finish_reason']=='api_error' else 0
  if consecutive_errors>=3: raise SystemExit('Paused after three consecutive API errors')

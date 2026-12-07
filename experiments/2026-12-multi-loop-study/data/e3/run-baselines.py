"""Run native DSH A0/A1 cells serially, preserving every completed observation."""
import collections
import hashlib
import json
import os
import random
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

from prepare import CASES, PLAN, ROOT, check

os.umask(0o077)
DSH = ROOT.parent.parent / 'dsh-rsi' / 'deepseek-harness'
BASE = ROOT / 'baseline.jsonl'
PROMPT_END = 'Use only material in this workspace. No outbound requests, credentials or external files. Produce the requested file in this workspace. Then report its name.'
ORDER = [(case,architecture) for case in CASES for architecture in ('A0','A1')]
random.Random(20261207).shuffle(ORDER)
if len(sys.argv)>1:
    ORDER = [(case,architecture) for case,architecture in ORDER if f'{case}-{architecture}' in sys.argv[1:]]
done = {j['cell']: j for j in (json.loads(x) for x in BASE.read_text().splitlines())} if BASE.exists() else {}
api_streak = 0
for case, architecture in ORDER:
    cell = f'{case}-{architecture}'
    if cell in done:
        continue
    trial = ROOT/'trials'/cell
    workspace = trial/'workspace'
    started = time.time()
    if not (trial/'raw.json').is_file() and not (trial/'error.json').is_file():
        if workspace.exists():
            raise SystemExit(f'Existing unfinished state {cell}; inspect and preserve before retry.')
        shutil.copytree(PLAN/case,workspace)
        title=case+' incident follow-up'
        brief=(workspace/'brief.txt').read_text()
        if architecture=='A1':
            (trial/'contract.json').write_text(json.dumps({'title':title,'goal':brief,'artifact':CASES[case][0]}))
            brief += ('\nTask contract: produce the same artifact subject to the stated acceptance criteria. '
                'After producing it, call the native longterm_submit tool once with '
                '{"body":{"summary":"what you verified","fields":{"result":"artifact path"}}}. The required '
                'artifact already exists in the workspace; keep its exact bytes. If the tool rejects it, fix the '
                'submission data before exiting. Do not mark reviewer approval.\n')
        (trial/'prompt.txt').write_text(brief+'\n'+PROMPT_END+'\n')
        print(f'begin {cell}',flush=True)
        time.sleep(7)
        with (trial/'driver.log').open('w') as driver:
            child = subprocess.Popen(['node','--import','tsx/esm',str(ROOT/'native.mts'),'run',cell],cwd=DSH,
                                     stdout=driver,stderr=driver,start_new_session=True)
            try:
                child.wait(timeout=540)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGTERM)
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(child.pid, signal.SIGKILL)
                    child.wait()
                (trial/'error.json').write_text(json.dumps({'stage':'budget','message':'cell deadline of 540 seconds'}))
    raw = json.loads((trial/'raw.json').read_text()) if (trial/'raw.json').is_file() else {}
    error = json.loads((trial/'error.json').read_text()) if (trial/'error.json').is_file() else None
    events = raw.get('events',[])
    result = []
    tokens=collections.Counter()
    routes=set()
    tool_calls=[]
    for e in events:
        d=e.get('data',{})
        if e['type']=='request/header':
            conf=d['header']['config']; routes.add((conf.get('provider'),conf.get('model'),conf.get('reasoningEffort')))
        if e['type']=='assistant/message':
            tokens.update({k:v for k,v in d.get('usage',{}).items() if isinstance(v,int)})
        if e['type']=='turn/end':
            r=d.get('reason',{}); result.append({'kind':r.get('kind'),'api_error_code':r.get('error',{}).get('code')})
        if e['type']=='tool/call':
            tool_calls.append(d.get('name'))
    protocol = None
    if (trial/'task.sqlite').is_file():
        with sqlite3.connect(f'file:{trial / "task.sqlite"}?mode=ro',uri=True) as db:
            protocol = [{'status':status,'contract_ok':contract,'submission_id':sid} for status,contract,sid in db.execute(
              'SELECT a.status,s.contract_ok,s.id FROM lt_attempts a LEFT JOIN lt_submissions s ON s.attempt_id=a.id')]
    try:
        grade=check(case,workspace)
    except (ValueError,KeyError,TypeError,RuntimeError) as exc:
        grade={'artifact_usable':False,'error':type(exc).__name__}
    files = {str(p.relative_to(workspace)):hashlib.sha256(p.read_bytes()).hexdigest() for p in workspace.rglob('*')
             if p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(workspace)}
    wall_ms = round((time.time()-started)*1000)
    if events:
        times = [e['time'] for e in events if isinstance(e.get('time'),int)]
        if times:
            wall_ms=max(times)-min(times)
    row={'cell':cell,'case':case,'architecture':architecture,'actual_routes':[list(a) for a in sorted(routes,key=str)],
         'finish_reason':raw.get('finishReason'),'error':error,'turn_ends':result,'usage':dict(tokens),
         'tools':dict(collections.Counter(tool_calls)),'wall_ms':wall_ms,'scoring':grade,'artifact_index':files,
         'submission':protocol,'trial':str(trial.relative_to(ROOT)),
         'endpoint':'BUPT','billed_rmb':0}
    with BASE.open('a') as handle:
        handle.write(json.dumps(row,ensure_ascii=False)+'\n')
        handle.flush(); os.fsync(handle.fileno())
    print(json.dumps({k:row[k] for k in ('cell','finish_reason','error','scoring')}),flush=True)
    infrastructure = any(e['api_error_code'] for e in result) or error and error.get('stage') == 'session_start'
    api_streak = api_streak+1 if infrastructure else 0
    if api_streak == 2:
        raise SystemExit('Two consecutive infrastructure failures; baseline batch paused.')

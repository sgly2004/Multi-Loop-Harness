"""Compose a resumable cell index from baseline JSONL and isolated native host records."""
import collections
import hashlib
import json
import os
import subprocess
from pathlib import Path

from prepare import CASES, ROOT, check

os.umask(0o077)
baseline = ROOT/'baseline.jsonl'
observed = {r['cell']:r for r in map(json.loads, baseline.read_text().splitlines())} if baseline.exists() else {}
def host_cell(case, arch):
    directory=ROOT/f'host-{arch}-{case}-run'
    result_file=directory/'result.json'
    if not result_file.is_file():
        # Preserve a prior deadline attempt if the canonical run dir was archived for retry.
        archived=ROOT/f'host-{arch}-{case}-run-deadline1'/'result.json'
        if not directory.exists() and archived.is_file():
            prior=json.loads(archived.read_text())
            if prior.get('timed_out'):
                return {'status':'deadline','raw':str(archived.relative_to(ROOT)),'status_details':{'goal':prior.get('goal'),'task':prior.get('task')},'prior_attempt':'deadline1','note':'canonical path free for retry; deadline evidence retained'}
        return {'status':'running_or_incomplete' if directory.exists() else 'not_started'}
    result=json.loads(result_file.read_text())
    workspace=directory/'workspace'
    native=list((directory/'home'/'sessions').glob('*/*/*.zstd'))
    route=collections.Counter()
    tokens=collections.Counter()
    tools=collections.Counter()
    terminals=collections.Counter()
    api_errors=collections.Counter()
    retries=collections.Counter()
    ids=set()
    for path in native:
        for line in subprocess.check_output(['zstd','-qdc',str(path)]).splitlines():
            e=json.loads(line)
            d=e.get('data',{})
            if e['type']=='session':
                ids.add(e['id'])
            elif e['type']=='request/header':
                c=d['header']['config']
                route[(c.get('provider'),c.get('model'),c.get('reasoningEffort'))]+=1
            elif e['type']=='assistant/message':
                tokens.update({k:v for k,v in (d.get('usage') or {}).items() if isinstance(v,int)})
            elif e['type']=='tool/call':
                tools[d.get('name','unknown')]+=1
            elif e['type']=='turn/end':
                r=d['reason']
                terminals[r['kind']]+=1
                if r['kind']=='error':
                    api_errors[r.get('error',{}).get('code','unknown')]+=1
            elif e['type']=='llm/retry':
                retries[d.get('failure',{}).get('code','unknown')]+=1
    try:
        score=check(case,workspace)
    except (ValueError,KeyError,TypeError,RuntimeError) as err:
        score={'error':type(err).__name__}
    files={str(p.relative_to(workspace)):hashlib.sha256(p.read_bytes()).hexdigest() for p in workspace.rglob('*')
           if p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(workspace)}
    wall_ms=result.get('elapsed_ms')
    out={'status':'deadline' if result.get('timed_out') else 'terminal','raw':str(result_file.relative_to(ROOT)),
            'status_details':{'goal':result.get('goal'),'task':result.get('task')}, 'raw_session_logs':[str(p.relative_to(ROOT)) for p in native],
            'actual_routes':[{'provider':p,'model':m,'reasoning_effort':e,'headers':n} for (p,m,e),n in route.items()],
            'native_session_ids':sorted(ids),'usage':dict(tokens),'tools':dict(tools),'wall_ms':wall_ms,'terminal_turns':dict(terminals),
            'api_errors':dict(api_errors),'api_retries':dict(retries),'artifact_index':files,'scoring':score}
    archived=ROOT/f'host-{arch}-{case}-run-deadline1'/'result.json'
    if archived.is_file():
        prior=json.loads(archived.read_text())
        out['prior_attempts']=[{
            'id':'deadline1',
            'raw':str(archived.relative_to(ROOT)),
            'timed_out':bool(prior.get('timed_out')),
            'goal':prior.get('goal'),
            'task':prior.get('task'),
            'n_runs':len(prior.get('runs') or []),
        }]
        out['note']='current canonical result retained; earlier deadline attempt preserved beside it'
    return out
cells=[]
for case in CASES:
    for arch in ('A0','A1','A2','A3'):
        key=f'{case}-{arch}'
        if arch in ('A2','A3'):
            measured=host_cell(case,arch)
        elif key in observed:
            measured={'status':'terminal',**observed[key]}
        else:
            measured={'status':'running_or_incomplete' if (ROOT/'trials'/key).exists() else 'not_started'}
        cells.append({'cell':key,'case':case,'architecture':arch,'model':'bupt/deepseek-v4-flash',**measured})
        cells.append({'cell':f'{key}-OTHER','case':case,'architecture':arch,'model':None,'status':'unauthorized_model'})
ledger={'planned':32,'counts':dict(collections.Counter(r['status'] for r in cells)),'cells':cells}
temp=ROOT/'matrix.json.tmp'
temp.write_text(json.dumps(ledger,ensure_ascii=False,indent=2)+'\n')
temp.replace(ROOT/'matrix.json')
print(ledger['counts'])

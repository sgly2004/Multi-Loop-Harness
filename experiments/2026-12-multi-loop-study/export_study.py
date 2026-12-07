"""Export retained measurements and selected evidence from a local study directory."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import zipfile

args = argparse.ArgumentParser(description=__doc__)
args.add_argument('source', type=Path)
args.add_argument('output', type=Path)
params = args.parse_args()
source = params.source.resolve()
output = params.output.resolve()
if output == source or output.is_relative_to(source):
    args.error('Use a separate output directory.')
workspace = str(source.parent)
home = str(Path.home())
credential_rules = [
    re.compile(r'(?i)\b(?:sk-(?:proj-)?[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|ak-[a-z0-9]{20,}|xox[baprs]-[a-z0-9-]{16,})\b'),
    re.compile(r'(?i)\bBearer\s+[a-z0-9._~+/-]{12,}={0,2}'),
    re.compile(r'(?i)(?:api[_-]?key|access[_-]?token|client[_-]?secret|authorization|password)\s*["\x27]?\s*[:=]\s*["\x27][a-z0-9._~+/=-]{12,}["\x27]'),
    re.compile(r'(?i)\beyJ[a-z0-9_-]{12,}\.eyJ[a-z0-9_-]{12,}\.[a-z0-9_-]{12,}\b'),
]
known = set()
env_file = source.parent/'dsh-rsi/.dsh-home/experiment-llm.env'
if env_file.is_file():
    for line in env_file.read_text().splitlines():
        if '=' in line:
            name,value = line.split('=',1)
            if any(x in name.upper() for x in ('KEY','SECRET','TOKEN','PASSWORD')):
                value = value.strip().strip('\"\x27')
                if len(value)>10:
                    known.add(value)
private_home = re.compile(r'/(?:Users|home)/[A-Za-z0-9._-]+(?=/|\b)')
internal_urls = re.compile(r'(?i)https?://(?:10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|[^/\s"\x27]*\.bupt\.edu\.cn)(?::\d+)?')
memory_xml = re.compile(r'(?is)<memory-context>.*?</memory-context>')

def clean_string(value):
    for key in known:
        value = value.replace(key,'[redacted credential]')
    for rule in credential_rules:
        value = rule.sub('[redacted credential]',value)
    value = memory_xml.sub('[redacted unrelated memory]',value)
    value = value.replace(workspace,'$WORKSPACE').replace(home,'$HOME')
    return private_home.sub('$HOME',internal_urls.sub('http://[local-service]',value))

def clean(value):
    if isinstance(value,str):
        return clean_string(value)
    if isinstance(value,list):
        return [clean(v) for v in value]
    if isinstance(value,dict):
        return {clean_string(k):clean(v) for k,v in value.items()}
    return value

def target(rel):
    p=output/rel
    p.parent.mkdir(parents=True,exist_ok=True)
    return p

def write(rel,value):
    target(rel).write_text(json.dumps(clean(value),ensure_ascii=False,indent=2)+'\n')

def write_rows(rel,values,compress=False):
    path=target(rel)
    opener=gzip.open if compress else open
    with opener(path,'wt',encoding='utf8') as out:
        for v in values:
            out.write(json.dumps(clean(v),ensure_ascii=False,separators=(',',':'))+'\n')

def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line]

def copy(path,rel=None):
    rel=rel or path.relative_to(source)
    if path.suffix=='.pptx':
        with zipfile.ZipFile(path) as deck:
            for name in deck.namelist():
                if name.endswith(('.xml','.rels')):
                    content=deck.read(name).decode()
                    if any(rule.search(content) for rule in credential_rules) or any(k in content for k in known) or private_home.search(content):
                        raise ValueError(f'Review private content in {rel}')
        shutil.copyfile(path,target(rel))
    else:
        target(rel).write_text(clean_string(path.read_text()))

def project_event(e,public_outputs=False):
    t=e.get('type','')
    data=e.get('data') or {}
    result={k:e[k] for k in ('session_id','seq','time','type') if k in e}
    if t=='session':
        result.update({k:e[k] for k in ('id','version','createdAt','parentSession','origin','delegationDepth') if k in e})
    elif t=='request/header':
        cfg=data.get('header',{}).get('config',{})
        result['data']={k:cfg[k] for k in ('provider','model','reasoningEffort','maxTokens') if k in cfg}
    elif t=='assistant/message':
        result['data']={k:data[k] for k in ('turn','step','usage','interrupted') if k in data}
        if public_outputs:
            result['visible_text']=[b.get('text','') for b in data.get('message',{}).get('content',[]) if b.get('type')=='text']
    elif t=='turn/end':
        reason=data.get('reason') or {}
        result['data']={'turn':data.get('turn'),'kind':reason.get('kind'),
                        'error_code':(reason.get('error') or {}).get('code')}
    elif t=='tool/result':
        result['data']={'id':(data.get('message') or {}).get('toolCallId'),
                        'error_code':(data.get('error') or {}).get('code'),
                        'is_error':(data.get('message') or {}).get('isError')}
    elif t.startswith(('request/context','tool/call','step/','turn/','llm/retry','compaction/','schedule/','model/selection')):
        result['data']={k:data[k] for k in ('turn','step','name','callId','provider','model','reasoningEffort','contextWindow',
            'retry','delayMs','durationMs','shadowedTokenCount','operation') if k in data}
        if t=='llm/retry':
            result['data']['error_code']=(data.get('failure') or {}).get('code')
    else:
        return None
    return result

def projected(events,public_outputs=False):
    return [v for e in events if (v:=project_event(e,public_outputs)) is not None]

def slim_run(r):
    return {k:r[k] for k in ('id','task_id','attempt_id','session_id','model_route','role','state',
        'started_at','ended_at','last_event','prompt_sha','trace_json') if k in r}

for name in ('RELATED-WORK.md','integration-tests.txt','e2-eval-standard.json','e2-first-batch-status.json',
             'e2-ab-c-investigation.json','open-design-baseline-sha256.txt','open-design-fix.patch','e1/audit.py','e1/adjudicate.py',
             'e1/summary.json','e1/adjudication-summary.json','e3/analysis-A3-attempts.json','e2-runners/native-c.mjs'):
    copy(source/name)
write('e1/public-cost-rows.json',{k:v['content'] for k,v in json.loads((source/'e1/cost-gist.json').read_text())['files'].items()})
e1=[]
for s in rows(source/'e1/adjudicated.jsonl'):
    row={k:s[k] for k in ('lt','attempt_id','logical_session_id','task_id','identifier','title','contract_version',
        'model_route','attempt_status','started_at','ended_at','submission_id','contract_ok','review_verdict','cohort',
        'folder','ranges','tools','request_routes','observable_message_usage_sums','cost_rows_by_session',
        'classification','basis','end_state_coverage','evidence_sequences','zero_byte_historical_files') if k in s}
    role=json.loads(s['executor_json'])
    row['output_contract']=role.get('outputContract')
    row['terminal']=[{**{k:e[k] for k in ('kind','seq','session_id') if k in e},
                        'error_code':(e.get('error') or {}).get('code')} for e in s['terminal']]
    row['runs']=[slim_run(r) for r in s['runs']]
    row['artifact_index']=[{**a,'availability':'local_original'} for a in s['artifacts']+s['trace_write_blobs']]
    rel=Path('e1')/s['folder']/'events.jsonl.gz'
    write_rows(rel,projected(json.loads((source/'e1'/s['folder']/'event-window.json').read_text())),True)
    row['event_window']=str(rel)
    e1.append(row)
write_rows('e1/adjudicated.jsonl',e1)

for arm in ('e2-ab-native','e2-native-c','e2-native-d','e2-f-controls'):
    index=[]
    for row in rows(source/arm/'index.jsonl'):
        tid=row['trialId']
        trial=source/arm/tid
        path=trial/'raw.json'
        record=json.loads(path.read_text())
        results=record.pop('results',None)
        if isinstance(results,dict):
            record['results']={k:results[k] for k in ('sessionId','finishReason') if k in results}
            if arm=='e2-native-d':
                record['results']['finalResponse']=results.get('finalResponse')
            record['results']['events']=projected(results.get('events',[]),arm=='e2-native-d')
        if arm=='e2-native-c' and isinstance(record.get('submission'),dict):
            record['submission']={k:record['submission'][k] for k in ('id','status') if k in record['submission']}
        if isinstance(record.get('error'),str):
            record['error']='See failure_class, native event error codes and local original'
        for k in ('history','prompt','promptRaw','nativeProbe'):
            record.pop(k,None)
        raw_rel=Path(arm)/tid/'raw.json'
        write(raw_rel,record)
        index.append({**row,'raw':str(raw_rel)})
        if arm in ('e2-native-d','e2-f-controls'):
            for artifact in (trial/'workspace').rglob('*'):
                if artifact.is_file() and not artifact.is_symlink() and not any(p.startswith('.') for p in artifact.relative_to(trial/'workspace').parts):
                    if artifact.suffix.lower() in ('','.md','.txt','.json','.jsonl') and artifact.name!='candidate.json':
                        copy(artifact)
    write_rows(Path(arm)/'index.jsonl',index)
for f in sorted((source/'e2-manifests').glob('*.json')):
    record=json.loads(f.read_text())
    write(f.relative_to(source),{k:record[k] for k in ('strategy','provenance','source','title','objective','contract','files') if k in record})

for path in (source/'e3').iterdir():
    if path.is_file() and path.suffix in ('.mts','.mjs','.py','.json','.jsonl','.yml'):
        copy(path)
for path in (source/'e3/instances').rglob('*'):
    if path.is_file():
        copy(path)
e3_dirs=list((source/'e3/trials').glob('*-A[01]'))+list((source/'e3').glob('host-*-run'))+[source/'e3/host-A3-analysis-run-deadline1']
for trial in e3_dirs:
    if 'bootstrap' in trial.name:
        continue
    rel=trial.relative_to(source)
    for name in ('prompt.txt','contract.json','independent-score.json','visual-review.json','request.json','boot.json','result.json','error.json','ARCHIVE.json'):
        f=trial/name
        if f.is_file():
            if name=='result.json' and trial.name.startswith('host-'):
                record=json.loads(f.read_text())
                record['runs']=[slim_run(r) for r in record.get('runs',[])]
                write(f.relative_to(source),record)
            else:
                copy(f)
    raw=trial/'raw.json'
    if raw.is_file():
        data=json.loads(raw.read_text())
        write(raw.relative_to(source),{'sessionId':data.get('sessionId'),'finalResponse':data.get('finalResponse'),
            'finishReason':data.get('finishReason'),'events':projected(data.get('events',[]),True)})
    native_index=[]
    for log in sorted((trial/'home/sessions').glob('*/*/*.zstd')):
        raw_events=subprocess.check_output(['zstd','-qdc',str(log)]).splitlines()
        dest=rel/'session-events'/(log.parent.name+'.jsonl.gz')
        write_rows(dest,projected((json.loads(x) for x in raw_events),True),True)
        native_index.append(str(dest))
    if native_index:
        write(rel/'session-events-index.json',native_index)
    for f in (trial/'workspace').iterdir():
        if f.is_file() and f.name in ('briefing.pptx','generate_briefing.js','memo.json','parse_cost.py','findings.json','summary'):
            copy(f)
for name in ('README.md','SUMMARY.md','harness.py','test_harness.py','config.example.json','config.json','results.jsonl','ledger.json'):
    copy(source/'e4'/name)
for f in (source/'e4/runs').rglob('*'):
    if f.is_file() and not f.is_symlink() and f.suffix in ('.json','.csv','.txt','.tsv','.jsonl'):
        copy(f)

# The original matrix links to private native-home files; resolve each published trace index.
matrix_path=output/'e3/matrix.json'
matrix=json.loads(matrix_path.read_text())
for cell in matrix['cells']:
    if 'raw_session_logs' in cell:
        source_logs=cell.pop('raw_session_logs')
        cell['original_native_log_count']=len(source_logs)
        trial=Path(cell['raw']).parent
        index=output/'e3'/trial/'session-events-index.json'
        if index.is_file():
            cell['published_session_events_index']=str(index.relative_to(output))
write('e3/matrix.json',matrix)

entries=[]
for item in sorted(output.rglob('*')):
    if item.is_file() and item.name!='FILES.json':
        content=item.read_bytes()
        entries.append({'path':str(item.relative_to(output)),'size':len(content),'sha256':hashlib.sha256(content).hexdigest()})
write('FILES.json',entries)
print(f'{len(entries)} exported files; {len(e1)} E1 records')

"""Recover LT-0019..0028 evidence without inferring past state from current files."""
import collections
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
from functools import lru_cache
from pathlib import Path

os.umask(0o077)
ROOT = Path(__file__).resolve().parent
SOURCE = ROOT.parent.parent / 'dsh-rsi' / '.dsh-home'
GIST = 'https://gist.github.com/sgly2004/61881c35b29f51e14ec1347b47cf9117'
SEED = 'LT-e1-20261207-v1'
CON = sqlite3.connect(f'file:{ROOT / "history.sqlite"}?mode=ro', uri=True)
CON.row_factory = sqlite3.Row
SESSIONS = {p.parent.name: p for p in (SOURCE / 'sessions').glob('*/*/session.v4.jsonl.zstd')}

def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + '\n')

def digest(data):
    return hashlib.sha256(data).hexdigest()

def payload(text, default):
    return json.loads(text) if text is not None else default

def events(session):
    if session not in SESSIONS:
        return []
    raw = subprocess.check_output(['zstd', '-qdc', str(SESSIONS[session])])
    return [json.loads(line) for line in raw.splitlines() if line]

def stage_rank(row):
    return digest(f'{SEED}/{row["attempt_id"]}'.encode())

def select(rows, count):
    groups = collections.defaultdict(list)
    for row in sorted(rows, key=stage_rank):
        groups[row['lt']].append(row)
    seen_tasks = set()
    chosen = []
    for unique_task in (True, False):
        while len(chosen) < count:
            before = len(chosen)
            for name in sorted(groups):
                pool = groups[name]
                index = next((i for i, row in enumerate(pool)
                              if not unique_task or row['task_id'] not in seen_tasks), None)
                if index is None:
                    continue
                row = pool.pop(index)
                chosen.append(row)
                seen_tasks.add(row['task_id'])
                if len(chosen) == count:
                    break
            if len(chosen) == before:
                break
    return chosen

def historical_artifacts(directory, workspace, expected):
    results = []
    if not workspace.is_dir():
        return results
    for name, evidence in expected.items():
        match = re.fullmatch(r'file:([a-f0-9]{64}):(\d+)', evidence) if isinstance(evidence, str) else None
        candidate = (workspace / name).resolve()
        saved = {'path': name, 'historical_evidence': evidence, 'status': 'UNKNOWN'}
        if match and candidate.is_relative_to(workspace) and candidate.is_file():
            expected_sha, size = match[1], int(match[2])
            if candidate.stat().st_size == size:
                data = candidate.read_bytes()
                if digest(data) == expected_sha:
                    target = directory / 'files' / expected_sha
                    target.parent.mkdir(exist_ok=True)
                    target.write_bytes(data)
                    saved.update(status='EXACT_HISTORICAL_SHA256', blob=str(target.relative_to(ROOT)))
        results.append(saved)
    return results

def error_code(reason):
    return reason.get('error', {}).get('code')

def detailed_attempt(row, cohort, index, cost):
    folder = ROOT / 'samples' / f'{cohort}-{index:02d}'
    folder.mkdir(exist_ok=True, parents=True)
    runs = [dict(r) for r in CON.execute('SELECT * FROM lt_runs WHERE attempt_id=? ORDER BY started_at,rowid',
                                         (row['attempt_id'],))]
    seen = {}
    ranges = []
    log_index = {}
    for run in runs:
        sid = run['session_id']
        if sid not in SESSIONS:
            continue
        if sid not in log_index:
            target = ROOT / 'session-logs' / f'{sid}.jsonl.zstd'
            target.parent.mkdir(exist_ok=True)
            if not target.exists():
                shutil.copyfile(SESSIONS[sid], target)
            log_index[sid] = str(target.relative_to(ROOT))
        trace = payload(run['trace_json'], {})
        lo, hi = trace.get('fromSeq'), trace.get('toSeq')
        selected = []
        for event in events(sid):
            seq, when = event.get('seq'), event.get('time')
            if seq is None or not isinstance(when, int):
                continue
            if lo is not None and hi is not None and not lo <= seq <= hi:
                continue
            if when < run['started_at'] - 1000 or (run['ended_at'] is not None and when > run['ended_at'] + 1000):
                continue
            seen[(sid, seq)] = {'session_id': sid, **event}
            selected.append(seq)
        ranges.append({'run_id': run['id'], 'session_id': sid, 'trace_range': [lo,hi],
                       'matching_events': len(selected), 'basis': 'run_window_and_pointer' if lo is not None else 'run_window'})
    span = sorted(seen.values(), key=lambda e: (e['time'], e['seq']))
    calls = [e for e in span if e['type'] == 'tool/call']
    ends = [e for e in span if e['type'] == 'turn/end']
    outputs = [e for e in span if e['type'] in ('assistant/message','tool/result','turn/end')]
    dump(folder / 'last-events.json', outputs[-16:])
    dump(folder / 'event-window.json', span)
    route = collections.Counter()
    for e in span:
        if e['type'] == 'request/header':
            config = e['data']['header']['config']
            route[(config.get('provider'),config.get('model'),config.get('reasoningEffort'))] += 1
    usage = [e['data']['usage'] for e in span if e['type']=='assistant/message' and e['data'].get('usage')]
    counters = {k: sum(u[k] for u in usage if k in u) for k in sorted({k for u in usage for k,v in u.items() if isinstance(v,int)})}
    contract_inputs = [e for e in span if e['type']=='user/message' and
                       any('Agent lead sent a message' in c.get('text','') or 'longterm_submit' in c.get('text','')
                           for c in e['data'].get('content',[]) if isinstance(c, dict))]
    artifacts = historical_artifacts(folder, Path(row['workspace']).resolve(), payload(row['artifact_evidence'], {}))
    kinds = collections.Counter(e['data']['name'] for e in calls)
    requested_products = set(kinds) - {'longterm_submit','skill','longterm_get','list_subagent_models'}
    terminal = [{**e['data']['reason'], 'seq':e['seq'], 'session_id':e['session_id']} for e in ends]
    assistant_text = [block.get('text','') for e in span if e['type']=='assistant/message'
                      for block in e['data'].get('message',{}).get('content',[]) if block.get('type') == 'text']
    if cohort == 'failure' and row['contract_ok'] == 0 and row['submission_id']:
        classification, basis = 'F4','Recorded submission rejected as contract-invalid; its substantive quality is scored separately.'
    elif (cohort == 'failure' and ends and not requested_products and not assistant_text
          and all(reason.get('kind') == 'error' for reason in terminal)):
        classification, basis = 'F0','Observed error-only ending, no production tool call or assistant response in execution window.'
    else:
        classification, basis = 'UNKNOWN','Substantive state requires artifact or trace adjudication.'
    meta = {**dict(row), 'cohort':cohort, 'folder':str(folder.relative_to(ROOT)), 'runs':runs,
            'session_logs':log_index,'ranges':ranges,'original_contract_events': contract_inputs,
            'artifacts':artifacts,'tools':dict(kinds),'terminal':terminal,
            'request_routes':[{'provider':a,'model':b,'reasoning_effort':c,'headers':n} for (a,b,c),n in route.items()],
            'observable_message_usage_sums':counters,
            'cost_rows_by_session': {sid:cost[sid] for sid in log_index if sid in cost},
            'classification':classification,'basis':basis}
    dump(folder / 'sample.json',meta)
    return meta

rows = [dict(r) for r in CON.execute("""
SELECT m.long_term_id lt, a.id attempt_id, a.session_id logical_session_id, t.id task_id, t.identifier,
       t.title, t.description task_description_at_db_snapshot, m.objective,m.rationale,m.executor_json,
       m.reviewer_json,m.contract_version,m.metrics_json,m.verification_plan,m.kind,
       a.model_route,a.status attempt_status,a.started_at,a.ended_at,g.workspace,
       s.id submission_id,s.contract_ok,s.body_json submission_body,s.evidence_json artifact_evidence,
       rs.verdict review_verdict,rs.defects_json review_defects,rs.verification_json review_verification
FROM lt_attempts a JOIN lt_task_meta m ON m.task_id=a.task_id JOIN tasks t ON t.id=a.task_id
JOIN lt_goals g ON g.id=m.long_term_id
LEFT JOIN lt_submissions s ON s.attempt_id=a.id LEFT JOIN lt_reviews rs ON rs.submission_id=s.id
WHERE m.long_term_id BETWEEN 'LT-0019' AND 'LT-0028' AND a.role='executor' AND a.ended_at IS NOT NULL
""")]
cost = {}
for name, file in json.loads((ROOT / 'cost-gist.json').read_text())['files'].items():
    for line in file['content'].splitlines():
        if '\tturns=' in line:
            cost[line.split('\t',1)[0]] = {'url':GIST + '#file-' + name.lower().replace('.','-'), 'row':line}
failures = [r for r in rows if r['attempt_status']!='submitted']
controls = [r for r in rows if r['attempt_status']=='submitted' and r['contract_ok']==1]
invalid = sorted([r for r in failures if r['contract_ok']==0], key=stage_rank)
picked = invalid + select([r for r in failures if r not in invalid], 40-len(invalid))
samples = [detailed_attempt(row, cohort, i, cost) for cohort, chosen in
           [('failure',picked), ('control',select(controls,20))] for i,row in enumerate(chosen,1)]
with (ROOT / 'samples.jsonl').open('w') as out:
    for sample in samples:
        out.write(json.dumps(sample,ensure_ascii=False)+'\n')
summary = {
    'population':{'failures':len(failures),'normal_submissions':len(controls)},
    'selected':dict(collections.Counter(s['cohort'] for s in samples)),
    'requested_routes':dict(collections.Counter(f'{r["provider"]}/{r["model"]}/{r["reasoning_effort"]}' for s in samples for r in s['request_routes'])),
    'by_historical_status':dict(collections.Counter(s['attempt_status'] for s in samples)),
    'failure_classification':dict(collections.Counter(s['classification'] for s in samples if s['cohort']=='failure')),
    'with_native_session_log':sum(bool(s['session_logs']) for s in samples),
    'with_timed_native_events':sum(any(r['matching_events'] for r in s['ranges']) for s in samples),
    'with_original_contract_messages':sum(bool(s['original_contract_events']) for s in samples),
    'with_historical_verified_files':sum(any(a['status']=='EXACT_HISTORICAL_SHA256' for a in s['artifacts']) for s in samples),
    'terminal_api_errors':dict(collections.Counter(error_code(e) or 'untyped' for s in samples for e in s['terminal'] if e['kind']=='error')),
    'cost_rows_with_session_match':sum(bool(s['cost_rows_by_session']) for s in samples),
}
dump(ROOT / 'summary.json',summary)
print(json.dumps(summary,ensure_ascii=False,indent=2))

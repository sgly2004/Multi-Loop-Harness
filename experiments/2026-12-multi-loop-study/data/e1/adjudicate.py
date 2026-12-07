"""Preserve observed write payloads and apply audited case-level evidence decisions."""
import collections
import hashlib
import json
import os
from pathlib import Path

os.umask(0o077)
ROOT = Path(__file__).resolve().parent

def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + '\n')

# Distinguish work outcome from the last termination reason and the availability of an end snapshot.
DECISIONS = {
    'failure-08': ('F2', 'SRT, narration and sources writes plus PNG probe are observed. Final uploaded copies and all required binary bytes at cutoff are UNKNOWN.', [107,112,117,122,207], 'partial'),
    'failure-12': ('F2', 'Capability report write and actual ffprobe video/audio observation. Exact MP4 bytes and full preflight state at cutoff are UNKNOWN.', [231,234,250,251], 'partial'),
    'failure-15': ('F4', 'longterm_submit was attempted with string body and the tool definitively returned INVALID_ARGS. Actual report quality and end-state bytes remain UNKNOWN.', [614,615], 'unknown'),
    'failure-17': ('F1', 'Work obtained dozens of source responses and checked output directory, which was empty in the late tool result. No completed four-market dataset is evidenced before failure.', [288,301], 'unknown'),
    'failure-20': ('F1', 'Worked on BFCL input inspection; parser errors persisted in late output. The contracted empirical result is unverified.', [172,176], 'unknown'),
    'failure-23': ('F2', 'Actual PRD/state-machine/data-model were printed by contemporaneous tools. Independent review of the later formal submission required revisions. This attempt has no submit call, and full matching of the earlier state to that review remains unverified.', [187,190,199,202], 'partial'),
    'failure-29': ('F1', 'Gateway AUTH end after a connectivity smoke and fetching EVN homepage; dataset and contracted analysis were not evidenced in the recorded window.', [82,84], 'unknown'),
    'failure-33': ('F1', 'Loaded the OpenDesign skill and listed the workspace before AUTH end. No actual OpenDesign preflight or export verification is evidenced.', [20,24], 'unknown'),
    'failure-40': ('F2', 'Exact report and digest writes succeeded; native turn completed without a submit call. Report contains expected tables, but reverses the direction test in its H1 verdict and this window has no source reads for independent recomputation. A completed high-quality report is unverified.', [19,20,21,22,24,29], 'partial'),
}

def exact_writes(events, sample):
    calls = {(e['session_id'], e['data']['callId']): e for e in events
             if e['type'] == 'tool/call' and e['data']['name'] == 'write'}
    found = []
    path = ROOT / sample['folder'] / 'files'
    for event in events:
        if event['type'] != 'tool/result':
            continue
        message = event['data']['message']
        call = calls.get((event['session_id'], message.get('toolCallId')))
        if not call or message.get('isError') or event['data'].get('error'):
            continue
        success = ' '.join(b.get('text','') for b in message.get('content',[]) if b['type']=='text')
        if '<type>file</type>' not in success or 'Created file' not in success:
            continue
        args = json.loads(call['data']['arguments'])
        data = args['content'].encode()
        sha = hashlib.sha256(data).hexdigest()
        path.mkdir(exist_ok=True)
        blob = path / sha
        blob.write_bytes(data)
        found.append({'path': args['file_path'], 'sha256': sha, 'size':len(data),
                      'blob':str(blob.relative_to(ROOT)), 'write_seq':call['seq'],
                      'tool_result_seq':event['seq'], 'session_id':event['session_id'],
                      'status':'EXACT_TRACE_WRITE_AT_EVENT'})
    return found

samples = [json.loads(s) for s in (ROOT / 'samples.jsonl').read_text().splitlines()]
for row in samples:
    folder = ROOT / row['folder']
    events = json.loads((folder / 'event-window.json').read_text())
    row['trace_write_blobs'] = exact_writes(events,row)
    decision = DECISIONS.get(folder.name)
    if decision:
        if not set(decision[2]).issubset({e['seq'] for e in events}):
            raise ValueError(f'corrupt evidence anchor {folder.name}')
        row['classification'],row['basis'],row['evidence_sequences'],row['end_state_coverage'] = decision
    elif row['cohort'] == 'control':
        contract = json.loads(row['executor_json'])['outputContract']
        need = set(contract.get('requiredArtifacts', [])) - {'submission.json'}
        verified = {artifact['path']:artifact for artifact in row['artifacts'] if artifact['status']=='EXACT_HISTORICAL_SHA256'}
        row['end_state_coverage'] = 'contract_files_exact' if need and need.issubset(verified) else 'unknown'
        row['zero_byte_historical_files'] = [name for name,a in verified.items() if (ROOT / a['blob']).stat().st_size==0]
        row['classification'] = 'CONTROL'
        row['basis'] = 'Protocol-accepted submission; independent quality separate.'
    else:
        row['end_state_coverage'] = 'unknown'
    dump(folder / 'sample.json',row)
with (ROOT / 'adjudicated.jsonl').open('w') as output:
    for row in samples:
        output.write(json.dumps(row, ensure_ascii=False)+'\n')
summary = {
    'failure_classification':dict(collections.Counter(r['classification'] for r in samples if r['cohort']=='failure')),
    'control_review':dict(collections.Counter(r['review_verdict'] or 'no_review' for r in samples if r['cohort']=='control')),
    'control_full_contract_file_bytes':sum(r['end_state_coverage']=='contract_files_exact' for r in samples),
    'failure_with_exact_write_payload':sum(bool(r['trace_write_blobs']) for r in samples if r['cohort']=='failure'),
    'failure_with_exact_end_workspace':0,
    'failed_attempts_with_observed_api_error':sum(any(e['kind']=='error' for e in r['terminal']) for r in samples if r['cohort']=='failure'),
    'historic_exit_without_submission_with_observed_api_error':sum(r['attempt_status']=='exit_without_submission' and any(e['kind']=='error' for e in r['terminal']) for r in samples),
}
dump(ROOT / 'adjudication-summary.json',summary)
print(json.dumps(summary, ensure_ascii=False, indent=2))

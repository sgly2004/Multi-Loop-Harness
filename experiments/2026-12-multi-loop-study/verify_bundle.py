"""Validate the public analysis package without credentials or network access."""
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parent / 'data'

def load(path):
    return json.loads((root/path).read_text())

def rows(path):
    return [json.loads(line) for line in (root/path).read_text().splitlines() if line]

manifest=load('FILES.json')
paths={item['path'] for item in manifest}
assert len(paths)==len(manifest)
actual={str(path.relative_to(root)) for path in root.rglob('*') if path.is_file()}-{'FILES.json'}
assert paths==actual, (paths-actual,actual-paths)
for item in manifest:
    data=(root/item['path']).read_bytes()
    assert len(data)==item['size'] and hashlib.sha256(data).hexdigest()==item['sha256'],item['path']
    if item['path'].endswith('.jsonl.gz'):
        for line in gzip.decompress(data).splitlines():
            json.loads(line)

e1=rows('e1/adjudicated.jsonl')
assert Counter(sample['cohort'] for sample in e1)=={'failure':40,'control':20}
assert all(row['event_window'] in paths for row in e1)
for arm,size in [('e2-ab-native',16),('e2-native-c',8),('e2-native-d',8),('e2-f-controls',8)]:
    records=rows(f'{arm}/index.jsonl')
    assert len(records)==size and all(r['raw'] in paths for r in records)
e3=load('e3/matrix.json')['cells']
assert Counter(cell['status'] for cell in e3)=={'terminal':13,'deadline':3,'unauthorized_model':16}
assert all(r.get('published_session_events_index') in paths
           for r in e3 if r.get('original_native_log_count'))
e4=rows('e4/results.jsonl')
assert len(e4)==27
assert sum(bool(r['errors']) for r in e4)==3
assert load('e4/ledger.json')['missing_ledger'] and len(load('e4/ledger.json')['missing_ledger'])==24
print(f'{len(manifest)} verified files, E1 60 samples, E2 40 records, E3 32 cells, E4 27 attempts')

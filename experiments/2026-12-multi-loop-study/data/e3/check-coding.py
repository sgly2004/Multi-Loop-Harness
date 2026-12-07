"""Run hidden tests in a local deny-network/deny-write Seatbelt subprocess."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

target = Path(sys.argv[1]).resolve()
dataset = Path(__file__).resolve().parent / 'instances/coding/cost_rows.tsv'
assert target.is_file()
script = '''
import json
import runpy
from pathlib import Path

parse=runpy.run_path("parse_cost.py")["parse"]
sample=Path("cost_rows.tsv").read_text()
expected={"sessions":4, "uncached_input_tokens":794480, "cached_input_tokens":19993600,
          "output_tokens":180943, "missing_usage_sessions":0}
header="session_id\\tused_by\\tuncached_input\\tcached_input\\toutput\\n"
def fails(rows):
    try:
        parse(header+rows)
        return False
    except ValueError:
        return True

checks={
  "real_source":parse(sample)==expected,
  "duplicate_once":parse(header+"a\\tround1\\t2\\t5\\t10\\na\\tround2\\t2\\t5\\t10\\n")=={
      "sessions":1,"uncached_input_tokens":2,"cached_input_tokens":5,"output_tokens":10,"missing_usage_sessions":0},
  "unknown_not_zero":parse(header+"a\\tr1\\t2\\t\\t\\nb\\tr1\\t\\t5\\t8\\n\\n")=={
      "sessions":2,"uncached_input_tokens":2,"cached_input_tokens":5,"output_tokens":8,"missing_usage_sessions":2},
  "conflicting_usage":fails("a\\tr1\\t2\\t5\\t10\\na\\tr2\\t3\\t5\\t10\\n"),
  "negative_rejected":fails("a\\tr1\\t-2\\t5\\t10\\n"),
  "invalid_rejected":fails("a\\tr1\\tN/A\\t5\\t10\\n"),
}
print(json.dumps(checks))
'''
with tempfile.TemporaryDirectory(prefix='lt-e3-check-', dir='/tmp') as name:
    temp = Path(name)
    (temp/'parse_cost.py').write_bytes(target.read_bytes())
    (temp/'cost_rows.tsv').write_bytes(dataset.read_bytes())
    profile = '(version 1)(allow default)(deny network*)(deny process-fork)(deny file-write*)(deny file-read* (subpath "$HOME"))'
    result = subprocess.run(['/usr/bin/sandbox-exec','-p',profile,sys.executable,'-I','-B','-c',script],
                            cwd=temp,env={'PATH':'/usr/bin:/bin','HOME':'/var/empty'}, text=True,capture_output=True,timeout=20)
    cli = subprocess.run(['/usr/bin/sandbox-exec','-p',profile,sys.executable,'-I','-B','parse_cost.py','cost_rows.tsv'],
                         cwd=temp,env={'PATH':'/usr/bin:/bin','HOME':'/var/empty'}, text=True,capture_output=True,timeout=20)
    try:
        cli_correct = cli.returncode==0 and json.loads(cli.stdout)=={'sessions':4,'uncached_input_tokens':794480,
                       'cached_input_tokens':19993600,'output_tokens':180943,'missing_usage_sessions':0}
    except ValueError:
        cli_correct = False
    print(json.dumps({'returncode':result.returncode, 'stdout':result.stdout[-2000:], 'stderr':result.stderr[-2000:],
                      'cli_correct':cli_correct, 'cli_stderr':cli.stderr[-2000:]}))

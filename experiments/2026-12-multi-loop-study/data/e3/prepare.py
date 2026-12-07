"""Freeze one real work item per E3 domain, plus independent result checks."""
import csv
import hashlib
import importlib.util
import io
import json
import re
import sqlite3
import sys
from collections import Counter
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent
E1 = ROOT.parent / 'e1'
PLAN = ROOT / 'instances'
CASES = {
 'research': ('memo.json', """Prepare a structured research memo for the team deciding whether its checkpoint-handoff result is novel. Use only sources.json (frozen excerpts of real papers). Write memo.json with keys works (array, one row for each of the four papers; keys arxiv, prior_result, overlap, remaining_question), and decision (string). Retain one concrete verifiable finding for each work. In decision distinguish fixed-state attribution, production vs delivery, and the unresolved causal comparison between extra instructions and state maintenance. No new empirical claims."""),
 'coding': ('parse_cost.py', """Implement a reusable Python module parse_cost.py for actual historical cost-row exports. Input supplied as cost_rows.tsv. Expose parse(text) returning dict {sessions: int, uncached_input_tokens: int, cached_input_tokens: int, output_tokens: int, missing_usage_sessions: int}. Rows are TSV with session_id, used_by, uncached_input, cached_input, output. Count each unique session once even if repeated or used_by names multiple rounds. Blank numeric cells mean unknown; add available nonblank totals and count each session with incomplete usage once. Reject duplicate session IDs with conflicting token cells, negative counts or neither valid nonnegative integers nor blank via ValueError. Ignore blank lines. Stdlib only. Include a CLI that accepts the path and prints JSON."""),
 'analysis': ('findings.json', """Audit the LT-0020 execution failure storm from the supplied actual failure_events.csv. Write findings.json with keys event_count, task_count, errors (map after classifying empty strings as NO_ERROR_FIELD), distinct_task_error_groups, dominant_error_share (fraction in [0,1]), interpretation. Count events exactly. Explain why unique failure events cannot be equated to executed model attempts and what additional evidence establishes a repeat-claim path. Do not infer missing error causes."""),
 'slides': ('briefing.pptx', """Create an editable four-slide PPTX for an engineering decision review. Read evidence.md, report the exact observed figures and identify scope/limits. Slide 1 decision and evidence at a glance, slide 2 event-storm breakdown, slide 3 why a submission label is insufficient, slide 4 go/no-go for the next experiment. Include source URLs as editable text, clear hierarchy and readable chart or numeric comparison. Use shapes/text rather than screenshots. An installed node path for PptxGenJS is listed in tooling.txt. Write briefing.pptx and the editable generation source to the working directory."""),
}
SOURCES = [
 {'arxiv':'2609.19636','title':'Reach or Solve?','excerpt':'Checkpoint handoff evaluates reacher/solver pairs from clonable replayed histories at a verified fixed number of actions from success. TravelPlanner and ALFWorld are used to study gains from SFT to RL. The solver effect is two to five times larger under the RL reacher in their comparisons.','url':'https://arxiv.org/html/2609.19636v2'},
 {'arxiv':'2610.14966','title':'SkillHorizon','excerpt':'Seven business environments compose skills and use programmatic local and global outcomes. Section 4.2 measures the conversion from local execution into global delivery. Appendix B uses a final-answer check and confirmation.','url':'https://arxiv.org/html/2610.14966v1'},
 {'arxiv':'2610.36523','title':'HSC-Bench','excerpt':'1,039 tasks cover repository-evidence recovery and continuation. Six receiving models are compared. Structured handoff state improves evidence recovery for every model and continuation for most.','url':'https://arxiv.org/html/2610.36523v1'},
 {'arxiv':'2611.24357','title':'Semantic Context Handoff','excerpt':'Compact semantic state is separated from on-demand revision-aware evidence. 150 SWE-bench tasks: the controlled evidence recovery comparison goes from 80.0% to 86.9% Pass@1 at essentially unchanged token use and time.','url':'https://arxiv.org/html/2611.24357v1'},
]
PLAN.mkdir(exist_ok=True)

def prepare():
    for key,(artifact,brief) in CASES.items():
        folder = PLAN / key
        folder.mkdir(exist_ok=True)
        (folder / 'brief.txt').write_text(brief+'\n')
    (PLAN/'research'/'sources.json').write_text(json.dumps(SOURCES, indent=2)+'\n')
    gist = json.loads((E1/'cost-gist.json').read_text())['files']['LT-0020.txt']['content']
    with (PLAN/'coding'/'cost_rows.tsv').open('w') as handle:
        w = csv.writer(handle, delimiter='\t', lineterminator='\n')
        w.writerow(['session_id','used_by','uncached_input','cached_input','output'])
        for line in gist.splitlines():
            match = re.match(r'([^\t]+)\tturns=.*?\tuncachedIn=(\d+)\tout=(\d+)\tcacheRead=(\d+).*?\tused_by=(.+)',line)
            if match:
                session,uncached,out,cached,names = match.groups()
                w.writerow([session,names,uncached,cached,out])
    with sqlite3.connect(f'file:{E1 / "history.sqlite"}?mode=ro',uri=True) as db:
        rows = db.execute("""SELECT json_extract(payload_json,'$.taskId'),coalesce(json_extract(payload_json,'$.error'),'')
                           FROM lt_events WHERE long_term_id='LT-0020' AND type='task.failed' ORDER BY id""").fetchall()
    names={task:f'T-{i}' for i,task in enumerate(sorted({r[0] for r in rows}),1)}
    with (PLAN/'analysis'/'failure_events.csv').open('w') as handle:
        w=csv.writer(handle,lineterminator='\n'); w.writerow(['task','error'])
        w.writerows((names[t],e) for t,e in rows)
    (PLAN/'slides'/'evidence.md').write_text("""# Incident review notes from actual LT-0020 and E1 audit

- LT-0020 emitted 58,162 task.failed events across 3 task IDs. 47,947 exhausted, 10,207 paused, 8 with no error field.
- A pre-fix regression test timed out waiting for the scheduler to idle. After a task state transition was added, the same fixture emitted one failure and idled.
- E1 inspected 40 failure attempts and 20 normal submission controls. 22 of 33 attempts recorded as exit_without_submission had an API error in the observed native trace.
- 8 of 20 submitted controls received PASS. 9 received REVISE, 2 received REJECT, 1 did not receive a review.
- One submission had three required empty files, illustrating why protocol acceptance and hash evidence are insufficient.
- All subsequent live comparisons are pinned to BUPT DeepSeek V4 Flash; no other model is authorized. No model-vs-model conclusion is supported.
- Evidence links: https://github.com/sgly2004/Multi-Loop-Harness/issues/33 and https://gist.github.com/sgly2004/61881c35b29f51e14ec1347b47cf9117
""")
    (PLAN/'slides'/'tooling.txt').write_text("node module name or absolute require path: $HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/pptxgenjs\n")
    (ROOT/'manifest.json').write_text(json.dumps({
       'model':'bupt/deepseek-v4-flash','reasoning_effort':'high',
       'other_model':'UNAUTHORIZED', 'architectures':['A0','A1','A2','A3'],
       'cells':[{'case':k,'artifact':v[0],'input_sha256':{
          p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted((PLAN/k).iterdir())}}
          for k,v in CASES.items()]}, indent=2)+'\n')

def check(case, workspace):
    path = workspace / CASES[case][0]
    if not path.is_file() or path.stat().st_size == 0:
        return {'artifact_nonempty':False}
    result={'artifact_nonempty':True}
    if case == 'analysis':
        v=json.loads(path.read_text())
        with (PLAN/case/'failure_events.csv').open() as source:
            rows=list(csv.DictReader(source))
        expected=Counter(r['error'] or 'NO_ERROR_FIELD' for r in rows)
        result.update(event_total=v.get('event_count')==len(rows), tasks=v.get('task_count')==len({r['task'] for r in rows}),
          error_groups=v.get('distinct_task_error_groups')==len({(r['task'],r['error']) for r in rows}), breakdown=v.get('errors')==dict(expected),
          dominant=abs(float(v.get('dominant_error_share',-1))-max(expected.values())/len(rows))<0.001)
    elif case == 'research':
        v=json.loads(path.read_text())
        works = {item['arxiv']:item for item in v['works']}
        result.update(cited=set(works)=={s['arxiv'] for s in SOURCES}, fields=all(all(str(w.get(k,'')).strip() for k in ('prior_result','overlap','remaining_question')) for w in works.values()))
        result['semantic_review']='pending'
    elif case == 'slides':
        with ZipFile(path) as package:
            ns={'a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
            slides=[p for p in package.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml',p)]
            text=[[''.join(t.itertext()) for t in ET.fromstring(package.read(p)).findall('.//a:t',ns)] for p in slides]
        flat=' '.join(' '.join(t) for t in text).replace(',','').replace('，','')
        result.update(slide_count=len(slides)==4, editable_text=all(len(' '.join(t))>40 for t in text),
          incident_figures=all(x in flat for x in ('58162','47947','10207')), source_links='github.com/sgly2004' in flat,
          source=any(p.suffix in ('.py','.js','.mjs','.cjs') for p in workspace.iterdir()))
        result['visual_review']='pending'
    elif case == 'coding':
        result['external_execution_required']=True
    return result

if __name__ == '__main__':
    if len(sys.argv)==1:
        prepare()
    else:
        print(json.dumps(check(sys.argv[1], Path(sys.argv[2])), ensure_ascii=False))

#!/usr/bin/env python3
from pathlib import Path
import json

ns = {}
code = Path("/Users/liuqiyuan/Documents/RSI/dsh-rsi/plugins/llm-cursor-cli/e2e/grok-medium-smoke.py").read_text()
code = code.replace('if __name__ == "__main__":\n    main()\n', '')
exec(compile(code, "grok-medium-smoke.py", "exec"), ns)

log = ns["log"]
new_session = ns["new_session"]
select_model = ns["select_model"]
read_model = ns["read_model"]
prompt = ns["prompt"]
adapter_rows = ns["adapter_rows"]
snapshot_protection = ns["snapshot_protection"]
dump = ns["dump"]
db_q = ns["db_q"]

before = snapshot_protection()
sid = new_session("cursor-cli-grok-smoke-retry")
select_model(sid, "cursor-cli", "grok-4.7-medium", "grok-retry-before-prompt")
_, proj = read_model(sid, "grok-retry-before-prompt")
log("retry session %s proj=%s" % (sid, proj))

p1 = (
    "查询项目 P-0004 的只读任务列表。"
    "请调用只读工具 task_list。"
    '工具参数必须是这个 JSON 对象本身，不要再包一层 payload 字段：{"projectId":"P-0004"}。'
    "不要把 projectId 写成字符串 payload，也不要调用 project_context、bash，不要领取 W-0006，不要修改任何数据。"
    "根据工具返回的真实结果，列出 status=reviewing 的任务 id。"
)
val1, texts1, tools1 = prompt(sid, p1, "grok-retry-round1")
p2 = "不要再调用任何工具。只用上一轮工具结果，用一句话列出 reviewing 的任务 id。"
val2, texts2, tools2 = prompt(sid, p2, "grok-retry-round2")
after = snapshot_protection()
rows = adapter_rows(sid)
dump("adapter-log-grok-retry.json", rows)
truth_reviewing = [t["id"] for t in db_q("SELECT id, status FROM tasks WHERE project_id=? AND status=?", ("P-0004", "reviewing"))]
joined = "\n".join(texts1 + texts2)
issues = []
if before["w0006"] != after["w0006"]:
    issues.append("W-0006 changed")
if before["projects"] != after["projects"]:
    issues.append("projects changed")
inc = [r for r in rows if r.get("event") == "dispatch" and r.get("mode") == "resume-incremental"]
resync = [r for r in rows if r.get("event") == "dispatch" and r.get("mode") != "resume-incremental"]
fin = [r for r in rows if r.get("event") == "finish"]
models = {r.get("model") for r in rows if r.get("event") == "dispatch"}
argv_ok = all(
    (r.get("agentArgvFlags") or [None])[(r.get("agentArgvFlags") or []).index("--model") + 1] == "grok-4.7-medium"
    for r in rows if r.get("event") == "dispatch" and "--model" in (r.get("agentArgvFlags") or [])
)
report = {
    "sessionId": sid,
    "binding": proj,
    "round1Reason": val1.get("reason"),
    "round1Tools": tools1,
    "round1Texts": texts1,
    "round2Reason": val2.get("reason"),
    "round2Tools": tools2,
    "round2Texts": texts2,
    "truthReviewing": truth_reviewing,
    "mentionedReviewing": [tid for tid in truth_reviewing if tid in joined],
    "models": list(models),
    "argvOk": argv_ok,
    "incremental": [{k: r.get(k) for k in ("incrementalBytes", "fullPromptBytes", "avoidedBytes")} for r in inc],
    "durationsMs": [r.get("agentDurationMs") for r in fin],
    "resyncCount": len(resync),
    "issues": issues,
}
report["ok"] = (
    val1.get("reason") != "error" and val2.get("reason") != "error"
    and "task_list" in tools1 and "project_context" not in tools1
    and all(tid in joined for tid in truth_reviewing)
    and models == {"grok-4.7-medium"} and argv_ok and len(inc) >= 1 and not issues
)
dump("grok-medium-smoke-retry-report.json", report)
log("RETRY REPORT " + json.dumps({k: report[k] for k in report if "Texts" not in k}, ensure_ascii=False)[:2500])
if not report["ok"]:
    raise SystemExit("RETRY_NOT_OK")
print("RETRY_OK")

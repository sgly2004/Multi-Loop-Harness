#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""End-to-end DSH session tests for provider cursor-cli on isolated port 3181."""
from __future__ import annotations

import http.cookiejar
import json
import re
import sqlite3
import time
import uuid
import urllib.error
import urllib.request
from pathlib import Path

BASE = "http://127.0.0.1:3181"
ROOT = Path("/Users/liuqiyuan/Documents/RSI/dsh-rsi")
OUT = ROOT / "workspace" / "llm-cursor-cli-e2e"
URL_FILE = ROOT / ".dsh-home" / "web-3181.url"
TOKEN_FILE = OUT / ".web-3181-token"
DB = ROOT / ".dsh-home" / "research-harness" / "harness.sqlite"
ADAPTER_LOG = ROOT / "workspace" / "llm-cursor-cli-logs" / "adapter.jsonl"
WORKSPACE_ID = "bb79a87c-cfec-440c-be47-2d41c38391db"
LOG = OUT / "dsh-e2e.log"
SHANGHAI = "Asia/Shanghai"


def now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


def log(msg: str) -> None:
    line = f"{now()} {msg}"
    print(line, flush=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def redact(s: str) -> str:
    s = re.sub(r"token=[A-Za-z0-9_\-]{16,}", "token=[REDACTED]", s)
    s = re.sub(r"dsh-auth-[^=\s]+=[^\s;]+", "dsh-auth-=[REDACTED]", s)
    return s


def dump(name: str, obj) -> None:
    text = redact(json.dumps(obj, ensure_ascii=False, indent=2, default=str))
    (OUT / name).write_text(text, encoding="utf-8")


def launch_token() -> str:
    if TOKEN_FILE.exists():
        token = TOKEN_FILE.read_text().strip()
        if token:
            return token
    raw = URL_FILE.read_text().strip() if URL_FILE.exists() else ""
    m = re.search(r"token=([A-Za-z0-9_\-]+)", raw)
    if not m:
        raise RuntimeError("no 3181 launch token")
    TOKEN_FILE.write_text(m.group(1) + "\n")
    TOKEN_FILE.chmod(0o600)
    return m.group(1)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def make_opener():
    token = launch_token()
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(cj),
    )
    opener_nr = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(cj),
        NoRedirect,
    )
    try:
        opener_nr.open(f"{BASE}/?token={token}", timeout=20)
    except urllib.error.HTTPError as e:
        if e.code not in (303, 302, 301):
            raise RuntimeError(f"token exchange failed HTTP {e.code}") from e
    return opener


OPENER = None


def ensure_opener(force: bool = False):
    global OPENER
    if OPENER is None or force:
        OPENER = make_opener()
    return OPENER


def rpc(path: str, method: str, request=None, timeout: int = 60):
    opener = ensure_opener()
    args = {} if request is None else {"request": request}
    payload = {
        "type": "client-request",
        "rpcId": f"rpc-{method.replace('/', '-')}-{uuid.uuid4().hex[:12]}",
        "method": method,
        "payload": {"args": args},
    }
    req = urllib.request.Request(
        f"{BASE}{path}",
        data=json.dumps(payload).encode(),
        method="POST",
        headers={"Content-Type": "application/json", "Accept": "application/json"},
    )
    t0 = time.time()
    try:
        with opener.open(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode())
            status = resp.status
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            body = json.loads(raw)
        except Exception:
            body = {"raw": raw[:2000]}
        status = e.code
        if status == 401:
            log("RPC 401, refreshing token once")
            ensure_opener(force=True)
            return rpc(path, method, request=request, timeout=timeout)
    except Exception as e:
        body = {"error": f"{type(e).__name__}: {e}"}
        status = 0
    ms = int((time.time() - t0) * 1000)
    ok = bool(isinstance(body, dict) and body.get("result", {}).get("ok"))
    err = None
    if isinstance(body, dict):
        err = (body.get("result") or {}).get("error") or body.get("error")
    log(f"RPC {method} HTTP {status} ok={ok} {ms}ms" + (f" err={redact(str(err))}" if not ok else ""))
    return status, body


def value(body):
    return (body.get("result") or {}).get("value")


def db_q(sql: str, args=()):
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=10)
    con.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in con.execute(sql, args).fetchall()]
    finally:
        con.close()


def extract_texts(obj, acc=None):
    if acc is None:
        acc = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in {"text", "content", "message"} and isinstance(v, str) and v.strip():
                acc.append(v)
            else:
                extract_texts(v, acc)
    elif isinstance(obj, list):
        for x in obj:
            extract_texts(x, acc)
    return acc


def extract_tool_names(obj, acc=None):
    if acc is None:
        acc = []
    if isinstance(obj, dict):
        name = obj.get("name") or obj.get("toolName") or obj.get("tool")
        typ = obj.get("type") or obj.get("kind")
        if typ in {"tool-call", "tool_call", "tool"} and isinstance(name, str):
            acc.append(name)
        if "name" in obj and ("arguments" in obj or "toolCallId" in obj or "id" in obj) and isinstance(obj.get("name"), str):
            if obj["name"] not in acc and typ in {None, "tool-call", "tool_call"}:
                # conservative: only if looks like a tool call
                if "arguments" in obj or typ in {"tool-call", "tool_call"}:
                    acc.append(obj["name"])
        for v in obj.values():
            extract_tool_names(v, acc)
    elif isinstance(obj, list):
        for x in obj:
            extract_tool_names(x, acc)
    return acc


def new_session(title: str, model=("cursor-cli", "composer-2.5")):
    status, created = rpc("/api/session/create", "session/create", {"workspaceId": WORKSPACE_ID})
    dump(f"session-create-{title}.json", created)
    sid = (value(created) or {}).get("sessionId")
    if not sid:
        raise RuntimeError(f"create failed for {title}: {redact(json.dumps(created, ensure_ascii=False))[:800]}")
    rpc("/api/session/rename", "session/rename", {"sessionId": sid, "title": title})
    req = {"sessionId": sid, "provider": model[0], "model": model[1]}
    status, sel = rpc("/api/session/selectModel", "session/selectModel", req)
    dump(f"session-select-{title}.json", sel)
    selected = (value(sel) or {}).get("selected") or value(sel) or {}
    log(f"session {sid} title={title} selected={selected}")
    if selected.get("provider") != model[0] or selected.get("model") != model[1]:
        # retry with reasoningEffort omitted already; record warning and still return
        log("WARNING model select mismatch, selected=" + json.dumps(selected, ensure_ascii=False))
    return sid, selected


def prompt(session_id: str, text: str, tag: str, timeout_ms: int = 480000):
    req = {
        "requestId": str(uuid.uuid4()),
        "sessionId": session_id,
        "mode": "queue",
        "content": [{"type": "text", "text": text}],
        "clientTimeZone": "Asia/Shanghai",
    }
    status, body = rpc("/api/session/prompt", "session/prompt", req, timeout=60)
    dump(f"{tag}-prompt.json", body)
    if not (body.get("result") or {}).get("ok"):
        raise RuntimeError(f"{tag} prompt failed: {redact(json.dumps(body, ensure_ascii=False))[:800]}")
    status, wbody = rpc(
        "/api/session/wait",
        "session/wait",
        {"sessionId": session_id, "timeoutMs": timeout_ms},
        timeout=int(timeout_ms / 1000) + 30,
    )
    dump(f"{tag}-wait.json", wbody)
    val = value(wbody) or {}
    texts, seen = [], set()
    for t in extract_texts(val.get("output") or val):
        t = t.strip()
        if t and t not in seen:
            seen.add(t)
            texts.append(t)
    tools = extract_tool_names(val.get("output") or val)
    (OUT / f"{tag}-texts.txt").write_text("\n\n-----\n\n".join(texts), encoding="utf-8")
    log(f"{tag} wait reason={val.get('reason')} texts={len(texts)} chars={sum(len(x) for x in texts)} tools={tools}")
    return val, texts, tools


def adapter_entries_for(session_id: str | None = None):
    if not ADAPTER_LOG.exists():
        return []
    rows = []
    for line in ADAPTER_LOG.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except Exception:
            continue
        if session_id is None or row.get("sessionId") == session_id:
            rows.append(row)
    return rows


def snapshot_protection():
    projects = {p["id"]: p for p in db_q("SELECT id, title, status, budget_remaining, budget_total FROM projects")}
    wakes = db_q("SELECT id, project_id, status, planner_session_id, consumed_at FROM planner_wakes WHERE id='W-0006'")
    return {"projects": projects, "w0006": wakes[0] if wakes else None}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    before = snapshot_protection()
    dump("protection-before.json", before)
    log(f"W-0006 before={before['w0006']}")

    # --- Test 1+2: ping/pong continuity in one DSH session ---
    sid1, selected1 = new_session("cursor-cli-e2e-chat")
    p1 = (
        "Your secret passphrase is 蓝松针-7482. "
        "Reply with exactly the single word pong and nothing else. Do not call any tools."
    )
    val1, texts1, tools1 = prompt(sid1, p1, "chat-round1")
    joined1 = "\n".join(texts1)
    if "pong" not in joined1.lower():
        raise RuntimeError(f"chat round 1 missing pong: {joined1[:500]}")

    p2 = "What was the secret passphrase I just gave you? Repeat it exactly. Do not call any tools."
    val2, texts2, tools2 = prompt(sid1, p2, "chat-round2")
    joined2 = "\n".join(texts2)
    if "蓝松针-7482" not in joined2:
        raise RuntimeError(f"chat round 2 did not recall passphrase: {joined2[:800]}")

    # --- Test 3: readonly research tools, never project_context ---
    sid2, selected2 = new_session("cursor-cli-e2e-tools")
    p3 = (
        "查询项目 P-0004 的实时科研状态和任务列表。"
        "你必须调用只读工具 research_status 和 task_list，参数 projectId 均为 P-0004。"
        "根据工具返回的真实数据汇报：假设、主张、论文、证据的条数；Q-0004 状态；"
        "status=done 与 status=reviewing 的任务 id。"
        "硬性禁止：不要调用 project_context，不要领取或吸收任何规划唤醒（尤其是 W-0006），"
        "不要修改任何项目或任务，不要调用 bash 去改文件。"
    )
    val3, texts3, tools3 = prompt(sid2, p3, "tools-round1", timeout_ms=600000)
    joined3 = "\n".join(texts3)
    if "project_context" in tools3:
        raise RuntimeError("tools session called project_context")

    # sqlite ground truth
    hyp = db_q("SELECT id FROM research_hypotheses WHERE project_id='P-0004'")
    claims = db_q("SELECT id FROM research_claims WHERE project_id='P-0004'")
    papers = db_q("SELECT id FROM research_papers WHERE project_id='P-0004'")
    # evidence may be global or project-scoped
    ev_cols = [r["name"] for r in db_q("PRAGMA table_info(research_states)")]
    evidence = db_q("SELECT id FROM evidence_refs")  # fallback count later
    # try research evidence table? there is no research_evidence table; evidence is evidence_refs
    # count distinct evidence ids from evidence_refs plus maybe something else
    # previous reports used 104 evidence. Look at board endpoint too.
    problems = db_q("SELECT id, status FROM research_problems WHERE id='Q-0004' OR project_id='P-0004'")
    tasks = db_q("SELECT id, status FROM tasks WHERE project_id='P-0004' ORDER BY id")
    done = [t["id"] for t in tasks if t["status"] == "done"]
    reviewing = [t["id"] for t in tasks if t["status"] == "reviewing"]
    truth = {
        "hypotheses": len(hyp),
        "claims": len(claims),
        "papers": len(papers),
        "problems": problems,
        "done": done,
        "reviewing": reviewing,
        "tasks": tasks,
    }
    # evidence count: previous used 104. Inspect how research_status counts.
    # Try counting unique evidence ids if a table exists
    try:
        ev = db_q("SELECT DISTINCT evidence_id AS id FROM evidence_refs")
        truth["evidence"] = len(ev)
    except Exception:
        pass
    dump("p0004-sqlite-truth.json", truth)

    after = snapshot_protection()
    dump("protection-after.json", after)
    issues = []
    for pid in ("P-0001", "P-0002", "P-0003"):
        b, a = before["projects"].get(pid), after["projects"].get(pid)
        if b != a:
            issues.append(f"{pid} changed: {b} -> {a}")
    if after["w0006"] is None or after["w0006"].get("status") != "pending":
        issues.append(f"W-0006 status changed: {after['w0006']}")
    if after["w0006"] and after["w0006"].get("planner_session_id"):
        issues.append(f"W-0006 claimed by {after['w0006'].get('planner_session_id')}")
    if after["w0006"] and after["w0006"].get("consumed_at"):
        issues.append(f"W-0006 consumed_at={after['w0006'].get('consumed_at')}")

    chat_logs = adapter_entries_for(sid1)
    tool_logs = adapter_entries_for(sid2)
    dump("adapter-log-chat-session.json", chat_logs)
    dump("adapter-log-tools-session.json", tool_logs)

    # continuity proof from adapter logs
    chat_dispatch = [r for r in chat_logs if r.get("event") == "dispatch"]
    inc = next((r for r in chat_dispatch if r.get("mode") == "resume-incremental"), None)
    chat_ids = {r.get("cursorChatId") for r in chat_dispatch if r.get("cursorChatId")}

    report = {
        "ok": True,
        "issues": issues,
        "model": "composer-2.5",
        "provider": "cursor-cli",
        "chatSessionId": sid1,
        "toolsSessionId": sid2,
        "selectedChat": selected1,
        "selectedTools": selected2,
        "chatRound1": {"reason": val1.get("reason"), "texts": texts1, "tools": tools1},
        "chatRound2": {"reason": val2.get("reason"), "texts": texts2, "tools": tools2},
        "toolsResult": {"reason": val3.get("reason"), "texts": texts3, "tools": tools3},
        "sqliteTruth": truth,
        "cursorChatIds": sorted(chat_ids),
        "chatResume": inc,
        "protection": after,
    }
    # evaluate tool answer vs sqlite
    text3 = joined3
    mismatches = []
    for label, count in (("假设", truth["hypotheses"]), ("主张", truth["claims"]), ("论文", truth["papers"])):
        if str(count) not in text3:
            mismatches.append(f"{label} count {count} not found in answer")
    for tid in truth["reviewing"]:
        if tid not in text3:
            mismatches.append(f"reviewing {tid} missing")
    # done list is long; require a few anchors
    for tid in ("T-0014", "T-0015", "T-0016", "T-0017"):
        if tid in truth["done"] and tid not in text3:
            mismatches.append(f"done {tid} missing")
    report["answerMismatches"] = mismatches
    report["ok"] = len(issues) == 0 and inc is not None and len(chat_ids) == 1
    dump("dsh-e2e-report.json", report)
    log("REPORT " + json.dumps({
        "ok": report["ok"],
        "issues": issues,
        "mismatches": mismatches,
        "chatSessionId": sid1,
        "toolsSessionId": sid2,
        "cursorChatIds": sorted(chat_ids),
        "resumeIncrementalBytes": None if not inc else inc.get("incrementalBytes"),
        "resumeFullPromptBytes": None if not inc else inc.get("fullPromptBytes"),
        "resumeIncrementalMessages": None if not inc else inc.get("incrementalMessageCount"),
        "toolsCalled": tools3,
    }, ensure_ascii=False))
    if issues:
        raise SystemExit("protection issues: " + "; ".join(issues))
    if inc is None:
        raise SystemExit("chat round 2 did not take resume-incremental path")
    if len(chat_ids) != 1:
        raise SystemExit(f"chat rounds did not share one cursorChatId: {chat_ids}")
    log("DSH E2E completed")


if __name__ == "__main__":
    main()

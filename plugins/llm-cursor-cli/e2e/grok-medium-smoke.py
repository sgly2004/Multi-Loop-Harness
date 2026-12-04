#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Pre-session model selection check + grok-4.7-medium smoke test on 3181."""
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
LOG = OUT / "grok-medium-smoke.log"
PATCH = ROOT / ".dsh-home" / "profiles" / "web" / "cordis.patch.yml"
PATCH_BAK = OUT / "cordis.patch.yml.before-grok-smoke"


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
    (OUT / name).write_text(redact(json.dumps(obj, ensure_ascii=False, indent=2, default=str)), encoding="utf-8")


def launch_token() -> str:
    raw = URL_FILE.read_text().strip() if URL_FILE.exists() else ""
    m = re.search(r"token=([A-Za-z0-9_\-]+)", raw)
    if not m:
        raise RuntimeError("no 3181 launch token in web-3181.url")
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
        typ = obj.get("type") or obj.get("kind")
        name = obj.get("name") or obj.get("toolName")
        if typ in {"tool-call", "tool_call", "tool"} and isinstance(name, str):
            acc.append(name)
        if isinstance(name, str) and "arguments" in obj and typ in {None, "tool-call", "tool_call"}:
            if name not in acc:
                acc.append(name)
        for v in obj.values():
            extract_tool_names(v, acc)
    elif isinstance(obj, list):
        for x in obj:
            extract_tool_names(x, acc)
    return acc


def block_types(obj, acc=None):
    if acc is None:
        acc = []
    if isinstance(obj, dict):
        if obj.get("type") in {"text", "reasoning", "tool-call", "block-start", "block-end"}:
            acc.append({"type": obj.get("type"), "blockType": obj.get("blockType"), "name": obj.get("name")})
        if obj.get("type") == "reasoning" or obj.get("blockType") == "reasoning":
            acc.append({"type": obj.get("type"), "blockType": obj.get("blockType"), "textPreview": str(obj.get("text") or obj.get("block") or "")[:120]})
        for v in obj.values():
            block_types(v, acc)
    elif isinstance(obj, list):
        for x in obj:
            block_types(x, acc)
    return acc


def snapshot_protection():
    projects = {p["id"]: p for p in db_q("SELECT id, title, status, budget_remaining, budget_total FROM projects")}
    wakes = db_q("SELECT id, project_id, status, planner_session_id, consumed_at FROM planner_wakes WHERE id='W-0006'")
    return {"projects": projects, "w0006": wakes[0] if wakes else None}


def new_session(title: str):
    status, created = rpc("/api/session/create", "session/create", {"workspaceId": WORKSPACE_ID})
    dump(f"session-create-{title}.json", created)
    sid = (value(created) or {}).get("sessionId")
    if not sid:
        raise RuntimeError(f"create failed for {title}")
    rpc("/api/session/rename", "session/rename", {"sessionId": sid, "title": title})
    return sid


def select_model(sid: str, provider: str, model: str, tag: str):
    req = {"sessionId": sid, "provider": provider, "model": model}
    status, body = rpc("/api/session/selectModel", "session/selectModel", req)
    dump(f"selectModel-{tag}.json", body)
    selected = (value(body) or {}).get("selected") or {}
    log(f"selectModel {sid} -> {selected}")
    if selected.get("provider") != provider or selected.get("model") != model:
        raise RuntimeError(f"selectModel mismatch for {tag}: {selected}")
    return selected


def read_model(sid: str, tag: str):
    status, body = rpc("/api/session/projections", "session/projections", {"sessionId": sid})
    dump(f"projections-{tag}.json", body)
    val = value(body) or {}
    values = val.get("values") or val
    model = values.get("modelSelection") or values.get("model-selection")
    # some deployments nest under projections
    if model is None and isinstance(values, dict):
        for k, v in values.items():
            if "model" in k.lower() or (isinstance(v, dict) and ("pending" in v or "next" in v or "lastUsed" in v)):
                model = v
                break
    log(f"projections {sid} modelSelection={json.dumps(model, ensure_ascii=False)[:400]}")
    return val, model


def prompt(session_id: str, text: str, tag: str, timeout_ms: int = 600000):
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


def adapter_rows(session_id: str | None = None):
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


def maybe_restore_patch():
    if not PATCH_BAK.exists():
        return {"restored": False, "reason": "no bak"}
    before = PATCH_BAK.read_text()
    after = PATCH.read_text()
    if before == after:
        return {"restored": False, "reason": "unchanged"}
    # If selectModel persisted a new default, restore so 3180 is not affected on next reload
    PATCH.write_text(before)
    return {"restored": True, "beforeHas": "cursor-cli" in before, "afterSnippet": after[after.find("agent-default-model"):after.find("agent-default-model")+400] if "agent-default-model" in after else after[:400]}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    before = snapshot_protection()
    dump("grok-protection-before.json", before)
    log(f"W-0006 before={before['w0006']}")

    # 1) catalog
    status, cat = rpc("/api/session/modelCatalog", "session/modelCatalog")
    dump("modelCatalog.json", cat)
    catalog = value(cat) or {}
    groups = catalog.get("groups") or catalog.get("providers") or []
    cursor_models = []
    for g in groups:
        gid = g.get("id") or g.get("provider")
        if gid == "cursor-cli":
            cursor_models = [m.get("id") or m.get("model") for m in (g.get("models") or [])]
    log(f"cursor-cli catalog models={cursor_models}")
    if "grok-4.7-medium" not in cursor_models:
        raise RuntimeError(f"grok-4.7-medium missing from catalog: {cursor_models}")
    if "composer-2.5" not in cursor_models:
        raise RuntimeError(f"composer-2.5 missing from catalog: {cursor_models}")

    # 2) pre-session selection: two independent sessions, no first turn yet
    sid_g = new_session("cursor-cli-preselect-grok")
    sel_g = select_model(sid_g, "cursor-cli", "grok-4.7-medium", "grok-before-prompt")
    _, proj_g1 = read_model(sid_g, "grok-before-prompt")

    sid_c = new_session("cursor-cli-preselect-composer")
    sel_c = select_model(sid_c, "cursor-cli", "composer-2.5", "composer-before-prompt")
    _, proj_c = read_model(sid_c, "composer-after-select")
    _, proj_g2 = read_model(sid_g, "grok-after-composer-select")

    def next_model(proj):
        if not isinstance(proj, dict):
            return None
        nxt = proj.get("next") or proj.get("pending") or proj.get("lastUsed") or proj
        if isinstance(nxt, dict):
            return {"provider": nxt.get("provider"), "model": nxt.get("model")}
        return proj

    bind_g1, bind_g2, bind_c = next_model(proj_g1), next_model(proj_g2), next_model(proj_c)
    log(f"bindings grok1={bind_g1} grok2={bind_g2} composer={bind_c}")
    if bind_g2 and bind_g2.get("model") not in (None, "grok-4.7-medium"):
        raise RuntimeError(f"grok session leaked to {bind_g2}")
    if bind_c and bind_c.get("model") not in (None, "composer-2.5"):
        raise RuntimeError(f"composer session leaked to {bind_c}")
    # require explicit binding
    if not (bind_g1 and bind_g1.get("model") == "grok-4.7-medium" and bind_g1.get("provider") == "cursor-cli"):
        raise RuntimeError(f"grok session not bound before first turn: {bind_g1} / raw {proj_g1}")
    if not (bind_c and bind_c.get("model") == "composer-2.5"):
        raise RuntimeError(f"composer session not bound before first turn: {bind_c}")
    if not (bind_g2 and bind_g2.get("model") == "grok-4.7-medium"):
        raise RuntimeError(f"grok session did not stay bound after composer select: {bind_g2}")

    # 3) smoke test on the grok session
    p1 = (
        "查询项目 P-0004 的只读科研状态。"
        "你必须调用只读工具 research_status，参数 projectId 为 P-0004。"
        "根据工具返回的真实数据，汇报假设条数、主张条数，以及 Q-0004 的 status。"
        "硬性禁止：不要调用 project_context，不要领取或吸收 W-0006，不要修改任何项目或任务，不要使用 bash 改文件。"
    )
    val1, texts1, tools1 = prompt(sid_g, p1, "grok-tools-round1")
    if "project_context" in tools1:
        raise RuntimeError("called project_context")
    if "research_status" not in tools1:
        raise RuntimeError(f"research_status was not executed, tools={tools1}")

    p2 = (
        "不要再调用任何工具。只用上一轮已经拿到的数据，"
        "用一句话确认假设条数、主张条数，以及 Q-0004 的 status。"
    )
    val2, texts2, tools2 = prompt(sid_g, p2, "grok-followup-round2")

    after = snapshot_protection()
    dump("grok-protection-after.json", after)
    issues = []
    for pid in ("P-0001", "P-0002", "P-0003"):
        if before["projects"].get(pid) != after["projects"].get(pid):
            issues.append(f"{pid} changed")
    # P-0004 should also be unchanged (read-only)
    if before["projects"].get("P-0004") != after["projects"].get("P-0004"):
        issues.append("P-0004 project row changed")
    if after["w0006"] is None or after["w0006"].get("status") != "pending" or after["w0006"].get("planner_session_id") or after["w0006"].get("consumed_at"):
        issues.append(f"W-0006 changed: {after['w0006']}")

    rows = adapter_rows(sid_g)
    dump("adapter-log-grok-session.json", rows)
    dispatches = [r for r in rows if r.get("event") == "dispatch"]
    finishes = [r for r in rows if r.get("event") == "finish"]
    models_used = {r.get("model") for r in dispatches}
    argv_ok = all(
        isinstance(r.get("agentArgvFlags"), list)
        and "--model" in r.get("agentArgvFlags")
        and r["agentArgvFlags"][r["agentArgvFlags"].index("--model") + 1] == "grok-4.7-medium"
        for r in dispatches
    )
    chat_ids = {r.get("cursorChatId") for r in dispatches if r.get("cursorChatId")}
    inc = [r for r in dispatches if r.get("mode") == "resume-incremental"]
    resyncs_after_first = [r for r in dispatches[1:] if r.get("mode") != "resume-incremental"]

    hyp = len(db_q("SELECT id FROM research_hypotheses WHERE project_id='P-0004'"))
    claims = len(db_q("SELECT id FROM research_claims WHERE project_id='P-0004'"))
    q = db_q("SELECT id, status FROM research_problems WHERE id='Q-0004'")
    truth = {"hypotheses": hyp, "claims": claims, "q0004": q}
    joined = "\n".join(texts1 + texts2)
    mismatches = []
    if str(hyp) not in joined:
        mismatches.append(f"hypothesis count {hyp} missing")
    if str(claims) not in joined:
        mismatches.append(f"claims count {claims} missing")
    if "open" not in joined.lower() and not any((row.get("status") or "") in joined for row in q):
        mismatches.append("Q-0004 status missing")

    patch = maybe_restore_patch()
    report = {
        "ok": True,
        "catalogCursorCliModels": cursor_models,
        "catalogTopTwo": cursor_models[:2],
        "grokSessionId": sid_g,
        "composerSessionId": sid_c,
        "selectGrok": sel_g,
        "selectComposer": sel_c,
        "bindingBeforePromptGrok": bind_g1,
        "bindingComposer": bind_c,
        "bindingGrokAfterComposerSelect": bind_g2,
        "toolsRound1": {"reason": val1.get("reason"), "tools": tools1, "texts": texts1},
        "followupRound2": {"reason": val2.get("reason"), "tools": tools2, "texts": texts2},
        "adapterDispatches": [
            {k: r.get(k) for k in (
                "event", "mode", "reason", "model", "cursorChatId", "incrementalMessageCount",
                "incrementalBytes", "fullPromptBytes", "avoidedBytes", "agentDurationMs",
                "toolCallCount", "createdNewChat", "agentArgvFlags",
            ) if k in r}
            for r in rows
        ],
        "modelsUsed": sorted(models_used),
        "agentArgvModelOk": argv_ok,
        "cursorChatIds": sorted(chat_ids),
        "incrementalTurns": inc,
        "unexpectedResyncs": resyncs_after_first,
        "sqliteTruth": truth,
        "answerMismatches": mismatches,
        "protectionIssues": issues,
        "patchRestore": patch,
        "issues": issues,
    }
    report["ok"] = (
        argv_ok
        and models_used == {"grok-4.7-medium"}
        and len(chat_ids) == 1
        and len(resyncs_after_first) == 0
        and len(inc) >= 1
        and "research_status" in tools1
        and "project_context" not in tools1
        and not issues
        and not mismatches
    )
    dump("grok-medium-smoke-report.json", report)
    log("REPORT " + json.dumps({
        "ok": report["ok"],
        "catalogTopTwo": cursor_models[:2],
        "bindings": {"grok": bind_g1, "composer": bind_c, "grokStayed": bind_g2},
        "modelsUsed": sorted(models_used),
        "argvOk": argv_ok,
        "cursorChatIds": sorted(chat_ids),
        "tools": tools1,
        "followupTools": tools2,
        "incremental": [
            {"bytes": r.get("incrementalBytes"), "full": r.get("fullPromptBytes"), "avoided": r.get("avoidedBytes"), "ms": None}
            for r in inc
        ],
        "finishDurations": [r.get("agentDurationMs") for r in finishes],
        "mismatches": mismatches,
        "issues": issues,
        "patchRestore": patch,
    }, ensure_ascii=False))
    if not report["ok"]:
        raise SystemExit("smoke test failed, see grok-medium-smoke-report.json")
    log("GROK MEDIUM SMOKE OK")


if __name__ == "__main__":
    main()

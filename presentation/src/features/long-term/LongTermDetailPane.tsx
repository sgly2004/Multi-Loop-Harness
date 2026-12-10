import { longTermApi } from "@/api/long-term";
import { fetchBoard, LOCAL_LONGTERM_ORG_ID, resolveBoardGoal } from "@/adapters/longterm-board";
import { nativeHost } from "@/host/native";
import { PageSkeleton } from "@/components/PageSkeleton";
import { LongTermOverviewTab } from "@/features/long-term/LongTermOverviewTab";
import { LongTermContractDialog } from "@/features/long-term/LongTermContractDialog";
import { LongTermRoadmapTab } from "@/features/long-term/LongTermRoadmapTab";
import { queryKeys } from "@/lib/queryKeys";
import { useSearchParams } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "@/context/I18nContext";

type LongTermTab = "overview" | "roadmap";

function resolveTab(value: string | null): LongTermTab {
  return value === "roadmap" ? "roadmap" : "overview";
}

export function LongTermDetailPane({ longTermId }: { longTermId: string }) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN" || locale.startsWith("zh");
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = resolveTab(searchParams.get("tab"));
  const focusNodeRef = searchParams.get("node");
  const orgId = LOCAL_LONGTERM_ORG_ID;

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [runtimeMessage, setRuntimeMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const boardQuery = useQuery({
    queryKey: ["longterm-board", longTermId],
    queryFn: () => fetchBoard(longTermId),
    enabled: Boolean(longTermId),
  });
  const detailQuery = useQuery({
    queryKey: queryKeys.longTerm.detail(longTermId, orgId),
    queryFn: () => longTermApi.get(longTermId, orgId),
    enabled: Boolean(longTermId),
  });

  function setTab(next: LongTermTab) {
    const nextParams = new URLSearchParams(searchParams);
    if (next === "overview") {
      nextParams.delete("tab");
    } else {
      nextParams.set("tab", next);
    }
    setSearchParams(nextParams, { replace: true });
  }

  if (detailQuery.isLoading) {
    return <PageSkeleton variant="list" />;
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-sm">
        <p className="text-destructive">
          {(detailQuery.error as Error | undefined)?.message ?? (zh ? "无法加载" : "Unable to load")}
        </p>
      </div>
    );
  }

  const detail = detailQuery.data;
  const goal = boardQuery.data ? resolveBoardGoal(boardQuery.data, longTermId) : null;
  const sessionId = goal?.dshSessionId || "";
  const paused = goal?.status === "paused";
  const terminal = ["completed", "exhausted", "failed", "cancelled"].includes(goal?.status || "");

  async function control(path: "/api/longterm/pause" | "/api/longterm/resume") {
    setBusy(true);
    setRuntimeMessage("");
    try {
      const response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: goal?.id || longTermId, actorId: "user:local" }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || "操作失败");
      setRuntimeMessage(path.endsWith("pause") ? "已暂停 Owner、新派发和这次影响的在途工作。原先主动暂停的任务保持暂停。" : "已恢复这次暂停影响的工作。");
      await queryClient.invalidateQueries({ queryKey: ["longterm-board", longTermId] });
    } catch (reason) {
      setRuntimeMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  function openOwner() {
    if (!sessionId) {
      setRuntimeMessage(goal?.ownerSessionId ? "Owner 还没有宿主会话。不会新建空白会话。" : "没有 Owner 会话记录。");
      return;
    }
    const host = nativeHost();
    const workspaces = host?.sessionBrowser().items ?? [];
    const match = workspaces.find(workspace => workspace.sessions.some(session => session.id === sessionId))
      ?? workspaces.find(workspace => goal?.workspace && workspace.path === goal.workspace);
    if (!match) {
      setRuntimeMessage(`会话 ${sessionId} 不在当前工作区列表里。`);
      return;
    }
    const back = `${window.location.pathname}${window.location.search}`;
    sessionStorage.setItem("mlh-longterm-return", back);
    navigate(`/cowork/${match.id}/${sessionId}`);
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="long-term-workspace-detail">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[color:var(--border-soft)] px-4 md:px-5">
        <div className="flex min-w-0 items-center gap-1" role="tablist">
          {(["overview", "roadmap"] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              className={cn(
                "rounded-[var(--radius-sm)] px-2.5 py-1.5 text-sm font-medium transition-colors",
                tab === item
                  ? "bg-[color:var(--surface-active)] text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setTab(item)}
            >
              {item === "overview" ? "Overview" : "Roadmap"}
            </button>
          ))}
        </div>
      </div>
      <div className="shrink-0 border-b border-[color:var(--border-soft)] px-4 py-2.5 md:px-5">
        <h1 className="text-base font-semibold leading-snug">{detail.title}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {detail.description?.trim() || detail.goal?.trim() || (zh ? "暂无描述" : "No description yet")}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="rounded-md border border-border px-2 py-1 text-xs" disabled={busy || terminal || paused} onClick={() => { void control("/api/longterm/pause"); }}>暂停</button>
          <button type="button" className="rounded-md border border-border px-2 py-1 text-xs" disabled={busy || !paused} onClick={() => { void control("/api/longterm/resume"); }}>继续</button>
          <button type="button" className="rounded-md border border-border px-2 py-1 text-xs" onClick={openOwner}>Owner 会话</button>
          {goal && <LongTermContractDialog goal={goal} />}
          <span className="text-xs text-muted-foreground">{paused ? "已暂停" : goal?.status || ""}{sessionId ? ` · ${sessionId}` : ""}{runtimeMessage ? ` · ${runtimeMessage}` : ""}</span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {zh ? "修改需求时，在 Owner 会话首行输入 /requirement append（补充）或 /requirement replace（替换），换行后填写原文并可附加文件。" : "To change requirements, send /requirement append or /requirement replace on the first line in the Owner session, then enter the new text and attach files if needed."}
        </p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {tab === "roadmap" ? (
          <LongTermRoadmapTab detail={detail} orgId={orgId} focusNodeRef={focusNodeRef} />
        ) : (
          <LongTermOverviewTab detail={detail} orgId={orgId} />
        )}
      </div>
    </div>
  );
}

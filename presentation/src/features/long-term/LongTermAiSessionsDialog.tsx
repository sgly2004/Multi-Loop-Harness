import { agentsApi } from "@/api/agents";
import { longTermApi, type LongTermAiSessionListItem } from "@/api/long-term";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/context/ToastContext";
import { applyOrganizationPrefix } from "@/lib/organization-routes";
import { queryKeys } from "@/lib/queryKeys";
import { useNavigate } from "@/lib/router";
import type { LongTermAiSessionMode } from "@collwe/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessageSquare } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "@/context/I18nContext";

type LongTermAiSessionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  longTermRef: string;
  longTermTitle: string;
  orgId: string;
  orgPrefix?: string;
  zh: boolean;
  initialMode?: LongTermAiSessionMode | null;
};

function modeLabel(mode: LongTermAiSessionMode, zh: boolean) {
  if (mode === "wayfinding") return zh ? "继续规划" : "Continue planning";
  return zh ? "同步进展" : "Sync progress";
}

export function LongTermAiSessionsDialog({
  open,
  onOpenChange,
  longTermRef,
  longTermTitle,
  orgId,
  orgPrefix,
  zh,
  initialMode,
}: LongTermAiSessionsDialogProps) {
  useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [showArchived, setShowArchived] = useState(false);

  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(orgId),
    queryFn: () => agentsApi.list(orgId),
    enabled: open,
  });
  const defaultAgentId = useMemo(
    () => (agentsQuery.data ?? []).find((agent) => agent.status !== "terminated")?.id ?? null,
    [agentsQuery.data],
  );

  const sessionsQuery = useQuery({
    queryKey: queryKeys.longTerm.aiSessions(longTermRef, orgId, undefined, showArchived),
    queryFn: () => longTermApi.listAiSessions(longTermRef, orgId, { archived: showArchived }),
    enabled: open,
  });

  const createSession = useMutation({
    mutationFn: (mode: LongTermAiSessionMode) => {
      if (!defaultAgentId) throw new Error(zh ? "没有可用的 Agent" : "No available agent");
      return longTermApi.createAiSession(longTermRef, { mode, agentId: defaultAgentId }, orgId);
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.longTerm.aiSessions(longTermRef, orgId),
      });
      onOpenChange(false);
      const chatPath = applyOrganizationPrefix(`/cowork/chat/${result.conversationId}`, orgPrefix);
      const params = new URLSearchParams();
      if (result.kickoff?.text) params.set("prefill", result.kickoff.text);
      navigate(params.toString() ? `${chatPath}?${params.toString()}` : chatPath);
    },
    onError: (error) => {
      pushToast({
        title: zh ? "无法创建 AI 会话" : "Could not start AI session",
        body: error instanceof Error ? error.message : String(error),
        tone: "error",
      });
    },
  });

  const openSession = (session: LongTermAiSessionListItem) => {
    onOpenChange(false);
    navigate(applyOrganizationPrefix(`/cowork/chat/${session.conversationId}`, orgPrefix));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{zh ? "Update with AI" : "Update with AI"}</DialogTitle>
          <p className="text-sm text-muted-foreground truncate">{longTermTitle}</p>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button
              type="button"
              variant="outline"
              disabled={createSession.isPending || !defaultAgentId}
              onClick={() => createSession.mutate("wayfinding")}
            >
              {createSession.isPending && initialMode === "wayfinding" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              {modeLabel("wayfinding", zh)}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={createSession.isPending || !defaultAgentId}
              onClick={() => createSession.mutate("reconcile")}
            >
              {createSession.isPending && initialMode === "reconcile" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              {modeLabel("reconcile", zh)}
            </Button>
          </div>
          {!defaultAgentId && !agentsQuery.isLoading ? (
            <p className="text-xs text-destructive">
              {zh ? "请先在此 Space 创建或启用 Agent。" : "Create or activate an agent in this space first."}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
            <span className="text-xs font-medium text-muted-foreground">
              {zh ? "历史会话" : "Sessions"}
            </span>
            <button
              type="button"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setShowArchived((value) => !value)}
            >
              {showArchived
                ? (zh ? "隐藏已归档" : "Hide archived")
                : (zh ? "显示已归档" : "Show archived")}
            </button>
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {sessionsQuery.isLoading ? (
              <div className="flex items-center justify-center py-6 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
              </div>
            ) : (sessionsQuery.data ?? []).length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                {zh ? "还没有 AI 会话" : "No AI sessions yet"}
              </p>
            ) : (
              (sessionsQuery.data ?? []).map((session) => (
                <button
                  key={session.id}
                  type="button"
                  className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => openSession(session)}
                >
                  <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{session.title}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {modeLabel(session.mode, zh)}
                      {session.nodeNumber != null ? ` · N-${session.nodeNumber}` : ""}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

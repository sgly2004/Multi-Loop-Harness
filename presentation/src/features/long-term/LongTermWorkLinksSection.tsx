import { chatsApi } from "@/api/chats";
import { issuesApi } from "@/api/issues";
import { longTermApi } from "@/api/long-term";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDialog } from "@/context/DialogContext";
import { useI18n } from "@/context/I18nContext";
import { applyOrganizationPrefix } from "@/lib/organization-routes";
import { queryKeys } from "@/lib/queryKeys";
import { Link, useActiveCompanyPrefix, useNavigate } from "@/lib/router";
import type { LongTermDetail, LongTermWorkLinkType } from "@collwe/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { longTermTertiaryButtonClass } from "@/features/long-term/long-term-control-styles";
import { cn } from "@/lib/utils";
import { useMemo, useState } from "react";

type LongTermWorkLinksSectionProps = {
  detail: LongTermDetail;
  orgId: string;
  /** When set, only show and create node-scoped links for this node id. */
  nodeId?: string | null;
  nodeShortRef?: string | null;
  compact?: boolean;
};

export function LongTermWorkLinksSection({
  detail,
  orgId,
  nodeId = null,
  nodeShortRef = null,
  compact = false,
}: LongTermWorkLinksSectionProps) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const orgPrefix = useActiveCompanyPrefix();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { openNewIssue } = useDialog();
  const routeRef = detail.shortRef;

  const [linkOpen, setLinkOpen] = useState(false);
  const [workType, setWorkType] = useState<LongTermWorkLinkType>("issue");
  const [selectedWorkId, setSelectedWorkId] = useState("");

  const links = useMemo(() => {
    if (nodeId) return detail.links.filter((link) => link.nodeId === nodeId);
    return detail.links.filter((link) => !link.nodeId);
  }, [detail.links, nodeId]);

  const { data: issues } = useQuery({
    queryKey: queryKeys.issues.list(orgId),
    queryFn: () => issuesApi.list(orgId),
    enabled: linkOpen && workType === "issue",
  });

  const { data: chats } = useQuery({
    queryKey: ["chats", orgId, "link-picker"],
    queryFn: () => chatsApi.list(orgId, "active", { limit: 50 }),
    enabled: linkOpen && workType === "cowork",
  });

  const refreshDetail = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
    await queryClient.refetchQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
  };

  const createLink = useMutation({
    mutationFn: () =>
      longTermApi.createWorkLink(
        routeRef,
        {
          workType,
          workId: selectedWorkId,
          nodeId: nodeId ?? null,
        },
        orgId,
      ),
    onSuccess: async () => {
      setLinkOpen(false);
      setSelectedWorkId("");
      await refreshDetail();
    },
  });

  const deleteLink = useMutation({
    mutationFn: (linkId: string) => longTermApi.deleteWorkLink(routeRef, linkId, orgId),
    onSuccess: async () => {
      await refreshDetail();
    },
  });

  function startCowork() {
    const params = new URLSearchParams({ longTermId: routeRef });
    if (nodeShortRef?.trim()) params.set("roadmapNodeId", nodeShortRef.trim());
    navigate(applyOrganizationPrefix(`/cowork/chat?${params.toString()}`, orgPrefix));
  }

  const workOptions =
    workType === "issue"
      ? (issues ?? []).map((issue) => ({
          id: issue.id,
          label: issue.identifier ? `${issue.identifier}: ${issue.title}` : issue.title,
        }))
      : (chats ?? []).map((chat) => ({
          id: chat.id,
          label: chat.title?.trim() || chat.id,
        }));

  return (
    <div className={compact ? "space-y-2" : "space-y-3"}>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(longTermTertiaryButtonClass, "px-3")}
          onClick={() => setLinkOpen(true)}
        >
          Link existing
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" className="h-8 text-xs">
              New ▾
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              onClick={() =>
                openNewIssue({
                  longTermId: routeRef,
                  roadmapNodeId: nodeShortRef?.trim() || undefined,
                  title: nodeShortRef
                    ? zh
                      ? `实现 Node ${nodeShortRef}`
                      : `Deliver node ${nodeShortRef}`
                    : undefined,
                })
              }
            >
              New Issue
            </DropdownMenuItem>
            <DropdownMenuItem onClick={startCowork}>New Co-work</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {links.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {zh ? "暂无关联 Issue / Co-work。" : "No linked issues or co-work yet."}
        </p>
      ) : (
        <ul className="space-y-2 text-sm">
          {links.map((link) => {
            const href =
              link.workType === "issue"
                ? applyOrganizationPrefix(
                    `/issues/${link.workTitle?.split(":")[0]?.trim() || link.workId}`,
                    orgPrefix,
                  )
                : applyOrganizationPrefix(`/cowork/${link.workId}`, orgPrefix);
            return (
              <li key={link.id} className="flex items-center justify-between gap-2">
                <Link to={href} className="min-w-0 truncate font-medium hover:underline">
                  {link.workType === "issue" ? "Issue" : "Co-work"}
                  {link.workTitle ? ` · ${link.workTitle}` : ""}
                  {link.workStatus ? (
                    <span className="ml-1 text-[11px] text-muted-foreground">({link.workStatus})</span>
                  ) : null}
                </Link>
                <button
                  type="button"
                  className="shrink-0 text-xs text-muted-foreground hover:text-destructive"
                  disabled={deleteLink.isPending}
                  onClick={() => deleteLink.mutate(link.id)}
                >
                  {zh ? "解除关联" : "Unlink"}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent className="max-w-[calc(100vw-2rem)] overflow-hidden sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "关联已有 Work" : "Link existing work"}</DialogTitle>
          </DialogHeader>
          <div className="min-w-0 space-y-3">
            <label className="flex min-w-0 flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{zh ? "类型" : "Type"}</span>
              <select
                className="box-border h-9 w-full max-w-full min-w-0 rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
                value={workType}
                onChange={(e) => {
                  setWorkType(e.target.value as LongTermWorkLinkType);
                  setSelectedWorkId("");
                }}
              >
                <option value="issue">Issue</option>
                <option value="cowork">Co-work</option>
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{zh ? "选择" : "Select"}</span>
              <select
                className="box-border h-9 w-full max-w-full min-w-0 rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
                value={selectedWorkId}
                onChange={(e) => setSelectedWorkId(e.target.value)}
              >
                <option value="">{zh ? "请选择…" : "Choose…"}</option>
                {workOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLinkOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!selectedWorkId || createLink.isPending}
              onClick={() => createLink.mutate()}
            >
              {zh ? "关联" : "Link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

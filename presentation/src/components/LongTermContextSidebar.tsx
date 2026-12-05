import { longTermApi } from "@/api/long-term";
import { Button } from "@/components/ui/button";
import { WorkspaceContextColumnHeader } from "@/components/WorkspaceContextColumnHeader";
import { LOCAL_LONGTERM_ORG_ID } from "@/adapters/longterm-board";
import { useI18n } from "@/context/I18nContext";
import { useOrganization } from "@/context/OrganizationContext";
import { useSidebar } from "@/context/SidebarContext";
import { LongTermCreateDialog } from "@/features/long-term/LongTermCreateDialog";
import {
  groupLongTermListItems,
  LongTermListGroup,
} from "@/features/long-term/long-term-list-groups";
import { useScrollbarActivityRef } from "@/hooks/useScrollbarActivityRef";
import { applyOrganizationPrefix, getOrganizationRouteKey, toOrganizationRelativePath } from "@/lib/organization-routes";
import { queryKeys } from "@/lib/queryKeys";
import { useLocation, useNavigate, useSearchParams } from "@/lib/router";
import type { LongTermListItem } from "@collwe/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

type LongTermTab = "overview" | "roadmap";

function resolveTab(value: string | null): LongTermTab {
  return value === "roadmap" ? "roadmap" : "overview";
}

function activeLongTermRefFromPath(pathname: string): string | null {
  const relative = toOrganizationRelativePath(pathname);
  const match = relative.match(/^\/long-term\/([^/]+)/);
  return match?.[1] ?? null;
}

export function LongTermContextSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { selectedOrganizationId: orgFromContext, organizations } = useOrganization();
  const selectedOrganizationId = orgFromContext ?? LOCAL_LONGTERM_ORG_ID;
  const { locale } = useI18n();
  const zh = locale === "zh-CN" || locale.startsWith("zh");
  const { isMobile, setSidebarOpen } = useSidebar();
  const queryClient = useQueryClient();
  const listScrollRef = useScrollbarActivityRef("rudder:sidebar-scroll:long-term");
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const orgPrefix = useMemo(() => {
    const org = organizations.find((candidate) => candidate.id === selectedOrganizationId);
    return org ? getOrganizationRouteKey(org) : null;
  }, [organizations, selectedOrganizationId]);

  const tab = resolveTab(searchParams.get("tab"));
  const activeRouteRef = activeLongTermRefFromPath(location.pathname);

  const listQuery = useQuery({
    queryKey: queryKeys.longTerm.list(selectedOrganizationId ?? "__none__", showArchived, search),
    queryFn: () =>
      longTermApi.list(selectedOrganizationId!, {
        archived: showArchived,
        q: search.trim() || undefined,
      }),
    enabled: true,
    placeholderData: keepPreviousData,
  });

  const pinMutation = useMutation({
    mutationFn: async (item: LongTermListItem) => {
      if (item.pinnedAt) {
        await longTermApi.unpin(item.shortRef, selectedOrganizationId ?? undefined);
      } else {
        await longTermApi.pin(item.shortRef, selectedOrganizationId ?? undefined);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          query.queryKey[0] === "long-term" &&
          query.queryKey[1] === selectedOrganizationId,
      });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (item: LongTermListItem) =>
      longTermApi.archive(item.shortRef, selectedOrganizationId ?? undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          query.queryKey[0] === "long-term" &&
          query.queryKey[1] === selectedOrganizationId,
      });
    },
  });

  const unarchiveMutation = useMutation({
    mutationFn: (item: LongTermListItem) =>
      longTermApi.unarchive(item.shortRef, selectedOrganizationId ?? undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          query.queryKey[0] === "long-term" &&
          query.queryKey[1] === selectedOrganizationId,
      });
    },
  });

  const grouped = useMemo(
    () => groupLongTermListItems(listQuery.data ?? []),
    [listQuery.data],
  );

  const buildItemHref = useCallback((item: LongTermListItem, nextTab: LongTermTab = tab) => {
    const path = `/long-term/${item.shortRef}`;
    const qs = nextTab === "overview" ? "" : `?tab=${nextTab}`;
    return applyOrganizationPrefix(`${path}${qs}`, orgPrefix);
  }, [orgPrefix, tab]);

  const closeMobileSidebar = () => {
    if (isMobile) setSidebarOpen(false);
  };

  const contextTitle = zh ? "长期" : "Long-term";
  const contextDescription = zh ? "进行中的规划与路线图" : "Plans and roadmaps in progress";

  return (
    <aside
      data-testid="workspace-sidebar"
      className="workspace-context-sidebar flex min-h-0 w-full min-w-0 shrink-0 flex-col"
    >
      <WorkspaceContextColumnHeader title={contextTitle} description={contextDescription} />
      <LongTermCreateDialog
        orgId={selectedOrganizationId ?? ""}
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(shortRef) => {
          navigate(applyOrganizationPrefix(`/long-term/${shortRef}`, orgPrefix));
          closeMobileSidebar();
        }}
      />
      <div className="flex items-center gap-2 px-3 pb-2 pt-1">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={zh ? "搜索 Long-term…" : "Search long-term…"}
          className="h-8 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-border/60 bg-background px-2.5 text-xs"
        />
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          className="h-8 w-8 shrink-0"
          onClick={() => setCreateOpen(true)}
          title={zh ? "创建" : "Create"}
        >
          <Plus className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant={showArchived ? "secondary" : "outline"}
          className="h-8 w-8 shrink-0"
          onClick={() => setShowArchived((value) => !value)}
          title={showArchived ? (zh ? "返回进行中" : "Back to active") : zh ? "已归档" : "Archived"}
          aria-pressed={showArchived}
        >
          <Archive className="h-4 w-4" />
        </Button>
      </div>
      <div
        ref={listScrollRef}
        data-testid="long-term-sidebar-scroll"
        className="scrollbar-auto-hide flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pb-3"
      >
        {listQuery.isError ? (
          <div className="px-2 py-2 text-xs text-destructive">
            {(listQuery.error as Error).message}
            <button type="button" className="ml-2 underline" onClick={() => listQuery.refetch()}>
              {zh ? "重试" : "Retry"}
            </button>
          </div>
        ) : null}
        {(listQuery.data?.length ?? 0) === 0 && !listQuery.isLoading ? (
          <p className="px-2 py-4 text-xs text-muted-foreground">
            {zh ? "没有匹配的 Long-term" : "No matching long-term work"}
          </p>
        ) : showArchived ? (
          <LongTermListGroup
            label={zh ? "已归档" : "Archived"}
            items={listQuery.data ?? []}
            activeRef={activeRouteRef}
            buildHref={buildItemHref}
            onNavigate={closeMobileSidebar}
            onPinToggle={(item) => pinMutation.mutate(item)}
            onArchive={(item) => archiveMutation.mutate(item)}
            onUnarchive={(item) => unarchiveMutation.mutate(item)}
          />
        ) : (
          <>
            <LongTermListGroup
              label={zh ? "已置顶" : "Pinned"}
              items={grouped.pinned}
              activeRef={activeRouteRef}
              buildHref={buildItemHref}
              onNavigate={closeMobileSidebar}
              onPinToggle={(item) => pinMutation.mutate(item)}
              onArchive={(item) => archiveMutation.mutate(item)}
            />
            <LongTermListGroup
              label={zh ? "进行中" : "In progress"}
              items={grouped.active}
              activeRef={activeRouteRef}
              buildHref={buildItemHref}
              onNavigate={closeMobileSidebar}
              onPinToggle={(item) => pinMutation.mutate(item)}
              onArchive={(item) => archiveMutation.mutate(item)}
            />
            <LongTermListGroup
              label={zh ? "已完成" : "Completed"}
              items={grouped.completed}
              activeRef={activeRouteRef}
              buildHref={buildItemHref}
              onNavigate={closeMobileSidebar}
              onPinToggle={(item) => pinMutation.mutate(item)}
              onArchive={(item) => archiveMutation.mutate(item)}
            />
          </>
        )}
      </div>
    </aside>
  );
}

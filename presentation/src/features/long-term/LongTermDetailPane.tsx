import { longTermApi } from "@/api/long-term";
import { LOCAL_LONGTERM_ORG_ID } from "@/adapters/longterm-board";
import { PageSkeleton } from "@/components/PageSkeleton";
import { LongTermOverviewTab } from "@/features/long-term/LongTermOverviewTab";
import { LongTermRoadmapTab } from "@/features/long-term/LongTermRoadmapTab";
import { queryKeys } from "@/lib/queryKeys";
import { useSearchParams } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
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
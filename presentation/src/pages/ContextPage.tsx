import { recordToContextCardSummary, type ContextRecord } from "@/adapters/context-records";
import { invalidateContextRecordsCache } from "@/api/context";
import { ContextCardRow, type CardUiState } from "@/features/context/cards/ContextCardRow";
import type { ContextCardSummary } from "@/features/context/types/context-card";
import { DialogProvider } from "@/context/DialogContext";
import { ImagePreviewProvider } from "@/context/ImagePreviewContext";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Inbox, MessagesSquare, Radio, ScrollText, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import "@/features/context/context-workspace.css";

const LOCAL_ORG_ID = "local";

const SOURCES: { id: string; label: string; kind: string; icon: typeof Inbox }[] = [
  { id: "all", label: "全部", kind: "", icon: Inbox },
  { id: "capture", label: "随手记", kind: "capture", icon: Sparkles },
  { id: "machine", label: "本机时间线", kind: "machine", icon: ScrollText },
  { id: "subscription", label: "订阅", kind: "subscription", icon: Radio },
  { id: "feedback", label: "反馈", kind: "feedback", icon: MessagesSquare },
];

const KNOWN_KINDS = new Set(SOURCES.map(source => source.kind).filter(Boolean));

export function ContextPage() {
  const params = useParams<{ "*"?: string }>();
  const sourceId = params["*"]?.split("/").filter(Boolean)[0] || "all";
  const [searchParams, setSearchParams] = useSearchParams();
  const timeline = searchParams.get("view") === "timeline";
  const [records, setRecords] = useState<ContextRecord[] | null>(null);
  const [error, setError] = useState("");
  const [cardStates, setCardStates] = useState<Record<string, CardUiState>>({});

  const refresh = useCallback(() => {
    invalidateContextRecordsCache();
    return fetch("/api/context/records", { credentials: "same-origin" })
      .then((response) => {
        if (!response.ok) throw new Error(`原始记录读取失败 ${response.status}`);
        return response.json();
      })
      .then((body) => {
        const next = Array.isArray(body) ? (body as ContextRecord[]) : [];
        setRecords(next);
        setError("");
        return next;
      })
      .catch((reason) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        throw reason;
      });
  }, []);

  useEffect(() => {
    let stop = false;
    const load = () => {
      void refresh().catch(() => undefined);
    };
    load();
    const timer = window.setInterval(() => {
      if (stop) return;
      load();
    }, 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [refresh]);

  const extraSources = useMemo(() => {
    const kinds = new Set((records ?? []).map(record => record.sourceKind).filter(kind => kind && !KNOWN_KINDS.has(kind)));
    return [...kinds].sort().map(kind => ({ id: kind, label: kind, kind, icon: Inbox }));
  }, [records]);
  const sources = [...SOURCES, ...extraSources];
  const selected = sources.find(source => source.id === sourceId) ?? sources[0];
  const visibleRecords = useMemo(
    () => (records ?? []).filter(record => !selected.kind || record.sourceKind === selected.kind),
    [records, selected.kind],
  );
  const cards = useMemo<ContextCardSummary[]>(
    () => visibleRecords.map(recordToContextCardSummary),
    [visibleRecords],
  );
  const counts = useMemo(() => {
    const tally = new Map<string, number>();
    for (const record of records ?? []) tally.set(record.sourceKind, (tally.get(record.sourceKind) ?? 0) + 1);
    return tally;
  }, [records]);

  return (
    <DialogProvider>
      <ImagePreviewProvider>
        <AppShell
          sidebar={
            <>
              <ColumnTitle title="上下文" description="四类原始来源" />
              <SlidingContextNav activeIndex={Math.max(0, sources.findIndex(source => source.id === selected.id))} ariaLabel="上下文" className="min-h-0 flex-1 overflow-y-auto py-1">
                {sources.map(source => (
                  <ContextItem
                    key={source.id}
                    to={source.id === "all" ? "/context" : `/context/${source.id}${timeline ? "?view=timeline" : ""}`}
                    icon={source.icon}
                    label={records === null ? source.label : `${source.label} · ${source.kind ? counts.get(source.kind) ?? 0 : records.length}`}
                    active={source.id === selected.id}
                    slidingActiveIndicator
                  />
                ))}
              </SlidingContextNav>
            </>
          }
        >
          <div className="context-workspace-root min-h-0 flex-1">
            <header className="cx-context-top flex items-center justify-between gap-3">
              <h1 className="cx-context-title">{selected.label}</h1>
              <div className="flex gap-2">
                <button type="button" className="rounded-md border border-border px-2 py-1 text-xs" aria-pressed={!timeline} onClick={() => setSearchParams(timeline ? {} : {})}>卡片</button>
                <button type="button" className="rounded-md border border-border px-2 py-1 text-xs" aria-pressed={timeline} onClick={() => setSearchParams({ view: "timeline" })}>时间线</button>
              </div>
            </header>
            <div className="context-split-stream flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
              {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
              {records === null && !error ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">正在读取原始记录…</div>
              ) : null}
              {records !== null && cards.length === 0 && !error ? (
                <div
                  data-testid="context-empty-state"
                  className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground"
                >
                  <p>还没有原始记录</p>
                </div>
              ) : null}
              {cards.length > 0 && timeline ? (
                <div className="flex flex-col gap-5">
                  {Array.from(cards.reduce((groups, card) => {
                    const day = card.cardDate || "未知日期";
                    const rows = groups.get(day) ?? [];
                    rows.push(card);
                    groups.set(day, rows);
                    return groups;
                  }, new Map<string, ContextCardSummary[]>())).map(([day, rows]) => (
                    <section key={day}>
                      <h2 className="mb-2 text-xs text-muted-foreground">{day}</h2>
                      <div className="flex flex-col gap-3">
                        {rows.map(card => (
                          <ContextCardRow
                            key={card.id}
                            orgId={LOCAL_ORG_ID}
                            card={card}
                            uiState={cardStates[card.id] ?? "collapsed"}
                            editingActive={false}
                            selectionMode={false}
                            selected={false}
                            readOnly
                            trashView={false}
                            onSelectToggle={() => undefined}
                            onStateChange={(state) => {
                              setCardStates((prev) => ({ ...prev, [card.id]: state }));
                            }}
                            onAskAgent={() => undefined}
                            onRefresh={() => {
                              void refresh();
                            }}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : null}
              {cards.length > 0 && !timeline ? (
                <div className="context-stream-masonry">
                  {cards.map((card) => (
                    <ContextCardRow
                      key={card.id}
                      orgId={LOCAL_ORG_ID}
                      card={card}
                      uiState={cardStates[card.id] ?? "collapsed"}
                      editingActive={false}
                      selectionMode={false}
                      selected={false}
                      readOnly
                      trashView={false}
                      onSelectToggle={() => undefined}
                      onStateChange={(state) => {
                        setCardStates((prev) => ({ ...prev, [card.id]: state }));
                      }}
                      onAskAgent={() => undefined}
                      onRefresh={() => {
                        void refresh();
                      }}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </AppShell>
      </ImagePreviewProvider>
    </DialogProvider>
  );
}
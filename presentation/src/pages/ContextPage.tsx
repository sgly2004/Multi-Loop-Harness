import { localDateKey, localTimeLabel, recordToContextCardSummary, type ContextRecord } from "@/adapters/context-records";
import { invalidateContextRecordsCache } from "@/api/context";
import { ContextCardRow, type CardUiState } from "@/features/context/cards/ContextCardRow";
import { DialogProvider } from "@/context/DialogContext";
import { ImagePreviewProvider } from "@/context/ImagePreviewContext";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem } from "@/shell/ContextNav";
import { BookOpen, Brain, ChevronDown, ChevronRight, Library, ScrollText, Settings, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ContextSettings, contextReturnHref } from "./ContextSettings";
import { MemoryBrowser } from "./MemoryBrowser";
import "@/features/context/context-workspace.css";
import "@/host/native-theme.css";

const LOCAL_ORG_ID = "local";
const FILTER_KEY = "mlh-context-filters";
const SOURCES = [
  { id: "", label: "全部" },
  { id: "capture", label: "随手记" },
  { id: "machine", label: "本机时间线" },
  { id: "subscription", label: "订阅" },
  { id: "feedback", label: "反馈" },
];

function pageOf(splat: string | undefined): { kind: "records" } | { kind: "memory"; layer: "notes" | "wiki" | "core" | "dreams" } | { kind: "settings" } {
  const [first, second] = splat?.split("/").filter(Boolean) ?? [];
  if (first === "settings") return { kind: "settings" };
  if (first === "memory") {
    if (second === "wiki" || second === "core" || second === "dreams") return { kind: "memory", layer: second };
    return { kind: "memory", layer: "notes" };
  }
  return { kind: "records" };
}

export function ContextPage() {
  const params = useParams<{ "*"?: string }>();
  const page = pageOf(params["*"]);
  const [memoryOpen, setMemoryOpen] = useState(page.kind === "memory");
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (page.kind === "records") sessionStorage.setItem(FILTER_KEY, searchParams.toString());
  }, [page.kind, searchParams]);

  const recordsHref = page.kind === "records" ? `/context${searchParams.toString() ? `?${searchParams.toString()}` : ""}` : contextReturnHref();

  return (
    <DialogProvider>
      <ImagePreviewProvider>
        <AppShell
          sidebar={
            <>
              <ColumnTitle title="上下文" description="原始记录、记忆和设置" />
              <div className="min-h-0 flex-1 overflow-y-auto py-1">
                <ContextItem to={recordsHref} icon={ScrollText} label="原始记录" active={page.kind === "records"} />
                <button type="button" className="mx-1.5 flex w-[calc(100%-0.75rem)] items-center gap-2 rounded-md px-3 py-2 text-sm text-foreground/80" onClick={() => setMemoryOpen(value => !value)}>
                  {memoryOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  <Brain className="h-4 w-4" />
                  记忆
                </button>
                {memoryOpen ? (
                  <div className="pl-4">
                    <ContextItem to="/context/memory/notes" icon={BookOpen} label="记忆笔记" active={page.kind === "memory" && page.layer === "notes"} />
                    <ContextItem to="/context/memory/wiki" icon={Library} label="知识库" active={page.kind === "memory" && page.layer === "wiki"} />
                    <ContextItem to="/context/memory/core" icon={Sparkles} label="核心记忆" active={page.kind === "memory" && page.layer === "core"} />
                    <ContextItem to="/context/memory/dreams" icon={ScrollText} label="整理记录" active={page.kind === "memory" && page.layer === "dreams"} />
                  </div>
                ) : null}
              </div>
              <div className="border-t border-border py-1">
                <ContextItem to="/context/settings" icon={Settings} label="上下文设置" active={page.kind === "settings"} />
              </div>
            </>
          }
        >
          {page.kind === "settings" ? <ContextSettings /> : null}
          {page.kind === "memory" ? <MemoryBrowser layer={page.layer} /> : null}
          {page.kind === "records" ? <RecordsView searchParams={searchParams} setSearchParams={setSearchParams} /> : null}
        </AppShell>
      </ImagePreviewProvider>
    </DialogProvider>
  );
}

function RecordsView({ searchParams, setSearchParams }: {
  searchParams: URLSearchParams;
  setSearchParams: (next: URLSearchParams, options?: { replace?: boolean }) => void;
}) {
  const source = searchParams.get("source") || "";
  const view = searchParams.get("view") === "cards" ? "cards" : "timeline";
  const day = searchParams.get("date") || "";
  const tag = searchParams.get("tag") || "";
  const query = searchParams.get("q") || "";
  const selectedId = searchParams.get("record") || "";
  const [records, setRecords] = useState<ContextRecord[] | null>(null);
  const [error, setError] = useState("");
  const [cardStates, setCardStates] = useState<Record<string, CardUiState>>({});

  const refresh = useCallback(() => {
    invalidateContextRecordsCache();
    return fetch("/api/context/records", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error(`原始记录读取失败 ${response.status}`);
        return response.json();
      })
      .then(body => {
        const next = Array.isArray(body) ? body as ContextRecord[] : [];
        setRecords(next);
        setError("");
        return next;
      })
      .catch(reason => {
        setError(reason instanceof Error ? reason.message : String(reason));
        throw reason;
      });
  }, []);

  useEffect(() => {
    let stop = false;
    const load = () => { if (!stop) void refresh().catch(() => undefined); };
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!selectedId) return;
    setCardStates(current => current[selectedId] === "read" ? current : { ...current, [selectedId]: "read" });
  }, [selectedId]);

  function write(patch: Record<string, string>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSearchParams(next, { replace: true });
  }

  const filtered = useMemo(() => {
    return (records ?? []).filter(record => {
      if (day && localDateKey(record.occurredAt) !== day) return false;
      if (tag && !(record.tags ?? []).includes(tag)) return false;
      if (query) {
        const haystack = `${record.originalText} ${record.derivedText} ${record.sourceRef}`.toLowerCase();
        if (!haystack.includes(query.trim().toLowerCase())) return false;
      }
      return true;
    });
  }, [records, day, tag, query]);

  const counts = useMemo(() => {
    const tally = new Map<string, number>();
    for (const record of filtered) tally.set(record.sourceKind, (tally.get(record.sourceKind) ?? 0) + 1);
    return tally;
  }, [filtered]);

  const extraKinds = [...counts.keys()].filter(kind => !SOURCES.some(source => source.id === kind)).sort();
  const sourceChips = [
    ...SOURCES.map(item => ({ ...item, count: item.id ? counts.get(item.id) ?? 0 : filtered.length })),
    ...extraKinds.map(kind => ({ id: kind, label: kind, count: counts.get(kind) ?? 0 })),
  ];
  const visible = filtered.filter(record => !source || record.sourceKind === source);
  const tags = [...new Set(filtered.flatMap(record => record.tags ?? []))].sort();
  const groups = useMemo(() => {
    const ordered = [...visible].sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id));
    const map = new Map<string, ContextRecord[]>();
    for (const record of ordered) {
      const key = localDateKey(record.occurredAt) || "未知日期";
      const rows = map.get(key) ?? [];
      rows.push(record);
      map.set(key, rows);
    }
    return [...map.entries()];
  }, [visible]);

  return (
    <div className="context-workspace-root min-h-0 flex-1">
      <header className="cx-context-top flex flex-wrap items-center gap-2">
        <h1 className="cx-context-title mr-auto">原始记录</h1>
        <input className="w-36 rounded-md border border-border bg-card px-2 py-1 text-xs" placeholder="搜索" aria-label="搜索原始记录" value={query} onChange={event => write({ q: event.target.value })} />
        <input className="rounded-md border border-border bg-card px-2 py-1 text-xs" type="date" aria-label="日期" value={day} onChange={event => write({ date: event.target.value })} />
        <select className="rounded-md border border-border bg-card px-2 py-1 text-xs" aria-label="标签" value={tag} onChange={event => write({ tag: event.target.value })}>
          <option value="">全部标签</option>
          {tags.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="原始记录视图" onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          write({ view: view === "timeline" ? "cards" : "" });
        }}>
          <button type="button" className={`rounded-[5px] px-2 py-1 text-xs ${view === "timeline" ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`} aria-pressed={view === "timeline"} onClick={() => write({ view: "" })}>时间线</button>
          <button type="button" className={`rounded-[5px] px-2 py-1 text-xs ${view === "cards" ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`} aria-pressed={view === "cards"} onClick={() => write({ view: "cards" })}>卡片</button>
        </div>
      </header>
      <div className="flex flex-wrap gap-2 px-4 pb-2">
        {sourceChips.map(item => (
          <button key={item.id || "all"} type="button" className={`rounded-full border px-2 py-1 text-xs ${source === item.id ? "border-primary bg-accent" : "border-border"}`} aria-pressed={source === item.id} onClick={() => write({ source: item.id })}>
            {item.label} · {records === null ? "…" : item.count}
          </button>
        ))}
      </div>
      <div className="context-split-stream flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
        {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
        {records === null && !error ? <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">正在读取原始记录…</div> : null}
        {records !== null && visible.length === 0 && !error ? (
          <div data-testid="context-empty-state" className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">还没有符合筛选的原始记录</div>
        ) : null}
        {view === "timeline" ? groups.map(([date, rows]) => (
          <section key={date} className="mb-6">
            <h2 className="mb-2 text-xs text-muted-foreground">{date}</h2>
            <ol>
              {rows.map(record => (
                <li key={record.id} className="mlh-timeline-item pb-3">
                  <div className="mlh-timeline-rail">
                    <time className="text-xs text-muted-foreground" dateTime={new Date(record.occurredAt).toISOString()}>{localTimeLabel(record.occurredAt)}</time>
                    <span className="mlh-timeline-node" />
                  </div>
                  <div className="min-w-0">
                    <RecordCard record={record} uiState={cardStates[record.id] ?? (record.id === selectedId ? "read" : "collapsed")} onStateChange={state => setCardStates(current => ({ ...current, [record.id]: state }))} onRefresh={() => { void refresh(); }} />
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )) : null}
        {view === "cards" && visible.length > 0 ? (
          <div className="context-stream-masonry">
            {[...visible].sort((a, b) => b.occurredAt - a.occurredAt).map(record => (
              <RecordCard key={record.id} record={record} uiState={cardStates[record.id] ?? "collapsed"} onStateChange={state => setCardStates(current => ({ ...current, [record.id]: state }))} onRefresh={() => { void refresh(); }} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function RecordCard({ record, uiState, onStateChange, onRefresh }: {
  record: ContextRecord;
  uiState: CardUiState;
  onStateChange: (state: CardUiState) => void;
  onRefresh: () => void;
}) {
  const card = recordToContextCardSummary(record);
  return (
    <ContextCardRow
      orgId={LOCAL_ORG_ID}
      card={card}
      uiState={uiState}
      editingActive={false}
      selectionMode={false}
      selected={false}
      readOnly
      trashView={false}
      onSelectToggle={() => undefined}
      onStateChange={onStateChange}
      onAskAgent={() => undefined}
      onRefresh={onRefresh}
    />
  );
}

import { recordToContextCardSummary, type ContextRecord } from "@/adapters/context-records";
import { invalidateContextRecordsCache } from "@/api/context";
import { ContextCardRow, type CardUiState } from "@/features/context/cards/ContextCardRow";
import type { ContextCardSummary } from "@/features/context/types/context-card";
import { DialogProvider } from "@/context/DialogContext";
import { ImagePreviewProvider } from "@/context/ImagePreviewContext";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Inbox } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import "@/features/context/context-workspace.css";

const LOCAL_ORG_ID = "local";

export function ContextPage() {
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

  const cards = useMemo<ContextCardSummary[]>(
    () => (records ?? []).map(recordToContextCardSummary),
    [records],
  );

  return (
    <DialogProvider>
      <ImagePreviewProvider>
        <AppShell
          sidebar={
            <>
              <ColumnTitle title="上下文" description="原始记录与记忆" />
              <SlidingContextNav activeIndex={0} ariaLabel="上下文" className="min-h-0 flex-1 overflow-y-auto py-1">
                <ContextItem to="/context" icon={Inbox} label="原始记录" active slidingActiveIndicator />
              </SlidingContextNav>
            </>
          }
        >
          <div className="context-workspace-root min-h-0 flex-1">
            <header className="cx-context-top">
              <h1 className="cx-context-title">原始记录</h1>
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
              {cards.length > 0 ? (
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
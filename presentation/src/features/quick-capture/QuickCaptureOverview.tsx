import { fetchSchedules, fetchSecretary, type ScheduleRow } from "@/api/context";
import { useI18n } from "@/context/I18nContext";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

function formatShortTime(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

type FocusRow = {
  key: string;
  title: string;
  subtitle: string;
  state: string;
};

function focusRowsFromSecretary(payload: Awaited<ReturnType<typeof fetchSecretary>>): FocusRow[] {
  const rows: FocusRow[] = [];
  if (Array.isArray(payload.grouped)) {
    for (const [index, item] of payload.grouped.entries()) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      rows.push({
        key: String(row.key ?? row.id ?? `grouped-${index}`),
        title: String(row.title ?? row.summary ?? row.utterance ?? ""),
        subtitle: String(row.subtitle ?? row.objective ?? row.detail ?? ""),
        state: String(row.state ?? row.status ?? "waiting"),
      });
    }
  }
  if (Array.isArray(payload.inbox)) {
    for (const [index, item] of payload.inbox.entries()) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      rows.push({
        key: String(row.id ?? row.eventId ?? `inbox-${index}`),
        title: String(row.summary ?? row.title ?? row.text ?? ""),
        subtitle: String(row.sourceKind ?? row.sourceRef ?? ""),
        state: String(row.state ?? "waiting"),
      });
    }
  }
  if (Array.isArray(payload.intents)) {
    for (const [index, item] of payload.intents.entries()) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      rows.push({
        key: String(row.id ?? `intent-${index}`),
        title: String(row.utterance ?? row.objective ?? row.title ?? ""),
        subtitle: String(row.reporting ?? row.operationKey ?? ""),
        state: String(row.state ?? "waiting"),
      });
    }
  }
  return rows.filter((row) => row.title || row.subtitle);
}

type Props = {
  orgId?: string;
  routePrefix?: string;
  selectedDetailKey?: string | null;
  onSelectDetailKey?: (key: string | null) => void;
};

export function QuickCaptureOverview({ selectedDetailKey, onSelectDetailKey }: Props) {
  const { t } = useI18n();
  const scheduleNowMs = Date.now();

  const schedulesQuery = useQuery({
    queryKey: ["qc-overview", "schedules"],
    queryFn: () => fetchSchedules(),
    retry: false,
    refetchInterval: 15_000,
  });

  const secretaryQuery = useQuery({
    queryKey: ["qc-overview", "secretary"],
    queryFn: () => fetchSecretary(),
    retry: false,
    refetchInterval: 15_000,
  });

  const scheduleItems = useMemo(() => {
    const list = schedulesQuery.data ?? [];
    return [...list].sort((a, b) => {
      const at = a.startAt ? new Date(a.startAt).getTime() : 0;
      const bt = b.startAt ? new Date(b.startAt).getTime() : 0;
      return at - bt;
    });
  }, [schedulesQuery.data]);

  const focusItems = useMemo(
    () => (secretaryQuery.data ? focusRowsFromSecretary(secretaryQuery.data) : []),
    [secretaryQuery.data],
  );

  const scheduleEmpty = scheduleItems.length === 0 && !schedulesQuery.isLoading;
  const focusEmpty = focusItems.length === 0 && !secretaryQuery.isLoading;

  const toggleSchedule = (event: ScheduleRow) => {
    const key = `schedule:${event.id}`;
    onSelectDetailKey?.(selectedDetailKey === key ? null : key);
  };

  const stateLabel = (state: string) => {
    const key = `context.quickCapture.focus.state.${state}` as "context.quickCapture.focus.state.running";
    const translated = t(key);
    return translated === key ? state : translated;
  };

  return (
    <div className="qc-pane" data-pane="overview">
      <div className="qc-scroll qc-overview" data-testid="quick-capture-overview">
        <section className="qc-overview-block" aria-labelledby="qc-overview-day">
          <h3 id="qc-overview-day" className="qc-overview-label">
            {t("context.quickCapture.overview.scheduleTitle")}
          </h3>
          {schedulesQuery.isError ? (
            <p className="qc-overview-muted">{(schedulesQuery.error as Error).message}</p>
          ) : scheduleEmpty ? (
            <p className="qc-overview-muted">{t("context.quickCapture.overview.scheduleEmpty")}</p>
          ) : (
            <ul className="qc-overview-rows">
              {scheduleItems.map((event) => {
                const ended = event.endAt ? new Date(event.endAt).getTime() < scheduleNowMs : false;
                const key = `schedule:${event.id}`;
                return (
                  <li key={event.id}>
                    <button
                      type="button"
                      className={[
                        "qc-overview-row",
                        ended ? "is-past" : "",
                        selectedDetailKey === key ? "is-active" : "",
                      ].filter(Boolean).join(" ")}
                      onClick={(clickEvent) => {
                        toggleSchedule(event);
                        clickEvent.stopPropagation();
                      }}
                    >
                      <span className="qc-overview-time">
                        {event.allDay ? t("calendar.month.allDay") : formatShortTime(event.startAt)}
                      </span>
                      <span className="qc-overview-primary">{event.title ?? ""}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="qc-overview-block" aria-labelledby="qc-overview-focus">
          <h3 id="qc-overview-focus" className="qc-overview-label">
            {t("context.quickCapture.overview.focusTitle")}
          </h3>
          {secretaryQuery.isError ? (
            <p className="qc-overview-muted">{(secretaryQuery.error as Error).message}</p>
          ) : focusEmpty ? (
            <p className="qc-overview-muted">{t("context.quickCapture.overview.focusEmpty")}</p>
          ) : (
            <ul className="qc-overview-rows">
              {focusItems.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    className={[
                      "qc-overview-row",
                      "qc-overview-row--attention",
                      selectedDetailKey === item.key ? "is-active" : "",
                    ].filter(Boolean).join(" ")}
                    onClick={(event) => {
                      onSelectDetailKey?.(selectedDetailKey === item.key ? null : item.key);
                      event.stopPropagation();
                    }}
                  >
                    <span className={`qc-status-pill qc-status-pill--${item.state}`}>{stateLabel(item.state)}</span>
                    <span className="qc-overview-stack">
                      <span className="qc-overview-primary">{item.title}</span>
                      <span className="qc-overview-meta">{item.subtitle}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
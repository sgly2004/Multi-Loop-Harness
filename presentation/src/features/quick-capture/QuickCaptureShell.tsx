import { contextApi, type ContextRecord } from "@/api/context";
import { useI18n } from "@/context/I18nContext";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { QuickCaptureOverview } from "./QuickCaptureOverview";
import { parseQuickCaptureTags } from "./parse-tags";
import {
  canSubmitQuickCapture,
  isQuickCaptureLinkInvalid,
  resolveQuickCaptureSubmitChannel,
} from "./quick-capture-submit";
import { buildQuickCaptureContent, type QuickCaptureUiChannel } from "./infer-channel";
import "./quick-capture.css";

type Presentation = "page" | "overlay" | "island";
type QcTab = "overview" | "capture";

type ToastState = {
  kind: "success" | "error";
  message: string;
  contextHref?: string;
} | null;

type Props = {
  island?: boolean;
  presentation?: Presentation;
  onRequestClose?: () => void;
};

export function QuickCaptureShell({
  island = false,
  presentation: presentationProp,
  onRequestClose,
}: Props) {
  const presentation: Presentation = presentationProp ?? (island ? "island" : "page");
  const isOverlay = presentation === "overlay";
  const isIsland = presentation === "island";
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [qcTab, setQcTab] = useState<QcTab>(isIsland || isOverlay ? "overview" : "capture");
  const [overviewDetailKey, setOverviewDetailKey] = useState<string | null>(null);
  const [tagField, setTagField] = useState("");
  const [forcedChannel, setForcedChannel] = useState<QuickCaptureUiChannel | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const [dragActive, setDragActive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOverlay && !isIsland) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [isIsland, isOverlay, qcTab]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const recentQuery = useQuery({
    queryKey: ["qc-recent", "capture"],
    queryFn: () => contextApi.listRecords({ sourceKind: "capture" }),
    retry: false,
  });

  const linkInvalid = isQuickCaptureLinkInvalid(text, forcedChannel, { assetCount: 0 });
  const canSubmit = canSubmitQuickCapture({
    text,
    forcedChannel,
    assetCount: 0,
    assetKinds: [],
  });

  const resetDraft = useCallback(() => {
    setText("");
    setForcedChannel(null);
    setError(null);
  }, []);

  const performSubmit = useCallback(async () => {
    if (!canSubmit || submitting) return false;
    setSubmitting(true);
    setError(null);
    const raw = text.trim();
    const channel = resolveQuickCaptureSubmitChannel({
      text,
      forcedChannel,
      assetCount: 0,
      assetKinds: [],
    });
    const tags = parseQuickCaptureTags(tagField, raw);
    const content = buildQuickCaptureContent(channel, raw);
    const bodyText =
      typeof content.text === "string"
        ? content.text
        : typeof content.url === "string"
          ? content.url
          : raw;

    try {
      await contextApi.appendCapture({
        text: bodyText,
        tags,
        sourceRef: `capture:${channel}`,
      });
      resetDraft();
      setToast({
        kind: "success",
        message: t("context.quickCapture.toast.savedToContext"),
        contextHref: "/context",
      });
      await queryClient.invalidateQueries({ queryKey: ["qc-recent", "capture"] });
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t("context.quickCapture.errors.saveFailed"));
      return false;
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, forcedChannel, queryClient, resetDraft, submitting, t, tagField, text]);

  const submit = useCallback(async () => {
    await performSubmit();
  }, [performSubmit]);

  const formatCaptureTime = (record: ContextRecord) =>
    new Date(record.occurredAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const captureRowLabel = (record: ContextRecord) => record.originalText.trim() || record.sourceRef;

  const showTabs = isIsland || isOverlay;

  const rootClassName = [
    "qc-root",
    isIsland ? "is-island" : "",
    isOverlay ? "qc-root--overlay" : "",
    dragActive ? "qc-drop-active" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={rootClassName}
      data-testid="quick-capture-root"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
      }}
    >
      <div className="qc-island-stack">
        <div
          className={[
            "qc-panel",
            isIsland ? "qc-panel--voxt" : "",
            showTabs && qcTab === "overview" ? "qc-panel--overview-tab" : "",
          ].filter(Boolean).join(" ")}
          data-testid="quick-capture-state-quick"
        >
          <div className="qc-voxt-tabs" role="tablist" aria-label={t("context.quickCapture.tablistAriaLabel")}>
            {showTabs ? (
              <>
                <button
                  type="button"
                  role="tab"
                  className={qcTab === "overview" ? "is-selected" : ""}
                  data-testid="quick-capture-mode-overview"
                  aria-selected={qcTab === "overview"}
                  onClick={() => setQcTab("overview")}
                >
                  {t("context.quickCapture.mode.overview")}
                </button>
                <button
                  type="button"
                  role="tab"
                  className={qcTab === "capture" ? "is-selected" : ""}
                  data-testid="quick-capture-mode-capture"
                  aria-selected={qcTab === "capture"}
                  onClick={() => setQcTab("capture")}
                >
                  {t("context.quickCapture.mode.capture")}
                </button>
              </>
            ) : (
              <button
                type="button"
                role="tab"
                className="is-selected"
                data-testid="quick-capture-mode-note"
                aria-selected
              >
                {t("context.quickCapture.mode.note")}
              </button>
            )}
          </div>

          {toast ? (
            <div className="qc-toast" data-testid="quick-capture-toast">
              {toast.message}
              {toast.contextHref ? (
                <a href={toast.contextHref}>{t("context.quickCapture.openInContext")}</a>
              ) : null}
            </div>
          ) : null}

          <div className={showTabs ? "qc-pane-body" : undefined}>
            {showTabs && qcTab === "overview" ? (
              <QuickCaptureOverview
                selectedDetailKey={overviewDetailKey}
                onSelectDetailKey={setOverviewDetailKey}
              />
            ) : (
              <div className={showTabs ? "qc-pane" : undefined} data-pane={showTabs ? "capture" : undefined}>
                {error ? <div className="qc-error" data-testid="quick-capture-error">{error}</div> : null}
                {linkInvalid ? <div className="qc-error">{t("context.quickCapture.linkOnlyWeb")}</div> : null}
                <div className="qc-row">
                  <input
                    ref={inputRef}
                    className="qc-input"
                    data-testid="quick-capture-input"
                    placeholder={t("context.quickCapture.inputPlaceholder")}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && !text.trim()) {
                        if (isOverlay) onRequestClose?.();
                      }
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        void submit();
                      }
                    }}
                  />
                  <div className="qc-tag-field">
                    <input
                      className="qc-tag-input"
                      data-testid="quick-capture-tags"
                      placeholder={t("context.quickCapture.tags.placeholder")}
                      aria-label={t("context.quickCapture.tags.ariaLabel")}
                      value={tagField}
                      onChange={(e) => setTagField(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="qc-submit-kbd"
                    data-testid="quick-capture-submit"
                    disabled={!canSubmit || submitting}
                    onClick={() => void submit()}
                  >
                    {submitting ? "…" : "⌘↵"}
                  </button>
                </div>
                <div className="qc-history qc-history--scroll" data-testid="quick-capture-recent-list">
                  {(recentQuery.data ?? []).map((cap) => (
                    <div key={cap.id} className="qc-recent-item">
                      <span className="qc-recent-excerpt">{captureRowLabel(cap)}</span>
                      <span className="qc-recent-time">{formatCaptureTime(cap)}</span>
                    </div>
                  ))}
                  {(recentQuery.data ?? []).length === 0 ? (
                    <div className="qc-history-empty">{t("context.quickCapture.history.empty")}</div>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
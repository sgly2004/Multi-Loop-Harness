import { useI18n } from "@/context/I18nContext";
import { useImagePreview } from "@/context/ImagePreviewContext";
import { ChevronDown } from "lucide-react";
import { useCallback, useState } from "react";
import {
  formatEvidenceClock,
  type TimelineEvidenceItem,
} from "./context-timeline-card-display";

type Props = {
  cardId: string;
  items: TimelineEvidenceItem[];
  defaultOpen?: boolean;
};

export function ContextTimelineEvidence({ cardId, items, defaultOpen = false }: Props) {
  const { t } = useI18n();
  const { openImagePreview } = useImagePreview();
  const [open, setOpen] = useState(defaultOpen);

  const openScreenshotPreview = useCallback(
    (url: string, label: string) => {
      openImagePreview({
        alt: label,
        name: label,
        src: url,
        testId: "context-timeline-evidence-shot-preview",
        titleFallback: t("context.imagePreview.titleFallback"),
      });
    },
    [openImagePreview, t],
  );

  if (items.length === 0) return null;

  return (
    <div className="context-timeline-evidence mt-2.5" data-testid={`context-card-evidence-${cardId}`}>
      <button
        type="button"
        className="context-timeline-evidence-toggle"
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        aria-expanded={open}
      >
        <span>证据 · {items.length} 条（按时间）</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <ol className="context-timeline-evidence-list">
          {items.map((item, index) => {
            const clock = formatEvidenceClock(item.at);
            const key = `${item.at}-${item.kind}-${item.assetId ?? item.label}-${index}`;
            const shotUrl =
              item.kind === "screenshot" && item.assetId
                ? `/api/assets/${item.assetId}/content`
                : null;
            return (
              <li key={key} className="context-timeline-evidence-item">
                <div className="context-timeline-evidence-item-head">
                  {clock ? (
                    <time className="context-timeline-evidence-time" dateTime={item.at}>
                      {clock}
                    </time>
                  ) : null}
                  {shotUrl ? (
                    <button
                      type="button"
                      className="context-timeline-evidence-label"
                      onClick={(event) => {
                        event.stopPropagation();
                        openScreenshotPreview(shotUrl, item.label);
                      }}
                    >
                      {item.label}
                    </button>
                  ) : (
                    <span className="context-timeline-evidence-label">{item.label}</span>
                  )}
                </div>
                {shotUrl ? (
                  <button
                    type="button"
                    className="context-timeline-evidence-shot"
                    onClick={(event) => {
                      event.stopPropagation();
                      openScreenshotPreview(shotUrl, item.label);
                    }}
                    aria-label={t("context.collectors.timeline.viewScreenshotAria")}
                  >
                    <img src={shotUrl} alt="" loading="lazy" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

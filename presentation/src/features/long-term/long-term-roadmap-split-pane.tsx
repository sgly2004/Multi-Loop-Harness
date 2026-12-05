import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { useI18n } from "@/context/I18nContext";
import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_KEY = "collwe.lt.roadmap.pathSplitPct";
const DEFAULT_PCT = 38;
const MIN_PCT = 26;
const MAX_PCT = 58;

function readStoredPct(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const n = raw ? Number(raw) : DEFAULT_PCT;
    if (!Number.isFinite(n)) return DEFAULT_PCT;
    return Math.min(MAX_PCT, Math.max(MIN_PCT, n));
  } catch {
    return DEFAULT_PCT;
  }
}

type LongTermRoadmapSplitPaneProps = {
  path: ReactNode;
  inspector: ReactNode;
};

export function LongTermRoadmapSplitPane({ path, inspector }: LongTermRoadmapSplitPaneProps) {
  useI18n();
  const [pathPct, setPathPct] = useState(readStoredPct);
  const dragging = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const persist = useCallback((pct: number) => {
    const clamped = Math.min(MAX_PCT, Math.max(MIN_PCT, pct));
    setPathPct(clamped);
    try {
      localStorage.setItem(STORAGE_KEY, String(Math.round(clamped)));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragging.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      persist(pct);
    };
    const onUp = () => {
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [persist]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    dragging.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1">
      <div className="flex min-h-0 shrink-0 flex-col" style={{ width: `${pathPct}%` }}>
        <div className="flex min-h-0 flex-1 flex-col">{path}</div>
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize path and detail panels"
        className={cn(
          "relative z-10 w-px shrink-0 cursor-col-resize bg-[color:var(--border-soft)]",
          "before:absolute before:inset-y-0 before:-left-1.5 before:w-3 before:content-['']",
        )}
        onPointerDown={startResize}
      />
      <aside className="scrollbar-auto-hide min-h-0 min-w-0 flex-1 overflow-y-auto">{inspector}</aside>
    </div>
  );
}

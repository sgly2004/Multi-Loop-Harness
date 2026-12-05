import { readDesktopShell } from "@/lib/desktop-shell";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QuickCaptureShell } from "./QuickCaptureShell";
import {
  setQuickCaptureOverlayOpen,
  toggleQuickCaptureOverlay,
} from "./quick-capture-overlay-state";
import { useQuickCaptureOverlayOpen } from "./use-quick-capture-overlay-open";

function useDesktopQuickCaptureScreenPanel() {
  const [active, setActive] = useState(() => Boolean(readDesktopShell()?.toggleQuickCapture));

  useEffect(() => {
    const shell = readDesktopShell();
    if (!shell?.toggleQuickCapture) return undefined;

    setActive(true);
    setQuickCaptureOverlayOpen(false);

    const openDesktopPanel = () => {
      void shell.toggleQuickCapture?.();
    };
    const unsubToggle = shell.onQuickCaptureOverlayToggle?.(openDesktopPanel);
    const unsubOpen = shell.onQuickCaptureOverlayOpen?.(openDesktopPanel);
    return () => {
      unsubToggle?.();
      unsubOpen?.();
    };
  }, []);

  return active;
}

function QuickCaptureOverlayWeb() {
  const open = useQuickCaptureOverlayOpen();
  const stackRef = useRef<HTMLDivElement>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const close = useCallback(() => {
    setQuickCaptureOverlayOpen(false);
  }, []);

  useEffect(() => {
    const shell = readDesktopShell();
    const unsubToggle = shell?.onQuickCaptureOverlayToggle?.(() => {
      toggleQuickCaptureOverlay();
    });
    const unsubOpen = shell?.onQuickCaptureOverlayOpen?.(() => {
      setQuickCaptureOverlayOpen(true);
    });
    return () => {
      unsubToggle?.();
      unsubOpen?.();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [close, open]);

  const clearLeaveTimer = useCallback(() => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const scheduleCloseOnLeave = useCallback(() => {
    clearLeaveTimer();
    leaveTimerRef.current = setTimeout(() => {
      close();
    }, 280);
  }, [clearLeaveTimer, close]);

  const onStackPointerEnter = useCallback(() => {
    clearLeaveTimer();
  }, [clearLeaveTimer]);

  const onStackPointerLeave = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const next = event.relatedTarget;
      if (next instanceof Node && stackRef.current?.contains(next)) return;
      scheduleCloseOnLeave();
    },
    [scheduleCloseOnLeave],
  );

  useEffect(() => () => clearLeaveTimer(), [clearLeaveTimer]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "j" && event.metaKey && event.shiftKey) {
        event.preventDefault();
        setQuickCaptureOverlayOpen(true);
      }
    };
    const onOpen = () => setQuickCaptureOverlayOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mlh:open-quick-capture", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mlh:open-quick-capture", onOpen);
    };
  }, []);

  const stack = (
    <div
      ref={stackRef}
      className={`qc-overlay-stack ${open ? "is-open" : ""}`}
      data-testid="quick-capture-overlay-stack"
      onPointerEnter={onStackPointerEnter}
      onPointerLeave={onStackPointerLeave}
    >
      {open ? (
        <>
          <button
            type="button"
            className="qc-overlay-scrim"
            data-testid="quick-capture-overlay-scrim"
            aria-label="关闭 Quick Capture"
            onClick={close}
          />
          <div className="qc-overlay-panel-slot">
            <QuickCaptureShell presentation="overlay" onRequestClose={close} />
          </div>
        </>
      ) : null}
    </div>
  );

  return createPortal(stack, document.body);
}

/** Web: in-app overlay. Desktop: routes to the top-right island panel (no duplicate 随手记 UI). */
export function QuickCaptureOverlay() {
  const desktopUsesScreenPanel = useDesktopQuickCaptureScreenPanel();
  if (desktopUsesScreenPanel) return null;
  return <QuickCaptureOverlayWeb />;
}

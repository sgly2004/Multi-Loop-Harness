// Desktop web shell from CollWe ui/src/components/Layout.tsx @ 920709366690ea7a075abafade517e1e604ecb05
// Outer frame L1714-L1738, rail seat L1804-L1809, workspace shell L1840-L1979, column resizer L1898-L1918.
// Resize pointer math matches startContextColumnResize L1629-L1660. Org/mobile/library branches are not mounted.

import { WorkspaceContextColumnHeader } from "@/components/WorkspaceContextColumnHeader";
import { useI18n } from "@/context/I18nContext";
import { useSidebar } from "@/context/SidebarContext";
import { cn } from "@/lib/utils";
import { clampWorkspaceColumnWidth, readRememberedWorkspaceColumnWidth, rememberWorkspaceColumnWidth, type WorkspaceColumnFamily } from "@/shell/column-width";
import { PrimaryRail } from "@/shell/PrimaryRail";
import { useCallback, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

const SHELL_MAIN_PADDING = "px-2 py-1.5 md:px-3.5 md:py-2.5 lg:px-5 lg:py-3";
const CONTENT_INSET = "h-full flex-1 pb-2 pl-0 pr-2 pt-2";

function familyForPath(pathname: string): WorkspaceColumnFamily {
  if (pathname.startsWith("/cowork")) return "messenger";
  if (pathname.startsWith("/long-term")) return "long-term";
  if (pathname.startsWith("/context")) return "context";
  if (pathname.startsWith("/plugins") || pathname.startsWith("/panels")) return "plugins";
  if (pathname.startsWith("/settings")) return "settings";
  return "issues";
}

export function AppShell({ sidebar, children, flush = false }: { sidebar?: ReactNode; children: ReactNode; flush?: boolean }) {
  const { t } = useI18n();
  const { sidebarOpen, setSidebarOpen, isMobile } = useSidebar();
  const navigate = useNavigate();
  const location = useLocation();
  const family = familyForPath(location.pathname);
  const [contextColumnWidth, setContextColumnWidth] = useState(() => readRememberedWorkspaceColumnWidth(family));
  const [resizingColumn, setResizingColumn] = useState(false);
  const contextSidebarVisible = sidebar != null && sidebarOpen && !isMobile;

  const startContextColumnResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (isMobile) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = contextColumnWidth;
    const cleanupStyle = { cursor: document.body.style.cursor, userSelect: document.body.style.userSelect };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setResizingColumn(true);
    const onPointerMove = (moveEvent: PointerEvent) => {
      const nextWidth = clampWorkspaceColumnWidth(family, startWidth + (moveEvent.clientX - startX));
      setContextColumnWidth(nextWidth);
    };
    const stopResizing = () => {
      document.body.style.cursor = cleanupStyle.cursor;
      document.body.style.userSelect = cleanupStyle.userSelect;
      setResizingColumn(false);
      setContextColumnWidth(current => {
        rememberWorkspaceColumnWidth(family, current);
        return current;
      });
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopResizing);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopResizing, { once: true });
  }, [contextColumnWidth, family, isMobile]);

  return (
    <div className={cn("app-shell-backdrop text-foreground pt-[env(safe-area-inset-top)] h-full w-full", isMobile ? "min-h-dvh" : "flex h-dvh min-h-0 flex-col overflow-hidden")}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {t("common.skipToMainContent")}
      </a>
      <div className={cn("min-h-0 flex-1", isMobile ? "w-full" : "flex overflow-hidden")}>
        {isMobile && sidebarOpen && sidebar != null ? (
          <button type="button" className="fixed inset-0 z-40 bg-[rgb(23_17_11/0.28)] backdrop-blur-sm" onClick={() => setSidebarOpen(false)} aria-label={t("common.closeSidebar")} />
        ) : null}
        <div className={cn("flex min-h-0 shrink-0 flex-col self-stretch")}>
          <PrimaryRail onOpenSettings={() => navigate("/settings")} />
        </div>
        <div className={cn("flex min-w-0 flex-col", isMobile ? "w-full" : CONTENT_INSET)}>
          <div data-testid="workspace-shell" className={cn("flex min-h-0 min-w-0 flex-1 flex-col", "workspace-shell overflow-hidden")}>
            <div className="flex min-h-0 min-w-0 flex-1">
              <div className="relative flex min-h-0 min-w-0 flex-1">
                {sidebar != null ? (
                  <div
                    data-testid="workspace-context-card"
                    aria-hidden={!contextSidebarVisible}
                    className={cn(
                      "box-border flex min-h-0 shrink-0 overflow-hidden",
                      "workspace-context-card",
                      !resizingColumn && "motion-reduce:transition-none",
                      sidebarOpen ? "opacity-100" : "pointer-events-none border-0 border-transparent opacity-0",
                    )}
                    style={{ width: contextSidebarVisible ? contextColumnWidth : 0 }}
                  >
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                      {sidebar}
                    </div>
                  </div>
                ) : null}
                {sidebar != null ? (
                  <div
                    data-testid="workspace-column-resizer"
                    aria-hidden={!contextSidebarVisible}
                    className={cn(
                      "workspace-column-resizer group flex shrink-0 cursor-col-resize items-stretch justify-center",
                      !resizingColumn && "motion-resize",
                      contextSidebarVisible ? "w-2 opacity-100 md:w-[9px]" : "w-0 overflow-hidden opacity-0",
                      resizingColumn && "is-resizing",
                    )}
                    onPointerDown={startContextColumnResize}
                    role={contextSidebarVisible ? "separator" : undefined}
                    aria-orientation="vertical"
                    aria-label="Resize workspace columns"
                  >
                    <div className="workspace-column-resizer-line" />
                  </div>
                ) : null}
                <div className="workspace-main-panel-stack relative flex min-h-0 min-w-0 flex-1" data-testid="workspace-main-panel-stack">
                  <div data-testid="workspace-main-card" data-tour-target="workspace-main" className="workspace-main-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    <main id="main-content" tabIndex={-1} className={cn(flush ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" : "scrollbar-auto-hide min-w-0 flex-1 overflow-auto", flush ? "" : SHELL_MAIN_PADDING)}>
                      {children}
                    </main>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ColumnTitle({ title, description }: { title: string; description: string }) {
  return <WorkspaceContextColumnHeader title={title} description={description} />;
}

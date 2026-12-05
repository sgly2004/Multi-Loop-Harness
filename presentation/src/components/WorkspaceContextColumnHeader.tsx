import { useSidebar } from "@/context/SidebarContext";
import { PanelLeft } from "lucide-react";
import type { ReactNode } from "react";

export function WorkspaceContextColumnHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  const { isMobile, setSidebarOpen } = useSidebar();

  return (
    <header
      data-testid="workspace-context-header"
      className="workspace-card-header workspace-context-header desktop-chrome flex shrink-0 items-center justify-between gap-3 px-4 py-3"
    >
      <div className="min-w-0 flex-1">
        {children ?? (
          <>
            <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground">{title}</h2>
            <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{description}</p>
          </>
        )}
      </div>
      {!isMobile ? (
        <button
          type="button"
          aria-label="Collapse workspace sidebar"
          title="Collapse workspace sidebar"
          className="desktop-window-no-drag inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[calc(var(--radius-sm)-1px)] text-muted-foreground transition-[background-color,color] hover:bg-[color:color-mix(in_oklab,var(--surface-elevated)_68%,transparent)] hover:text-foreground"
          onClick={() => setSidebarOpen(false)}
        >
          <PanelLeft className="h-4 w-4" />
        </button>
      ) : null}
    </header>
  );
}

// Visual subtree of CollWe ui/src/components/ThreeColumnContextSidebar.parts.tsx
// @ 920709366690ea7a075abafade517e1e604ecb05 ContextItem L333-L368, SlidingContextNav L370-L412.
// Link target is the harness route. The rest of the parts file stays out until its page uses it.

import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode, RefCallback } from "react";
import { Link } from "react-router-dom";

export function ContextItem({
  to,
  icon: Icon,
  label,
  active,
  slidingActiveIndicator = false,
  testId,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  active?: boolean;
  slidingActiveIndicator?: boolean;
  testId?: string;
}) {
  return (
    <Link
      to={to}
      data-testid={testId}
      className={cn(
        "relative z-10 mx-1.5 flex items-center gap-3 rounded-[calc(var(--radius-sm)-1px)] border border-transparent px-3 py-2 text-sm transition-[background-color,border-color,color]",
        slidingActiveIndicator && "min-h-[var(--motion-context-item-height)]",
        slidingActiveIndicator
          ? active
            ? "font-medium text-foreground"
            : "text-foreground/78 hover:border-[color:color-mix(in_oklab,var(--border-soft)_52%,transparent)] hover:bg-[color:color-mix(in_oklab,var(--surface-elevated)_58%,transparent)] hover:text-foreground"
          : active
            ? "border-[color:color-mix(in_oklab,var(--border-soft)_72%,transparent)] bg-[color:color-mix(in_oklab,var(--surface-elevated)_92%,var(--surface-active))] font-medium text-foreground"
            : "text-foreground/78 hover:border-[color:color-mix(in_oklab,var(--border-soft)_52%,transparent)] hover:bg-[color:color-mix(in_oklab,var(--surface-elevated)_68%,transparent)] hover:text-foreground",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  );
}

function activeContextStyle(activeIndex: number): CSSProperties | undefined {
  return activeIndex >= 0
    ? ({ "--motion-context-active-index": activeIndex } as CSSProperties)
    : undefined;
}

export function SlidingContextNav({
  activeIndex,
  ariaLabel,
  className,
  scrollRef,
  indicatorTestId,
  testId,
  children,
}: {
  activeIndex: number;
  ariaLabel: string;
  className?: string;
  scrollRef?: RefCallback<HTMLElement>;
  indicatorTestId?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <nav
      ref={scrollRef}
      className={cn("motion-context-nav", className)}
      style={activeContextStyle(activeIndex)}
      data-active-index={activeIndex >= 0 ? activeIndex : undefined}
      data-testid={testId}
      aria-label={ariaLabel}
    >
      {activeIndex >= 0 ? (
        <span data-testid={indicatorTestId} className="motion-context-active-indicator" aria-hidden="true" />
      ) : null}
      {children}
    </nav>
  );
}

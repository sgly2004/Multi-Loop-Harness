import { cn } from "@/lib/utils";

/** Align with Agents / workspace settings surfaces (not tinted long-term-only panels). */
export const longTermOverviewCardClass = cn(
  "rounded-[var(--radius-sm)] border border-border/60 bg-background p-4 shadow-sm",
);

export const longTermInlineFieldClass = cn(
  "w-full resize-y rounded-md border border-border/60 bg-background px-3 py-2 text-sm leading-relaxed",
  "placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
);

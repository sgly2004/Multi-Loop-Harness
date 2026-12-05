// Visual subtree of CollWe ui/src/components/PrimaryRail.tsx @ 920709366690ea7a075abafade517e1e604ecb05
// RailNavItem classNames L141-L157, web (non-desktop) shell L587-L602 / L740-L858, indicator offset L439-L455.
// Nav data is the Multi-Loop primary set. Org switcher, agents, calendar, library, avatar, and feedback are removed.

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/context/I18nContext";
import { cn } from "@/lib/utils";
import { CircleCheckBig, Layers, MessageSquare, Plus, Puzzle, Route, Search, Settings } from "lucide-react";
import { useMemo, type CSSProperties } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";

const railUtilityButtonClass = [
  "rail-utility-button h-9 w-9 translate-x-[var(--primary-rail-item-shift,0.25rem)] overflow-hidden rounded-full border backdrop-blur-[22px]",
].join(" ");

type RailIcon = typeof MessageSquare;

function RailNavItem({
  to,
  label,
  icon: Icon,
  tourTarget,
  active,
}: {
  to: string;
  label: string;
  icon: RailIcon;
  tourTarget?: string;
  active?: boolean;
}) {
  const itemShapeClass = "flex min-h-[56px] w-[var(--primary-rail-item-width,66px)] translate-x-[var(--primary-rail-item-shift,0.25rem)] flex-col items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1 py-2 text-[9px] font-medium leading-[1.05]";
  const linkBody = (
    <>
      <span className="relative">
        <Icon className="h-[17px] w-[17px]" />
      </span>
      <span className="block w-full min-w-0 truncate text-center" title={label}>{label}</span>
    </>
  );
  return (
    <NavLink
      to={to}
      aria-current={active ? "page" : undefined}
      data-tour-target={tourTarget}
      data-tour-spotlight={tourTarget ? "compact-rail" : undefined}
      className={cn(
        "relative z-10 transition-colors",
        itemShapeClass,
        active
          ? "text-white"
          : [
            "text-[color:color-mix(in_oklab,var(--sidebar-foreground)_86%,var(--sidebar))]",
            "hover:bg-[color:color-mix(in_oklab,var(--sidebar)_58%,white)]",
            "hover:text-[color:var(--sidebar-foreground)]",
            "dark:text-white/74 dark:hover:bg-white/[0.07] dark:hover:text-white",
          ].join(" "),
      )}
    >
      {linkBody}
    </NavLink>
  );
}

export function PrimaryRail({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t, locale } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;
  const workRailItems = useMemo(() => [
    { key: "cowork", to: "/cowork", label: locale === "zh-CN" ? "协作" : "co-Work", icon: MessageSquare, active: path.startsWith("/cowork") },
    { key: "issues", to: "/tasks", label: locale === "zh-CN" ? "任务" : "Tasks", icon: CircleCheckBig, active: path.startsWith("/tasks") },
    { key: "longterm", to: "/long-term", label: locale === "zh-CN" ? "长期" : "Long-term", icon: Route, active: path.startsWith("/long-term") },
  ], [locale, path]);
  const environmentRailItems = useMemo(() => [
    { key: "context", to: "/context", label: t("nav.context"), icon: Layers, active: path.startsWith("/context") },
    { key: "plugins", to: "/plugins", label: locale === "zh-CN" ? "插件" : "Plugins", icon: Puzzle, active: path.startsWith("/plugins") },
  ], [locale, path, t]);
  const railItems = [...workRailItems, ...environmentRailItems];
  const activeFixedRailIndex = railItems.findIndex(item => item.active);
  const activeRailIndex = activeFixedRailIndex;
  const railDividerExtra = "calc(0.5rem + 1px)";
  const railStep = "(var(--motion-rail-item-height) + var(--motion-rail-item-gap))";
  const workRailCount = workRailItems.length;
  const fixedRailCount = railItems.length;
  const activeRailOffset = activeRailIndex < 0
    ? undefined
    : activeRailIndex < workRailCount
      ? `calc(${activeRailIndex} * ${railStep})`
      : activeRailIndex < fixedRailCount
        ? `calc(${activeRailIndex} * var(--motion-rail-item-height) + ${activeRailIndex + 1} * var(--motion-rail-item-gap) + ${railDividerExtra})`
        : undefined;
  const activeRailStyle = activeRailIndex >= 0
    ? ({
      "--motion-rail-active-index": activeRailIndex,
      "--motion-rail-active-offset": activeRailOffset,
    } as CSSProperties)
    : undefined;

  function openSearch() {
    document.dispatchEvent(new CustomEvent("mlh:open-search"));
  }

  return (
    <aside
      data-testid="primary-rail"
      data-tour-target="primary-rail"
      className={cn(
        "primary-rail-shell flex shrink-0 flex-col items-stretch text-[color:color-mix(in_oklab,var(--foreground)_78%,white)]",
        "my-2 h-[calc(100%-1rem)]",
        "items-center gap-0 py-1.5",
        "ml-2 mr-3 px-5 w-[50px]",
      )}
    >
      <div className="flex w-full flex-col items-center gap-4">
        <Button
          variant="ghost"
          size="icon-sm"
          className={railUtilityButtonClass}
          onClick={openSearch}
          title={t("common.search")}
          aria-label={t("common.search")}
        >
          <Search className="h-4 w-4" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(railUtilityButtonClass, "rail-create-menu-trigger")}
              data-tour-target="create-menu"
              title={t("common.create")}
              aria-label={t("common.create")}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="right"
            align="start"
            className="rail-create-menu-content morph-popover morph-popover--from-left glass-popover w-48 text-foreground"
          >
            <DropdownMenuItem onClick={() => navigate("/tasks?create=1")}>
              <CircleCheckBig className="h-4 w-4" />
              {locale === "zh-CN" ? "新建任务" : "Create task"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/long-term?create=1")}>
              <Route className="h-4 w-4" />
              {locale === "zh-CN" ? "新建长期" : "Create long-term"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => window.dispatchEvent(new Event("mlh:open-quick-capture"))}>
              <Plus className="h-4 w-4" />
              {locale === "zh-CN" ? "随手记" : "Quick capture"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <nav
        className={cn(
          "motion-rail-nav scrollbar-auto-hide flex min-h-0 flex-1 flex-col items-center gap-0.5 overflow-y-auto",
          "mt-2.5 w-[calc(var(--primary-rail-item-width,66px)+var(--primary-rail-item-shift,0.25rem)+var(--primary-rail-item-shift,0.25rem)+0.625rem)]",
        )}
        style={activeRailStyle}
        data-active-index={activeRailIndex >= 0 ? activeRailIndex : undefined}
        aria-label="Primary navigation"
      >
        {activeRailIndex >= 0 ? (
          <span data-testid="primary-rail-active-indicator" className="motion-rail-active-indicator" aria-hidden="true" />
        ) : null}
        {workRailItems.map(item => (
          <RailNavItem key={item.key} to={item.to} label={item.label} icon={item.icon} tourTarget={item.key === "issues" ? "issues-nav" : undefined} active={item.active} />
        ))}
        <span className="my-1 h-px w-7 shrink-0 bg-[color:var(--border-soft)]" aria-hidden="true" data-testid="primary-rail-section-divider" />
        {environmentRailItems.map(item => (
          <RailNavItem key={item.key} to={item.to} label={item.label} icon={item.icon} active={item.active} />
        ))}
      </nav>
      <div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn(
            "settings-entry-button flex items-center justify-center transition-[transform,background-color,border-color,box-shadow,color]",
            railUtilityButtonClass,
          )}
          onClick={onOpenSettings}
          aria-label={t("common.systemSettings")}
          title={t("common.systemSettings")}
          data-settings-trigger="true"
        >
          <Settings className="h-4 w-4" />
        </Button>
      </div>
    </aside>
  );
}

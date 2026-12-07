// Visual subtree of CollWe ui/src/components/PrimaryRail.tsx @ 920709366690ea7a075abafade517e1e604ecb05
// RailNavItem classNames L141-L157, web (non-desktop) shell L587-L602 / L740-L858, indicator offset L439-L455.
// Nav data is the Multi-Loop primary set. Org switcher, agents, calendar, library, avatar, and feedback are removed.
// Extra entries come from DSH sidebar.panellist registrations that also own a main panel.

import logoUrl from "@/assets/collwe-logo.png";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/context/I18nContext";
import { nativeHost, pluginPanels, subscribePluginPanels, type PluginPanel } from "@/host/native";
import { cn } from "@/lib/utils";
import { CircleCheckBig, Layers, MessageSquare, Puzzle, Route, Settings } from "lucide-react";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { NavLink, useLocation } from "react-router-dom";

const railUtilityButtonClass = "rail-utility-button h-9 w-9 overflow-hidden rounded-full border";

const HOSTED_PANEL_IDS = new Set(["plugins", "dsh-wayfinder"]);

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
  const itemShapeClass = "box-border flex h-[60px] w-[60px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-sm)] px-1 py-1 text-[9px] font-medium leading-none";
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
          ? "bg-[rgb(67_88_79/0.88)] text-white"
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

function SlotGlyph({ id, active }: { id: string; active: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    const host = nativeHost();
    if (!node || !host?.mountSlot) return;
    return host.mountSlot(node, "sidebar.panellist", { size: 17, active }, { only: id });
  }, [active, id]);
  return <span ref={ref} className="inline-flex h-[17px] w-[17px] items-center justify-center" />;
}

function RegisteredRailItem({ panel, active }: { panel: PluginPanel; active: boolean }) {
  const itemShapeClass = "box-border flex h-[60px] w-[60px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-sm)] px-1 py-1 text-[9px] font-medium leading-none";
  return (
    <NavLink
      to={`/panels/${panel.id}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative z-10 transition-colors",
        itemShapeClass,
        active
          ? "bg-[rgb(67_88_79/0.88)] text-white"
          : [
            "text-[color:color-mix(in_oklab,var(--sidebar-foreground)_86%,var(--sidebar))]",
            "hover:bg-[color:color-mix(in_oklab,var(--sidebar)_58%,white)]",
            "hover:text-[color:var(--sidebar-foreground)]",
            "dark:text-white/74 dark:hover:bg-white/[0.07] dark:hover:text-white",
          ].join(" "),
      )}
    >
      <SlotGlyph id={panel.id} active={active} />
      <span className="block w-full min-w-0 truncate text-center" title={panel.label}>{panel.label}</span>
    </NavLink>
  );
}

export function PrimaryRail({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t, locale } = useI18n();
  const location = useLocation();
  const path = location.pathname;
  const registered = useSyncExternalStore(subscribePluginPanels, pluginPanels, () => []);
  const extraPanels = registered.filter(panel => !HOSTED_PANEL_IDS.has(panel.id));
  const workRailItems = useMemo(() => [
    { key: "cowork", to: "/cowork", label: locale === "zh-CN" ? "协作" : "co-Work", icon: MessageSquare, active: path.startsWith("/cowork") },
    { key: "issues", to: "/tasks", label: locale === "zh-CN" ? "任务" : "Tasks", icon: CircleCheckBig, active: path.startsWith("/tasks") },
    { key: "longterm", to: "/long-term", label: locale === "zh-CN" ? "长程" : "Long-range", icon: Route, active: path.startsWith("/long-term") },
  ], [locale, path]);
  const environmentRailItems = useMemo(() => [
    { key: "context", to: "/context", label: t("nav.context"), icon: Layers, active: path.startsWith("/context") },
    { key: "plugins", to: "/plugins", label: locale === "zh-CN" ? "插件" : "Plugins", icon: Puzzle, active: path.startsWith("/plugins") },
  ], [locale, path, t]);
  const railItems = [...workRailItems, ...environmentRailItems];

  return (
    <aside
      data-testid="primary-rail"
      data-tour-target="primary-rail"
      className="primary-rail-shell my-2 ml-2 mr-1 flex h-[calc(100%-1rem)] w-[84px] shrink-0 flex-col items-center px-2 pb-3 pt-4 text-[color:color-mix(in_oklab,var(--foreground)_78%,white)]"
    >
      <img src={logoUrl} alt="CollWe" className="h-14 w-14 rounded-[18px] shadow-[0_10px_22px_-14px_rgb(0_0_0/0.85)] ring-1 ring-white/15" />
      <nav
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 overflow-y-auto"
        aria-label="Primary navigation"
      >
        {railItems.map(item => (
          <RailNavItem key={item.key} to={item.to} label={item.label} icon={item.icon} tourTarget={item.key === "issues" ? "issues-nav" : undefined} active={item.active} />
        ))}
        {extraPanels.length > 0 ? <span aria-hidden="true" className="my-1 block h-px w-6 shrink-0 bg-current opacity-35" /> : null}
        {extraPanels.map(panel => (
          <RegisteredRailItem key={panel.id} panel={panel} active={path.startsWith(`/panels/${panel.id}`)} />
        ))}
      </nav>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("settings-entry-button", railUtilityButtonClass)}
        onClick={onOpenSettings}
        aria-label={t("common.systemSettings")}
        title={t("common.systemSettings")}
        data-settings-trigger="true"
      >
        <Settings className="h-4 w-4" />
      </Button>
    </aside>
  );
}

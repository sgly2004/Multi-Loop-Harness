import { EntityRow } from "@/components/EntityRow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Blocks, Lock, Puzzle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

type PluginRow = {
  name: string;
  title: string;
  description: string;
  version: string;
  enabled: boolean;
  installed: boolean;
  official: boolean;
  readOnlyReason: string;
  error: string;
  rows: { id: string; moduleName: string; enabled: boolean }[];
};

type Surface = {
  plugins?: { error?: string; items?: PluginRow[] };
};

function isBuiltin(item: PluginRow) {
  return item.official === true;
}

export function PluginsPage() {
  const [searchParams] = useSearchParams();
  const [surface, setSurface] = useState<Surface | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState("");
  const [actionError, setActionError] = useState("");
  const kind = searchParams.get("kind") === "builtin" || searchParams.get("kind") === "added"
    ? searchParams.get("kind")
    : "all";

  const load = () => {
    fetch("/api/dsh/plugins", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("插件读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        setSurface({ plugins: body as Surface["plugins"] });
        setError("");
      })
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  useEffect(() => {
    load();
  }, []);

  const items = surface?.plugins?.items ?? [];
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(item => `${item.title} ${item.name} ${item.description}`.toLowerCase().includes(needle));
  }, [items, query]);
  const builtin = visible.filter(isBuiltin);
  const added = visible.filter(item => !isBuiltin(item));
  const sections = [
    kind === "added" ? null : ["内置", builtin],
    kind === "builtin" ? null : ["已添加", added],
  ].filter((section): section is [string, PluginRow[]] => section !== null && section[1].length > 0);

  function setEnabled(item: PluginRow, enabled: boolean) {
    setPending(item.name);
    setActionError("");
    fetch("/api/dsh/plugins", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: item.name, enabled }),
    })
      .then(async response => {
        const body = await response.json() as { error?: string };
        if (!response.ok) throw new Error(body.error || "插件切换失败 " + response.status);
        load();
      })
      .catch(reason => setActionError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setPending(""));
  }

  return (
    <AppShell
      sidebar={
        <>
          <ColumnTitle title="插件" description="DSH 已安装插件" />
          <SlidingContextNav activeIndex={kind === "builtin" ? 1 : kind === "added" ? 2 : 0} ariaLabel="插件">
            <ContextItem to="/plugins" icon={Blocks} label={`全部  ${items.length}`} active={kind === "all"} slidingActiveIndicator />
            <ContextItem to="/plugins?kind=builtin" icon={Lock} label={`内置  ${items.filter(isBuiltin).length}`} active={kind === "builtin"} slidingActiveIndicator />
            <ContextItem to="/plugins?kind=added" icon={Puzzle} label={`已添加  ${items.filter(item => !isBuiltin(item)).length}`} active={kind === "added"} slidingActiveIndicator />
          </SlidingContextNav>
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center gap-3 border-b border-[color:var(--border-soft)] px-4 py-3">
          <h1 className="text-lg font-semibold">插件</h1>
          <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索已安装插件" className="max-w-xs" />
        </div>
        {error ? <p className="px-4 py-3 text-sm text-destructive">{error}</p> : null}
        {surface?.plugins?.error ? <p className="px-4 py-3 text-sm text-destructive">{surface.plugins.error}</p> : null}
        {actionError ? <p className="px-4 py-3 text-sm text-destructive">{actionError}</p> : null}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {surface === null && !error ? <p className="px-4 py-6 text-sm text-muted-foreground">正在读取插件。</p> : null}
          {sections.map(([title, rows]) => (
            <section key={title}>
              <h2 className="px-4 pb-1 pt-3 text-xs font-medium text-muted-foreground">{title} {rows.length}</h2>
              {rows.map(item => (
                <EntityRow
                  key={item.name}
                  leading={<Puzzle className="h-4 w-4 text-muted-foreground" />}
                  identifier={item.version}
                  title={item.title}
                  subtitle={[item.name, item.description, item.readOnlyReason ? "随宿主提供，不能在这里停用" : "", item.error].filter(Boolean).join(" · ")}
                  trailing={(
                    <Button
                      type="button"
                      size="sm"
                      variant={item.enabled ? "outline" : "default"}
                      disabled={pending === item.name || Boolean(item.readOnlyReason)}
                      onClick={() => setEnabled(item, !item.enabled)}
                    >
                      {item.enabled ? "停用" : "启用"}
                    </Button>
                  )}
                />
              ))}
            </section>
          ))}
          {surface && visible.length === 0 && !error ? <p className="px-4 py-6 text-sm text-muted-foreground">没有匹配的插件。</p> : null}
        </div>
      </div>
    </AppShell>
  );
}

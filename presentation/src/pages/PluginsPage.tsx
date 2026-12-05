import { EntityRow } from "@/components/EntityRow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Blocks, Puzzle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type PluginRow = {
  name: string;
  title: string;
  description: string;
  version: string;
  enabled: boolean;
  installed: boolean;
  readOnlyReason: string;
  error: string;
  rows: { id: string; moduleName: string; enabled: boolean }[];
};

type Surface = {
  plugins?: { error?: string; items?: PluginRow[] };
};

export function PluginsPage() {
  const [surface, setSurface] = useState<Surface | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState("");
  const [actionError, setActionError] = useState("");

  const load = () => {
    fetch("/api/dsh/surface", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("插件读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        setSurface(body as Surface);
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
  const enabledCount = items.filter(item => item.enabled).length;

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
          <SlidingContextNav activeIndex={0} ariaLabel="插件">
            <ContextItem to="/plugins" icon={Blocks} label={`已安装  ${items.length}`} active slidingActiveIndicator />
            <ContextItem to="/plugins" icon={Puzzle} label={`已启用  ${enabledCount}`} slidingActiveIndicator />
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
          {visible.map(item => (
            <EntityRow
              key={item.name}
              leading={<Puzzle className="h-4 w-4 text-muted-foreground" />}
              identifier={item.version}
              title={item.title}
              subtitle={[item.name, item.description, item.readOnlyReason, item.error].filter(Boolean).join(" · ")}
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
          {surface && visible.length === 0 && !error ? <p className="px-4 py-6 text-sm text-muted-foreground">没有匹配的插件。</p> : null}
        </div>
      </div>
    </AppShell>
  );
}

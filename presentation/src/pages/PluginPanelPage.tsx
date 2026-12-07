import { nativeHost } from "@/host/native";
import { AppShell } from "@/shell/AppShell";
import { useParams, useSearchParams } from "react-router-dom";

export function PluginPanelPage() {
  const params = useParams<{ panelId?: string }>();
  const panelId = params.panelId || "";
  const [search] = useSearchParams();
  const project = search.get("project") || "";
  const host = nativeHost();
  return (
    <AppShell flush>
      <div className="h-full min-h-0 w-full" key={`${panelId}:${project}`}>
        {host?.renderPanel && panelId ? host.renderPanel(panelId) : <p className="p-6 text-sm">这个面板还没有注册。</p>}
      </div>
    </AppShell>
  );
}

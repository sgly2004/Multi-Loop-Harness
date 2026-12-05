import { nativeHost, type BrowserSession, type BrowserWorkspace } from "@/host/native";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Folder, MessageSquare } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

type Surface = { error?: string; items?: BrowserWorkspace[] };

function sessionLabel(session: BrowserSession): string {
  if (session.title) return session.title;
  const when = session.updatedAt ? new Date(session.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  return when ? `未命名 · ${when}` : "未命名";
}

export function CoworkPage() {
  const params = useParams<{ "*"?: string }>();
  const [workspaceId = "", sessionId = ""] = params["*"]?.split("/").filter(Boolean) ?? [];
  const navigate = useNavigate();
  const [surface, setSurface] = useState<Surface | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    const host = nativeHost();
    if (host) {
      const pull = () => {
        setSurface(host.sessionBrowser());
        setError("");
      };
      pull();
      return host.subscribeSessions(pull);
    }
    let stop = false;
    fetch("/api/dsh/surface", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("工作区读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        if (stop) return;
        const workspaces = (body as { workspaces?: { items?: BrowserWorkspace[] } }).workspaces;
        setSurface({ items: workspaces?.items ?? [] });
        setError("");
      })
      .catch(reason => {
        if (!stop) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      stop = true;
    };
  }, []);

  const workspaces = surface?.items ?? [];

  return (
    <AppShell
      flush={Boolean(sessionId)}
      sidebar={
        <>
          <ColumnTitle title="协作" description="按工作区分组的会话" />
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {workspaces.map(workspace => {
              const activeIndex = workspace.sessions.findIndex(session => session.id === sessionId);
              return (
                <section key={workspace.id} className="pb-2">
                  <ContextItem to={`/cowork/${workspace.id}`} icon={Folder} label={workspace.title || "未命名工作区"} active={workspaceId === workspace.id && !sessionId} />
                  <SlidingContextNav activeIndex={activeIndex} ariaLabel={workspace.title || "工作区会话"}>
                    {workspace.sessions.map(session => (
                      <ContextItem
                        key={session.id}
                        to={`/cowork/${workspace.id}/${session.id}`}
                        icon={MessageSquare}
                        label={sessionLabel(session)}
                        active={session.id === sessionId}
                        slidingActiveIndicator
                      />
                    ))}
                  </SlidingContextNav>
                  {workspace.sessions.length === 0 ? <p className="px-3 py-1 text-xs text-muted-foreground">没有可继续的会话</p> : null}
                </section>
              );
            })}
          </div>
        </>
      }
    >
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {surface?.error ? <p className="text-sm text-destructive">{surface.error}</p> : null}
      {surface === null && !error ? <p className="text-sm text-muted-foreground">正在读取工作区。</p> : null}
      {surface && workspaces.length === 0 && !surface.error ? <p className="text-sm text-muted-foreground">当前配置里没有工作区。</p> : null}
      {!sessionId && workspaceId ? (
        <WorkspaceHome
          workspace={workspaces.find(item => item.id === workspaceId) ?? null}
          creating={creating}
          createError={createError}
          onCreate={() => {
            const host = nativeHost();
            if (!host) {
              setCreateError("当前页面没有接上宿主会话服务。");
              return;
            }
            setCreating(true);
            setCreateError("");
            host.createSession(workspaceId).then(id => {
              setCreating(false);
              if (!id) {
                setCreateError("宿主没有返回新会话。");
                return;
              }
              navigate(`/cowork/${workspaceId}/${id}`);
            }).catch(reason => {
              setCreating(false);
              setCreateError(reason instanceof Error ? reason.message : String(reason));
            });
          }}
        />
      ) : null}
      {sessionId ? <NativeSession sessionId={sessionId} /> : null}
    </AppShell>
  );
}

function WorkspaceHome({ workspace, creating, createError, onCreate }: { workspace: BrowserWorkspace | null; creating: boolean; createError: string; onCreate: () => void }) {
  if (!workspace) return <p className="text-sm text-muted-foreground">正在读取这个工作区。</p>;
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">{workspace.title || "未命名工作区"}</h1>
      <p className="text-sm text-muted-foreground">{workspace.path}</p>
      <p className="text-sm">{workspace.sessions.length} 个可继续会话</p>
      <button type="button" className="rounded-md border border-border bg-card px-3 py-1.5 text-sm" disabled={creating} onClick={onCreate}>
        {creating ? "正在创建会话" : "新建会话"}
      </button>
      {createError ? <p className="text-sm text-destructive">{createError}</p> : null}
    </div>
  );
}

function NativeSession({ sessionId }: { sessionId: string }) {
  const host = nativeHost();
  const opened = useRef("");
  const openError = useRef("");
  if (host && opened.current !== sessionId) {
    try {
      host.openSession(sessionId);
      opened.current = sessionId;
      openError.current = "";
    } catch (reason) {
      openError.current = reason instanceof Error ? reason.message : String(reason);
    }
  }
  if (!host) return <p className="text-sm text-destructive">会话组件没有挂到当前页面。请从正式客户端进入协作页。</p>;
  if (openError.current && opened.current !== sessionId) return <p className="text-sm text-destructive">{openError.current}</p>;
  return (
    <div data-mlh-native-conversation className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
      {host.renderMain("main", {}, { entryKey: "conversation" })}
    </div>
  );
}

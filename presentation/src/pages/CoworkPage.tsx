import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { nativeHost, type BrowserSession, type BrowserWorkspace, type LayoutSnapshot } from "@/host/native";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Archive, ArchiveRestore, ChevronDown, ChevronRight, ExternalLink, Folder, FolderOpen, MessageSquare, MoreHorizontal, Pencil, Pin, PinOff, Plus } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";

const FOLDER_KEY = "mlh-cowork-folders";
const WIDTH_KEY = "mlh-rightbar-width";
const RIGHTBAR_MIN = 300;

type Surface = { error?: string; items?: BrowserWorkspace[] };

function readFolders(): Record<string, boolean> {
  try {
    const parsed = JSON.parse(localStorage.getItem(FOLDER_KEY) || "{}") as Record<string, boolean>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function sessionLabel(session: BrowserSession): string {
  if (session.title) return session.title;
  if (session.blank) return "新会话";
  const when = session.updatedAt ? new Date(session.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  return when ? `未命名 · ${when}` : "未命名";
}

function visibleSession(session: BrowserSession, activeId: string, showArchived: boolean, newestBlankId: string): boolean {
  if (session.id === activeId) return true;
  if (session.archived && !showArchived) return false;
  if (session.origin === "subagent") return false;
  if (session.blank && session.id !== newestBlankId) return false;
  return true;
}

export function CoworkPage() {
  const params = useParams<{ "*"?: string }>();
  const [workspaceId = "", sessionId = ""] = params["*"]?.split("/").filter(Boolean) ?? [];
  const navigate = useNavigate();
  const [surface, setSurface] = useState<Surface | null>(null);
  const [error, setError] = useState("");
  const [folders, setFolders] = useState(readFolders);
  const [showArchived, setShowArchived] = useState(false);
  const [secretaryId, setSecretaryId] = useState("");
  const [actionError, setActionError] = useState("");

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
      })
      .catch(reason => {
        if (!stop) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    let stop = false;
    fetch("/api/secretary", { credentials: "same-origin" })
      .then(response => response.ok ? response.json() : null)
      .then(body => {
        if (stop || !body) return;
        const id = (body as { config?: { sessionId?: string | null } }).config?.sessionId;
        setSecretaryId(id || "");
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  const workspaces = surface?.items ?? [];
  const secretary = secretaryId
    ? workspaces.flatMap(workspace => workspace.sessions.map(session => ({ workspace, session }))).find(item => item.session.id === secretaryId) ?? null
    : null;

  function toggleFolder(id: string, open: boolean) {
    setFolders(current => {
      const next = { ...current, [id]: open };
      localStorage.setItem(FOLDER_KEY, JSON.stringify(next));
      return next;
    });
  }

  return (
    <AppShell
      flush={Boolean(sessionId)}
      sidebar={
        <>
          <ColumnTitle title="协作" description="按工作区文件夹组织的会话" />
          <div className="flex items-center justify-between px-3 pb-1">
            <button type="button" className="text-xs text-muted-foreground" onClick={() => setShowArchived(value => !value)}>
              {showArchived ? "隐藏已归档" : "显示已归档"}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {secretary ? (
              <div className="pb-2">
                <p className="px-3 pb-1 text-xs text-muted-foreground">秘书</p>
                <ContextItem
                  to={`/cowork/${secretary.workspace.id}/${secretary.session.id}`}
                  icon={Pin}
                  label={sessionLabel(secretary.session)}
                  active={sessionId === secretary.session.id}
                />
              </div>
            ) : secretaryId ? (
              <p className="px-3 pb-2 text-xs text-muted-foreground">秘书会话 {secretaryId} 不在当前工作区列表里。</p>
            ) : null}
            {workspaces.map(workspace => {
              const open = folders[workspace.id] ?? true;
              const newestBlankId = workspace.sessions.filter(session => session.blank).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? "";
              const rows = workspace.sessions.filter(session => visibleSession(session, sessionId, showArchived, newestBlankId));
              const activeIndex = rows.findIndex(session => session.id === sessionId);
              return (
                <section key={workspace.id} className="pb-2">
                  <WorkspaceFolder
                    workspace={workspace}
                    open={open}
                    active={workspaceId === workspace.id && !sessionId}
                    onToggle={() => toggleFolder(workspace.id, !open)}
                    onOpen={() => navigate(`/cowork/${workspace.id}`)}
                    onError={setActionError}
                  />
                  {open ? (
                    <div className="pl-3">
                      <SlidingContextNav activeIndex={activeIndex} ariaLabel={workspace.title || "工作区会话"}>
                        {rows.map(session => (
                          <SessionRow key={session.id} workspaceId={workspace.id} session={session} active={session.id === sessionId} onError={setActionError} />
                        ))}
                      </SlidingContextNav>
                      {rows.length === 0 ? <p className="px-3 py-1 text-xs text-muted-foreground">这个文件夹里没有可显示的会话</p> : null}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
          {actionError ? <p className="px-3 py-2 text-xs text-destructive">{actionError}</p> : null}
        </>
      }
    >
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {surface === null && !error ? <p className="text-sm text-muted-foreground">正在读取工作区。</p> : null}
      {surface && workspaces.length === 0 && !error ? <p className="text-sm text-muted-foreground">当前配置里没有工作区。</p> : null}
      {!sessionId && workspaceId ? <WorkspaceHome workspace={workspaces.find(item => item.id === workspaceId) ?? null} /> : null}
      {sessionId ? <NativeSession sessionId={sessionId} /> : null}
    </AppShell>
  );
}

function WorkspaceFolder({ workspace, open, active, onToggle, onOpen, onError }: {
  workspace: BrowserWorkspace;
  open: boolean;
  active: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const Icon = open ? FolderOpen : Folder;
  return (
    <div className={`mx-1.5 flex items-center gap-1 rounded-md px-1 py-1 text-sm ${active ? "bg-accent text-foreground" : "text-foreground/80"}`}>
      <button type="button" className="rounded p-1 hover:bg-accent" aria-label={open ? "折叠工作区" : "展开工作区"} onClick={onToggle}>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={onOpen}>
        <Icon className="h-4 w-4 shrink-0" />
        <span className="truncate">{workspace.title || "未命名工作区"}</span>
      </button>
      <button
        type="button"
        className="rounded p-1 hover:bg-accent"
        aria-label="在这个工作区新建会话"
        disabled={busy || workspace.id === "loose"}
        onClick={() => {
          const host = nativeHost();
          if (!host) {
            onError("当前页面没有接上宿主会话服务。");
            return;
          }
          setBusy(true);
          host.createSession(workspace.id).then(id => {
            setBusy(false);
            if (!id) {
              onError("宿主没有返回新会话。");
              return;
            }
            onError("");
            navigate(`/cowork/${workspace.id}/${id}`);
          }).catch(reason => {
            setBusy(false);
            onError(reason instanceof Error ? reason.message : String(reason));
          });
        }}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label="打开文件夹"
        title="打开文件夹"
        disabled={!workspace.path}
        onClick={() => {
          const host = nativeHost();
          if (!host?.revealPath) {
            onError("当前页面不能打开文件夹。");
            return;
          }
          host.revealPath(workspace.path).catch(reason => onError(reason instanceof Error ? reason.message : String(reason)));
        }}
      >
        <ExternalLink className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function SessionRow({ workspaceId, session, active, onError }: {
  workspaceId: string;
  session: BrowserSession;
  active: boolean;
  onError: (message: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(session.title);
  if (!renaming) {
    return (
      <div className="group relative">
        <ContextItem
          to={`/cowork/${workspaceId}/${session.id}`}
          icon={session.pinned ? Pin : MessageSquare}
          label={`${session.running ? "● " : ""}${sessionLabel(session)}`}
          active={active}
          slidingActiveIndicator
        />
        <SessionMenu session={session} onRename={() => { setTitle(session.title); setRenaming(true); }} onError={onError} />
      </div>
    );
  }
  return (
    <form
      className="mx-1.5 px-3 py-1"
      onSubmit={event => {
        event.preventDefault();
        const host = nativeHost();
        if (!host?.renameSession) return;
        host.renameSession(session.id, title.trim()).then(() => {
          setRenaming(false);
          onError("");
        }).catch(reason => onError(reason instanceof Error ? reason.message : String(reason)));
      }}
    >
      <input className="w-full rounded border border-border bg-card px-2 py-1 text-sm" value={title} aria-label="会话名称" onChange={event => setTitle(event.target.value)} autoFocus />
    </form>
  );
}

function SessionMenu({ session, onRename, onError }: { session: BrowserSession; onRename: () => void; onError: (message: string) => void }) {
  const host = nativeHost();
  if (!host?.pinSession) return null;
  const fail = (reason: unknown) => onError(reason instanceof Error ? reason.message : String(reason));
  return (
    <div className="absolute right-1.5 top-1/2 z-10 -translate-y-1/2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-border/80 bg-card text-foreground shadow-sm hover:bg-accent"
            aria-label="会话操作"
            title="置顶、归档、重命名"
            onClick={event => event.preventDefault()}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="w-36">
          <DropdownMenuItem onClick={event => {
            event.stopPropagation();
            const action = session.pinned ? host.unpinSession(session.id) : host.pinSession(session.id);
            action.catch(fail);
          }}>
            {session.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            {session.pinned ? "取消置顶" : "置顶"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={event => {
            event.stopPropagation();
            const action = session.archived ? host.unarchiveSession(session.id) : host.archiveSession(session.id);
            action.catch(fail);
          }}>
            {session.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
            {session.archived ? "取消归档" : "归档"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={event => { event.stopPropagation(); onRename(); }}>
            <Pencil className="h-4 w-4" />
            重命名
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function WorkspaceHome({ workspace }: { workspace: BrowserWorkspace | null }) {
  if (!workspace) return <p className="text-sm text-muted-foreground">正在读取这个工作区。</p>;
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">{workspace.title || "未命名工作区"}</h1>
      <p className="text-sm text-muted-foreground">{workspace.path || "没有文件夹路径"}</p>
      <p className="text-sm">{workspace.sessions.filter(session => !session.archived).length} 个会话</p>
    </div>
  );
}

function NativeSession({ sessionId }: { sessionId: string }) {
  const host = nativeHost();
  const [openError, setOpenError] = useState("");
  const [layout, setLayout] = useState<LayoutSnapshot | null>(null);
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY) || 0);
    return saved >= RIGHTBAR_MIN ? saved : 420;
  });
  const rowRef = useRef<HTMLDivElement>(null);
  const [rowWidth, setRowWidth] = useState(960);

  useEffect(() => {
    if (!host) return;
    try {
      host.openSession(sessionId);
      setOpenError("");
    } catch (reason) {
      setOpenError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [host, sessionId]);

  useEffect(() => {
    if (!host?.subscribeLayout) return;
    const pull = () => setLayout(host.layoutSnapshot());
    pull();
    return host.subscribeLayout(pull);
  }, [host]);

  useEffect(() => {
    const node = rowRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setRowWidth(node.getBoundingClientRect().width));
    observer.observe(node);
    setRowWidth(node.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, [sessionId]);

  if (!host) return <p className="text-sm text-destructive">会话组件没有挂到当前页面。请从正式客户端进入协作页。</p>;
  if (openError) return <p className="text-sm text-destructive">{openError}</p>;

  const shown = Boolean(layout?.rightbarShown);
  const panelWidth = Math.min(Math.max(width, RIGHTBAR_MIN), Math.max(RIGHTBAR_MIN, rowWidth * 0.7));

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelWidth;
    const move = (moveEvent: PointerEvent) => {
      const next = Math.min(Math.max(startWidth - (moveEvent.clientX - startX), RIGHTBAR_MIN), Math.max(RIGHTBAR_MIN, rowWidth * 0.7));
      setWidth(next);
      host?.setRightbarWidth?.(next);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      setWidth(current => {
        localStorage.setItem(WIDTH_KEY, String(Math.round(current)));
        return current;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }

  return (
    <div ref={rowRef} className="flex h-full min-h-0 w-full flex-1">
      <div data-mlh-native-conversation className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {host.renderMain("main", {}, { entryKey: "conversation" })}
      </div>
      <div
        data-mlh-native-rightbar
        className="relative h-full min-h-0 shrink-0 overflow-hidden"
        style={{ width: shown ? panelWidth : 0 }}
      >
        {shown ? (
          <div className="mlh-rightbar-handle" data-dragging="false" role="separator" aria-orientation="vertical" aria-label="调整右侧面板宽度" onPointerDown={startDrag} />
        ) : null}
        {host.renderRightbar?.({ width: panelWidth, viewportWidth: rowWidth, canShow: panelWidth >= RIGHTBAR_MIN })}
      </div>
    </div>
  );
}

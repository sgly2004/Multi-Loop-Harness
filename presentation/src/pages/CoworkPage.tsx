import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Folder, MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

type SessionItem = { id: string; title: string; createdAt: number; cwd: string; origin: string };
type WorkspaceItem = { id: string; title: string; path: string; sessions: SessionItem[] };
type Surface = { workspaces?: { error?: string; items?: WorkspaceItem[] } };
type Transcript = { id: string; title?: string; cwd?: string; error?: string; messages?: { role: string; text: string }[] };

function sessionLabel(session: SessionItem): string {
  const when = new Date(session.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const tail = session.id.slice(-4);
  return `${when} · ${tail}`;
}

export function CoworkPage() {
  const params = useParams<{ "*"?: string }>();
  const [workspaceId = "", sessionId = ""] = params["*"]?.split("/").filter(Boolean) ?? [];
  const [surface, setSurface] = useState<Surface | null>(null);
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [transcriptError, setTranscriptError] = useState("");

  useEffect(() => {
    fetch("/api/dsh/surface", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("工作区读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        setSurface(body as Surface);
        setError("");
      })
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  useEffect(() => {
    if (!sessionId) {
      setTranscript(null);
      return;
    }
    let stop = false;
    fetch(`/api/dsh/session?id=${encodeURIComponent(sessionId)}`, { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("会话读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        if (!stop) {
          setTranscript(body as Transcript);
          setTranscriptError("");
        }
      })
      .catch(reason => {
        if (!stop) setTranscriptError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      stop = true;
    };
  }, [sessionId]);

  const workspaces = surface?.workspaces?.items ?? [];
  const flat = workspaces.flatMap(workspace => workspace.sessions.map(session => ({ workspace, session })));
  const activeIndex = Math.max(0, flat.findIndex(item => item.session.id === sessionId));

  return (
    <AppShell
      sidebar={
        <>
          <ColumnTitle title="协作" description="DSH 工作区与会话" />
          <SlidingContextNav activeIndex={activeIndex} ariaLabel="协作" className="min-h-0 flex-1 overflow-y-auto py-1">
            {workspaces.map(workspace => (
              <div key={workspace.id}>
                <ContextItem to={`/cowork/${workspace.id}`} icon={Folder} label={workspace.title} active={workspaceId === workspace.id && !sessionId} slidingActiveIndicator />
                {workspace.sessions.map(session => (
                  <ContextItem
                    key={session.id}
                    to={`/cowork/${workspace.id}/${session.id}`}
                    icon={MessageSquare}
                    label={session.title || sessionLabel(session)}
                    active={session.id === sessionId}
                    slidingActiveIndicator
                  />
                ))}
              </div>
            ))}
          </SlidingContextNav>
        </>
      }
    >
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {surface?.workspaces?.error ? <p className="text-sm text-destructive">{surface.workspaces.error}</p> : null}
      {surface === null && !error ? <p className="text-sm text-muted-foreground">正在读取工作区。</p> : null}
      {surface && workspaces.length === 0 && !surface.workspaces?.error ? <p className="text-sm text-muted-foreground">当前配置里没有工作区。</p> : null}
      {!sessionId && workspaceId ? <WorkspaceHome workspace={workspaces.find(item => item.id === workspaceId) ?? null} /> : null}
      {sessionId ? <SessionHome transcript={transcript} error={transcriptError} fallback={flat.find(item => item.session.id === sessionId)?.session ?? null} /> : null}
    </AppShell>
  );
}

function WorkspaceHome({ workspace }: { workspace: WorkspaceItem | null }) {
  if (!workspace) return <p className="text-sm text-muted-foreground">正在读取这个工作区。</p>;
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">{workspace.title}</h1>
      <p className="text-sm text-muted-foreground">{workspace.path}</p>
      <p className="text-sm">{workspace.sessions.length} 个会话</p>
    </div>
  );
}

function SessionHome({ transcript, error, fallback }: { transcript: Transcript | null; error: string; fallback: SessionItem | null }) {
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!transcript) return <p className="text-sm text-muted-foreground">正在读取会话。</p>;
  const title = transcript.title || fallback?.title || transcript.id;
  const messages = transcript.messages ?? [];
  const conversational = messages.filter(message => message.role !== "system");
  const shown = conversational.length > 0 ? conversational : messages;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-[color:var(--border-soft)] pb-3">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{transcript.cwd || fallback?.cwd}</p>
        {transcript.error ? <p className="text-sm text-destructive">{transcript.error}</p> : null}
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto py-4">
        {shown.length === 0 ? <p className="text-sm text-muted-foreground">这条会话还没有可读的对话。</p> : null}
        {shown.map((message, index) => (
          <article key={index} className="rounded-xl border border-border bg-card/80 px-3 py-2">
            <p className="text-xs text-muted-foreground">{message.role}</p>
            <p className="whitespace-pre-wrap text-sm leading-6">{message.text}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

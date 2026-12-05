import { MarkdownBody } from "@/components/MarkdownBody";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { contextReturnHref } from "./ContextSettings";

type Layer = "notes" | "wiki" | "core" | "dreams";

type Note = {
  id: string;
  scope: string;
  title: string;
  type: string;
  basis: string;
  content: string;
  sourceRefs: string[];
  status: string;
  revision: number;
  updatedAt: number;
};

type WikiPage = { slug: string; content: string };
type CoreMemory = { content: string; revision: number; sourceRefs: string[] } | null;
type DreamReport = { id: string; report: unknown };

async function readJson(response: Response): Promise<unknown> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body && typeof body === "object" && "error" in body ? String((body as { error?: unknown }).error || "") : "";
    throw new Error(error || `读取失败 ${response.status}`);
  }
  return body;
}

function sourceHref(ref: string): string | null {
  if (!ref) return null;
  if (ref.startsWith("session:")) return `/cowork/direct/${ref.slice("session:".length)}`;
  if (ref.startsWith("rec-")) return `/context?record=${encodeURIComponent(ref)}`;
  return `/context?q=${encodeURIComponent(ref)}`;
}

export function MemoryBrowser({ layer }: { layer: Layer }) {
  const [scopes, setScopes] = useState<string[]>(["global"]);
  const [scope, setScope] = useState("global");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState<Note[]>([]);
  const [wiki, setWiki] = useState<WikiPage[]>([]);
  const [core, setCore] = useState<CoreMemory>(null);
  const [dreams, setDreams] = useState<DreamReport[]>([]);
  const [selected, setSelected] = useState("");
  const [dreaming, setDreaming] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let stop = false;
    fetch("/api/memory/scopes", { credentials: "same-origin" })
      .then(readJson)
      .then(body => {
        if (stop) return;
        const next = (body as { scopes?: string[] }).scopes ?? ["global"];
        setScopes(next);
        if (!next.includes(scope)) setScope(next[0] || "global");
      })
      .catch(reason => {
        if (!stop) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      stop = true;
    };
  }, [scope]);

  useEffect(() => {
    let stop = false;
    setLoading(true);
    const path = layer === "notes"
      ? `/api/memory/notes?scope=${encodeURIComponent(scope)}`
      : layer === "wiki"
        ? `/api/memory/wiki?scope=${encodeURIComponent(scope)}`
        : layer === "core"
          ? `/api/memory/core?scope=${encodeURIComponent(scope)}`
          : "/api/memory/dreams";
    fetch(path, { credentials: "same-origin" })
      .then(readJson)
      .then(body => {
        if (stop) return;
        setError("");
        if (layer === "notes") {
          const rows = Array.isArray(body) ? body as Note[] : [];
          setNotes(rows);
          setSelected(current => rows.some(row => row.id === current) ? current : rows[0]?.id || "");
        } else if (layer === "wiki") {
          const rows = Array.isArray(body) ? body as WikiPage[] : [];
          setWiki(rows);
          setSelected(current => rows.some(row => row.slug === current) ? current : rows[0]?.slug || "");
        } else if (layer === "core") {
          setCore((body as { core?: CoreMemory }).core ?? null);
        } else {
          setDreams(Array.isArray(body) ? body as DreamReport[] : []);
          setSelected(current => {
            const rows = Array.isArray(body) ? body as DreamReport[] : [];
            return rows.some(row => row.id === current) ? current : rows[0]?.id || "";
          });
        }
      })
      .catch(reason => {
        if (!stop) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!stop) setLoading(false);
      });
    return () => {
      stop = true;
    };
  }, [layer, scope, reloadKey]);

  const note = notes.find(item => item.id === selected) ?? null;
  const page = wiki.find(item => item.slug === selected) ?? null;
  const dream = dreams.find(item => item.id === selected) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h1 className="text-lg font-semibold">{layer === "notes" ? "记忆笔记" : layer === "wiki" ? "知识库" : layer === "core" ? "核心记忆" : "整理记录"}</h1>
          <p className="text-xs text-muted-foreground">作用域来自现有 Memory 存储</p>
        </div>
        <div className="flex items-center gap-2">
          {layer !== "dreams" ? (
            <select className="rounded-md border border-border bg-card px-2 py-1 text-sm" value={scope} aria-label="记忆作用域" onChange={event => setScope(event.target.value)}>
              {scopes.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          ) : null}
          {layer === "dreams" ? (
            <button
              type="button"
              className="rounded-md border border-border px-2 py-1 text-sm"
              disabled={dreaming}
              onClick={() => {
                setDreaming(true);
                fetch("/api/memory/dreams", {
                  method: "POST",
                  credentials: "same-origin",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ scope }),
                }).then(readJson).then(() => {
                  setDreaming(false);
                  setReloadKey(value => value + 1);
                }).catch(reason => {
                  setDreaming(false);
                  setError(reason instanceof Error ? reason.message : String(reason));
                });
              }}
            >
              {dreaming ? "正在整理" : "按次整理"}
            </button>
          ) : null}
          <Link className="text-sm text-primary" to={contextReturnHref()}>返回原始记录</Link>
        </div>
      </header>
      {error ? <p className="px-4 py-2 text-sm text-destructive">{error}</p> : null}
      {loading ? <p className="px-4 py-3 text-sm text-muted-foreground">正在读取记忆。</p> : null}
      {!loading && layer === "notes" ? (
        <Split
          items={notes.map(item => ({ id: item.id, label: item.title || item.id, detail: `${item.scope} · r${item.revision} · ${item.basis}` }))}
          selected={selected}
          onSelect={setSelected}
          empty="这个作用域没有记忆笔记。"
        >
          {note ? <NoteDetail note={note} /> : null}
        </Split>
      ) : null}
      {!loading && layer === "wiki" ? (
        <Split
          items={wiki.map(item => ({ id: item.slug, label: item.slug, detail: scope }))}
          selected={selected}
          onSelect={setSelected}
          empty="这个作用域没有知识库页面。"
        >
          {page ? (
            <article className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <h2 className="mb-2 text-base font-semibold">{page.slug}</h2>
              <MarkdownBody>{page.content || "这一页是空的。"}</MarkdownBody>
            </article>
          ) : null}
        </Split>
      ) : null}
      {!loading && layer === "core" ? (
        <article className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {core?.content ? (
            <>
              <p className="mb-2 text-xs text-muted-foreground">修订 {core.revision} · 作用域 {scope}</p>
              <MarkdownBody>{core.content}</MarkdownBody>
              <SourceLinks refs={core.sourceRefs} />
            </>
          ) : <p className="text-sm text-muted-foreground">这个作用域还没有核心记忆。</p>}
        </article>
      ) : null}
      {!loading && layer === "dreams" ? (
        <Split
          items={dreams.map(item => ({ id: item.id, label: item.id, detail: "整理报告" }))}
          selected={selected}
          onSelect={setSelected}
          empty="还没有整理记录。"
        >
          {dream ? <DreamDetail report={dream.report} /> : null}
        </Split>
      ) : null}
    </div>
  );
}

function Split({ items, selected, onSelect, empty, children }: {
  items: { id: string; label: string; detail: string }[];
  selected: string;
  onSelect: (id: string) => void;
  empty: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1">
      <div className="w-72 shrink-0 overflow-y-auto border-r border-border">
        {items.length === 0 ? <p className="px-3 py-3 text-sm text-muted-foreground">{empty}</p> : null}
        {items.map(item => (
          <button key={item.id} type="button" className={`block w-full px-3 py-2 text-left text-sm ${item.id === selected ? "bg-accent" : ""}`} onClick={() => onSelect(item.id)}>
            <span className="block truncate font-medium">{item.label}</span>
            <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
          </button>
        ))}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function NoteDetail({ note }: { note: Note }) {
  return (
    <article className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      <h2 className="text-base font-semibold">{note.title || note.id}</h2>
      <p className="mb-3 text-xs text-muted-foreground">
        {note.scope} · {note.type} · {note.basis} · {note.status} · 修订 {note.revision}
        {note.updatedAt ? ` · ${new Date(note.updatedAt).toLocaleString("zh-CN")}` : ""}
      </p>
      <MarkdownBody>{note.content || "这条笔记没有正文。"}</MarkdownBody>
      <SourceLinks refs={note.sourceRefs} />
    </article>
  );
}

function SourceLinks({ refs }: { refs: string[] }) {
  if (!refs?.length) return <p className="mt-4 text-xs text-muted-foreground">没有来源引用。</p>;
  return (
    <ul className="mt-4 space-y-1 text-sm">
      {refs.map(ref => {
        const href = sourceHref(ref);
        return (
          <li key={ref}>
            {href ? <Link className="text-primary" to={href}>{ref}</Link> : ref}
          </li>
        );
      })}
    </ul>
  );
}

function DreamDetail({ report }: { report: unknown }) {
  if (!report || typeof report !== "object") return <p className="px-4 py-3 text-sm text-muted-foreground">这份整理记录没有正文。</p>;
  const record = report as Record<string, unknown>;
  const text = ["summary", "report", "body", "text"].map(key => record[key]).find(value => typeof value === "string") as string | undefined;
  const changes = Array.isArray(record.changes) ? record.changes : [];
  return (
    <article className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {text ? <MarkdownBody>{text}</MarkdownBody> : <p className="text-sm text-muted-foreground">报告没有摘要字段。</p>}
      {changes.length ? (
        <ul className="mt-4 space-y-2 text-sm">
          {changes.map((change, index) => {
            const item = change as { op?: string; title?: string; rationale?: string; recordId?: string; id?: string };
            return (
              <li key={`${item.id || item.recordId || index}`} className="rounded-md border border-border px-3 py-2">
                <p>{item.op || "变更"} {item.title || item.id || ""}</p>
                {item.rationale ? <p className="text-xs text-muted-foreground">{item.rationale}</p> : null}
                {item.recordId ? <Link className="text-xs text-primary" to={`/context?record=${encodeURIComponent(item.recordId)}`}>{item.recordId}</Link> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </article>
  );
}

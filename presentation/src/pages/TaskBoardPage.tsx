import { formatMetrics } from "@/adapters/metric-text";
import { taskToKanbanIssue, type LongTermTaskRecord } from "@/adapters/task-board";
import { IssuesList } from "@/components/IssuesList";
import { PriorityIcon } from "@/components/PriorityIcon";
import { StatusIcon } from "@/components/StatusIcon";
import { DialogProvider } from "@/context/DialogContext";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem } from "@/shell/ContextNav";
import type { Issue } from "@collwe/shared";
import { Clock3, FolderKanban, ListTodo } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

const RECENT_KEY = "mlh-recent-tasks";
const RECENT_LIMIT = 5;

type RecentTask = { id: string; title: string; identifier: string };

function readRecent(): RecentTask[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]") as RecentTask[];
    return Array.isArray(parsed) ? parsed.filter(item => item?.id && item.title) : [];
  } catch {
    return [];
  }
}

function useTasks() {
  const [tasks, setTasks] = useState<LongTermTaskRecord[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stop = false;
    const load = () => {
      fetch("/api/longterm/tasks", { credentials: "same-origin" })
        .then(response => {
          if (!response.ok) throw new Error("任务读取失败 " + response.status);
          return response.json();
        })
        .then(body => {
          if (stop) return;
          setTasks(Array.isArray(body) ? body as LongTermTaskRecord[] : []);
          setError("");
        })
        .catch(reason => {
          if (!stop) setError(reason instanceof Error ? reason.message : String(reason));
        });
    };
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);
  return { tasks, error };
}

export function TaskBoardPage() {
  const params = useParams<{ "*"?: string }>();
  const taskKey = decodeTaskKey(params["*"]);
  const navigate = useNavigate();
  const { tasks, error } = useTasks();
  const issues = useMemo(() => (tasks ?? []).map(taskToKanbanIssue), [tasks]);
  const task = tasks?.find(item => item.id === taskKey || item.identifier === taskKey || item.title === taskKey) ?? null;
  const taskId = task?.id || taskKey;
  const openIssue = issues.find(item => item.id === taskId) ?? null;
  const [recent, setRecent] = useState<RecentTask[]>(readRecent);
  useEffect(() => {
    if (!openIssue) return;
    const next = [
      { id: openIssue.id, title: openIssue.title || "未命名", identifier: openIssue.identifier || "" },
      ...readRecent().filter(item => item.id !== openIssue.id),
    ].slice(0, 12);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    setRecent(next);
  }, [openIssue]);
  useEffect(() => {
    if (!task || task.id === taskKey) return;
    navigate(`/tasks/${task.id}`, { replace: true });
  }, [navigate, task, taskKey]);

  return (
    <DialogProvider>
      <AppShell sidebar={<TaskSidebar issues={issues} taskId={taskId} recent={recent} />}>
        {taskId ? <TaskDetail task={task} issue={openIssue} error={error} loaded={tasks !== null} /> : (
          <TaskList issues={issues} tasks={tasks} error={error} />
        )}
      </AppShell>
    </DialogProvider>
  );
}

function TaskSidebar({ issues, taskId, recent }: { issues: Issue[]; taskId: string; recent: RecentTask[] }) {
  const [params] = useSearchParams();
  const goal = params.get("goal") || "";
  const recentItems = recent.slice(0, RECENT_LIMIT);
  const goals = new Map<string, { id: string; title: string; count: number }>();
  for (const issue of issues) {
    const id = issue.projectId || "";
    if (!id) continue;
    const title = issue.labels.find(label => label.id.startsWith("lt:"))?.name || id;
    const current = goals.get(id) ?? { id, title, count: 0 };
    current.count += 1;
    goals.set(id, current);
  }

  return (
    <>
      <ColumnTitle title="任务" description="全部任务、最近浏览和项目" />
      <nav aria-label="任务" className="scrollbar-auto-hide flex min-h-0 flex-1 flex-col overflow-y-auto py-1">
        <ContextItem to="/tasks" icon={ListTodo} label="全部任务" active={!taskId && !goal} />
        <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">最近浏览</div>
        {recentItems.length === 0 ? (
          <p className="px-3 py-1 text-xs text-muted-foreground">打开一条任务后会出现在这里。</p>
        ) : recentItems.map(item => (
          <ContextItem
            key={item.id}
            to={`/tasks/${item.id}`}
            icon={Clock3}
            label={item.identifier ? `${item.identifier}  ${item.title}` : item.title}
            active={taskId === item.id}
          />
        ))}
        <div className="mx-3 my-2 h-px shrink-0 bg-[color:var(--border-soft)]" />
        <div className="px-3 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">项目</div>
        {[...goals.values()].length === 0 ? (
          <p className="px-3 py-1 text-xs text-muted-foreground">还没有按项目归类的任务。</p>
        ) : [...goals.values()].map(item => (
          <ContextItem
            key={item.id}
            to={`/tasks?goal=${encodeURIComponent(item.id)}`}
            icon={FolderKanban}
            label={item.title}
            active={!taskId && goal === item.id}
          />
        ))}
      </nav>
    </>
  );
}

function decodeTaskKey(value: string | undefined): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function TaskList({ issues, tasks, error }: { issues: Issue[]; tasks: LongTermTaskRecord[] | null; error: string }) {
  const navigate = useNavigate();
  useState(() => {
    const key = "dsh-tasks";
    const parsed = JSON.parse(localStorage.getItem(key) || "{}") as { displayProperties?: string[] };
    parsed.displayProperties = ["identifier", "priority", "labels", "project"];
    localStorage.setItem(key, JSON.stringify(parsed));
    return true;
  });
  const [params] = useSearchParams();
  const status = params.get("status");
  const goal = params.get("goal");
  const visible = issues.filter(issue => {
    if (status && status !== "all" && issue.status !== status) return false;
    if (goal && issue.projectId !== goal) return false;
    return true;
  });
  const projects = [...new Map(issues.filter(issue => issue.projectId).map(issue => {
    const title = issue.labels.find(label => label.id.startsWith("lt:"))?.name || issue.projectId || "";
    return [issue.projectId, { id: issue.projectId || "", name: title, color: "#6b655c", icon: null }];
  })).values()];

  return (
    <>
      {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
      {tasks === null && !error ? <p className="text-sm text-muted-foreground">正在读取任务。</p> : null}
      {tasks !== null ? (
        <IssuesList
          issues={visible}
          hasData
          projects={projects as never}
          viewStateKey="dsh-tasks"
          onOpenIssue={issue => navigate(`/tasks/${issue.id}`)}
          onUpdateIssue={() => {}}
        />
      ) : null}
    </>
  );
}

function TaskDetail({ task, issue, error, loaded }: { task: LongTermTaskRecord | null; issue: Issue | null; error: string; loaded: boolean }) {
  if (error && !task) return <p className="text-sm text-destructive">{error}</p>;
  if (!task || !issue) return <p className="text-sm text-muted-foreground">{loaded ? "找不到这条任务。" : "正在读取这条任务。"}</p>;
  const activity = Array.isArray(task.activity) ? task.activity : [];
  return (
    <div className="issue-detail-container h-full min-h-0 overflow-y-auto" data-testid="issue-detail-main-scroll">
      <div className="issue-detail-layout mx-auto min-h-full max-w-6xl" data-testid="issue-detail-layout">
        <section className="issue-detail-heading min-w-0 space-y-3" data-testid="issue-detail-heading">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <StatusIcon status={issue.status} className="h-4 w-4" />
            <span>{issue.identifier}</span>
            <PriorityIcon priority={issue.priority} />
            {task.longTermTitle ? <span>{task.longTermTitle}</span> : null}
          </div>
          <h2 className="text-xl font-bold">{task.title || "未命名"}</h2>
          <TaskRuntime task={task} />
        </section>
        <aside className="issue-detail-rail min-w-0">
          <div className="issue-detail-properties-panel divide-y divide-[color:var(--border-soft)] overflow-hidden rounded-lg border border-[color:var(--border-soft)]" data-testid="issue-detail-sidebar">
            <Property label="阶段" value={task.phase || task.status || "未知"} />
            <Property label="状态" value={task.status || "未知"} />
            <Property label="优先级" value={task.priority || "未知"} />
            <Property label="执行" value={person(task.executor)} />
            <Property label="评审" value={person(task.reviewer)} />
            <Property label="尝试" value={String(task.attemptCount ?? task.attempts?.length ?? 0)} />
          </div>
        </aside>
        <div className="issue-detail-body min-w-0 space-y-6" data-testid="issue-detail-primary-content">
          <TextSection title="要解决的问题" text={task.objective ?? ""} empty="这条任务没有目标正文。" />
          <TextSection title="为什么做" text={task.rationale ?? ""} empty="还没有写下理由。" />
          <TextSection title="验收指标" text={formatMetrics(task.metrics)} empty={task.metricsConflict ? "旧任务的两套指标不一致，没有合并。" : "还没有单独的验收指标。"} />
          <TextSection title="验收方案" text={task.verificationPlan ?? ""} empty="没有单独的验收方案。执行者的上下文不包含这一段。" />
          <AttemptChain task={task} />
          <TextSection title="Owner 结论" text={evaluationText(task.evaluation)} empty="执行通过还不等于问题成立。Owner 还没有写下贡献。" />
          <details className="space-y-2">
            <summary className="cursor-pointer text-sm text-muted-foreground">活动记录</summary>
            {activity.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">还没有活动记录。</p> : (
              <ul className="mt-2 space-y-2">
                {activity.slice(-12).map((item, index) => (
                  <li key={index} className="rounded-md border border-border px-3 py-2 text-sm text-muted-foreground">
                    {activityLine(item)}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </div>
      </div>
    </div>
  );
}

function TaskRuntime({ task }: { task: LongTermTaskRecord }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const terminal = ["done", "canceled", "cancelled", "accepted"].includes(task.status || "");
  async function send(path: "/api/longterm/pause" | "/api/longterm/resume") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: task.longTermId, taskId: task.id, actorId: "user:local" }),
      });
      const body = await response.json() as { error?: string, status?: string };
      if (!response.ok) throw new Error(body.error || "操作失败");
      setMessage(body.status === "paused" ? "已暂停这一轮。恢复时仍用同一合同和同一次尝试。" : "已恢复同一合同和同一次尝试。");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  if (!task.longTermId) return <p className="text-sm text-muted-foreground">这条任务没有所属 Long Term，不能暂停流转。</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="rounded-md border border-border px-2 py-1 text-xs" disabled={busy || terminal || task.userPaused} onClick={() => { void send("/api/longterm/pause"); }}>暂停</button>
      <button type="button" className="rounded-md border border-border px-2 py-1 text-xs" disabled={busy || !task.userPaused} onClick={() => { void send("/api/longterm/resume"); }}>继续</button>
      <span className="text-xs text-muted-foreground">{task.userPaused ? "用户暂停" : task.status || ""}{message ? ` · ${message}` : ""}</span>
    </div>
  );
}

function AttemptChain({ task }: { task: LongTermTaskRecord }) {
  const attempts = Array.isArray(task.attempts) ? task.attempts.filter(item => item && typeof item === "object") as Record<string, unknown>[] : [];
  const submissions = Array.isArray(task.submissions) ? task.submissions.filter(item => item && typeof item === "object") as Record<string, unknown>[] : [];
  const reviews = Array.isArray(task.reviews) ? task.reviews.filter(item => item && typeof item === "object") as Record<string, unknown>[] : [];
  const runs = Array.isArray(task.runs) ? task.runs.filter(item => item && typeof item === "object") as Record<string, unknown>[] : [];
  const rounds = attempts.filter(item => item.role === "executor");
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">尝试</h3>
      {rounds.length === 0 ? <p className="text-sm text-muted-foreground">还没有执行尝试。</p> : rounds.map(round => {
        const submission = submissions.find(item => item.attemptId === round.id);
        const reviewAttempts = attempts.filter(item => item.role === "reviewer" && item.submissionId && submission && item.submissionId === submission.id);
        const review = reviews.find(item => submission && item.submissionId === submission.id);
        const recoveries = runs.filter(item => item.attemptId === round.id && item.error);
        return (
          <article key={String(round.id)} className="space-y-2 rounded-md border border-border px-3 py-3 text-sm">
            <p>{attemptText(round)}</p>
            {Number(round.recoveryCount ?? 0) > 0 ? <p className="text-muted-foreground">技术恢复 {String(round.recoveryCount)} 次，仍是这一轮执行，不是新的语义返工。</p> : null}
            {recoveries.map(item => (
              <p key={String(item.id)} className="text-muted-foreground">异常：{String(item.error)} · {String(item.state ?? "")}</p>
            ))}
            <p>{submission ? submissionText(submission) : "还没有正式提交。"}</p>
            {reviewAttempts.map(item => (
              <p key={String(item.id)} className="text-muted-foreground">
                {attemptText(item)}
                {item.status === "failed" ? " · 没有形成验收结论" : ""}
              </p>
            ))}
            <p>{review ? "验收结论 " + reviewText(review) : reviewAttempts.length > 0 ? "验收还没有结论。" : "还没有验收。"}</p>
          </article>
        );
      })}
    </section>
  );
}

function Property({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-3 py-2.5 text-[13px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right font-medium">{value}</span>
    </div>
  );
}

function person(value: LongTermTaskRecord["executor"]): string {
  if (!value) return "未指定";
  if (typeof value === "string") return value;
  return value.modelRoute || value.model || value.role || value.name || value.id || "未指定";
}

function TextSection({ title, text, empty }: { title: string; text: string; empty: string }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      {text ? <p className="whitespace-pre-wrap text-sm leading-6">{text}</p> : <p className="text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

function RecordSection({ title, records, render, empty }: { title: string; records: unknown; render: (item: Record<string, unknown>) => React.ReactNode; empty: string }) {
  const items = Array.isArray(records) ? records.filter(item => item && typeof item === "object") as Record<string, unknown>[] : [];
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
        <ul className="space-y-2">
          {items.map((item, index) => (
            <li key={String(item.id ?? index)} className="rounded-md border border-border px-3 py-2 text-sm whitespace-pre-wrap leading-6">
              {render(item)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function roleText(value: LongTermTaskRecord["executor"]): string {
  if (!value || typeof value === "string") return typeof value === "string" ? value : "";
  const criteria = Array.isArray(value.acceptanceCriteria) ? value.acceptanceCriteria.filter(item => typeof item === "string") : [];
  const fields = value.outputContract?.requiredFields ?? [];
  return [
    value.role,
    value.instruction,
    criteria.length ? "验收：\n" + criteria.map(item => "- " + item).join("\n") : "",
    fields.length ? "必填：" + fields.join("、") : "",
  ].filter(Boolean).join("\n\n");
}

function submissionText(item: Record<string, unknown>): string {
  const body = item.body && typeof item.body === "object" ? item.body as { summary?: string, fields?: Record<string, unknown> } : null;
  const fields = body?.fields ? Object.entries(body.fields).map(([key, value]) => key + ": " + String(value)).join("\n") : "";
  return [body?.summary, fields].filter(Boolean).join("\n\n") || JSON.stringify(item);
}

function reviewText(item: Record<string, unknown>): string {
  const defects = Array.isArray(item.defects) ? item.defects.map(String).join("；") : "";
  return [String(item.verdict ?? ""), defects].filter(Boolean).join(" · ") || JSON.stringify(item);
}

function evaluationText(value: LongTermTaskRecord["evaluation"]): string {
  if (!value || typeof value !== "object") return "";
  return [value.outcome, value.contribution, value.issues].filter(Boolean).join("\n\n");
}

function attemptText(item: Record<string, unknown>): React.ReactNode {
  const label = ["第 " + String(item.n ?? "?") + " 次", item.role, item.status, item.modelRoute].filter(Boolean).join(" · ");
  const chat = typeof item.cursorChatId === "string" ? item.cursorChatId : "";
  if (!chat) return label + " · 会话还没建立";
  const role = item.role === "reviewer" ? "评审" : "执行";
  return (
    <span>
      {label}
      {" · "}
      <Link className="underline" to={`/cowork/direct/${chat}`}>打开{role}会话</Link>
    </span>
  );
}

function activityLine(item: unknown): string {
  if (!item || typeof item !== "object") return String(item ?? "");
  const record = item as { kind?: string, type?: string, summary?: string, text?: string, status?: string, at?: number, actor?: string };
  const when = typeof record.at === "number" ? new Date(record.at).toLocaleString() : "";
  return [when, record.actor, record.kind || record.type, record.summary || record.text || record.status].filter(Boolean).join(" · ") || JSON.stringify(record);
}

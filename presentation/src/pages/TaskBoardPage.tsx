import { taskToKanbanIssue, type LongTermTaskRecord } from "@/adapters/task-board";
import { IssuesList } from "@/components/IssuesList";
import { PriorityIcon } from "@/components/PriorityIcon";
import { StatusIcon } from "@/components/StatusIcon";
import { DialogProvider } from "@/context/DialogContext";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import type { Issue, IssueStatus } from "@collwe/shared";
import { Ban, CircleCheckBig, CircleDashed, CircleDot, Eye, ListTodo, OctagonAlert, PauseCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

const LANES: { status: IssueStatus | "all"; label: string; icon: typeof ListTodo }[] = [
  { status: "all", label: "全部任务", icon: ListTodo },
  { status: "backlog", label: "积压", icon: CircleDashed },
  { status: "todo", label: "待办", icon: CircleDot },
  { status: "in_progress", label: "进行中", icon: PauseCircle },
  { status: "in_review", label: "评审中", icon: Eye },
  { status: "blocked", label: "阻塞", icon: OctagonAlert },
  { status: "done", label: "已完成", icon: CircleCheckBig },
  { status: "cancelled", label: "已取消", icon: Ban },
];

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
  const taskId = params["*"]?.split("/").filter(Boolean)[0] || "";
  const { tasks, error } = useTasks();
  const issues = useMemo(() => (tasks ?? []).map(taskToKanbanIssue), [tasks]);
  const task = tasks?.find(item => item.id === taskId) ?? null;

  return (
    <DialogProvider>
      <AppShell sidebar={<TaskSidebar issues={issues} taskId={taskId} />}>
        {taskId ? <TaskDetail task={task} issue={issues.find(item => item.id === taskId) ?? null} error={error} /> : (
          <TaskList issues={issues} tasks={tasks} error={error} />
        )}
      </AppShell>
    </DialogProvider>
  );
}

function TaskSidebar({ issues, taskId }: { issues: Issue[]; taskId: string }) {
  const [params] = useSearchParams();
  const status = params.get("status") || "all";
  const goal = params.get("goal") || "";
  const goals = new Map<string, { id: string; title: string; count: number }>();
  for (const issue of issues) {
    const id = issue.projectId || "";
    if (!id) continue;
    const title = issue.labels.find(label => label.id.startsWith("lt:"))?.name || id;
    const current = goals.get(id) ?? { id, title, count: 0 };
    current.count += 1;
    goals.set(id, current);
  }
  const views = LANES.map(lane => ({
    ...lane,
    count: lane.status === "all" ? issues.length : issues.filter(issue => issue.status === lane.status).length,
    active: !taskId && !goal && status === lane.status,
  }));
  const activeIndex = goal
    ? views.length + [...goals.keys()].indexOf(goal)
    : Math.max(0, views.findIndex(view => view.active));

  return (
    <>
      <ColumnTitle title="任务" description="状态、长期目标和最近任务" />
      <SlidingContextNav activeIndex={activeIndex} ariaLabel="任务" className="min-h-0 flex-1 overflow-y-auto py-1">
        {views.map(view => (
          <ContextItem
            key={view.status}
            to={view.status === "all" ? "/tasks" : `/tasks?status=${view.status}`}
            icon={view.icon}
            label={`${view.label}  ${view.count}`}
            active={view.active}
            slidingActiveIndicator
          />
        ))}
        {[...goals.values()].map(item => (
          <ContextItem
            key={item.id}
            to={`/tasks?goal=${encodeURIComponent(item.id)}`}
            icon={ListTodo}
            label={`${item.title}  ${item.count}`}
            active={!taskId && goal === item.id}
            slidingActiveIndicator
          />
        ))}
      </SlidingContextNav>
    </>
  );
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

function TaskDetail({ task, issue, error }: { task: LongTermTaskRecord | null; issue: Issue | null; error: string }) {
  if (error && !task) return <p className="text-sm text-destructive">{error}</p>;
  if (!task || !issue) return <p className="text-sm text-muted-foreground">正在读取这条任务。</p>;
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
        </section>
        <aside className="issue-detail-rail min-w-0">
          <div className="issue-detail-properties min-w-0 space-y-3" data-testid="issue-detail-sidebar">
            <Property label="阶段" value={task.phase || task.status || "未知"} />
            <Property label="状态" value={task.status || "未知"} />
            <Property label="优先级" value={task.priority || "未知"} />
            <Property label="执行" value={person(task.executor)} />
            <Property label="评审" value={person(task.reviewer)} />
            <Property label="尝试" value={String(task.attemptCount ?? task.attempts?.length ?? 0)} />
          </div>
        </aside>
        <div className="issue-detail-body min-w-0 space-y-6" data-testid="issue-detail-primary-content">
          <TextSection title="目标" text={task.objective} empty="这条任务没有目标正文。" />
          <TextSection title="执行说明" text={roleText(task.executor)} empty="没有执行说明。" />
          <TextSection title="评审说明" text={roleText(task.reviewer)} empty="没有评审说明。" />
          <RecordSection title="提交" records={task.submissions} render={submissionText} empty="还没有提交。" />
          <RecordSection title="评审" records={task.reviews} render={reviewText} empty="还没有评审。" />
          <TextSection title="评估" text={evaluationText(task.evaluation)} empty="还没有评估。" />
          <RecordSection title="尝试" records={task.attempts} render={attemptText} empty="还没有尝试。" />
          <section className="space-y-2">
            <h3 className="text-sm font-medium text-muted-foreground">活动</h3>
            {activity.length === 0 ? <p className="text-sm text-muted-foreground">还没有活动记录。</p> : (
              <ul className="space-y-2">
                {activity.slice(-12).map((item, index) => (
                  <li key={index} className="rounded-md border border-border px-3 py-2 text-sm">
                    {activityLine(item)}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Property({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate">{value}</span>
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

function RecordSection({ title, records, render, empty }: { title: string; records: unknown; render: (item: Record<string, unknown>) => string; empty: string }) {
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

function attemptText(item: Record<string, unknown>): string {
  return ["第 " + String(item.n ?? "?") + " 次", item.role, item.status, item.modelRoute, item.sessionId].filter(Boolean).join(" · ");
}

function activityLine(item: unknown): string {
  if (!item || typeof item !== "object") return String(item ?? "");
  const record = item as { kind?: string, type?: string, summary?: string, text?: string, status?: string, at?: number, actor?: string };
  const when = typeof record.at === "number" ? new Date(record.at).toLocaleString() : "";
  return [when, record.actor, record.kind || record.type, record.summary || record.text || record.status].filter(Boolean).join(" · ") || JSON.stringify(record);
}

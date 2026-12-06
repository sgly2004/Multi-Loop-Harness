import { getBoardGoal } from "@/adapters/longterm-board";
import { longTermOverviewCardClass } from "@/features/long-term/long-term-overview-styles";
import type { LongTermDetail } from "@collwe/shared";
import type { ReactNode } from "react";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className={longTermOverviewCardClass}><h3 className="mb-3 text-sm font-semibold">{title}</h3>{children}</section>;
}

/** A projection of the Long Term and Wayfinder records; all changes belong to their domain tools. */
export function LongTermOverviewTab({ detail }: { detail: LongTermDetail; orgId: string }) {
  const goal = getBoardGoal(detail.id);
  if (!goal) return <div className="p-5 text-sm text-muted-foreground">目标数据不可用，请重新打开。</div>;
  const contract = goal.contract;
  const statuses: Record<string, string> = { active: "执行中", waiting: "等待中", paused: "已暂停", completed: "运行已结束", exhausted: "已收束", failed: "异常终止", cancelled: "已取消" };
  const outcomes: Record<string, string> = { not_formed: "尚未形成", achieved: "目标达成", partial: "部分达成", not_achieved: "未达成", historical_unknown: "历史未知" };
  const known = goal.map?.known ?? [];
  const fog = goal.map?.fog ?? [];
  const milestones = goal.milestones ?? [];
  const tasks = goal.inProgress ?? [];
  const submissions = (goal.tasks ?? []).flatMap(task => (task.submissions ?? []).flatMap(submission => (submission.artifacts ?? []).map(artifact => ({ task, submission, artifact, review: task.reviews?.find(review => review.submissionId === submission.id) }))));
  return <div className="scrollbar-auto-hide min-h-0 flex-1 overflow-y-auto px-5 py-4"><div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
    <Card title="目标与合同">
      <p className="whitespace-pre-wrap text-sm">{contract?.destination || goal.goal || "未记录目标"}</p>
      {contract ? <div className="mt-3 space-y-2 whitespace-pre-wrap text-xs text-muted-foreground"><p>合同版本：{contract.version}</p>{contract.background && <p>背景：{contract.background}</p>}{contract.constraints && <p>约束：{contract.constraints}</p>}{contract.deliverables && <p>预期交付物：{contract.deliverables}</p>}{contract.allowedConclusions && <p>允许的结论及替代形式：{contract.allowedConclusions}</p>}</div> : <p className="mt-2 text-xs text-muted-foreground">历史目标未记录结构化合同；以上为原始目标。</p>}
    </Card>
    <Card title="运行与目标结果"><p className="text-sm">运行状态：{statuses[goal.status ?? ""] ?? goal.status ?? "未记录"}（{goal.status}）</p><p className="mt-1 text-sm">目标结果：{outcomes[goal.outcome ?? ""] ?? "历史未知"}</p>{goal.finishReason && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">结束原因：{goal.finishReason}</p>}{goal.wait?.reason && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">等待原因：{goal.wait.reason}</p>}{!goal.finishReason && goal.status === "exhausted" && goal.finalReport && <p className="mt-1 text-xs text-muted-foreground">历史收束原因及限制见下方终报。</p>}</Card>
    <Card title="整体验收清单">{contract?.criteria.length ? <ul className="space-y-2 text-sm">{contract.criteria.map(c => { const evidence = goal.criterionEvidence?.[c.id]; const negative = (goal.tasks ?? []).flatMap(task => (task.reviews ?? []).flatMap(review => (review.verification ?? []).filter(item => item && typeof item === "object" && (item as { criterionId?: string; contractVersion?: number; verdict?: string }).criterionId === c.id && (item as { contractVersion?: number }).contractVersion === contract.version && (item as { verdict?: string }).verdict === "not_satisfied").map(item => ({ task, review, item: item as { location?: string; defect?: string } })))).at(-1); return <li key={c.id}><span className="font-medium">{c.id}：</span>{c.text}<span className="ml-2 text-xs text-muted-foreground">{evidence ? (evidence.verdict === "not_applicable" ? "按合同不适用" : "满足") : negative ? "不满足" : "未验收"}</span>{evidence && <p className="mt-1 break-all text-xs text-muted-foreground">任务 {evidence.taskId} · 提交 {evidence.submissionId} · 评审 {evidence.reviewId}<br />证据 {evidence.evidenceRefs.join("、")} · 位置 {evidence.location}</p>}{!evidence && negative && <p className="mt-1 text-xs text-muted-foreground">任务 {negative.task.id} · 评审 {negative.review.id} · {negative.item.location} {negative.item.defect}</p>}</li>; })}</ul> : <p className="text-sm text-muted-foreground">未记录整体验收标准，不能据此判断目标达成。</p>}</Card>
    <Card title="正在推进">{tasks.length ? <ul className="space-y-1 text-sm">{tasks.map(task => <li key={task.id}>{task.identifier ?? task.id} · {task.title} · {task.phase}</li>)}</ul> : <p className="text-sm text-muted-foreground">当前没有记录中的执行或验收工作。</p>}</Card>
    <Card title="当前认知">{known.length ? <ul className="space-y-2 text-sm">{known.map(item => <li key={item.id}><strong>{item.title}</strong>（{item.status}）<p className="whitespace-pre-wrap text-muted-foreground">{item.content}</p></li>)}</ul> : <p className="text-sm text-muted-foreground">尚未写入结构化认知。</p>}</Card>
    <Card title="迷雾">{fog.length ? <ul className="space-y-2 text-sm">{fog.map((item, index) => <li key={typeof item === "object" && item && "id" in item ? String(item.id) : index} className="whitespace-pre-wrap">{typeof item === "string" ? `${item}（历史记录）` : item && typeof item === "object" ? `${String((item as { title?: string }).title ?? "")} · ${String((item as { status?: string }).status ?? "未记录")}\n${String((item as { description?: string }).description ?? "")}` : String(item)}</li>)}</ul> : <p className="text-sm text-muted-foreground">没有记录的迷雾。</p>}</Card>
    <Card title="里程碑">{milestones.length ? <ul className="space-y-2 text-sm">{milestones.map(item => <li key={item.id}><strong>{item.title}</strong> · {item.status}{item.criteria && <p className="text-xs text-muted-foreground">条件：{item.criteria}</p>}{item.report?.body && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.report.body}</p>}</li>)}</ul> : <p className="text-sm text-muted-foreground">尚未设置里程碑。</p>}</Card>
    <Card title="最终结果">{goal.finalReport ? <><p className="mb-2 text-xs text-muted-foreground">Owner 终报（不代表整体验收通过）</p><p className="whitespace-pre-wrap text-sm">{goal.finalReport}</p></> : <p className="text-sm text-muted-foreground">未记录最终报告。</p>}{submissions.length > 0 && <ul className="mt-3 space-y-2 text-xs">{submissions.map(({ task, submission, artifact, review }) => <li key={`${submission.id}:${artifact.name}`}><p>{artifact.name} · 任务 {task.identifier ?? task.id} · 提交 {submission.id} · 评审 {review?.verdict ?? "未记录"}</p><p className="break-all text-muted-foreground">{artifact.path ?? "已无法定位"}{submission.drift?.length ? " · 证据已变化" : ""}</p></li>)}</ul>}</Card>
  </div></div>;
}

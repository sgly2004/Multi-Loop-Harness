import { Button } from "@/components/ui/button";
import type { BoardGoalView } from "@/adapters/longterm-board";

export function LongTermContractDialog({ goal }: { goal: BoardGoalView }) {
  if (!goal.contract || ["completed", "exhausted", "failed", "cancelled"].includes(goal.status ?? "")) return null;
  return <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled title="合同修改暂不可用：需要可信的用户授权。">修改目标合同（暂不可用）</Button>;
}

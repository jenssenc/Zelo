/** 公共工作台只显示原Task/Step状态和已释放正文，模型文本不改变业务收据。 */
import type { AiTaskDetailProjection } from "@rental-os/rental-legacy-ai-admin/workbench";
import type { AiTaskSnapshotDraft } from "@rental-os/platform-contracts/ai-task";
import type { OperatorTaskView } from "../../ai/operator/wire";
export function taskPresentation(task: Pick<AiTaskSnapshotDraft, "taskId" | "status" | "sceneCode" | "updatedAt">) {
  return { id: task.taskId, scene: task.sceneCode, updatedAt: task.updatedAt,
    status: task.status === "queued" ? "registered" : task.status.startsWith("waiting_") ? "waiting" : task.status };
}
export function taskDetailPresentation(view: OperatorTaskView): AiTaskDetailProjection {
  const task = view.snapshot;
  return { task: taskPresentation(task), steps: task.steps.map(step => ({ id: step.stepId, taskId: task.taskId,
    status: step.status === "pending" ? "registered" : step.status, action: step.kind === "confirmation" ? "原人工确认步骤" : step.kind === "model" ? "原分析步骤" : "原业务步骤",
    occurredAt: null })),
    factRows: [{ label: "业务范围", value: view.scope.title }, { label: "任务目标", value: view.goal }, ...view.fields,
      { label: "任务修订", value: String(task.revision) }, { label: "业务结果", value: "以原业务收据为准" }] };
}

/** 原研究Run的固定输入与有限资源映射；不从模型、浏览器或未知对象生成执行计划。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AiTaskPreparationDefinition } from "@rental-os/platform-server/ai-runtime";
import type { CrmAgentGoalDefinition, CrmAgentPlanStep } from "./agent-goal-contracts";
import type { CrmAgentResearchTaskRequest } from "./agent-task-contracts";
import { prepareCrmAiResearchInput } from "./ai-research-input";
import { CRM_AI_RESEARCH_TOOL_VERSION } from "./ai-research-contracts";

export const CRM_AGENT_RESEARCH_RUN_POLICY = "crm-research-run-1";
// 原元数据/计量与关闭租约继续核当前本人和原引用；目标到期只撤回新工作，不抹除原债。
export const CRM_AGENT_RESEARCH_ORIGINAL_READ_EXPIRES_AT = "9999-12-31T23:59:59.999Z";
export const CrmAgentResearchRunLimitsSchema = z.object({
  maxTotalMs: z.number().int().min(1).max(86400000), maxStepMs: z.number().int().min(1).max(86400000),
  maxOutputBytes: z.number().int().min(1).max(16777216)
}).strict().refine(value => value.maxStepMs <= value.maxTotalMs, "单步时限不能超过整个原运行时限");
export type CrmAgentResearchRunLimits = z.infer<typeof CrmAgentResearchRunLimitsSchema>;
type Source = CrmAgentResearchTaskRequest & { inputHash: string; expiresAt: string; steps: CrmAgentPlanStep[];
  limits: CrmAgentGoalDefinition["limits"] };

export function prepareCrmAgentResearchRun(source: Source, task: { taskId: string; runId: string; tenantId: string; ownerId: string },
  ceiling: CrmAgentResearchRunLimits) {
  const limits = CrmAgentResearchRunLimitsSchema.parse(ceiling);
  if (!source.steps.length || source.steps.length > (source.limits.steps ?? 0) || !source.limits.modelCalls
    || new Set(source.steps.map(step => step.id)).size !== source.steps.length) throw Error("crm_research_run_unbounded");
  // 原候选计划可以任意排列；按依赖拓扑化，同行优先沿原顺序，不忽略依赖或自动增加步骤。
  const ordered: Source["steps"] = [], finished = new Set<string>();
  while (ordered.length < source.steps.length) {
    const next = source.steps.find(step => !finished.has(step.id) && step.dependsOn.every(id => finished.has(id)));
    if (!next) throw Error("crm_research_run_dependency_mismatch");
    ordered.push(next); finished.add(next.id);
  }
  const inputs = ordered.map(step => {
    const subject = step.subject, prepared = prepareCrmAiResearchInput(step.toolCode, {
      [subject.objectType === "customer" ? "customerId" : "leadId"]: subject.id, expectedRevision: subject.expectedRevision,
      ...(subject.objectType === "customer" ? { contacts: subject.contacts } : {}), activities: subject.activities, tasks: subject.tasks
    });
    const registrationRef = "crm.research.step." + requestFingerprint([source.goalId, source.expectedRevision, source.expectedPlanVersion, step.id]);
    const hash = requestFingerprint(["crm.research.input", task.taskId, task.runId, registrationRef, prepared.fingerprint]);
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    return { ...prepared, registrationRef, id };
  });
  const base = { taskId: task.taskId, runId: task.runId, steps: inputs.map(value => ({ registrationRef: value.registrationRef,
    operation: "readonly" as const, toolCode: value.toolCode, toolVersion: CRM_AI_RESEARCH_TOOL_VERSION })),
    limits: { ...limits, maxSteps: source.limits.steps!, maxCalls: source.limits.modelCalls, maxConcurrent: 1 } };
  const definition: AiTaskPreparationDefinition = { ...base, bindingHash: requestFingerprint({ policy: CRM_AGENT_RESEARCH_RUN_POLICY,
    tenantId: task.tenantId, ownerId: task.ownerId, inputHash: source.inputHash, inputFingerprints: inputs.map(value => value.fingerprint), base }) };
  return { definition, inputs, expiresAt: source.expiresAt, permissions: [...new Set(inputs.flatMap(value => value.permissions))].sort() };
}

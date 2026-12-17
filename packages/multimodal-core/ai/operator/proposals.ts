/** 本人原C05读取、当前业务预览和原decide消费者；不创建Proposal、不调用领域执行器。 */
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiProposalPayloadDraft } from "@rental-os/platform-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { createAiProposalBinding, type ProposalCatalogue, type createPublicAiApprovalPersistence } from "@rental-os/ai-native-server/approval-persistence";
import { aiTaskAccessFromContext } from "@rental-os/ai-native-server/task-observation";
import { denied, unavailable, OperatorAssistantError, TaskQuery, type ScopeProof } from "./contracts";
import { withOperator, same } from "./authority";
import { OPERATOR_SCENES, readOperatorPublication } from "./contribution";
import type { OperatorIntegration } from "./ports";
import { OperatorBusinessReceipt, OperatorDecisionReceipt, OperatorProposalCard, OperatorProposalDecision, OperatorProposalReference, OperatorProposalReview } from "./proposal-contracts";

export interface OperatorProposalSource {
  toolCode: string; toolVersion: "1";
  /** 原不可变材料/原领域prepare及当前字段用途复权，不能从model正文生成预览。 */
  review(context: AiExecutionContext, principal: CorePrincipal, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>): Promise<{
    operationId: string; card: OperatorProposalCard;
  }>;
  /** 原操作读口，业务完成后也不重新prepare/execute。 */
  observe(context: AiExecutionContext, principal: CorePrincipal, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>): Promise<OperatorBusinessReceipt>;
}
export interface OperatorProposalIntegration {
  db: Pick<PrismaClient, "aiTask" | "aiProposal" | "aiProposalVersion" | "aiApproval">;
  persistence: ReturnType<typeof createPublicAiApprovalPersistence>;
  catalogue: ProposalCatalogue;
  sources: readonly OperatorProposalSource[];
}
export function createOperatorProposalConsumer(integration: OperatorIntegration, assertTask: (query: TaskQuery) => Promise<unknown>) {
  const clock = integration.clock ?? (() => new Date());
  const required = () => integration.approvals ?? unavailable("原C05决定与当前业务预览参加者尚未接入");
  async function owner(context: AiExecutionContext, scope: ScopeProof, query: TaskQuery) {
    await assertTask({ selection: query.selection, taskId: query.taskId });
    const row = await required().db.aiTask.findFirst({ where: aiTaskAccessFromContext(context, query.taskId, clock()).where,
      select: { id: true, scopeId: true, sceneCode: true } });
    if (!row || row.sceneCode !== OPERATOR_SCENES[scope.selection.role].sceneCode) denied();
    return row;
  }
  async function record(context: AiExecutionContext, scope: ScopeProof, query: OperatorProposalReference) {
    const config = required(), task = await owner(context, scope, query), binding = createAiProposalBinding(config.catalogue);
    const where = { scopeId: task.scopeId, taskId: query.taskId, proposalId: query.proposalId };
    const head = await config.db.aiProposal.findFirst({ where: { scopeId: task.scopeId, taskId: query.taskId, id: query.proposalId },
      select: { currentRevision: true, stateRevision: true, status: true } });
    const version = await config.db.aiProposalVersion.findFirst({ where: { ...where, revision: query.proposalRevision },
      select: { payload: true, payloadHash: true, expiresAt: true } });
    if (!head || !version || binding.fingerprintAiProposalDraft(version.payload) !== version.payloadHash) denied();
    const payload = version.payload as unknown as AiProposalPayloadDraft<string, string>;
    if (payload.taskId !== query.taskId || payload.proposalId !== query.proposalId || payload.revision !== query.proposalRevision
      || payload.audience !== "operator" || payload.scope.kind !== "tenant" || payload.scope.tenantId !== scope.tenantId
      || !(version.expiresAt instanceof Date) || version.expiresAt.toISOString() !== new Date(payload.expiresAt).toISOString()) denied();
    // 每个合同/事项独立决定；不把多动作部分成功投影成一个成功。
    if (payload.atomicity !== "single_action" || payload.actions.length !== 1) unavailable("请按原逐项Proposal读取确认，当前不支持合并批准");
    const action = payload.actions[0], definitions = integration.contributions.forRole(scope.selection.role).definitions;
    if (!definitions.some(value => value.code === action.toolCode && value.version === action.toolVersion && value.risk === "R2")) denied();
    const sources = config.sources.filter(value => value.toolCode === action.toolCode && value.toolVersion === action.toolVersion);
    if (sources.length !== 1) unavailable("该原动作的业务预览/结果参加者尚未唯一接入");
    const latest = await config.db.aiProposalVersion.findFirst({ where, orderBy: { revision: "desc" }, select: { revision: true } });
    const status = z.enum(["pending_confirmation", "confirmed", "superseded", "cancelled", "expired"]).parse(head.status.toLowerCase());
    return { scopeId: task.scopeId, payload, payloadHash: version.payloadHash, head, source: sources[0], status,
      active: latest?.revision === query.proposalRevision && (head.currentRevision === null || head.currentRevision === query.proposalRevision) };
  }
  async function read(context: AiExecutionContext, scope: ScopeProof, query: OperatorProposalReference) {
    const original = await record(context, scope, query), material = await original.source.review(context, integration.session.principal, scope, original.payload);
    const card = OperatorProposalCard.parse(material.card), operationId = z.string().uuid().parse(material.operationId);
    const after = await record(context, scope, query), publication = await readOperatorPublication(integration, context, scope, "inspect");
    if (!same(original.payload, after.payload) || original.head.stateRevision !== after.head.stateRevision)
      throw new OperatorAssistantError("changed", "原提案版本已变化，请重新核对");
    const toolCode = original.payload.actions[0].toolCode;
    return OperatorProposalReview.parse({ ...query, operationId, toolCode, card, payloadHash: original.payloadHash,
      reviewHash: requestFingerprint({ payloadHash: original.payloadHash, operationId, card }), status: original.status,
      expiresAt: original.payload.expiresAt, observedAt: clock().toISOString(), businessExecution: false,
      canDecide: original.active && original.status === "pending_confirmation" && Date.parse(original.payload.expiresAt) > clock().getTime()
        && publication.state === "available" && publication.tools.some(value => value.code === toolCode && value.state === "published") });
  }
  async function receipt(context: AiExecutionContext, scope: ScopeProof, query: OperatorProposalReference) {
    const original = await record(context, scope, query), business = OperatorBusinessReceipt.parse(await original.source.observe(context, integration.session.principal, scope, original.payload));
    const decision = await required().db.aiApproval.findFirst({ where: { scopeId: original.scopeId, taskId: query.taskId, proposalId: query.proposalId,
      proposalRevision: query.proposalRevision, audience: "OPERATOR", actorKind: "USER", actorId: scope.userId },
      select: { id: true, decision: true, payloadHash: true, issuedAt: true, expiresAt: true } });
    if (decision && (decision.payloadHash !== original.payloadHash || !(decision.issuedAt instanceof Date) || !(decision.expiresAt instanceof Date)
      || !Number.isFinite(decision.issuedAt.getTime()) || decision.issuedAt > clock() || decision.issuedAt >= decision.expiresAt
      || decision.expiresAt.toISOString() !== new Date(original.payload.expiresAt).toISOString())) denied();
    const after = await record(context, scope, query);
    if (!same(original.payload, after.payload)) denied();
    return OperatorDecisionReceipt.parse({ ...query, status: decision ? "recorded" : "unknown", approvalId: decision?.id ?? null,
      decision: decision?.decision.toLowerCase() ?? null, payloadHash: original.payloadHash, business, businessExecution: false });
  }
  return Object.freeze({
    async list(raw: unknown) {
      const query = TaskQuery.parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        await assertTask(query);
        if (!integration.approvals) return { state: "not_connected" as const, rows: [] };
        const task = await owner(context, scope, query), config = required();
        const rows = await config.db.aiProposal.findMany({ where: { scopeId: task.scopeId, taskId: query.taskId }, orderBy: { id: "asc" }, take: 21, select: { id: true } });
        if (rows.length > 20) unavailable("当前Task超过20项原批准，请沿原任务分段办理");
        const output = [];
        for (const row of rows) {
          const version = await config.db.aiProposalVersion.findFirst({ where: { scopeId: task.scopeId, taskId: query.taskId, proposalId: row.id }, orderBy: { revision: "desc" }, select: { revision: true } });
          if (!version) denied(); output.push(OperatorProposalReference.parse({ ...query, proposalId: row.id, proposalRevision: version.revision }));
        }
        return { state: "available" as const, rows: output };
      }, { taskId: query.taskId, operation: "read_metadata" });
    },
    read(raw: unknown) { const query = OperatorProposalReference.parse(raw); return withOperator(integration, query.selection,
      (context, scope) => read(context, scope, query), { taskId: query.taskId, operation: "read_metadata" }); },
    observe(raw: unknown) { const query = OperatorProposalReference.parse(raw); return withOperator(integration, query.selection,
      (context, scope) => receipt(context, scope, query), { taskId: query.taskId, operation: "read_step_terminal" }); },
    async decide(raw: unknown) {
      const input = OperatorProposalDecision.parse(raw), { reviewedPayloadHash, reviewedSourceHash, decision, ...query } = input;
      return withOperator(integration, query.selection, async (context, scope) => {
        const prior = await receipt(context, scope, query);
        if (prior.status === "recorded") {
          if (prior.payloadHash !== reviewedPayloadHash || prior.decision !== decision) throw new OperatorAssistantError("changed", "原批准已记录另一决定");
          return prior;
        }
        const view = await read(context, scope, query);
        if (!view.canDecide || view.payloadHash !== reviewedPayloadHash || view.reviewHash !== reviewedSourceHash)
          throw new OperatorAssistantError("changed", "已展示的原提案或当前业务依据已变化");
        const original = await record(context, scope, query);
        try { await required().persistence.decide(integration.session.authority.transaction, { context, scopeId: original.scopeId,
          taskId: query.taskId, proposalId: query.proposalId, proposalRevision: query.proposalRevision, payload: original.payload, reviewedPayloadHash, decision }); }
        catch (error) {
          if (error instanceof OperatorAssistantError || error instanceof Error && "code" in error
            && ["INVALID", "FORBIDDEN", "CONFLICT", "AI_ACCESS_DENIED"].includes(String(error.code))) throw error;
          // 唯一原Proposal/actor批准行是恢复入口；这里绝不再次decide或派发领域动作。
        }
        return receipt(context, scope, query);
      }, { taskId: query.taskId, operation: "read_metadata" });
    }
  });
}

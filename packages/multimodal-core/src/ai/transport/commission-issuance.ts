/** T27调用原签发服务；原C05、委托、消息和收据同Native，不代受托方接受或产生对自己的采购。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import { CommissionSchema, type PlansReceipt } from "../../transport-plans/contracts";
import type { PlansContext, PlansExecution } from "../../transport-plans/ports";
import { MultimodalTransportPlansService } from "../../transport-plans/service";
import type { MultimodalRepository } from "../../service";
import { withMultimodalNative } from "../../postgres";
import { CommissionIssueInput } from "./contracts";

export const OriginalCommissionIssuance = z.object({ version: z.literal("multimodal-commission-issue-1"), input: CommissionIssueInput,
  preview: z.object({ commission: CommissionSchema, orderBasis: z.object({ id: Id, revision: TransportRevision, projectId: Id.nullable() }).strict(),
    planBasis: z.object({ id: Id, revision: TransportRevision, version: TransportRevision, state: z.string().min(1).max(64) }).strict(),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict() }).strict();
export type OriginalCommissionIssuance = z.infer<typeof OriginalCommissionIssuance>;
export interface CommissionIssuanceBinding { principal: CorePrincipal; input: z.infer<typeof CommissionIssueInput>; inputHash: string }
export interface CommissionIssuanceApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalCommissionIssuance;
}
export interface CommissionIssuanceParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalCommissionIssuance; fingerprint: string }>;
  execute(principal: CorePrincipal, call: CommissionIssuanceApprovedCall): Promise<PlansReceipt>;
  observe(principal: CorePrincipal, original: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: PlansReceipt }>;
}
const code = "multimodal.commission.issue", resourceType = "multimodal-commission";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function check(original: OriginalCommissionIssuance) {
  const { input, preview } = original, value = preview.commission;
  if (value.id !== input.id || value.enterpriseId !== input.enterpriseId || value.revision !== input.command.expectedRevision || value.state !== "draft"
    || value.orderId !== preview.orderBasis.id || value.planId !== preview.planBasis.id)
    throw new MultimodalError("state_conflict", "原委托草稿、合同、计划或修订与本次签发不符");
}
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<CommissionIssuanceBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<CommissionIssuanceApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
/** 原持久批准绑定此调用；外部JSON或模型自报approved不构成签发权。 */
export function createCommissionIssuanceApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<CommissionIssuanceBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): CommissionIssuanceApprovedCall {
  const original = OriginalCommissionIssuance.parse(input.original), proposal = structuredClone(input.proposal); check(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId) return denied("原批准不属于本次委托签发");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createCommissionIssuanceProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalCommissionIssuance.parse(input.original); check(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.commission.tenantId || input.source.contentHash !== requestFingerprint(original)) return denied("原委托提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "operator", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }], atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createCommissionIssuanceParticipant(service: MultimodalTransportPlansService, clock: () => Date = service.workflow.clock): CommissionIssuanceParticipant {
  function inContext(context: PlansContext) {
    service.workflow.context(context.principal, context); let dispatched = false;
    const execution: PlansExecution = { async run(request, work) {
      if (request.principal !== context.principal || !["business", "original_receipt"].includes(request.purpose) || !["plans:read", "plans:confirm"].includes(request.permission)
        || request.write && (request.permission !== "plans:confirm" || request.purpose !== "business" || request.startsNewBusiness !== true || dispatched)) return denied("签发参加者只能加入本次原读取及唯一签发事务");
      if (request.write) dispatched = true; return work(context.store, context.access);
    } }; return new MultimodalTransportPlansService(execution, service.workflow.dependencies, clock);
  }
  async function observe(original: OriginalCommissionIssuance, principal: CorePrincipal, current = service) {
    const { input } = original, result = await current.commissions.observe(principal, input.enterpriseId, { action: "issue_commission", id: input.id, command: input.command });
    return result.status === "recorded" ? { status: "recorded" as const, receipt: result.receipt } : { status: "unknown" as const };
  }
  return {
    async prepare(principal, input) {
      const selected = CommissionIssueInput.parse(input), preview = await service.commissions.prepareIssue(principal, selected.enterpriseId, selected.id, selected.command);
      const original = OriginalCommissionIssuance.parse({ version: "multimodal-commission-issue-1", input: selected, preview }); check(original);
      return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal, call) {
      const bound = effects.get(call), original = OriginalCommissionIssuance.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; check(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.commission.tenantId !== principal.tenantId
        || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
        || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1 || a.toolCode !== code || a.toolVersion !== "1"
        || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview) || a.target.resourceType !== resourceType
        || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision) || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
        || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store" || c.access.dataScope === "organization" && !c.access.organizationId)) return denied("原签发批准与当前身份、对象、来源或范围不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = "multimodal:operation:" + input.command.operationId;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return service.workflow.execution.run({ principal, permission: "plans:confirm", purpose: "business", write: true, startsNewBusiness: recovered === null },
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = service.workflow.context(principal, { store, access }), current = inContext(context);
          if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId)) return denied("原批准的数据范围已变化");
          const existing = await observe(original, principal, current);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费与委托签发收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原委托已有签发结果但缺匹配批准消费，请核对原号");
          const projectId = original.preview.orderBasis.projectId; if (projectId) await store.orders.lockProject(projectId);
          const preview = await current.commissions.prepareIssue(principal, input.enterpriseId, input.id, input.command);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview)) throw new MultimodalError("revision_conflict", "原委托、采购条款、合同或计划来源已变化，请重新预览确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await current.commissions.issue(principal, input.enterpriseId, input.id, input.command), expectedState = original.preview.commission.arrangement === "self" ? "accepted" : "pending";
          if (receipt.operationId !== input.command.operationId || receipt.action !== "issue_commission" || receipt.records[0].id !== input.id
            || receipt.records[0].revision !== input.command.expectedRevision + 1 || receipt.records[0].state !== expectedState) throw new MultimodalError("operation_conflict", "原签发结果与本次委托不符");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal, input) { const original = OriginalCommissionIssuance.parse(input); check(original); return observe(original, principal); }
  };
}

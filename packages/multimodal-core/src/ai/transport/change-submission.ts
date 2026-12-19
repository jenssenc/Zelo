/** T36只提交本人原变更或取消申请；C05批准、原申请、消息和收据同Native，不实施合同、资源或退款。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../contracts";
import type { MultimodalRepository } from "../../service";
import { withMultimodalNative } from "../../postgres";
import { TransportChangeImpact, TransportChangeRequestSchema } from "../../exceptions/change-contracts";
import type { ExceptionsReceipt } from "../../exceptions/contracts";
import type { TransportChangeRequests, TransportChangeSubmissionPreparation } from "../../exceptions/changes";
import { ChangeSubmitInput } from "./contracts";

export const OriginalChangeSubmission = z.object({ version: z.literal("multimodal-change-submit-1"), input: ChangeSubmitInput,
  preview: z.object({ request: TransportChangeRequestSchema, current: TransportChangeImpact }).strict() }).strict();
export type OriginalChangeSubmission = z.infer<typeof OriginalChangeSubmission>;
export interface ChangeSubmissionBinding { principal: CorePrincipal; input: z.infer<typeof ChangeSubmitInput>; inputHash: string }
export interface ChangeSubmissionApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalChangeSubmission;
}
export interface ChangeSubmissionParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalChangeSubmission; fingerprint: string }>;
  execute(principal: CorePrincipal, call: ChangeSubmissionApprovedCall): Promise<ExceptionsReceipt>;
  observe(principal: CorePrincipal, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: ExceptionsReceipt }>;
}
const code = "multimodal.change.request.submit", resourceType = "multimodal-change-request";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<ChangeSubmissionBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<ChangeSubmissionApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
function checkOriginal(original: OriginalChangeSubmission) {
  const { input, preview: { request, current } } = original;
  if (input.id !== request.id || input.enterpriseId !== request.requesterEnterpriseId || request.state !== "draft"
    || input.command.expectedRevision !== request.revision || current.orderId !== request.orderId
    || current.orderRevision !== request.impact.orderRevision || current.projectId !== request.impact.projectId || current.projectRevision !== request.impact.projectRevision
    || input.command.expectedBasisHash !== request.impact.basisHash || input.command.expectedBasisHash !== current.basisHash)
    throw new MultimodalError("state_conflict", "原变更草稿与本次申请对象、版本或影响依据不符");
}
function stablePreview(preview: TransportChangeSubmissionPreparation) {
  // 当前影响的观察时钟会随核对变化；原草稿完整快照及其余影响字段仍逐项绑定批准。
  const { evaluatedAt: _observed, ...current } = preview.current;
  return { request: preview.request, current };
}
/** 只由原持久批准attachEffect构造；外部JSON和模型生成的确认不能构造已批准调用。 */
export function createChangeSubmissionApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<ChangeSubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): ChangeSubmissionApprovedCall {
  const original = OriginalChangeSubmission.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次变更申请提交");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createChangeSubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope; audience: "operator" | "client";
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalChangeSubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.request.tenantId || input.source.contentHash !== requestFingerprint(original)
    || (input.audience === "client") !== (original.input.enterpriseId === null)) return denied("原变更提案的租户、持久来源或受众不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: input.audience,
    scope: input.scope, actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createChangeSubmissionParticipant(service: TransportChangeRequests, clock: () => Date = () => new Date()): ChangeSubmissionParticipant {
  const workflow = service.workflow;
  return {
    async prepare(principal, input) {
      const selected = ChangeSubmitInput.parse(input), preview = await service.prepareSubmission(principal, selected.enterpriseId, selected.id, selected.command);
      const original = OriginalChangeSubmission.parse({ version: "multimodal-change-submit-1", input: selected, preview });
      checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal, call) {
      const bound = effects.get(call), original = OriginalChangeSubmission.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; checkOriginal(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || !["operator", "client"].includes(principal.audience) || c.audience !== principal.audience || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.request.tenantId !== principal.tenantId
        || original.preview.request.createdBy !== principal.subjectId || (principal.audience === "client") !== (input.enterpriseId === null)
        || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
        || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1 || a.toolCode !== code || a.toolVersion !== "1"
        || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
        || c.audience === "operator" && "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store"
          || c.access.dataScope === "organization" && !c.access.organizationId)) return denied("原变更批准与当前身份、申请或持久来源不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return workflow.execution.run({ principal, permission: input.enterpriseId ? "exceptions:manage" : "orders:self", purpose: "business", write: true, startsNewBusiness: false },
        // 领域仓储视图仍须命中原根仓储WeakMap，类型断言不能把异源对象变成合法Native。
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = workflow.context(principal, { store, access });
          if (c.audience === "operator" && "access" in c && (access.dataScope !== c.access.dataScope
            || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId)) return denied("原批准的数据范围已变化，请重新核对当前授权");
          const existing = await service.observeIn(context, input.enterpriseId, input.id, input.command);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原变更批准消费与申请收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原申请已有提交结果但缺匹配批准消费，请核对原操作");
          const preview = await service.prepareSubmissionIn(context, input.enterpriseId, input.id, input.command);
          if (requestFingerprint(stablePreview(preview)) !== requestFingerprint(stablePreview(original.preview)))
            throw new MultimodalError("revision_conflict", "原变更草稿或真实影响已变化，请重新预览确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await service.submitIn(context, input.enterpriseId, input.id, input.command);
          if (receipt.operationId !== input.command.operationId || receipt.action !== "submit_change_request")
            throw new MultimodalError("operation_conflict", "原变更申请提交结果引用不一致");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal, input) {
      const original = OriginalChangeSubmission.parse(input); checkOriginal(original);
      return service.observe(principal, original.input.enterpriseId, original.input.id, original.input.command);
    }
  };
}

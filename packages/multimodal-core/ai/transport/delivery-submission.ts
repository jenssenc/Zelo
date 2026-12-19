/** T51复用获权收货人的原签收、计量和数量账。原C05逐项批准与Core签收同Native提交，承运人/模型不能代签。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import type { MultimodalRepository } from "../../src/service";
import { withMultimodalNative } from "../../src/postgres";
import { DeliveryConfirmationPreview, type ExceptionsReceipt } from "../../src/exceptions/contracts";
import type { DeliveryTransactions } from "../../src/exceptions/deliveries";
import { DeliveryReceiptInput } from "./contracts";

export const OriginalDeliverySubmission = z.object({ version: z.literal("multimodal-delivery-receipt-submit-1"), input: DeliveryReceiptInput, preview: DeliveryConfirmationPreview }).strict();
export type OriginalDeliverySubmission = z.infer<typeof OriginalDeliverySubmission>;
export interface DeliverySubmissionBinding { principal: CorePrincipal; input: z.infer<typeof DeliveryReceiptInput>; inputHash: string }
export interface DeliverySubmissionApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalDeliverySubmission;
}
export interface DeliverySubmissionParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalDeliverySubmission; fingerprint: string }>;
  execute(principal: CorePrincipal, call: DeliverySubmissionApprovedCall): Promise<ExceptionsReceipt>;
  observe(principal: CorePrincipal, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: ExceptionsReceipt }>;
}
const code = "multimodal.delivery.receipt.submit", resourceType = "multimodal-delivery";
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<DeliverySubmissionBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<DeliverySubmissionApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function checkOriginal(original: OriginalDeliverySubmission) {
  const { input, preview } = original, { command } = input, { delivery, authority, order } = preview;
  if (input.id !== delivery.id || delivery.state !== "offered" || command.expectedRevision !== delivery.revision || command.authorityId !== authority.id
    || command.expectedAuthorityRevision !== authority.revision || authority.state !== "active" || authority.orderId !== order.id || delivery.orderId !== order.id
    || authority.enterpriseId !== order.enterpriseId || delivery.enterpriseId !== order.enterpriseId || !authority.signerUserId
    || delivery.customerUserId !== order.customerUserId || authority.customerUserId !== order.customerUserId
    || preview.lines.length !== command.lines.length || new Set(command.lines.map(line => line.positionId)).size !== command.lines.length
    || preview.lines.some(line => !command.lines.some(actual => actual.positionId === line.positionId && requestFingerprint(actual) === requestFingerprint(line.actual))))
    throw new MultimodalError("state_conflict", "待签收批次、获权收货人与真实数量预览不一致");
}
export function createDeliverySubmissionApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<DeliverySubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): DeliverySubmissionApprovedCall {
  const original = OriginalDeliverySubmission.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本批签收");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createDeliverySubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalDeliverySubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.delivery.tenantId || input.source.contentHash !== requestFingerprint(original))
    return denied("原签收提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "client",
    scope: input.scope, actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createDeliverySubmissionParticipant(service: DeliveryTransactions, clock: () => Date = () => new Date()): DeliverySubmissionParticipant {
  const workflow = service.workflow;
  return {
    async prepare(principal: CorePrincipal, input: unknown) {
      if (principal.audience !== "client") return denied("签收工具仅供当前获权收货客户");
      const selected = DeliveryReceiptInput.parse(input), preview = await service.previewConfirmation(principal, selected.id, selected.command);
      const original = OriginalDeliverySubmission.parse({ version: "multimodal-delivery-receipt-submit-1", input: selected, preview });
      checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal: CorePrincipal, call: DeliverySubmissionApprovedCall) {
      const bound = effects.get(call), original = OriginalDeliverySubmission.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; checkOriginal(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "client" || c.audience !== "client" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.delivery.tenantId !== principal.tenantId
        || original.preview.authority.signerUserId !== principal.subjectId || original.preview.order.customerUserId !== principal.subjectId
        || p.audience !== "client" || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
        || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1 || a.toolCode !== code || a.toolVersion !== "1"
        || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()) return denied("原签收批准与当前收货人、真实数量或来源不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return workflow.execution.run({ principal, permission: "orders:self", purpose: "business", write: true, startsNewBusiness: false },
        // 领域store只缩窄类型；根仓储WeakMap拒绝异源Native，不从请求接收事务句柄。
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = workflow.context(principal, { store, access }), existing = await service.observeConfirmationIn(context, input.id, input.command);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原签收批准消费与数量收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原签收已有结果但缺匹配批准消费，请核对原操作");
          const preview = await service.previewConfirmationIn(context, input.id, input.command);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview)) throw new MultimodalError("revision_conflict", "待签批次、收货授权或原数量已变化，请重新核对");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await service.confirmIn(context, null, input.id, input.command);
          if (receipt.operationId !== input.command.operationId) throw new MultimodalError("operation_conflict", "原签收结果引用不一致");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal: CorePrincipal, input: unknown) {
      const original = OriginalDeliverySubmission.parse(input); checkOriginal(original);
      return service.observeConfirmation(principal, original.input.id, original.input.command);
    }
  };
}

/** T37只消费原C05批准提交已有申请；批准消费、原申请、审计/收据共用原Native事务，无资金或开票执行器。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import type { MultimodalRepository } from "../../src/service";
import { withMultimodalNative } from "../../src/postgres";
import type { InvoiceExecution } from "../../src/invoices/ports";
import { InvoiceSubmissionPreview, SubmitExistingInvoiceDraft, type InvoiceDraftSubmissionService } from "../../src/invoices/submissions";
export const OriginalInvoiceSubmission = z.object({ version: z.literal("multimodal-invoice-request-submit-1"), command: SubmitExistingInvoiceDraft, preview: InvoiceSubmissionPreview }).strict();
export type OriginalInvoiceSubmission = z.infer<typeof OriginalInvoiceSubmission>;
export interface InvoiceSubmissionBinding { principal: CorePrincipal; command: SubmitExistingInvoiceDraft; inputHash: string }
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<InvoiceSubmissionBinding>) {
  return persistence.attachEffect(held, "multimodal.invoice.request.submit", source);
}
export interface InvoiceSubmissionApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalInvoiceSubmission;
}
const effects = new WeakMap<InvoiceSubmissionApprovedCall, { effect: ReturnType<typeof attach>; material: InvoiceSubmissionApprovedCall; fingerprint: string }>();
/** 只能由原持久批准attachEffect构造；HTTP或模型自报approved字段不能取得此参加者。 */
export function createInvoiceSubmissionApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<InvoiceSubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): InvoiceSubmissionApprovedCall {
  const original = OriginalInvoiceSubmission.parse(input.original), proposal = structuredClone(input.proposal);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.command.operationId)
    throw new MultimodalError("denied", "原C05持久批准不属于该申请提交");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  // 执行只用私有原快照；对外嵌套材料在复权等待期间也不能改写本次动作。
  const material = structuredClone(call);
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), material, fingerprint: requestFingerprint(material) }); return call;
}
function checkOriginal(value: OriginalInvoiceSubmission) {
  const { command, preview } = value;
  if (preview.id !== command.requestId || preview.enterpriseId !== command.enterpriseId || preview.revision !== command.expectedRevision
    || preview.draftHash !== command.draftHash || command.customerId && preview.counterpartyId !== command.customerId)
    throw new MultimodalError("state_conflict", "原申请预览与提交命令不一致");
}
export function createInvoiceSubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope; audience: "operator" | "client";
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalInvoiceSubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.source.contentHash !== requestFingerprint(original)
    || (input.audience === "client") !== Boolean(original.command.customerId)) throw new MultimodalError("denied", "原申请提案的持久来源或受众不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: input.audience,
    scope: input.scope, actions: [{ actionId: input.actionId, toolCode: "multimodal.invoice.request.submit", toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType: "multimodal-invoice-request", resourceId: original.command.requestId, version: String(original.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createInvoiceSubmissionParticipant(service: InvoiceDraftSubmissionService, execution: InvoiceExecution, clock: () => Date = () => new Date()) {
  return {
    async prepare(principal: CorePrincipal, input: unknown) {
      const prepared = await service.prepare(principal, input), original = OriginalInvoiceSubmission.parse({ version: "multimodal-invoice-request-submit-1", ...prepared });
      checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal: CorePrincipal, call: InvoiceSubmissionApprovedCall) {
      const bound = effects.get(call);
      if (!bound) throw new MultimodalError("denied", "须使用原工厂创建的批准调用");
      try { if (requestFingerprint(structuredClone(call)) !== bound.fingerprint) throw new Error(); }
      catch { throw new MultimodalError("denied", "原批准材料已变化，请核对原操作"); }
      const { effect, material } = bound, original = OriginalInvoiceSubmission.parse(material.original), c = material.context, p = material.proposal, a = p.actions[0]; checkOriginal(original);
      const hash = requestFingerprint(original), command = original.command;
      if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || !["operator", "client"].includes(principal.audience) || c.audience !== principal.audience || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope)
        || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
        || a.toolCode !== "multimodal.invoice.request.submit" || a.toolVersion !== "1" || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== "multimodal-invoice-request" || a.target.resourceId !== command.requestId || a.target.version !== String(command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
        || c.audience === "operator" && "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store"
          || c.access.dataScope === "organization" && !c.access.organizationId)) throw new MultimodalError("denied", "原申请批准与当前身份、对象或来源不一致");
      const binding = { principal, command, inputHash: hash }; await effect.authorize(binding);
      const recovered = await effect.recover(binding), expectedRef = `multimodal:operation:${command.operationId}`;
      return execution.run({ principal, permission: principal.audience === "client" ? "invoices:self" : "invoices:prepare", purpose: "business", write: true }, (store, access) =>
        withMultimodalNative(store as MultimodalRepository, async native => {
          const existing = await service.observeIn(principal, store, access, command);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费与申请收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原申请已有结果但缺匹配批准消费，请核原操作");
          const preview = await service.prepareIn(principal, store, access, command);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview)) throw new MultimodalError("revision_conflict", "申请依据已变化，请重新预览");
          // WeakMap原Native参加者拒绝异源store；同一tx上prepare→Core收据→commit，不调用普通另起事务的submit。
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const result = await service.submitIn(principal, store, access, command);
          if (result.receiptReference !== expectedRef) throw new MultimodalError("operation_conflict", "原申请结果引用不一致");
          await effect.commit(tx, binding, expectedRef); return result;
        }));
    },
    async observe(principal: CorePrincipal, input: unknown) {
      const original = OriginalInvoiceSubmission.parse(input); checkOriginal(original); return service.observe(principal, original.command);
    }
  };
}

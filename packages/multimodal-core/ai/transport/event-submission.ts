/** T50只消费原物流草稿的人工批准；C05消费、整趟发到、消息及唯一业务收据参加同一Native事务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import type { MultimodalRepository } from "../../src/service";
import { withMultimodalNative } from "../../src/postgres";
import type { WaybillReceipt } from "../../src/waybills/contracts";
import { TransportEventSubmissionPreview } from "../../src/waybills/event-drafts/contracts";
import type { TransportEventDraftContext } from "../../src/waybills/event-drafts/ports";
import type { TransportEventDraftSubmissions } from "../../src/waybills/event-drafts/submission";
import { TransportEventSubmitInput, PrepareTransportEventSubmitInput } from "./contracts";

export const OriginalTransportEventSubmission = z.object({ version: z.literal("multimodal-transport-event-submit-1"),
  input: TransportEventSubmitInput, preview: TransportEventSubmissionPreview }).strict();
export type OriginalTransportEventSubmission = z.infer<typeof OriginalTransportEventSubmission>;
export interface TransportEventSubmissionBinding { principal: CorePrincipal; input: z.infer<typeof TransportEventSubmitInput>; inputHash: string }
export interface TransportEventSubmissionApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalTransportEventSubmission;
}
export interface TransportEventSubmissionParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalTransportEventSubmission; fingerprint: string }>;
  execute(principal: CorePrincipal, call: TransportEventSubmissionApprovedCall): Promise<WaybillReceipt>;
  executeIn(context: TransportEventDraftContext, call: TransportEventSubmissionApprovedCall): Promise<WaybillReceipt>;
  observe(principal: CorePrincipal, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: WaybillReceipt }>;
}
const code = "multimodal.transport.event.submit", resourceType = "multimodal-transport-event-draft";
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<TransportEventSubmissionBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<TransportEventSubmissionApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function checkOriginal(original: OriginalTransportEventSubmission) {
  const { input, preview } = original, { draft, current } = preview;
  if (input.id !== draft.id || input.enterpriseId !== draft.enterpriseId || input.command.expectedRevision !== draft.revision || draft.state !== "draft"
    || draft.verification !== "pending" || draft.submission || input.command.previewHash !== preview.previewHash
    || requestFingerprint(draft.source) !== requestFingerprint(current) || requestFingerprint({ draft, current }) !== preview.previewHash)
    throw new MultimodalError("state_conflict", "物流草稿、整趟范围与本次提交准确版本不符");
}
export function createTransportEventSubmissionApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<TransportEventSubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): TransportEventSubmissionApprovedCall {
  const original = OriginalTransportEventSubmission.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次物流提交");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createTransportEventSubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalTransportEventSubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.draft.tenantId || input.source.contentHash !== requestFingerprint(original))
    return denied("原物流提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "operator",
    scope: input.scope, actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createTransportEventSubmissionParticipant(service: TransportEventDraftSubmissions, clock: () => Date = () => new Date()): TransportEventSubmissionParticipant {
  const drafts = service.drafts;
  async function execute(principal: CorePrincipal, call: TransportEventSubmissionApprovedCall, current?: TransportEventDraftContext) {
      const bound = effects.get(call), original = OriginalTransportEventSubmission.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; checkOriginal(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.draft.tenantId !== principal.tenantId
        || original.preview.draft.createdBy !== principal.subjectId || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope)
        || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile"
        || p.actions.length !== 1 || a.toolCode !== code || a.toolVersion !== "1" || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
        || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store" || c.access.dataScope === "organization" && !c.access.organizationId))
        return denied("原物流批准与当前身份、整趟对象或持久来源不一致");
      if (current) drafts.waybills.workflow.context(principal, current);
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      const consume = (store: TransportEventDraftContext["store"], access: TransportEventDraftContext["access"]) =>
        withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = { principal, store, access };
          if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId))
            return denied("原批准的数据范围已变化，请重新核定");
          await drafts.waybills.workflow.enterprise(context, input.enterpriseId, "waybills:execute", true);
          const existing = await service.observeIn(context, input.enterpriseId, input.id, input.command);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原物流批准消费与业务收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原物流已有结果但缺匹配批准消费，请核对原操作");
          const preview = await service.previewIn(context, input.enterpriseId, input.id);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview)) throw new MultimodalError("revision_conflict", "物流草稿及整趟来源已变化，请重新确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await service.submitIn(context, input.enterpriseId, input.id, input.command);
          if (receipt.operationId !== input.command.operationId) throw new MultimodalError("operation_conflict", "原物流结果引用不一致");
          await effect.commit(tx, binding, expectedRef); return receipt;
        });
      // Runner已持有的Native直接参加原批准与业务提交；本入口不取得Task租约、不另开业务事务。
      if (current) return consume(current.store, current.access);
      return drafts.execution.run({ principal, permission: "waybills:execute", purpose: "business", write: true, startsNewBusiness: false }, consume);
  }
  return {
    async prepare(principal: CorePrincipal, input: unknown) {
      if (principal.audience !== "operator") return denied("只有当前承运执行人员可核定物流事实");
      const selected = PrepareTransportEventSubmitInput.parse(input), preview = await service.preview(principal, selected.enterpriseId, selected.id);
      const original = OriginalTransportEventSubmission.parse({ version: "multimodal-transport-event-submit-1",
        input: { ...selected, command: { ...selected.command, previewHash: preview.previewHash } }, preview });
      checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
    },
    execute: (principal, call) => execute(principal, call),
    executeIn: (context, call) => execute(context.principal, call, context),
    observe(principal: CorePrincipal, input: unknown) {
      const original = OriginalTransportEventSubmission.parse(input); checkOriginal(original);
      return service.observe(principal, original.input.enterpriseId, original.input.id, original.input.command);
    }
  };
}

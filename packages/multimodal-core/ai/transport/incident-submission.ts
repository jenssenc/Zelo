/** T29只提交原待核草稿；C05批准消费与原异常、消息和收据参加同一Native事务，不从模型生成批准或责任结论。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import type { MultimodalRepository } from "../../src/service";
import { withMultimodalNative } from "../../src/postgres";
import { IncidentDraftPreview, type ExceptionsReceipt } from "../../src/exceptions/contracts";
import type { IncidentDraftTransactions } from "../../src/exceptions/incident-drafts";
import { IncidentSubmitInput, PrepareIncidentSubmitInput } from "./contracts";

export const OriginalIncidentSubmission = z.object({ version: z.literal("multimodal-incident-submit-1"), input: IncidentSubmitInput, preview: IncidentDraftPreview }).strict();
export type OriginalIncidentSubmission = z.infer<typeof OriginalIncidentSubmission>;
export interface IncidentSubmissionBinding { principal: CorePrincipal; input: z.infer<typeof IncidentSubmitInput>; inputHash: string }
export interface IncidentSubmissionApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalIncidentSubmission;
}
export interface IncidentSubmissionParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalIncidentSubmission; fingerprint: string }>;
  execute(principal: CorePrincipal, call: IncidentSubmissionApprovedCall): Promise<ExceptionsReceipt>;
  observe(principal: CorePrincipal, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: ExceptionsReceipt }>;
}
const code = "multimodal.exception.submit", resourceType = "multimodal-incident-draft";
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<IncidentSubmissionBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<IncidentSubmissionApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function checkOriginal(original: OriginalIncidentSubmission) {
  const { input, preview } = original, { draft, current } = preview;
  if (input.id !== draft.id || input.enterpriseId !== draft.requesterEnterpriseId || input.command.expectedRevision !== draft.revision || draft.state !== "draft"
    || input.command.previewHash !== preview.previewHash || requestFingerprint(draft.source) !== requestFingerprint(current))
    throw new MultimodalError("state_conflict", "异常草稿预览与本次提交对象或准确版本不符");
}
/** 此对象只由原持久批准attachEffect构造；外部JSON或同名函数不构成已批准调用。 */
export function createIncidentSubmissionApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<IncidentSubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): IncidentSubmissionApprovedCall {
  const original = OriginalIncidentSubmission.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次异常提交");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createIncidentSubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope; audience: "operator" | "client";
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalIncidentSubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.draft.tenantId || input.source.contentHash !== requestFingerprint(original)
    || (input.audience === "client") !== (original.input.enterpriseId === null)) return denied("原异常提案的租户、持久来源或受众不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: input.audience,
    scope: input.scope, actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createIncidentSubmissionParticipant(service: IncidentDraftTransactions, clock: () => Date = () => new Date()): IncidentSubmissionParticipant {
  const workflow = service.workflow;
  return {
    async prepare(principal: CorePrincipal, input: unknown) {
      const selected = PrepareIncidentSubmitInput.parse(input), preview = await service.preview(principal, selected.enterpriseId, selected.id);
      const original = OriginalIncidentSubmission.parse({ version: "multimodal-incident-submit-1",
        input: { ...selected, command: { ...selected.command, previewHash: preview.previewHash } }, preview });
      checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal: CorePrincipal, call: IncidentSubmissionApprovedCall) {
      const bound = effects.get(call), original = OriginalIncidentSubmission.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; checkOriginal(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || !["operator", "client"].includes(principal.audience) || c.audience !== principal.audience || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.draft.tenantId !== principal.tenantId
        || original.preview.draft.createdBy !== principal.subjectId || (principal.audience === "client") !== (input.enterpriseId === null)
        || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
        || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1 || a.toolCode !== code || a.toolVersion !== "1"
        || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
        || c.audience === "operator" && "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store"
          || c.access.dataScope === "organization" && !c.access.organizationId)) return denied("原异常批准与当前身份、对象或持久来源不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return workflow.execution.run({ principal, permission: input.enterpriseId ? "exceptions:manage" : "orders:self", purpose: "business", write: true, startsNewBusiness: false },
        // ExceptionsStore是根仓储的领域视图；原WeakMap仍核实际对象，不凭类型断言接受异源Native。
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = workflow.context(principal, { store, access });
          if (c.audience === "operator" && "access" in c && (access.dataScope !== c.access.dataScope
            || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId)) return denied("原批准的数据范围已变化，请重核当前授权");
          const existing = await service.observeIn(context, input.enterpriseId, input.id, input.command);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原异常批准消费与业务收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原异常已有结果但缺匹配批准消费，请核对原操作");
          const preview = await service.previewIn(context, input.enterpriseId, input.id);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview)) throw new MultimodalError("revision_conflict", "异常草稿及来源已变化，请重新预览确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await service.submitIn(context, input.enterpriseId, input.id, input.command);
          if (receipt.operationId !== input.command.operationId) throw new MultimodalError("operation_conflict", "原异常提交结果引用不一致");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal: CorePrincipal, input: unknown) {
      const original = OriginalIncidentSubmission.parse(input); checkOriginal(original);
      return service.observe(principal, original.input.enterpriseId, original.input.id, original.input.command);
    }
  };
}

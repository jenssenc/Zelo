/** T43只移交已冻结的运营材料；原C05消费与MM20分派、草稿引用在同一Native，缺生产者不发成功。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import { withMultimodalNative } from "../../src/postgres";
import type { MultimodalRepository } from "../../src/service";
import { OperationsCasePreview, type OperationsCaseService, type SubmitOperationsCase } from "../../src/reporting/operations-cases";
export const OriginalOperationsCaseSubmission = OperationsCasePreview.extend({ version: z.literal("multimodal-operations-case-submit-1") }).strict();
export type OriginalOperationsCaseSubmission = z.infer<typeof OriginalOperationsCaseSubmission>;
export interface OperationsCaseSubmissionBinding { principal: CorePrincipal; command: SubmitOperationsCase; inputHash: string }
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<OperationsCaseSubmissionBinding>) {
  return persistence.attachEffect(held, "multimodal.operations.case.submit", source);
}
export interface OperationsCaseApprovedCall { context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalOperationsCaseSubmission }
const effects = new WeakMap<OperationsCaseApprovedCall, { effect: ReturnType<typeof attach>; material: OperationsCaseApprovedCall; fingerprint: string }>();
export function createOperationsCaseApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<OperationsCaseSubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): OperationsCaseApprovedCall {
  const original = OriginalOperationsCaseSubmission.parse(input.original), proposal = structuredClone(input.proposal);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.command.operationId) throw new MultimodalError("denied", "原C05批准不属于运营事项");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  // 执行只用私有原快照；对外嵌套材料在复权等待期间也不能改写本次动作。
  const material = structuredClone(call);
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), material, fingerprint: requestFingerprint(material) }); return call;
}
function checkOriginal(value: OriginalOperationsCaseSubmission) {
  if (value.command.draftId !== value.draft.id || value.command.enterpriseId !== value.draft.enterpriseId || value.command.expectedRevision !== value.draft.revision
    || value.command.draftHash !== requestFingerprint(value.draft) || value.command.responsibilityVersion !== value.draft.responsibilityVersion || value.draft.state !== "draft")
    throw new MultimodalError("state_conflict", "原运营材料、责任授权或确认摘要不符");
}
export function createOperationsCaseSubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalOperationsCaseSubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.source.contentHash !== requestFingerprint(original)) throw new MultimodalError("denied", "运营提案持久材料与范围不符");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "operator", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: "multimodal.operations.case.submit", toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType: "multimodal-operations-case-draft", resourceId: original.command.draftId, version: String(original.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createOperationsCaseSubmissionParticipant(service: OperationsCaseService, clock: () => Date = () => new Date()) {
  return { async prepare(principal: CorePrincipal, input: unknown) {
    const prepared = await service.prepare(principal, input), original = OriginalOperationsCaseSubmission.parse({ version: "multimodal-operations-case-submit-1", ...prepared });
    checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
  }, async execute(principal: CorePrincipal, call: OperationsCaseApprovedCall) {
    const bound = effects.get(call);
    if (!bound) throw new MultimodalError("denied", "须使用原工厂创建的批准调用");
    try { if (requestFingerprint(structuredClone(call)) !== bound.fingerprint) throw new Error(); }
    catch { throw new MultimodalError("denied", "原批准材料已变化，请核对原操作"); }
    const { effect, material } = bound, original = OriginalOperationsCaseSubmission.parse(material.original), c = material.context, p = material.proposal, a = p.actions[0], { command } = original; checkOriginal(original);
    const inputHash = requestFingerprint(original);
    if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS) || principal.audience !== "operator" || c.audience !== "operator"
      || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || !("access" in c)
      || c.access.locationScope.mode !== "all" || c.access.dataScope !== "all" || p.audience !== "operator" || requestFingerprint(p.scope) !== requestFingerprint(c.scope)
      || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
      || a.toolCode !== "multimodal.operations.case.submit" || a.toolVersion !== "1" || a.input.contentHash !== inputHash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
      || a.target.resourceType !== "multimodal-operations-case-draft" || a.target.resourceId !== command.draftId || a.target.version !== String(command.expectedRevision)
      || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()) throw new MultimodalError("denied", "当前身份、范围或原运营批准不符");
    const binding = { principal, command, inputHash }; await effect.authorize(binding);
    const recovered = await effect.recover(binding), expected = `multimodal:operation:${command.operationId}`;
    return service.execution.run({ principal, permission: "support:assign", purpose: "business", write: true, startsNewBusiness: true }, (store, access) =>
      withMultimodalNative(store as unknown as MultimodalRepository, async native => {
        const existing = await service.observeIn(principal, store, access, command);
        if (recovered !== null) {
          if (recovered !== expected || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费和分派收据不符");
          await effect.replay(binding, expected); return existing.receipt;
        }
        if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原分派已有结果但缺匹配批准消费");
        const { draftHash: _hash, responsibilityVersion: _version, ...selection } = command, prepared = await service.prepareIn(principal, store, access, selection);
        const { version: _format, ...previous } = original;
        if (requestFingerprint(prepared) !== requestFingerprint(previous)) throw new MultimodalError("revision_conflict", "原治理材料或责任授权已变化");
        const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
        const result = await service.submitIn(principal, store, access, command);
        if (result.receiptReference !== expected) throw new MultimodalError("operation_conflict", "原分派结果不是本次操作");
        await effect.commit(tx, binding, expected); return result;
      }));
  }, async observe(principal: CorePrincipal, input: unknown) {
    const original = OriginalOperationsCaseSubmission.parse(input); checkOriginal(original); return service.observe(principal, original.command);
  } };
}

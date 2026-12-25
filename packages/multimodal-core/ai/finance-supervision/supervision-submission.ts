/** T39/40固定监管动作参加原C05；批准、原事项/事件、期限和收据在同一Native提交。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import { withMultimodalNative } from "../../src/postgres";
import type { MultimodalRepository } from "../../src/service";
import { PreparedSupervisionSubmission, type SubmitSupervision, type SupervisionSubmissionService } from "../../src/reporting/supervision-submissions";
export const OriginalSupervisionSubmission = PreparedSupervisionSubmission.extend({ version: z.literal("multimodal-supervision-submit-1") }).strict();
export type OriginalSupervisionSubmission = z.infer<typeof OriginalSupervisionSubmission>;
export interface SupervisionSubmissionBinding { principal: CorePrincipal; command: SubmitSupervision; inputHash: string }
const codeFor = (command: SubmitSupervision) => command.kind === "request" ? "multimodal.supervision.request.submit" : "multimodal.supervision.review.submit";
const targetFor = (command: SubmitSupervision) => command.kind === "request"
  ? { resourceType: "multimodal-supervision-object", resourceId: command.reference.id, version: command.sourceVersion }
  : { resourceType: "multimodal-supervision-case", resourceId: command.caseId, version: String(command.expectedRevision) };
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<SupervisionSubmissionBinding>, command: SubmitSupervision) {
  return persistence.attachEffect(held, codeFor(command), source);
}
export interface SupervisionSubmissionApprovedCall { context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalSupervisionSubmission }
const effects = new WeakMap<SupervisionSubmissionApprovedCall, { effect: ReturnType<typeof attach>; material: SupervisionSubmissionApprovedCall; fingerprint: string }>();
export function createSupervisionSubmissionApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<SupervisionSubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): SupervisionSubmissionApprovedCall {
  const original = OriginalSupervisionSubmission.parse(input.original), proposal = structuredClone(input.proposal);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.command.operationId)
    throw new MultimodalError("denied", "原C05批准不属于该监管事项");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  // 执行只用私有原快照；对外嵌套材料在复权等待期间也不能改写本次动作。
  const material = structuredClone(call);
  effects.set(call, { effect: attach(input.persistence, input.held, input.source, original.command), material, fingerprint: requestFingerprint(material) }); return call;
}
function checkOriginal(original: OriginalSupervisionSubmission) {
  const { command: c, preview: p } = original;
  if (c.enterpriseId !== p.enterpriseId || c.evidence !== p.evidence || (c.kind === "request"
    ? p.decision !== "request" || p.dueAt !== c.dueAt || p.text !== c.question || p.question !== c.question || p.sourceVersion !== c.sourceVersion
      || requestFingerprint(p.reference) !== requestFingerprint(c.reference) || !!c.issuanceHash !== !!c.requirements
      || requestFingerprint(p.issuance?.requirements ?? null) !== requestFingerprint(c.requirements ?? null)
    : p.decision !== c.decision || p.text !== c.text || p.caseId !== c.caseId || p.caseRevision !== c.expectedRevision || p.replyEventId !== c.replyEventId))
    throw new MultimodalError("state_conflict", "原监管预览与命令不一致");
}
export function createSupervisionSubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalSupervisionSubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.source.contentHash !== requestFingerprint(original)) throw new MultimodalError("denied", "监管提案的原持久材料或范围不符");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "operator", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: codeFor(original.command), toolVersion: "1", input: { ...input.source }, preview: { ...input.source }, target: targetFor(original.command) }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createSupervisionSubmissionParticipant(service: SupervisionSubmissionService, clock: () => Date = () => new Date()) {
  return { async prepare(principal: CorePrincipal, input: unknown) {
    const prepared = await service.prepare(principal, input), original = OriginalSupervisionSubmission.parse({ version: "multimodal-supervision-submit-1", ...prepared });
    checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
  }, async execute(principal: CorePrincipal, call: SupervisionSubmissionApprovedCall) {
    const bound = effects.get(call);
    if (!bound) throw new MultimodalError("denied", "须使用原工厂创建的批准调用");
    try { if (requestFingerprint(structuredClone(call)) !== bound.fingerprint) throw new Error(); }
    catch { throw new MultimodalError("denied", "原批准材料已变化，请核对原操作"); }
    const { effect, material } = bound, original = OriginalSupervisionSubmission.parse(material.original), { command } = original, c = material.context, p = material.proposal, a = p.actions[0]; checkOriginal(original);
    const inputHash = requestFingerprint(original);
    if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS) || principal.audience !== "operator" || c.audience !== "operator"
      || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId
      || !("access" in c) || c.access.locationScope.mode !== "all" || c.access.dataScope !== "all" || p.audience !== "operator" || requestFingerprint(p.scope) !== requestFingerprint(c.scope)
      || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
      || a.toolCode !== codeFor(command) || a.toolVersion !== "1" || a.input.contentHash !== inputHash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
      || requestFingerprint(a.target) !== requestFingerprint(targetFor(command)) || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime())
      throw new MultimodalError("denied", "当前身份、范围或原监管批准不一致");
    const binding = { principal, command, inputHash }; await effect.authorize(binding);
    const recovered = await effect.recover(binding), expected = `multimodal:operation:${command.operationId}`;
    return service.execution.run({ principal, permission: "reporting:supervision-note", purpose: "business", write: true }, (store, access) =>
      withMultimodalNative(store as unknown as MultimodalRepository, async native => {
        const existing = await service.observeIn(principal, store, access, command);
        if (recovered !== null) {
          if (recovered !== expected || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费与事项收据不符");
          await effect.replay(binding, expected); return existing.receipt;
        }
        if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原事项已有结果但缺匹配批准消费");
        const selection = command.kind === "request" ? (({ sourceHash: _hash, sourceVersion: _version, ...rest }) => rest)(command)
          : (({ replyEventId: _id, replyHash: _hash, ...rest }) => rest)(command);
        const prepared = await service.prepareIn(principal, store, access, selection);
        if (requestFingerprint(prepared) !== requestFingerprint({ command, preview: original.preview })) throw new MultimodalError("revision_conflict", "监管预览或原回复已变化");
        const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
        const result = await service.submitIn(principal, store, access, command);
        if (result.receiptReference !== expected) throw new MultimodalError("operation_conflict", "事项结果不属于原操作");
        await effect.commit(tx, binding, expected); return result;
      }));
  }, async observe(principal: CorePrincipal, input: unknown) {
    const original = OriginalSupervisionSubmission.parse(input); checkOriginal(original); return service.observe(principal, original.command);
  } };
}

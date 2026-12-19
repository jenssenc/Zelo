/** T47仅暂停原有限政策；C05与原政策收据同Native，保留在途占额，不恢复、不撤销原业务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import { PolicySchema, PolicyPauseImpact, PolicyPauseOutcome, type PolicyReceipt } from "../../optimization/policy-contracts";
import type { PolicyContext, PolicyExecution } from "../../optimization/policy-ports";
import { MultimodalCarrierPolicyService } from "../../optimization/policy-service";
import type { MultimodalRepository } from "../../service";
import { withMultimodalNative } from "../../postgres";
import { PolicyPauseInput } from "./contracts";

export const OriginalPolicyPause = z.object({ version: z.literal("multimodal-policy-pause-1"), input: PolicyPauseInput,
  preview: z.object({ policy: PolicySchema, impact: PolicyPauseImpact }).strict() }).strict();
export type OriginalPolicyPause = z.infer<typeof OriginalPolicyPause>;
export interface PolicyPauseBinding { principal: CorePrincipal; input: z.infer<typeof PolicyPauseInput>; inputHash: string }
export interface PolicyPauseApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalPolicyPause;
}
export interface PolicyPauseParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalPolicyPause; fingerprint: string }>;
  execute(principal: CorePrincipal, call: PolicyPauseApprovedCall): Promise<PolicyPauseOutcome>;
  observe(principal: CorePrincipal, original: unknown): Promise<{ status: "unknown" } | ({ status: "recorded" } & PolicyPauseOutcome)>;
}
const code = "multimodal.automation.pause", resourceType = "multimodal-carrier-policy";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function check(original: OriginalPolicyPause) {
  const { input, preview } = original, policy = preview.policy, impact = preview.impact;
  if (policy.id !== input.id || policy.enterpriseId !== input.enterpriseId || policy.revision !== input.command.expectedRevision || policy.state !== "enabled"
    || impact.policyId !== policy.id || impact.throughPolicyRevision !== policy.revision || impact.currentPolicyRevision !== policy.revision || impact.currentState !== policy.state)
    throw new MultimodalError("state_conflict", "原已启用政策、版本或暂停观察不一致");
}
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<PolicyPauseBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<PolicyPauseApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
/** 原持久批准绑定此调用；外部JSON或模型自报approved不构成签发权。 */
export function createPolicyPauseApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<PolicyPauseBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): PolicyPauseApprovedCall {
  const original = OriginalPolicyPause.parse(input.original), proposal = structuredClone(input.proposal); check(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId) return denied("原批准不属于本次委托签发");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createPolicyPauseProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalPolicyPause.parse(input.original); check(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.policy.tenantId || input.source.contentHash !== requestFingerprint(original)) return denied("原委托提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "operator", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }], atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createPolicyPauseParticipant(service: MultimodalCarrierPolicyService, clock: () => Date = service.clock): PolicyPauseParticipant {
  function inContext(context: PolicyContext) {
    let dispatched = false;
    const execution: PolicyExecution = { async run(request, work) {
      if (request.principal !== context.principal || !["optimization:policy-read", "optimization:policy-pause"].includes(request.permission)
        || !["business", "original_receipt"].includes(request.purpose) || request.write && (request.permission !== "optimization:policy-pause"
          || request.purpose !== "business" || request.startsNewBusiness !== false || dispatched)) return denied("暂停参加者只能加入本次原读取和唯一减权暂停事务");
      if (request.write) dispatched = true; return work(context.store, context.access);
    } }; return new MultimodalCarrierPolicyService(execution, service.dependencies, clock);
  }
  async function observe(original: OriginalPolicyPause, principal: CorePrincipal, current = service) {
    const { input } = original, observed = await current.observePause(principal, input.enterpriseId, input.id, input.command);
    if (observed.status !== "recorded") return { status: "unknown" as const };
    const impact = await current.pauseImpact(principal, input.enterpriseId, input.id, input.command.expectedRevision);
    return { status: "recorded" as const, receipt: observed.receipt, impact };
  }
  return {
    async prepare(principal, input) {
      const selected = PolicyPauseInput.parse(input), preview = await service.preparePause(principal, selected.enterpriseId, selected.id, selected.command),
        original = OriginalPolicyPause.parse({ version: "multimodal-policy-pause-1", input: selected, preview }); check(original);
      return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal, call) {
      const bound = effects.get(call), original = OriginalPolicyPause.parse(call.original), c = call.context, p = call.proposal, action = p.actions[0]; check(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.policy.tenantId !== principal.tenantId
        || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
        || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1 || action.toolCode !== code || action.toolVersion !== "1"
        || action.input.contentHash !== hash || requestFingerprint(action.input) !== requestFingerprint(action.preview) || action.target.resourceType !== resourceType
        || action.target.resourceId !== input.id || action.target.version !== String(input.command.expectedRevision) || Date.parse(p.expiresAt) <= clock().getTime()
        || !Number.isFinite(Date.parse(p.expiresAt)) || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store"
          || c.access.dataScope === "organization" && !c.access.organizationId)) return denied("原暂停批准与当前身份、政策范围或持久来源不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, resultRef = "multimodal:operation:" + input.command.operationId;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return service.execution.run({ principal, permission: "optimization:policy-pause", purpose: "business", write: true, startsNewBusiness: false },
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context: PolicyContext = { principal, store, access }, current = inContext(context);
          await current.authorizeIn(context, input.enterpriseId, "optimization:policy-pause", true);
          if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId)) return denied("原暂停的数据范围已变化");
          const existing = await observe(original, principal, current);
          if (recovered !== null) {
            if (recovered !== resultRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原暂停批准消费与政策收据不一致");
            await effect.replay(binding, resultRef); return PolicyPauseOutcome.parse({ receipt: existing.receipt, impact: existing.impact });
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原政策已有暂停结果但缺匹配批准消费，请核对原号");
          const preview = await current.preparePause(principal, input.enterpriseId, input.id, input.command);
          // 占额变化是当前观察，不授予新权；减权暂停只绑定同一原政策版本和定义，不能因等待期间新在途而阻止停止。
          if (requestFingerprint(preview.policy) !== requestFingerprint(original.preview.policy)) throw new MultimodalError("revision_conflict", "原政策版本或授权范围已变化，请重新核定");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await current.stop(principal, input.enterpriseId, input.id, input.command, false);
          if (receipt.operationId !== input.command.operationId || receipt.action !== "pause_policy" || receipt.policyId !== input.id || receipt.enterpriseId !== input.enterpriseId
            || receipt.revision !== input.command.expectedRevision + 1 || receipt.state !== "paused") throw new MultimodalError("operation_conflict", "原暂停结果与本次政策不一致");
          const impact = await current.pauseImpact(principal, input.enterpriseId, input.id, input.command.expectedRevision);
          await effect.commit(tx, binding, resultRef); return PolicyPauseOutcome.parse({ receipt, impact });
        }));
    },
    observe(principal, input) { const original = OriginalPolicyPause.parse(input); check(original); return observe(original, principal); }
  };
}

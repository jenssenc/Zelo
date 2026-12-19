/** T25提交原本人需求；批准、需求/份额/询价、消息和收据同Native，不接受报价或创建运输合同。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import { DemandPayload, DemandSchema, type OrdersReceipt } from "../../orders/contracts";
import { DemandAddressSnapshots } from "../../orders/address-selection";
import type { OrdersContext, OrdersExecution } from "../../orders/ports";
import { MultimodalOrdersService } from "../../orders/service";
import type { MultimodalRepository } from "../../service";
import { withMultimodalNative } from "../../postgres";
import { DemandSubmitInput } from "./contracts";

export const OriginalDemandSubmission = z.object({ version: z.literal("multimodal-demand-submit-1"), input: DemandSubmitInput,
  source: z.object({ demand: DemandSchema, payload: DemandPayload, addressSnapshots: DemandAddressSnapshots.optional(),
    targetEnterprise: z.object({ id: Id, revision: TransportRevision, state: z.literal("active") }).strict().nullable(),
    serviceRoute: z.object({ id: Id, revision: TransportRevision, publishedVersion: TransportRevision, state: z.string().min(1).max(64),
      versionRevision: TransportRevision, enterpriseId: Id.nullable() }).strict().nullable() }).strict() }).strict();
export type OriginalDemandSubmission = z.infer<typeof OriginalDemandSubmission>;
export interface DemandSubmissionBinding { principal: CorePrincipal; input: z.infer<typeof DemandSubmitInput>; inputHash: string }
export interface DemandSubmissionApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalDemandSubmission;
}
export interface DemandSubmissionParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalDemandSubmission; fingerprint: string }>;
  execute(principal: CorePrincipal, call: DemandSubmissionApprovedCall): Promise<OrdersReceipt>;
  observe(principal: CorePrincipal, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: OrdersReceipt }>;
}
const code = "multimodal.demand.submit", resourceType = "multimodal-demand";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<DemandSubmissionBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<DemandSubmissionApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
function checkOriginal(original: OriginalDemandSubmission) {
  const { input, source } = original, demand = source.demand;
  if (demand.id !== input.id || demand.state !== "draft" || demand.revision !== input.command.expectedRevision || source.payload.kind !== demand.payload.kind
    || (source.targetEnterprise?.id ?? null) !== input.command.targetEnterpriseId
    || source.serviceRoute && (source.payload.kind !== "transport" || source.payload.serviceRoute?.id !== source.serviceRoute.id
      || source.payload.serviceRoute.version !== source.serviceRoute.publishedVersion || source.serviceRoute.enterpriseId !== input.command.targetEnterpriseId))
    throw new MultimodalError("state_conflict", "原需求草稿、修订或询价来源与本次提交不符");
}
function stableSource(source: OriginalDemandSubmission["source"]) {
  const snapshots = source.addressSnapshots;
  if (!snapshots) return source;
  const withoutCapture = (snapshot: NonNullable<typeof snapshots.origin>) => {
    const { capturedAt: _captured, ...value } = snapshot; return value;
  };
  // 仅当前地址读取的采集时钟变化；原需求内已保存的完整快照、地址内容、归属和修订仍绑定批准。
  return { ...source, addressSnapshots: { ...(snapshots.origin ? { origin: withoutCapture(snapshots.origin) } : {}),
    ...(snapshots.destination ? { destination: withoutCapture(snapshots.destination) } : {}),
    ...(snapshots.contact ? { contact: withoutCapture(snapshots.contact) } : {}) } };
}
/** 只能由原持久批准attachEffect构造，模型文字或外部JSON不构成已批准调用。 */
export function createDemandSubmissionApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<DemandSubmissionBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): DemandSubmissionApprovedCall {
  const original = OriginalDemandSubmission.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次需求提交");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createDemandSubmissionProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalDemandSubmission.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.source.demand.tenantId || input.source.contentHash !== requestFingerprint(original))
    return denied("原需求提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "client", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createDemandSubmissionParticipant(service: MultimodalOrdersService, clock: () => Date = service.workflow.clock): DemandSubmissionParticipant {
  function inContext(context: OrdersContext, writable: boolean) {
    service.workflow.context(context.principal, context); let dispatched = false;
    const execution: OrdersExecution = { async run(request, work) {
      if (request.principal !== context.principal || request.permission !== "orders:self" || request.purpose !== "business"
        || request.write && (!writable || dispatched || request.startsNewBusiness !== true)) return denied("需求参加者只能读取本人或加入本次唯一提交事务");
      if (request.write) dispatched = true; return work(context.store, context.access);
    } };
    return new MultimodalOrdersService(execution, service.workflow.dependencies, clock);
  }
  return {
    async prepare(principal, input) {
      const selected = DemandSubmitInput.parse(input), source = await service.demands.prepareSubmission(principal, selected.id, selected.command);
      const original = OriginalDemandSubmission.parse({ version: "multimodal-demand-submit-1", input: selected, source });
      checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal, call) {
      const bound = effects.get(call), original = OriginalDemandSubmission.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; checkOriginal(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "client" || c.audience !== "client" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.source.demand.tenantId !== principal.tenantId
        || original.source.demand.requesterUserId !== principal.subjectId || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope)
        || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
        || a.toolCode !== code || a.toolVersion !== "1" || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()) return denied("原需求批准与当前本人、版本或持久来源不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return service.workflow.execution.run({ principal, permission: "orders:self", purpose: "business", write: true, startsNewBusiness: recovered === null },
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = service.workflow.context(principal, { store, access }), current = inContext(context, true);
          const existing = await current.demands.observeSubmission(principal, input.id, input.command);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原需求批准消费与业务收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原需求已有提交结果但缺匹配批准消费，请核对原号");
          const source = await current.demands.prepareSubmission(principal, input.id, input.command);
          if (requestFingerprint(stableSource(source)) !== requestFingerprint(stableSource(original.source)))
            throw new MultimodalError("revision_conflict", "原需求、地址或公开询价来源已变化，请重新预览确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await current.demands.submit(principal, input.id, input.command);
          if (receipt.operationId !== input.command.operationId || receipt.action !== "submit_demand") throw new MultimodalError("operation_conflict", "原需求提交结果引用不一致");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal, input) {
      const original = OriginalDemandSubmission.parse(input); checkOriginal(original);
      return service.demands.observeSubmission(principal, original.input.id, original.input.command);
    }
  };
}

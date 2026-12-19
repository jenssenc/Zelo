/** T28只调用原运单新建；C05与原草稿、收据同Native，不编辑旧运单或推定装发到、签收。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import type { WaybillReceipt } from "../../waybills/contracts";
import type { WaybillsContext, WaybillsExecution } from "../../waybills/ports";
import { MultimodalWaybillsService } from "../../waybills/service";
import type { MultimodalRepository } from "../../service";
import { withMultimodalNative } from "../../postgres";
import { WaybillCreateInput } from "./contracts";

export const OriginalWaybillCreation = z.object({ version: z.literal("multimodal-waybill-create-1"), input: WaybillCreateInput,
  preview: z.object({ tenantId: z.string().min(1).max(191), orderBasis: z.object({ id: Id, revision: TransportRevision, enterpriseId: Id, projectId: Id.nullable() }).strict(),
    commissionBasis: z.object({ id: Id, enterpriseId: Id, supplierEnterpriseId: Id.nullable(), revision: TransportRevision, version: TransportRevision, state: z.literal("accepted") }).strict().nullable(),
    planBasis: z.object({ id: Id, revision: TransportRevision, version: TransportRevision, state: z.enum(["confirmed", "superseded"]) }).strict(), flowId: Id,
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict() }).strict();
export type OriginalWaybillCreation = z.infer<typeof OriginalWaybillCreation>;
export interface WaybillCreationBinding { principal: CorePrincipal; input: z.infer<typeof WaybillCreateInput>; inputHash: string }
export interface WaybillCreationApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalWaybillCreation;
}
export interface WaybillCreationParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalWaybillCreation; fingerprint: string }>;
  execute(principal: CorePrincipal, call: WaybillCreationApprovedCall): Promise<WaybillReceipt>;
  observe(principal: CorePrincipal, original: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: WaybillReceipt }>;
}
const code = "multimodal.waybill.create";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function creationTarget(original: OriginalWaybillCreation) {
  const commission = original.preview.commissionBasis, order = original.preview.orderBasis;
  return commission ? { resourceType: "multimodal-commission", resourceId: commission.id, version: String(commission.revision) }
    : { resourceType: "multimodal-order", resourceId: order.id, version: String(order.revision) };
}
function check(original: OriginalWaybillCreation) {
  const { input, preview } = original, command = input.command, commission = preview.commissionBasis, order = preview.orderBasis;
  if (order.id !== command.orderId || preview.flowId !== command.flowId
    || (commission ? commission.id !== command.commissionId || commission.enterpriseId !== order.enterpriseId || (commission.supplierEnterpriseId ?? commission.enterpriseId) !== input.enterpriseId
      : command.commissionId !== null || order.enterpriseId !== input.enterpriseId)
    || (command.projectExecution ? command.projectExecution.projectId !== order.projectId || command.projectExecution.planId !== preview.planBasis.id
      || command.projectExecution.planVersion !== preview.planBasis.version : order.projectId !== null))
    throw new MultimodalError("state_conflict", "拟建运单与原合同、委托或项目计划来源不一致");
}
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<WaybillCreationBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<WaybillCreationApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
/** 原持久批准绑定此调用；外部JSON或模型自报approved不构成签发权。 */
export function createWaybillCreationApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<WaybillCreationBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): WaybillCreationApprovedCall {
  const original = OriginalWaybillCreation.parse(input.original), proposal = structuredClone(input.proposal); check(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId) return denied("原批准不属于本次运单创建");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createWaybillCreationProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalWaybillCreation.parse(input.original); check(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.tenantId || input.source.contentHash !== requestFingerprint(original)) return denied("原创建提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "operator", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: creationTarget(original) }], atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createWaybillCreationParticipant(service: MultimodalWaybillsService, clock: () => Date = service.workflow.clock): WaybillCreationParticipant {
  function inContext(context: WaybillsContext) {
    service.workflow.context(context.principal, context); let dispatched = false;
    const execution: WaybillsExecution = { async run(request, work) {
      if (request.principal !== context.principal || !["business", "original_receipt"].includes(request.purpose) || !["waybills:read", "waybills:manage"].includes(request.permission)
        || request.write && (request.permission !== "waybills:manage" || request.purpose !== "business" || request.startsNewBusiness !== true || dispatched)) return denied("创建参加者只能加入本次原读取及唯一创建事务");
      if (request.write) dispatched = true; return work(context.store, context.access);
    } }; return new MultimodalWaybillsService(execution, service.workflow.dependencies, clock);
  }
  async function observe(original: OriginalWaybillCreation, principal: CorePrincipal, current = service) {
    const { input } = original, result = await current.lifecycle.observeCreation(principal, input.enterpriseId, input.command);
    return result.status === "recorded" ? { status: "recorded" as const, receipt: result.receipt } : { status: "unknown" as const };
  }
  return {
    async prepare(principal, input) {
      const selected = WaybillCreateInput.parse(input), preview = await service.lifecycle.prepareCreation(principal, selected.enterpriseId, selected.command);
      const original = OriginalWaybillCreation.parse({ version: "multimodal-waybill-create-1", input: selected, preview }); check(original);
      return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal, call) {
      const bound = effects.get(call), original = OriginalWaybillCreation.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; check(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.tenantId !== principal.tenantId
        || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
        || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1 || a.toolCode !== code || a.toolVersion !== "1"
        || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview) || requestFingerprint(a.target) !== requestFingerprint(creationTarget(original)) || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
        || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store" || c.access.dataScope === "organization" && !c.access.organizationId)) return denied("原创建批准与当前身份、对象、来源或范围不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = "multimodal:operation:" + input.command.operationId;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return service.workflow.execution.run({ principal, permission: "waybills:manage", purpose: "business", write: true, startsNewBusiness: recovered === null },
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = service.workflow.context(principal, { store, access }), current = inContext(context);
          if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId)) return denied("原批准的数据范围已变化");
          const existing = await observe(original, principal, current);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费与运单创建收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原运单已有创建结果但缺匹配批准消费，请核对原号");
          const projectId = original.preview.orderBasis.projectId; if (projectId) await store.orders.lockProject(projectId);
          const preview = await current.lifecycle.prepareCreation(principal, input.enterpriseId, input.command);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview)) throw new MultimodalError("revision_conflict", "原合同、委托、计划或承运量来源已变化，请重新预览确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await current.lifecycle.save(principal, input.enterpriseId, input.command);
          if (receipt.operationId !== input.command.operationId || receipt.action !== "save_waybill" || receipt.enterpriseId !== input.enterpriseId
            || receipt.records.length !== 1 || receipt.records[0].kind !== "waybill" || receipt.records[0].revision !== 1 || receipt.records[0].state !== "draft") throw new MultimodalError("operation_conflict", "原创建结果与本次委托不符");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal, input) { const original = OriginalWaybillCreation.parse(input); check(original); return observe(original, principal); }
  };
}

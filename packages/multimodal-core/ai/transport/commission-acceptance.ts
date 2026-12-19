/** T34消费本企业原委托与C05逐项批准；接受、消息、原收据和批准消费同Native，不代他企或外部签署。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import type { MultimodalRepository } from "../../src/service";
import { withMultimodalNative } from "../../src/postgres";
import type { PlansContext, PlansExecution } from "../../src/transport-plans/ports";
import type { PlansReceipt } from "../../src/transport-plans/contracts";
import { MultimodalTransportPlansService } from "../../src/transport-plans/service";
import { SupplierCommission } from "../../src/transport-plans/projections";
import { CommissionAcceptInput } from "./contracts";

export const OriginalCommissionAcceptance = z.object({ version: z.literal("multimodal-commission-accept-1"),
  input: CommissionAcceptInput, source: SupplierCommission }).strict();
export type OriginalCommissionAcceptance = z.infer<typeof OriginalCommissionAcceptance>;
export interface CommissionAcceptanceBinding { principal: CorePrincipal; input: z.infer<typeof CommissionAcceptInput>; inputHash: string }
export interface CommissionAcceptanceApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalCommissionAcceptance;
}
export interface CommissionAcceptanceParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalCommissionAcceptance; fingerprint: string }>;
  execute(principal: CorePrincipal, call: CommissionAcceptanceApprovedCall): Promise<PlansReceipt>;
  executeIn(context: PlansContext, call: CommissionAcceptanceApprovedCall): Promise<PlansReceipt>;
  observe(principal: CorePrincipal, original: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: PlansReceipt }>;
}
const code = "multimodal.commission.accept", resourceType = "multimodal-commission";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function checkOriginal(original: OriginalCommissionAcceptance) {
  const { input, source } = original, price = source.agreedPrice, terms = source.settlementTerms, parties = source.procurementParties;
  if (source.id !== input.id || source.revision !== input.command.expectedRevision || source.supplierEnterpriseId !== input.enterpriseId
    || source.arrangement !== "delegated" || source.state !== "pending" || !source.issuedAt
    || !price || !price.lines.length || new Set(price.lines.map(line => line.lineId)).size !== price.lines.length
    || !terms || terms.length !== price.lines.length || new Set(terms.map(term => term.lineId)).size !== terms.length
    || terms.some(term => !price.lines.some(line => line.lineId === term.lineId))
    || !parties || parties.buyer.enterpriseId !== source.enterpriseId || parties.supplier.enterpriseId !== input.enterpriseId)
    throw new MultimodalError("state_conflict", "原受托委托、准确版本、采购双方或逐行结算条款尚未核齐");
}
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput,
  source: ApprovalEffectSource<CommissionAcceptanceBinding>) { return persistence.attachEffect(held, code, source); }
const effects = new WeakMap<CommissionAcceptanceApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
export function createCommissionAcceptanceApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>;
  held: HeldApprovalConsumptionInput; source: ApprovalEffectSource<CommissionAcceptanceBinding>; proposal: AiProposalPayloadDraft<string, string>;
  original: unknown }): CommissionAcceptanceApprovedCall {
  const original = OriginalCommissionAcceptance.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次受托接受");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createCommissionAcceptanceProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalCommissionAcceptance.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.source.tenantId || input.source.contentHash !== requestFingerprint(original))
    return denied("原受托提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision,
    audience: "operator", scope: input.scope, actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1",
      input: { ...input.source }, preview: { ...input.source }, target: { resourceType, resourceId: original.input.id,
        version: String(original.input.command.expectedRevision) } }], atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}

export function createCommissionAcceptanceParticipant(service: MultimodalTransportPlansService,
  clock: () => Date = service.workflow.clock): CommissionAcceptanceParticipant {
  // 原服务保留自己的校验/收据方法，只将这些指定读取与应答加入调用方已持有的Native。
  function inContext(context: PlansContext, writable: boolean) {
    service.workflow.context(context.principal, context);
    const execution: PlansExecution = { async run(request, work) {
      if (request.principal !== context.principal || request.permission !== "plans:read" && request.permission !== "commissions:respond"
        || request.write && (!writable || request.permission !== "commissions:respond" || request.purpose !== "business")
        || !request.write && request.permission !== "plans:read") return denied("受托参加者只能加入原读取或本次接受事务");
      return work(context.store, context.access);
    } };
    return new MultimodalTransportPlansService(execution, service.workflow.dependencies, clock);
  }
  async function execute(principal: CorePrincipal, call: CommissionAcceptanceApprovedCall, current?: PlansContext) {
    const bound = effects.get(call), original = OriginalCommissionAcceptance.parse(call.original), c = call.context,
      p = call.proposal, a = p.actions[0]; checkOriginal(original);
    const input = original.input, hash = requestFingerprint(original);
    if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
      || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
      || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.source.tenantId !== principal.tenantId
      || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
      || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
      || a.toolCode !== code || a.toolVersion !== "1" || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
      || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
      || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
      || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store" || c.access.dataScope === "organization" && !c.access.organizationId))
      return denied("原受托批准与当前身份、委托或持久来源不一致");
    const binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
    await bound.effect.authorize(binding); const recovered = await bound.effect.recover(binding);
    const consume = (store: PlansContext["store"], access: PlansContext["access"]) =>
      withMultimodalNative(store as unknown as MultimodalRepository, async native => {
        const context = { principal, store, access }, originalService = inContext(context, true);
        if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId))
          return denied("原批准的数据范围已变化，请重新核定");
        await service.workflow.enterprise(context, input.enterpriseId, "commissions:respond", true, true);
        const observed = await originalService.commissions.observe(principal, input.enterpriseId,
          { action: "respond_commission", id: input.id, external: false, command: input.command });
        if (recovered !== null) {
          if (recovered !== expectedRef || observed.status !== "recorded")
            throw new MultimodalError("operation_conflict", "原受托批准消费与业务收据不一致");
          await bound.effect.replay(binding, expectedRef); return observed.receipt;
        }
        if (observed.status === "recorded") throw new MultimodalError("operation_conflict", "原委托已有结果但缺匹配批准消费，请核对原号");
        const source = await originalService.receivedCommission(principal, input.enterpriseId, input.id);
        if (requestFingerprint(source) !== requestFingerprint(original.source))
          throw new MultimodalError("revision_conflict", "原受托委托或逐行条款已变化，请重新确认");
        const tx = native as Parameters<typeof bound.effect.prepare>[0]; await bound.effect.prepare(tx, binding);
        const receipt = await originalService.commissions.respond(principal, input.enterpriseId, input.id, input.command);
        const record = receipt.records[0];
        if (receipt.operationId !== input.command.operationId || receipt.action !== "respond_commission" || receipt.enterpriseId !== input.enterpriseId
          || receipt.records.length !== 1 || record?.kind !== "commission" || record.id !== input.id
          || record.revision !== input.command.expectedRevision + 1 || record.state !== "accepted")
          throw new MultimodalError("operation_conflict", "原受托结果引用不一致");
        await bound.effect.commit(tx, binding, expectedRef); return receipt;
      });
    if (current) { service.workflow.context(principal, current); return consume(current.store, current.access); }
    return service.workflow.execution.run({ principal, permission: "commissions:respond", purpose: "business", write: true,
      startsNewBusiness: true }, consume);
  }
  return {
    prepare(principal, raw) {
      if (principal.audience !== "operator") return denied("受托接受须由当前受托企业原成员核定");
      const input = CommissionAcceptInput.parse(raw);
      return service.workflow.execution.run({ principal, permission: "plans:read", purpose: "business", write: false }, async (store, access) => {
        const context = { principal, store, access }; await service.workflow.enterprise(context, input.enterpriseId, "commissions:respond", true, true);
        const source = await inContext(context, false).receivedCommission(principal, input.enterpriseId, input.id),
          original = OriginalCommissionAcceptance.parse({ version: "multimodal-commission-accept-1", input, source });
        checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
      });
    },
    execute: (principal, call) => execute(principal, call),
    executeIn: (context, call) => execute(context.principal, call, context),
    async observe(principal, raw) {
      const original = OriginalCommissionAcceptance.parse(raw); checkOriginal(original);
      const result = await service.commissions.observe(principal, original.input.enterpriseId,
        { action: "respond_commission", id: original.input.id, external: false, command: original.input.command });
      return result.status === "recorded" ? result : { status: "unknown" as const };
    }
  };
}

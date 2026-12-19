/** T32只接受原本人正式报价；成交、优惠、项目模式与C05同Native，签署/付款和运输保持各自门槛。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import type { OrdersReceipt } from "../../orders/contracts";
import { CustomerQuoteSchema } from "../../orders/projections";
import type { OrdersContext, OrdersExecution } from "../../orders/ports";
import { MultimodalOrdersService } from "../../orders/service";
import type { MultimodalRepository } from "../../service";
import { withMultimodalNative } from "../../postgres";
import { QuoteAcceptInput } from "./contracts";

export const OriginalQuoteAcceptance = z.object({ version: z.literal("multimodal-quote-accept-1"), input: QuoteAcceptInput,
  preview: z.object({ quote: CustomerQuoteSchema, customerUserId: z.string().min(1).max(191),
    orderBasis: z.object({ id: Id, revision: TransportRevision, state: z.literal("received") }).strict(),
    shareBasis: z.object({ id: Id, revision: TransportRevision }).strict(), demandBasis: z.object({ id: Id, revision: TransportRevision }).strict(),
    projectBasis: z.object({ id: Id, revision: TransportRevision, mode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]), configurationRevision: TransportRevision }).strict().nullable(),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict() }).strict();
export type OriginalQuoteAcceptance = z.infer<typeof OriginalQuoteAcceptance>;
export interface QuoteAcceptanceBinding { principal: CorePrincipal; input: z.infer<typeof QuoteAcceptInput>; inputHash: string }
export interface QuoteAcceptanceApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalQuoteAcceptance;
}
export interface QuoteAcceptanceParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalQuoteAcceptance; fingerprint: string }>;
  execute(principal: CorePrincipal, call: QuoteAcceptanceApprovedCall): Promise<OrdersReceipt>;
  observe(principal: CorePrincipal, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: OrdersReceipt }>;
}
const code = "multimodal.quote.accept", resourceType = "multimodal-quote";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<QuoteAcceptanceBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<QuoteAcceptanceApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
function checkOriginal(original: OriginalQuoteAcceptance) {
  const { input, preview } = original, quote = preview.quote;
  if (quote.id !== input.id || quote.state !== "approved" || quote.revision !== input.command.expectedRevision
    || quote.shareId !== preview.shareBasis.id || preview.shareBasis.revision !== input.command.expectedShareRevision
    || quote.demandId !== preview.demandBasis.id || quote.projectScope?.projectId !== (preview.projectBasis?.id ?? undefined))
    throw new MultimodalError("state_conflict", "原正式报价、本人项目或份额版本与本次接受不一致");
}
/** 只能由原持久批准attachEffect构造，模型文字或外部JSON不构成已批准调用。 */
export function createQuoteAcceptanceApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<QuoteAcceptanceBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): QuoteAcceptanceApprovedCall {
  const original = OriginalQuoteAcceptance.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次需求提交");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createQuoteAcceptanceProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalQuoteAcceptance.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.quote.tenantId || input.source.contentHash !== requestFingerprint(original))
    return denied("原报价接受提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "client", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createQuoteAcceptanceParticipant(service: MultimodalOrdersService, clock: () => Date = service.workflow.clock): QuoteAcceptanceParticipant {
  function inContext(context: OrdersContext, writable: boolean) {
    service.workflow.context(context.principal, context); let dispatched = false;
    const execution: OrdersExecution = { async run(request, work) {
      if (request.principal !== context.principal || request.permission !== "orders:self" || !["business", "original_receipt"].includes(request.purpose)
        || request.write && (!writable || dispatched || request.startsNewBusiness !== true)) return denied("报价接受参加者只能读取本人或加入本次唯一提交事务");
      if (request.write) dispatched = true; return work(context.store, context.access);
    } };
    return new MultimodalOrdersService(execution, service.workflow.dependencies, clock);
  }
  return {
    async prepare(principal, input) {
      const selected = QuoteAcceptInput.parse(input), preview = await service.quotes.prepareAcceptance(principal, selected.id, selected.command);
      const original = OriginalQuoteAcceptance.parse({ version: "multimodal-quote-accept-1", input: selected, preview });
      checkOriginal(original); return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal, call) {
      const bound = effects.get(call), original = OriginalQuoteAcceptance.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; checkOriginal(original);
      const input = original.input, hash = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "client" || c.audience !== "client" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.quote.tenantId !== principal.tenantId
        || original.preview.customerUserId !== principal.subjectId || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope)
        || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
        || a.toolCode !== code || a.toolVersion !== "1" || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()) return denied("原报价接受批准与当前本人、版本或持久来源不一致");
      const { effect } = bound, binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return service.workflow.execution.run({ principal, permission: "orders:self", purpose: "business", write: true, startsNewBusiness: recovered === null },
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = service.workflow.context(principal, { store, access }), current = inContext(context, true);
          const existing = await current.quotes.observeAcceptance(principal, input.id, input.command);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原报价接受批准消费与业务收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原报价接受已有提交结果但缺匹配批准消费，请核对原号");
          if (original.preview.projectBasis) await store.orders.lockProject(original.preview.projectBasis.id);
          await store.orders.lockShare(original.preview.shareBasis.id);
          const preview = await current.quotes.prepareAcceptance(principal, input.id, input.command);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview))
            throw new MultimodalError("revision_conflict", "原报价接受、地址或公开询价来源已变化，请重新预览确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = await current.quotes.accept(principal, input.id, input.command);
          if (receipt.operationId !== input.command.operationId || receipt.action !== "accept_quote" || receipt.requesterUserId !== principal.subjectId || receipt.enterpriseId !== original.preview.quote.enterpriseId
            || !receipt.records.some(value => value.kind === "order" && value.id === original.preview.orderBasis.id) || !receipt.records.some(value => value.kind === "quote" && value.id === input.id)) throw new MultimodalError("operation_conflict", "原报价接受提交结果引用不一致");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal, input) {
      const original = OriginalQuoteAcceptance.parse(input); checkOriginal(original);
      return service.quotes.observeAcceptance(principal, original.input.id, original.input.command);
    }
  };
}

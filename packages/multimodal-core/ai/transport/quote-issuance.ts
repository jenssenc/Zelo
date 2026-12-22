/** T31只消费原待审报价和C05逐项批准；审核发出、旧报价退役、消息、收据及批准消费同Native。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import type { MultimodalRepository } from "../../src/service";
import { withMultimodalNative } from "../../src/postgres";
import { DemandSchema, DemandShareSchema, InquiryTargetSchema, OrderSchema, QuoteSchema, type Demand, type DemandShare, type InquiryTarget, type Order, type Quote, type OrdersReceipt } from "../../src/orders/contracts";
import type { OrdersContext, OrdersExecution } from "../../src/orders/ports";
import { MultimodalOrdersService } from "../../src/orders/service";
import { assertQuotePricingForReview, validateQuoteForReview } from "../../src/orders/rules";
import { QuoteIssueInput } from "./contracts";

export interface OriginalQuoteIssuance {
  version: "multimodal-quote-issue-1"; input: z.infer<typeof QuoteIssueInput>;
  source: { quote: Quote; inquiry: InquiryTarget; share: DemandShare; demand: Demand; order: Order; publishedQuote: Quote | null };
}
export const OriginalQuoteIssuance: z.ZodType<OriginalQuoteIssuance, z.ZodTypeDef, unknown> = z.object({ version: z.literal("multimodal-quote-issue-1"), input: QuoteIssueInput,
  source: z.object({ quote: QuoteSchema, inquiry: InquiryTargetSchema, share: DemandShareSchema, demand: DemandSchema,
    order: OrderSchema, publishedQuote: QuoteSchema.nullable() }).strict() }).strict();
export interface QuoteIssuanceBinding { principal: CorePrincipal; input: z.infer<typeof QuoteIssueInput>; inputHash: string }
export interface QuoteIssuanceApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalQuoteIssuance;
}
export interface QuoteIssuanceParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalQuoteIssuance; fingerprint: string }>;
  execute(principal: CorePrincipal, call: QuoteIssuanceApprovedCall): Promise<OrdersReceipt>;
  executeIn(context: OrdersContext, call: QuoteIssuanceApprovedCall): Promise<OrdersReceipt>;
  observe(principal: CorePrincipal, original: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: OrdersReceipt }>;
}
const code = "multimodal.quote.issue", resourceType = "multimodal-quote";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function checkOriginal(original: OriginalQuoteIssuance) {
  const { input, source: { quote, inquiry, share, demand, order, publishedQuote } } = original;
  if (quote.id !== input.id || quote.revision !== input.command.expectedRevision || quote.enterpriseId !== input.enterpriseId
    || quote.state !== "under_review" || !quote.calculation || quote.calculation.status !== "ready" || quote.releasedAt !== null
    || quote.inquiryId !== inquiry.id || quote.shareId !== share.id || quote.demandId !== demand.id
    || inquiry.enterpriseId !== input.enterpriseId || inquiry.shareId !== share.id || inquiry.demandId !== demand.id
    || inquiry.state !== "invited" || inquiry.customerPartyId !== quote.customerId || share.demandId !== demand.id || share.state !== "open"
    || demand.requesterUserId !== quote.customerUserId || order.enterpriseId !== input.enterpriseId || order.shareId !== share.id
    || order.demandId !== demand.id || order.customerId !== quote.customerId || order.customerUserId !== quote.customerUserId
    || order.state !== "received" || order.quoteId !== null || order.acceptedQuote !== null
    || [inquiry, share, demand, order].some(value => value.tenantId !== quote.tenantId)
    || publishedQuote && (publishedQuote.id === quote.id || publishedQuote.enterpriseId !== quote.enterpriseId
      || publishedQuote.inquiryId !== inquiry.id || publishedQuote.shareId !== share.id || publishedQuote.demandId !== demand.id
      || publishedQuote.customerId !== quote.customerId || publishedQuote.customerUserId !== quote.customerUserId
      || publishedQuote.version >= quote.version || publishedQuote.state !== "approved" || !publishedQuote.releasedAt))
    throw new MultimodalError("state_conflict", "原待审报价、受理合同或当前正式报价范围尚未核齐");
  assertQuotePricingForReview(quote.lines);
}
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput,
  source: ApprovalEffectSource<QuoteIssuanceBinding>) { return persistence.attachEffect(held, code, source); }
const effects = new WeakMap<QuoteIssuanceApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
export function createQuoteIssuanceApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>;
  held: HeldApprovalConsumptionInput; source: ApprovalEffectSource<QuoteIssuanceBinding>; proposal: AiProposalPayloadDraft<string, string>;
  original: unknown }): QuoteIssuanceApprovedCall {
  const original = OriginalQuoteIssuance.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次正式报价发出");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createQuoteIssuanceProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalQuoteIssuance.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.source.quote.tenantId || input.source.contentHash !== requestFingerprint(original))
    return denied("原报价提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision,
    audience: "operator", scope: input.scope, actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1",
      input: { ...input.source }, preview: { ...input.source }, target: { resourceType, resourceId: original.input.id,
        version: String(original.input.command.expectedRevision) } }], atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}

export function createQuoteIssuanceParticipant(service: MultimodalOrdersService, clock: () => Date = service.workflow.clock): QuoteIssuanceParticipant {
  function inContext(context: OrdersContext, writable: boolean) {
    service.workflow.context(context.principal, context);
    const execution: OrdersExecution = { async run(request, work) {
      if (request.principal !== context.principal || request.permission !== "orders:read" && request.permission !== "orders:review"
        || request.write && (!writable || request.permission !== "orders:review" || request.purpose !== "business")
        || !request.write && request.permission !== "orders:read") return denied("报价参加者只能加入原读取或本次审核事务");
      return work(context.store, context.access);
    } };
    return new MultimodalOrdersService(execution, service.workflow.dependencies, clock);
  }
  async function readSource(context: OrdersContext, input: z.infer<typeof QuoteIssueInput>): Promise<OriginalQuoteIssuance> {
    const workflow = service.workflow;
    if (context.principal.audience !== "operator" || context.access.supervisionRead) return denied("正式报价须由当前企业经营人员核定");
    await workflow.enterprise(context, input.enterpriseId, "orders:review", true, true);
    await workflow.enterprise(context, input.enterpriseId, "orders:read");
    const quote = await workflow.get(context, "quote", input.id), inquiry = await workflow.get(context, "inquiry", quote.inquiryId),
      share = await workflow.get(context, "share", quote.shareId), demand = await workflow.get(context, "demand", quote.demandId),
      order = await context.store.orders.orderForShare(input.enterpriseId, share.id);
    if (!order) throw new MultimodalError("state_conflict", "缺少本企业原受理合同");
    const original = OriginalQuoteIssuance.parse({ version: "multimodal-quote-issue-1", input,
      source: { quote, inquiry, share, demand, order, publishedQuote: await context.store.orders.publishedQuote(inquiry.id) ?? null } });
    checkOriginal(original); validateQuoteForReview(quote, demand, share, inquiry, clock());
    if ((await context.store.orders.latestQuote(inquiry.id))?.id !== quote.id) throw new MultimodalError("revision_conflict", "原待审报价已替换");
    const scope = await service.projects.scopeIn(context, share);
    if (scope && (requestFingerprint(scope) !== requestFingerprint(quote.projectScope) || requestFingerprint(scope) !== requestFingerprint(order.projectScope)))
      throw new MultimodalError("revision_conflict", "原报价与受理合同的项目范围已变化");
    await workflow.currentQuoteParties(context, quote); return original;
  }
  async function execute(principal: CorePrincipal, call: QuoteIssuanceApprovedCall, current?: OrdersContext) {
    const bound = effects.get(call), original = OriginalQuoteIssuance.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0];
    checkOriginal(original); const input = original.input, hash = requestFingerprint(original);
    if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
      || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
      || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.source.quote.tenantId !== principal.tenantId
      || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
      || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
      || a.toolCode !== code || a.toolVersion !== "1" || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
      || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
      || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
      || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store" || c.access.dataScope === "organization" && !c.access.organizationId))
      return denied("原报价批准与当前身份、版本或持久来源不一致");
    const binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
    await bound.effect.authorize(binding); const recovered = await bound.effect.recover(binding);
    const consume = (store: OrdersContext["store"], access: OrdersContext["access"]) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
      const context = { principal, store, access }, originalService = inContext(context, true);
      if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId))
        return denied("原批准的数据范围已变化，请重新核定");
      await service.workflow.enterprise(context, input.enterpriseId, "orders:review", true, true);
      const observed = await originalService.quotes.observeReview(principal, input.enterpriseId, input.id, input.command);
      if (recovered !== null) {
        if (recovered !== expectedRef || observed.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费与报价收据不一致");
        await bound.effect.replay(binding, expectedRef); return observed.receipt;
      }
      if (observed.status === "recorded") throw new MultimodalError("operation_conflict", "原报价已有结果但缺匹配批准消费，请核对原号");
      // 原审核也按项目→份额持锁；先锁同一来源再核批准快照，避免等待锁时范围被替换。
      if (original.source.share.projectScope) await store.orders.lockProject(original.source.share.projectScope.projectId);
      await store.orders.lockShare(original.source.share.id);
      if (requestFingerprint(await readSource(context, input)) !== requestFingerprint(original))
        throw new MultimodalError("revision_conflict", "原报价、份额、受理合同或待替换版本已变化");
      const tx = native as Parameters<typeof bound.effect.prepare>[0]; await bound.effect.prepare(tx, binding);
      const receipt = await originalService.quotes.review(principal, input.enterpriseId, input.id, input.command), record = receipt.records[0];
      if (receipt.operationId !== input.command.operationId || receipt.action !== "review_quote" || receipt.enterpriseId !== input.enterpriseId
        || receipt.records.length !== 1 || record.kind !== "quote" || record.id !== input.id
        || record.revision !== input.command.expectedRevision + 1 || record.state !== "approved")
        throw new MultimodalError("operation_conflict", "原正式报价结果引用不一致");
      await bound.effect.commit(tx, binding, expectedRef); return receipt;
    });
    if (current) { service.workflow.context(principal, current); return consume(current.store, current.access); }
    return service.workflow.execution.run({ principal, permission: "orders:review", purpose: "business", write: true, startsNewBusiness: true }, consume);
  }
  return {
    prepare(principal, raw) {
      if (principal.audience !== "operator") return denied("正式报价须由原承运企业核定");
      const input = QuoteIssueInput.parse(raw);
      return service.workflow.execution.run({ principal, permission: "orders:read", purpose: "business", write: false }, async (store, access) => {
        const original = await readSource({ principal, store, access }, input); return { original, fingerprint: requestFingerprint(original) };
      });
    },
    execute: (principal, call) => execute(principal, call), executeIn: (context, call) => execute(context.principal, call, context),
    observe(principal, raw) { const original = OriginalQuoteIssuance.parse(raw); checkOriginal(original);
      return service.quotes.observeReview(principal, original.input.enterpriseId, original.input.id, original.input.command); }
  };
}

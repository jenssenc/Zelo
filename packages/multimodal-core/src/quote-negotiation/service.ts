/** 原客户和签约企业围绕同一正式报价保存议价；报价、价格、审批和成交仍由原订单服务办理。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError, type Enterprise } from "../contracts";
import { orderConflict, orderDenied } from "../orders/context";
import type { Quote } from "../orders/contracts";
import type { OrdersContext } from "../orders/ports";
import type { MultimodalOrdersService } from "../orders/service";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import { CustomerQuoteNegotiationPage, EnterpriseQuoteNegotiationDetail, EnterpriseQuoteNegotiationPage, QuotationNegotiation,
  QuoteNegotiationLookup, QuoteNegotiationQuery, QuoteNegotiationReceipt, RecordQuoteNegotiationReply, RequestQuoteNegotiation,
  type StoredQuoteNegotiationReceipt } from "./contracts";

const released = (quote: Quote) => Boolean(quote.releasedAt) && ["approved", "superseded", "expired", "accepted"].includes(quote.state);
const ref = ({ id, revision, version }: Quote) => ({ id, revision, version });
const identity = (quote: Quote) => ({ tenantId: quote.tenantId, enterpriseId: quote.enterpriseId, inquiryId: quote.inquiryId, demandId: quote.demandId,
  shareId: quote.shareId, customerId: quote.customerId, customerUserId: quote.customerUserId });
const sameScope = (quote: Quote, source: ReturnType<typeof identity>) => (Object.keys(identity(quote)) as Array<keyof typeof source>)
  .every(key => quote[key] === source[key]);
const publicReceipt = ({ value: _value, enterprise: _enterprise, actorId: _actor, fingerprint: _fingerprint, ...body }: StoredQuoteNegotiationReceipt) =>
  QuoteNegotiationReceipt.parse(body);

export class QuoteNegotiationService {
  constructor(private readonly execution: MultimodalExecution, private readonly orders: MultimodalOrdersService) {}
  private get workflow() { return this.orders.workflow; }

  private async original(context: OrdersContext, value: QuotationNegotiation) {
    const quote = await context.store.orders.version("quote", value.quote.id, value.quote.revision);
    if (!quote || !released(quote) || quote.id !== value.quote.id || quote.revision !== value.quote.revision
      || quote.version !== value.quote.version || !sameScope(quote, value)) return orderConflict("原议价缺少准确的正式报价版本");
    return quote;
  }
  private async draftHistory(context: OrdersContext, value: QuotationNegotiation) {
    const reference = value.reply?.draft;
    if (!reference) return;
    const draft = await context.store.orders.version("quote", reference.id, reference.revision);
    if (!draft || draft.id !== reference.id || draft.revision !== reference.revision || draft.version !== reference.version
      || draft.state !== "draft" || !sameScope(draft, value)) return orderConflict("原议价答复缺少已关联的准确草稿");
    return draft;
  }
  private async lock(context: OrdersContext, quote: Quote) {
    if (quote.projectScope) await context.store.orders.lockProject(quote.projectScope.projectId);
    await context.store.orders.lockShare(quote.shareId);
    const current = await this.workflow.get(context, "quote", quote.id);
    if (!sameScope(current, quote) || current.projectScope?.projectId !== quote.projectScope?.projectId)
      orderConflict("原报价范围已变化，请重新读取");
    return current;
  }
  private async open(context: OrdersContext, quote: Quote) {
    // 议价和新报价使用原未成交范围；不把商谈当作报价延长或接受。
    if (quote.state !== "approved" || !released(quote)) return false;
    const share = await this.workflow.get(context, "share", quote.shareId), inquiry = await this.workflow.get(context, "inquiry", quote.inquiryId);
    const demand = await this.workflow.get(context, "demand", quote.demandId);
    const current = await context.store.orders.publishedQuote(quote.inquiryId);
    return share.id === quote.shareId && share.demandId === quote.demandId && share.state === "open" && demand.id === quote.demandId
      && demand.requesterUserId === quote.customerUserId && ["submitted", "assigned", "partially_accepted"].includes(demand.state)
      && inquiry.id === quote.inquiryId && inquiry.shareId === quote.shareId && inquiry.demandId === quote.demandId
      && inquiry.enterpriseId === quote.enterpriseId && inquiry.customerPartyId === quote.customerId && inquiry.state === "invited"
      && current?.id === quote.id && current.revision === quote.revision && sameScope(current, quote)
      && !await context.store.orders.acceptedOrder(share.id);
  }
  private async enterprise(context: OrdersContext, id: string, write: boolean) {
    if (context.access.supervisionRead) orderDenied("当前身份不能读取或答复企业私有议价");
    return this.workflow.enterprise(context, id, write ? "orders:manage" : "orders:read", write);
  }
  private async customerCanRequest(context: OrdersContext, quote: Quote) {
    if (!await this.open(context, quote)) return false;
    const enterprise = await context.store.find(quote.enterpriseId);
    if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active") return false;
    try { await this.workflow.customerParty(context, quote.enterpriseId, quote.customerId, quote.customerUserId, true, true); }
    catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) return false; throw error; }
    return true;
  }
  private async latest(context: OrdersContext, quote: Quote) {
    const latest = await context.store.orders.latestQuote(quote.inquiryId);
    if (latest && !sameScope(latest, quote)) orderConflict("待修订报价不属于同一企业和询价");
    return latest;
  }
  private async draft(context: OrdersContext, original: Quote, latest: Quote | undefined) {
    if (!latest || latest.state !== "draft" || latest.releasedAt || !latest.baseQuoteId || latest.version <= original.version) return null;
    const previous = await context.store.orders.previousPublishedQuote(original.inquiryId, latest.version);
    if (previous?.id !== original.id || previous.revision !== original.revision || !sameScope(previous, original)) return null;
    return ref(latest);
  }
  customerPage(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const query = QuoteNegotiationQuery.parse(input);
    return this.execution.run({ principal, permission: "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), quote = await this.workflow.get(context, "quote", id);
      await this.orders.assertReadIn(context, { kind: "quote", value: quote }, "customer");
      const result = await store.quoteNegotiations.page({ enterpriseId: quote.enterpriseId, owner: { quoteId: id, userId: access.userId } }, query);
      const rows = await Promise.all(result.rows.map(async value => {
        if (!sameScope(quote, value) || value.quote.id !== quote.id) return orderDenied("议价不属于本人原报价");
        await this.original(context, value);
        const draft = await this.draftHistory(context, value), linked = draft ? await this.workflow.get(context, "quote", draft.id) : undefined;
        if (linked && draft && (!sameScope(linked, value) || linked.id !== draft.id || linked.version !== draft.version || linked.revision < draft.revision))
          return orderConflict("原议价答复的报价引用不符");
        return { id: value.id, revision: value.revision, request: value.request, requestedAt: value.requestedAt, reply: value.reply ? {
          text: value.reply.text, recordedAt: value.reply.recordedAt, revised: linked && released(linked) ? ref(linked) : null,
        } : null };
      }));
      return CustomerQuoteNegotiationPage.parse({ tenantId: access.tenantId, ownerId: access.userId, enterpriseId: quote.enterpriseId,
        quote: ref(quote), canRequest: await this.customerCanRequest(context, quote), rows, hasMore: result.hasMore });
    });
  }
  enterprisePage(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    Id.parse(enterpriseId); const query = QuoteNegotiationQuery.parse(input);
    return this.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.enterprise(context, enterpriseId, false);
      const result = await store.quoteNegotiations.page({ enterpriseId }, query);
      if (result.rows.some(value => value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId)) orderDenied("议价列表不属于当前企业");
      return EnterpriseQuoteNegotiationPage.parse({ tenantId: access.tenantId, enterpriseId, ...result });
    });
  }
  enterpriseDetail(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(enterpriseId); Id.parse(id);
    return this.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.enterprise(context, enterpriseId, false);
      const value = await store.quoteNegotiations.get(enterpriseId, id);
      if (!value) throw new MultimodalError("not_found", "原议价不存在或不可见");
      if (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.id !== id) orderDenied("原议价不属于当前企业");
      const original = await this.original(context, value), live = await this.workflow.get(context, "quote", original.id);
      if (!sameScope(live, value)) orderConflict("原议价归属已变化");
      const open = await this.open(context, live), latest = open ? await this.latest(context, live) : undefined;
      const draft = open ? await this.draft(context, original, latest) : null;
      return EnterpriseQuoteNegotiationDetail.parse({ value, canReply: value.reply === null, latest: latest ? ref(latest) : null, draft });
    });
  }
  private async replay(principal: CorePrincipal, store: MultimodalRepository, access: MultimodalAccess, operationId: string, fingerprint: string) {
    const previous = await store.quoteNegotiations.operation(operationId);
    if (previous.status === "absent") return;
    if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "该操作号已用于其他办理，请核对原结果");
    return this.receiptIn(principal, store, access, previous.receipt);
  }
  private async save(store: MultimodalRepository, access: MultimodalAccess, enterprise: Enterprise, operationId: string, fingerprint: string, value: QuotationNegotiation) {
    const action = value.reply ? "respond" : "request";
    const receipt: StoredQuoteNegotiationReceipt = { domain: "quote_negotiation", operationId, tenantId: value.tenantId, enterpriseId: enterprise.id,
      negotiationId: value.id, quoteId: value.quote.id, revision: value.revision, action, recordedAt: value.reply?.recordedAt ?? value.requestedAt,
      actorId: access.userId, fingerprint, enterprise, value };
    await store.quoteNegotiations.save(value, value.reply ? 1 : 0);
    await store.quoteNegotiations.saveReceipt(receipt);
    return publicReceipt(receipt);
  }
  request(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const parsed = RequestQuoteNegotiation.parse(input);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, principal.audience, "quote_negotiation.request", id, parsed]);
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", write: true, startsNewBusiness: true }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), source = await this.workflow.get(context, "quote", id);
      await this.orders.assertReadIn(context, { kind: "quote", value: source }, "customer");
      const quote = await this.lock(context, source);
      const previous = await this.replay(principal, store, access, parsed.operationId, fingerprint); if (previous) return previous;
      if (quote.revision !== parsed.expectedQuoteRevision) throw new MultimodalError("revision_conflict", "正式报价已变化，请重新核对");
      await this.workflow.customerParty(context, quote.enterpriseId, quote.customerId, quote.customerUserId, true, true);
      if (!await this.open(context, quote)) return orderConflict("当前报价或需求份额不能发起议价");
      const enterprise = await store.find(quote.enterpriseId); if (!enterprise || enterprise.state !== "active") return orderConflict("原签约企业已停止新业务");
      const stamp = this.workflow.stamp(context), value = QuotationNegotiation.parse({ ...identity(quote), quote: ref(quote),
        id: stamp.id, revision: 1, request: parsed.request, requestedAt: stamp.createdAt, reply: null });
      return this.save(store, access, enterprise, parsed.operationId, fingerprint, value);
    });
  }
  respond(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(enterpriseId); Id.parse(id); const parsed = RecordQuoteNegotiationReply.parse(input);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, principal.audience, "quote_negotiation.respond", enterpriseId, id, parsed]);
    return this.execution.run({ principal, permission: "orders:manage", purpose: "business", write: true }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access });
      await this.enterprise(context, enterpriseId, true);
      const prior = await store.quoteNegotiations.get(enterpriseId, id);
      if (!prior) throw new MultimodalError("not_found", "原议价不存在或不可见");
      if (prior.tenantId !== access.tenantId || prior.enterpriseId !== enterpriseId || prior.id !== id) orderDenied("原议价不属于当前企业");
      const original = await this.original(context, prior), current = await this.lock(context, original);
      const previous = await this.replay(principal, store, access, parsed.operationId, fingerprint); if (previous) return previous;
      const enterprise = await this.enterprise(context, enterpriseId, true), latest = await store.quoteNegotiations.get(enterpriseId, id);
      if (!latest || latest.revision !== parsed.expectedRevision || latest.reply)
        throw new MultimodalError("revision_conflict", "原议价已有答复，请重新读取");
      if (latest.id !== id || !sameScope(current, latest) || latest.quote.id !== original.id || latest.quote.revision !== original.revision)
        return orderConflict("原议价对象已变化");
      await this.workflow.customerParty(context, latest.enterpriseId, latest.customerId, latest.customerUserId);
      if (parsed.draft) {
        if (enterprise.state !== "active" || !await this.open(context, current)) return orderConflict("原报价或份额不能继续修订");
        const selected = await this.draft(context, original, await this.latest(context, current));
        if (!selected || requestFingerprint(selected) !== requestFingerprint(parsed.draft)) return orderConflict("修订草稿已变化或不属于本次议价");
      }
      const value = QuotationNegotiation.parse({ ...latest, revision: 2, reply: { text: parsed.reply, actorId: access.userId,
        recordedAt: this.workflow.clock().toISOString(), draft: parsed.draft } });
      return this.save(store, access, enterprise, parsed.operationId, fingerprint, value);
    });
  }
  async receiptIn(principal: CorePrincipal, store: MultimodalRepository, access: MultimodalAccess, receipt: StoredQuoteNegotiationReceipt) {
    const context = this.workflow.context(principal, { store, access }), value = receipt.value;
    if (receipt.tenantId !== access.tenantId || receipt.actorId !== access.userId || (receipt.action === "request") !== (principal.audience === "client"))
      orderDenied("当前身份不能读取此议价原结果");
    await this.original(context, value);
    if (receipt.action === "request") {
      const quote = await this.workflow.get(context, "quote", receipt.quoteId);
      if (!sameScope(quote, value)) orderDenied("原议价归属不符");
      await this.orders.assertReadIn(context, { kind: "quote", value: quote }, "customer");
    } else await this.enterprise(context, receipt.enterpriseId, false);
    const current = await store.quoteNegotiations.get(receipt.enterpriseId, receipt.negotiationId);
    if (!current || current.revision < receipt.revision || requestFingerprint({ ...current, revision: 1, reply: null })
      !== requestFingerprint({ ...value, revision: 1, reply: null }) || receipt.revision === 2 && requestFingerprint(current) !== requestFingerprint(value))
      return orderConflict("议价原结果缺少一致记录");
    await this.draftHistory(context, value);
    return publicReceipt(receipt);
  }
  lookup(principal: CorePrincipal, target: { quoteId: string } | { enterpriseId: string; negotiationId: string }, operationId: string) {
    return this.execution.run({ principal, purpose: "original_receipt", permission: "quoteId" in target ? "orders:self" : "orders:read" }, async (store, access) => {
      const previous = await store.quoteNegotiations.operation(operationId);
      if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || ("quoteId" in target
        ? previous.receipt.quoteId !== target.quoteId || previous.receipt.action !== "request"
        : previous.receipt.enterpriseId !== target.enterpriseId || previous.receipt.negotiationId !== target.negotiationId || previous.receipt.action !== "respond"))
        return QuoteNegotiationLookup.parse({ status: "unavailable" });
      return QuoteNegotiationLookup.parse({ status: "recorded", receipt: await this.receiptIn(principal, store, access, previous.receipt) });
    });
  }
}

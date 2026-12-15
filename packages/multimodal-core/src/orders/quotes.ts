/** 报价版本只在企业原授权内制作，客户接受在同一份额锁内成交；计费与权益不另起事务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AcceptQuote, DemandSchema, DemandShareSchema, InquiryTargetSchema, OrderSchema, QuoteSchema, ReceiveInquiry, ReviewQuote, SaveQuote, SubmitQuote, type Order } from "./contracts";
import type { OrdersContext } from "./ports";
import { expectedOrderRevision, orderConflict, OrdersWorkflow } from "./context";
import { assertQuoteAcceptable, payloadForShare, validateQuoteForReview } from "./rules";
import { OrdersProjects } from "./projects";
import { retireShareQuotesIn } from "./quote-retirement";

export class OrdersQuotes {
  constructor(private readonly workflow: OrdersWorkflow, private readonly projects: OrdersProjects = new OrdersProjects(workflow)) {}
  private async source(context: OrdersContext, inquiryId: string, enterpriseId: string) {
    const inquiry = await this.workflow.get(context, "inquiry", inquiryId);
    if (inquiry.enterpriseId !== enterpriseId || inquiry.state !== "invited") orderConflict("询价不属于本企业或已停止办理");
    const before = await this.workflow.get(context, "share", inquiry.shareId);
    if (before.projectScope) await context.store.orders.lockProject(before.projectScope.projectId);
    await context.store.orders.lockShare(inquiry.shareId);
    const share = await this.workflow.get(context, "share", inquiry.shareId), demand = await this.workflow.get(context, "demand", inquiry.demandId);
    if (share.demandId !== demand.id || share.state !== "open" || ["draft", "accepted", "withdrawn"].includes(demand.state)
      || await context.store.orders.acceptedOrder(share.id)) orderConflict("需求份额已不再接受新报价");
    const projectScope = await this.projects.scopeIn(context, share); return { inquiry, share, demand, projectScope };
  }
  receive(principal: CorePrincipal, enterpriseId: string, inquiryId: string, input: unknown) {
    const parsed = ReceiveInquiry.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:manage", "receive_inquiry", `${enterpriseId}:${inquiryId}`, parsed, true, async context => {
      await workflow.enterprise(context, enterpriseId, "orders:manage", true, true);
      const { inquiry, share, demand, projectScope } = await this.source(context, inquiryId, enterpriseId); expectedOrderRevision(inquiry, parsed.expectedRevision);
      await workflow.customerParty(context, enterpriseId, parsed.customerId, demand.requesterUserId, false, true);
      if (inquiry.customerPartyId || await context.store.orders.orderForShare(enterpriseId, share.id)) orderConflict("询价已受理，请继续原订单办理");
      const updated = InquiryTargetSchema.parse({ ...inquiry, ...workflow.stamp(context, inquiry), customerPartyId: parsed.customerId, inquiryEvidence: parsed.evidence });
      await context.store.orders.save({ kind: "inquiry", value: updated }, inquiry.revision);
      const stamp = workflow.stamp(context), order = OrderSchema.parse({ ...stamp, enterpriseId, customerId: parsed.customerId, customerUserId: demand.requesterUserId,
        ...(demand.addressSnapshots ? { addressSnapshots: demand.addressSnapshots } : {}),
        ...(projectScope ? { projectScope } : {}),
        kind: demand.payload.kind, internalNumber: `MM-${stamp.id}`, demandId: demand.id, shareId: share.id, quoteId: null, quoteVersion: null, state: "received", currency: "CNY",
        payload: payloadForShare(demand.payload, share.allocations), allocations: share.allocations, acceptedQuote: null, benefitReservation: null, signatures: [],
        acceptedAt: null, acceptedBy: null, acceptanceEvidence: null, externalSignatureConnection: "not_connected", gateProjection: null });
      await context.store.orders.save({ kind: "order", value: order }, 0);
      return workflow.result(context, parsed.operationId, "receive_inquiry", enterpriseId, demand.requesterUserId, [{ kind: "inquiry", value: updated }, { kind: "order", value: order }]);
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveQuote.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:manage", "save_quote", enterpriseId, parsed, true, async context => {
      const seller = await workflow.enterprise(context, enterpriseId, "orders:manage", true, true);
      const { inquiry, demand, projectScope } = await this.source(context, parsed.inquiryId, enterpriseId);
      if (inquiry.customerPartyId !== parsed.customerId || parsed.customerUserId !== demand.requesterUserId) orderConflict("报价客户须沿原询价受理关系，不能更换获益人");
      const customer = await workflow.customerParty(context, enterpriseId, parsed.customerId, demand.requesterUserId, false, true);
      const account = await context.store.directory.account(enterpriseId, parsed.collectionAccountId);
      if (!account || account.tenantId !== context.access.tenantId || account.partyId !== null || account.state !== "verified" || account.accountName !== seller.legalName || account.currency !== "CNY") orderConflict("须使用本签约企业已核实的收款账户");
      const latest = await context.store.orders.latestQuote(inquiry.id), previous = parsed.id ? await workflow.get(context, "quote", parsed.id) : undefined;
      expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous && (previous.enterpriseId !== enterpriseId || previous.inquiryId !== inquiry.id || previous.state !== "draft" || latest?.id !== previous.id || previous.baseQuoteId !== parsed.baseQuoteId)) orderConflict("只能编辑本企业当前草稿，历史报价须新建明确版本");
      if (!previous && (latest ? latest.id !== parsed.baseQuoteId || latest.state === "accepted" : parsed.baseQuoteId !== null)) orderConflict("新报价须引用上一明确版本，不能绕过既有报价或已成交合同");
      if (latest && !previous) {
        const superseded = QuoteSchema.parse({ ...latest, ...workflow.stamp(context, latest), state: "superseded" });
        await context.store.orders.save({ kind: "quote", value: superseded }, latest.revision);
        if (latest.benefitReservation) await workflow.dependencies.benefits.releaseForQuote(context.store, context.access, enterpriseId, latest.id, "新报价版本替代原版本");
      }
      const { operationId: _op, expectedRevision: _revision, id: _id, collectionAccountId: _account, ...fields } = parsed;
      const value = QuoteSchema.parse({ ...fields, ...workflow.stamp(context, previous), enterpriseId, demandId: demand.id, shareId: inquiry.shareId,
        ...(demand.addressSnapshots ? { addressSnapshots: demand.addressSnapshots } : {}),
        ...(projectScope ? { projectScope } : {}),
        version: previous?.version ?? (latest?.version ?? 0) + 1, state: "draft", calculation: null, benefitReservation: null, seller,
        customer: QuoteSchema.shape.customer.strip().parse(customer), collectionAccount: account, reviewedBy: null, reviewedAt: null, reviewEvidence: null, releasedAt: null,
        acceptedBy: null, acceptedAt: null, acceptanceEvidence: null });
      await context.store.orders.save({ kind: "quote", value }, parsed.expectedRevision);
      return workflow.result(context, parsed.operationId, "save_quote", enterpriseId, demand.requesterUserId, [{ kind: "quote", value }]);
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = SubmitQuote.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:manage", "submit_quote", `${enterpriseId}:${id}`, parsed, true, async context => {
      await workflow.enterprise(context, enterpriseId, "orders:manage", true, true);
      const previous = await workflow.get(context, "quote", id); expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "draft") orderConflict("只能提交本企业草稿报价");
      const { demand, share, inquiry } = await this.source(context, previous.inquiryId, enterpriseId);
      if ((await context.store.orders.latestQuote(inquiry.id))?.id !== id) orderConflict("报价已被新版本替代");
      for (const reference of previous.lines.flatMap(line => line.routeReferences)) {
        const version = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
        if (!version || !current || version.tenantId !== context.access.tenantId || current.tenantId !== context.access.tenantId
          || version.state !== "published" || current.publishedVersion === null || !["reference_route", "service_route"].includes(version.kind)
          || version.enterpriseId !== null && version.enterpriseId !== enterpriseId) orderConflict("报价方案须引用可用的原公共或本企业线路版本");
      }
      const calculation = await workflow.dependencies.billing.calculateIn(context.store, context.access, enterpriseId, { direction: "sales", lines: previous.lines.map(line => line.billingInput) });
      if (calculation.status !== "ready") orderConflict("原计费依据不完整，不能提交确定金额报价");
      const calculated = QuoteSchema.parse({ ...previous, ...workflow.stamp(context, previous), calculation });
      await workflow.currentQuoteParties(context, calculated);
      await context.store.orders.save({ kind: "quote", value: calculated }, previous.revision);
      const reservation = parsed.couponIds.length ? await workflow.dependencies.benefits.reserveForQuote(context.store, context.access, enterpriseId,
        { quoteId: id, couponIds: parsed.couponIds }, parsed.evidence) : null;
      const value = QuoteSchema.parse({ ...calculated, ...workflow.stamp(context, calculated), benefitReservation: reservation, state: "under_review" });
      validateQuoteForReview(value, demand, share, inquiry, workflow.clock());
      await context.store.orders.save({ kind: "quote", value }, calculated.revision);
      return workflow.result(context, parsed.operationId, "submit_quote", enterpriseId, demand.requesterUserId, [{ kind: "quote", value }]);
    });
  }
  review(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = ReviewQuote.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:review", "review_quote", `${enterpriseId}:${id}`, parsed, parsed.decision === "approve", async context => {
      await workflow.enterprise(context, enterpriseId, "orders:review", true, parsed.decision === "approve");
      const previous = await workflow.get(context, "quote", id); expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "under_review") orderConflict("只有本企业待审核报价可审核");
      if (parsed.decision === "approve") {
        const { demand, share, inquiry } = await this.source(context, previous.inquiryId, enterpriseId);
        validateQuoteForReview(previous, demand, share, inquiry, workflow.clock()); await workflow.currentQuoteParties(context, previous);
        if (previous.benefitReservation && Date.parse(previous.benefitReservation.validUntil) <= workflow.clock().getTime()) orderConflict("原报价权益占用已过期");
      }
      const value = QuoteSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: parsed.decision === "approve" ? "approved" : "rejected",
        reviewedBy: context.access.userId, reviewedAt: workflow.clock().toISOString(), reviewEvidence: parsed.evidence,
        releasedAt: parsed.decision === "approve" ? workflow.clock().toISOString() : null });
      await context.store.orders.save({ kind: "quote", value }, previous.revision);
      if (parsed.decision === "reject" && previous.benefitReservation) await workflow.dependencies.benefits.releaseForQuote(context.store, context.access, enterpriseId, id, parsed.evidence);
      const receipt = workflow.result(context, parsed.operationId, "review_quote", enterpriseId, previous.customerUserId, [{ kind: "quote", value }]);
      if (parsed.decision === "approve") await workflow.event(context, receipt, "quote_ready", parsed.evidence); return receipt;
    });
  }
  accept(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = AcceptQuote.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "accept_quote", id, parsed, true, async context => {
      const previous = await workflow.get(context, "quote", id); workflow.customer(context, previous.customerUserId);
      await workflow.customerParty(context, previous.enterpriseId, previous.customerId, context.access.userId, true, true);
      if (previous.projectScope) await context.store.orders.lockProject(previous.projectScope.projectId);
      await context.store.orders.lockShare(previous.shareId);
      const share = await workflow.get(context, "share", previous.shareId), demand = await workflow.get(context, "demand", previous.demandId);
      expectedOrderRevision(previous, parsed.expectedRevision); expectedOrderRevision(share, parsed.expectedShareRevision);
      assertQuoteAcceptable(previous, share, workflow.clock());
      const inquiry = await workflow.get(context, "inquiry", previous.inquiryId);
      validateQuoteForReview(previous, demand, share, inquiry, workflow.clock()); await workflow.currentQuoteParties(context, previous);
      if ((await context.store.orders.latestQuote(inquiry.id))?.id !== id || await context.store.orders.acceptedOrder(share.id)) orderConflict("该报价已替代或需求份额已成交");
      const received = await context.store.orders.orderForShare(previous.enterpriseId, share.id);
      if (!received || received.state !== "received" || received.customerId !== previous.customerId || received.customerUserId !== context.access.userId) orderConflict("缺少本客户原受理订单");
      const projectAcceptance = await this.projects.lockForAcceptanceIn(context, previous, share, received!);
      let quote = QuoteSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: "accepted", acceptedBy: context.access.userId,
        acceptedAt: workflow.clock().toISOString(), acceptanceEvidence: parsed.evidence });
      await context.store.orders.save({ kind: "quote", value: quote }, previous.revision);
      let order: Order = OrderSchema.parse({ ...received!, ...workflow.stamp(context, received!), state: "customer_confirmed", quoteId: id, quoteVersion: quote.version,
        ...(projectAcceptance ? { projectScope: projectAcceptance.snapshot } : {}),
        acceptedQuote: quote, benefitReservation: quote.benefitReservation, acceptedAt: quote.acceptedAt, acceptedBy: quote.acceptedBy, acceptanceEvidence: parsed.evidence });
      await context.store.orders.save({ kind: "order", value: order }, received!.revision);
      const acceptedShare = DemandShareSchema.parse({ ...share, ...workflow.stamp(context, share), state: "accepted", acceptedQuoteId: id, orderId: order.id,
        confirmedBy: context.access.userId, confirmationEvidence: parsed.evidence });
      await context.store.orders.save({ kind: "share", value: acceptedShare }, share.revision);
      if (quote.benefitReservation) {
        const reservation = await workflow.dependencies.benefits.acceptForOrder(context.store, context.access, quote.enterpriseId, quote.id);
        const quoteRevision = quote.revision, orderRevision = order.revision;
        quote = QuoteSchema.parse({ ...quote, ...workflow.stamp(context, quote), benefitReservation: reservation });
        await context.store.orders.save({ kind: "quote", value: quote }, quoteRevision);
        order = OrderSchema.parse({ ...order, ...workflow.stamp(context, order), acceptedQuote: quote, benefitReservation: reservation });
        await context.store.orders.save({ kind: "order", value: order }, orderRevision);
      }
      await retireShareQuotesIn(workflow, context, share.id, "同一服务及货物份额已接受其他报价", quote.id);
      const remaining = (await context.store.orders.shares(demand.id)).some(value => value.state === "open");
      const updatedDemand = DemandSchema.parse({ ...demand, ...workflow.stamp(context, demand), state: remaining ? "partially_accepted" : "accepted" });
      await context.store.orders.save({ kind: "demand", value: updatedDemand }, demand.revision);
      const project = projectAcceptance ? await this.projects.acceptedIn(context, projectAcceptance.project, order, parsed.evidence) : undefined;
      const receipt = workflow.result(context, parsed.operationId, "accept_quote", quote.enterpriseId, quote.customerUserId,
        [{ kind: "order", value: order }, { kind: "quote", value: quote }, { kind: "share", value: acceptedShare }, { kind: "demand", value: updatedDemand }],
        project ? [{ id: project.id, revision: project.revision }] : undefined);
      await workflow.event(context, receipt, "quote_accepted", parsed.evidence); return receipt;
    });
  }
}

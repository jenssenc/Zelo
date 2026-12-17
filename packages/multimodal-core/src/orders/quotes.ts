/** 报价版本只在企业原授权内制作，客户接受在同一份额锁内成交；计费与权益不另起事务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { AcceptQuote, DemandSchema, DemandShareSchema, InquiryTargetSchema, OrderSchema, QuoteSchema, ReceiveInquiry, ReviewQuote, SaveQuote, SubmitQuote, type Order, type Quote, type DemandShare, type OrdersReceipt } from "./contracts";
import type { OrdersContext } from "./ports";
import { expectedOrderRevision, orderConflict, orderDenied, ordersOperationFingerprint, OrdersWorkflow } from "./context";
import { assertQuoteAcceptable, assertQuotePricingForReview, payloadForShare, validateQuoteForReview } from "./rules";
import { OrdersProjects } from "./projects";
import { customerQuote } from "./projections";
import { retireQuoteIn, retireShareQuotesIn } from "./quote-retirement";
import { assertQuoteTrunkFormationIn } from "./trunk-formation";
import { validateContractMeasurementTolerances } from "./measurement-tolerances";

export class OrdersQuotes {
  constructor(private readonly workflow: OrdersWorkflow, private readonly projects: OrdersProjects = new OrdersProjects(workflow)) {}
  private async source(context: OrdersContext, inquiryId: string, enterpriseId: string) {
    const original = await this.workflow.get(context, "inquiry", inquiryId);
    if (original.enterpriseId !== enterpriseId || original.state !== "invited") orderConflict("询价不属于本企业或已停止办理");
    const before = await this.workflow.get(context, "share", original.shareId);
    if (before.projectScope) await context.store.orders.lockProject(before.projectScope.projectId);
    await context.store.orders.lockShare(original.shareId);
    const inquiry = await this.workflow.get(context, "inquiry", inquiryId);
    if (inquiry.enterpriseId !== enterpriseId || inquiry.state !== "invited" || inquiry.shareId !== original.shareId || inquiry.demandId !== original.demandId)
      orderConflict("原询价已变化或停止办理");
    const share = await this.workflow.get(context, "share", inquiry.shareId), demand = await this.workflow.get(context, "demand", inquiry.demandId);
    if (share.demandId !== demand.id || share.projectScope?.projectId !== before.projectScope?.projectId
      || share.state !== "open" || ["draft", "accepted", "withdrawn"].includes(demand.state)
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
      const { inquiry, demand, share, projectScope } = await this.source(context, parsed.inquiryId, enterpriseId);
      validateContractMeasurementTolerances(parsed.terms, payloadForShare(demand.payload, share.allocations));
      const useTerms = parsed.terms.containerReturnTerms;
      if (useTerms && (demand.payload.kind !== "transport" || new Set(useTerms.map(term => JSON.stringify([term.reference, term.version]))).size !== useTerms.length))
        orderConflict("原用箱条款只能用于运输报价，约定编号和版本不能重复");
      if (inquiry.customerPartyId !== parsed.customerId || parsed.customerUserId !== demand.requesterUserId) orderConflict("报价客户须沿原询价受理关系，不能更换获益人");
      const customer = await workflow.customerParty(context, enterpriseId, parsed.customerId, demand.requesterUserId, false, true);
      const account = await context.store.directory.account(enterpriseId, parsed.collectionAccountId);
      if (!account || account.tenantId !== context.access.tenantId || account.partyId !== null || account.state !== "verified" || account.accountName !== seller.legalName || account.currency !== "CNY") orderConflict("须使用本签约企业已核实的收款账户");
      const latest = await context.store.orders.latestQuote(inquiry.id), previous = parsed.id ? await workflow.get(context, "quote", parsed.id) : undefined;
      expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous && (previous.enterpriseId !== enterpriseId || previous.inquiryId !== inquiry.id || previous.state !== "draft" || latest?.id !== previous.id || previous.baseQuoteId !== parsed.baseQuoteId)) orderConflict("只能编辑本企业当前草稿，历史报价须新建明确版本");
      if (!previous && (latest ? latest.id !== parsed.baseQuoteId || latest.state === "accepted" : parsed.baseQuoteId !== null)) orderConflict("新报价须引用上一明确版本，不能绕过既有报价或已成交合同");
      // 草稿只替换未发出的修订；客户的正式版本和原优惠保留到新版本发布。
      if (latest && !previous && (latest.state === "draft" || latest.state === "under_review"))
        await retireQuoteIn(workflow, context, latest, "未发布的报价修订已替换");
      const { operationId: _op, expectedRevision: _revision, id: _id, collectionAccountId: _account, ...fields } = parsed;
      const value = QuoteSchema.parse({ ...fields, ...workflow.stamp(context, previous), enterpriseId, demandId: demand.id, shareId: inquiry.shareId,
        ...(demand.addressSnapshots ? { addressSnapshots: demand.addressSnapshots } : {}),
        ...(projectScope ? { projectScope } : {}),
        version: previous?.version ?? (latest?.version ?? 0) + 1, state: "draft", calculation: null, benefitReservation: null, seller,
        customer: QuoteSchema.shape.customer.strip().parse(customer), collectionAccount: account, reviewedBy: null, reviewedAt: null, reviewEvidence: null, releasedAt: null,
        acceptedBy: null, acceptedAt: null, acceptanceEvidence: null });
      await assertQuoteTrunkFormationIn(context, value, workflow.clock());
      await context.store.orders.save({ kind: "quote", value }, parsed.expectedRevision);
      return workflow.result(context, parsed.operationId, "save_quote", enterpriseId, demand.requesterUserId, [{ kind: "quote", value }]);
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = SubmitQuote.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:manage", "submit_quote", `${enterpriseId}:${id}`, parsed, true, async context => {
      await workflow.enterprise(context, enterpriseId, "orders:manage", true, true);
      const original = await workflow.get(context, "quote", id);
      const { demand, share, inquiry } = await this.source(context, original.inquiryId, enterpriseId);
      const previous = await workflow.get(context, "quote", id); expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.inquiryId !== inquiry.id || previous.state !== "draft") orderConflict("只能提交本企业草稿报价");
      assertQuotePricingForReview(previous.lines);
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
      await assertQuoteTrunkFormationIn(context, calculated, workflow.clock());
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
      const original = await workflow.get(context, "quote", id);
      const { demand, share, inquiry } = await this.source(context, original.inquiryId, enterpriseId);
      const previous = await workflow.get(context, "quote", id); expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.inquiryId !== inquiry.id || previous.state !== "under_review"
        || (await context.store.orders.latestQuote(inquiry.id))?.id !== id) orderConflict("只能审核本企业当前待审报价");
      if (parsed.decision === "approve") {
        assertQuotePricingForReview(previous.lines);
        validateQuoteForReview(previous, demand, share, inquiry, workflow.clock());
        await assertQuoteTrunkFormationIn(context, previous, workflow.clock()); await workflow.currentQuoteParties(context, previous);
        if (previous.benefitReservation && Date.parse(previous.benefitReservation.validUntil) <= workflow.clock().getTime()) orderConflict("原报价权益占用已过期");
        const published = await context.store.orders.publishedQuote(inquiry.id);
        if (published) {
          if (published.tenantId !== previous.tenantId || published.inquiryId !== inquiry.id || published.shareId !== share.id
            || published.enterpriseId !== enterpriseId || published.customerId !== previous.customerId
            || published.customerUserId !== previous.customerUserId || published.version >= previous.version)
            orderConflict("原正式报价与本次替代范围不一致");
          await retireQuoteIn(workflow, context, published, parsed.evidence);
        }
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
  /** 仅核原审核命令和不可变收据；unknown不重发，当前读取权不恢复审核写权。 */
  observeReview(principal: CorePrincipal, enterpriseId: string, id: string, raw: unknown) {
    const input = ReviewQuote.parse(raw);
    return this.workflow.execution.run({ principal, permission: "orders:read", purpose: "original_receipt", write: false },
      (store, access) => this.observeReviewIn({ principal, store, access }, enterpriseId, id, input));
  }
  async observeReviewIn(context: OrdersContext, enterpriseId: string, id: string, raw: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: OrdersReceipt }> {
    const input = ReviewQuote.parse(raw), workflow = this.workflow;
    workflow.context(context.principal, context);
    if (context.principal.audience !== "operator" || context.access.supervisionRead || context.access.operationsRead || context.access.globalRead) return orderDenied("原报价办理号仅向当前企业办理人开放");
    await workflow.enterprise(context, enterpriseId, "orders:read");
    const result = await context.store.orders.operation(input.operationId);
    if (result.status === "absent") return { status: "unknown" };
    const fingerprint = ordersOperationFingerprint(context.principal, "orders:review", "review_quote", `${enterpriseId}:${id}`, input);
    if (result.status !== "recorded" || result.receipt.actorId !== context.access.userId || result.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "原报价办理号已用于不同主体、动作或命令");
    const record = result.receipt.records[0];
    if (result.receipt.enterpriseId !== enterpriseId || result.receipt.action !== "review_quote" || result.receipt.records.length !== 1
      || record.kind !== "quote" || record.id !== id || record.revision !== input.expectedRevision + 1
      || record.state !== (input.decision === "approve" ? "approved" : "rejected"))
      throw new MultimodalError("operation_conflict", "原报价审核收据与准确对象结果不符");
    await workflow.assertReceipt(context, result.receipt);
    const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = result.receipt;
    return { status: "recorded", receipt };
  }
  private async inspectAcceptanceProjectIn(context: OrdersContext, quote: Quote, share: DemandShare, order: Order) {
    if (order.kind !== "transport") return undefined;
    const snapshot = await this.projects.scopeIn(context, share);
    if (!snapshot || !quote.projectScope) orderConflict("首次接受运输报价前须明确项目模式、服务范围及本版本报价");
    const project = await context.store.orders.project(snapshot!.projectId);
    if (!project || project.tenantId !== context.access.tenantId || project.requesterUserId !== quote.customerUserId
      || JSON.stringify(snapshot) !== JSON.stringify(quote.projectScope) || order.projectScope && JSON.stringify(order.projectScope) !== JSON.stringify(snapshot))
      orderConflict("报价、受理订单与当前本人项目范围不符");
    return { project: project!, snapshot: snapshot! };
  }
  private async acceptanceSourceIn(context: OrdersContext, id: string, parsed: ReturnType<typeof AcceptQuote.parse>, locked = true) {
    const workflow = this.workflow;
    const original = await workflow.get(context, "quote", id); workflow.customer(context, original.customerUserId);
    if (locked && original.projectScope) await context.store.orders.lockProject(original.projectScope.projectId);
    if (locked) await context.store.orders.lockShare(original.shareId);
    const previous = await workflow.get(context, "quote", id); workflow.customer(context, previous.customerUserId);
    if (previous.shareId !== original.shareId || previous.projectScope?.projectId !== original.projectScope?.projectId)
      orderConflict("报价原需求份额已变化，请重新读取");
    await workflow.customerParty(context, previous.enterpriseId, previous.customerId, context.access.userId, true, true);
    const share = await workflow.get(context, "share", previous.shareId), demand = await workflow.get(context, "demand", previous.demandId);
    expectedOrderRevision(previous, parsed.expectedRevision); expectedOrderRevision(share, parsed.expectedShareRevision);
    assertQuoteAcceptable(previous, share, workflow.clock());
    const inquiry = await workflow.get(context, "inquiry", previous.inquiryId);
    validateQuoteForReview(previous, demand, share, inquiry, workflow.clock());
    await assertQuoteTrunkFormationIn(context, previous, workflow.clock()); await workflow.currentQuoteParties(context, previous);
    const published = await context.store.orders.publishedQuote(inquiry.id);
    if (published?.id !== id || published.revision !== previous.revision || await context.store.orders.acceptedOrder(share.id)) orderConflict("该报价已替代或需求份额已成交");
    const received = await context.store.orders.orderForShare(previous.enterpriseId, share.id);
    if (!received || received.state !== "received" || received.customerId !== previous.customerId || received.customerUserId !== context.access.userId) orderConflict("缺少本客户原受理订单");
    const projectAcceptance = locked ? await this.projects.lockForAcceptanceIn(context, previous, share, received!) : await this.inspectAcceptanceProjectIn(context, previous, share, received!);
    return { previous, share, demand, inquiry, received: received!, projectAcceptance };
  }
  /** 原本人接受的只读准备；共享同一正式报价校验，不取项目/份额写锁或消费优惠。 */
  async prepareAcceptanceIn(context: OrdersContext, id: string, input: unknown) {
    const command = AcceptQuote.parse(input), source = await this.acceptanceSourceIn(context, id, command, false), { previous, share, demand, received, projectAcceptance } = source;
    this.workflow.customer(context, previous.customerUserId);
    return { quote: customerQuote(previous, demand, share), customerUserId: previous.customerUserId,
      orderBasis: { id: received.id, revision: received.revision, state: received.state }, shareBasis: { id: share.id, revision: share.revision },
      demandBasis: { id: demand.id, revision: demand.revision }, projectBasis: projectAcceptance ? { id: projectAcceptance.project.id,
        revision: projectAcceptance.project.revision, mode: projectAcceptance.project.mode, configurationRevision: projectAcceptance.project.configurationRevision } : null,
      sourceHash: requestFingerprint({ quote: previous, share, demand, inquiry: source.inquiry, received, project: projectAcceptance?.project ?? null }) };
  }
  prepareAcceptance(principal: CorePrincipal, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, (store, access) =>
      this.prepareAcceptanceIn(this.workflow.context(principal, { store, access }), id, input));
  }
  observeAcceptance(principal: CorePrincipal, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "original_receipt", write: false }, (store, access) =>
      this.observeAcceptanceIn(this.workflow.context(principal, { store, access }), id, input));
  }
  async observeAcceptanceIn(context: OrdersContext, id: string, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: OrdersReceipt }> {
    const command = AcceptQuote.parse(input), workflow = this.workflow; workflow.require(context, "orders:self");
    const result = await context.store.orders.operation(command.operationId);
    if (result.status === "absent") return { status: "unknown" };
    const fingerprint = ordersOperationFingerprint(context.principal, "orders:self", "accept_quote", id, command);
    if (result.status !== "recorded" || result.receipt.actorId !== context.access.userId || result.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "原报价接受号已用于其他本人、动作或命令");
    const receipt = result.receipt, quoteRef = receipt.records.find(value => value.kind === "quote"), orderRef = receipt.records.find(value => value.kind === "order"),
      shareRef = receipt.records.find(value => value.kind === "share"), demandRef = receipt.records.find(value => value.kind === "demand");
    if (receipt.action !== "accept_quote" || receipt.requesterUserId !== context.access.userId || !receipt.enterpriseId || receipt.records.length !== 4
      || !quoteRef || !orderRef || !shareRef || !demandRef || quoteRef.id !== id || quoteRef.state !== "accepted" || orderRef.state !== "customer_confirmed"
      || shareRef.state !== "accepted" || shareRef.revision !== command.expectedShareRevision + 1)
      throw new MultimodalError("operation_conflict", "原接受收据缺少准确成交、报价、份额或需求引用");
    const quote = await context.store.orders.version("quote", quoteRef.id, quoteRef.revision), order = await context.store.orders.version("order", orderRef.id, orderRef.revision),
      share = await context.store.orders.version("share", shareRef.id, shareRef.revision), demand = await context.store.orders.version("demand", demandRef.id, demandRef.revision);
    if (!quote || !order || !share || !demand || quote.customerUserId !== context.access.userId || order.customerUserId !== context.access.userId
      || demand.requesterUserId !== context.access.userId || quote.enterpriseId !== receipt.enterpriseId || order.enterpriseId !== receipt.enterpriseId
      || quote.state !== "accepted" || order.state !== "customer_confirmed" || share.state !== "accepted" || quote.acceptedBy !== receipt.actorId
      || order.acceptedBy !== receipt.actorId || share.confirmedBy !== receipt.actorId || quote.acceptanceEvidence !== command.evidence || order.acceptanceEvidence !== command.evidence
      || quote.shareId !== share.id || order.shareId !== share.id || quote.demandId !== demand.id || order.demandId !== demand.id || share.demandId !== demand.id
      || share.acceptedQuoteId !== quote.id || share.orderId !== order.id || order.quoteId !== quote.id || order.quoteVersion !== quote.version
      || !order.acceptedQuote || requestFingerprint(order.acceptedQuote) !== requestFingerprint(quote)
      || quote.revision !== command.expectedRevision + (quote.benefitReservation ? 2 : 1) || !quote.acceptedAt || order.acceptedAt !== quote.acceptedAt
      || requestFingerprint(order.benefitReservation) !== requestFingerprint(quote.benefitReservation))
      throw new MultimodalError("operation_conflict", "原成交历史与本次报价、本人、优惠或份额接受不一致");
    if (quote.projectScope && (receipt.projects?.length !== 1 || receipt.projects[0].id !== quote.projectScope.projectId
      || order.projectScope?.projectId !== quote.projectScope.projectId) || !quote.projectScope && receipt.projects?.length)
      throw new MultimodalError("operation_conflict", "原成交缺少相符的项目模式及合同范围引用");
    await workflow.assertReceipt(context, receipt, "orders:self");
    const { actorId: _actor, fingerprint: _fingerprint, ...publicReceipt } = receipt; return { status: "recorded", receipt: publicReceipt };
  }
  accept(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = AcceptQuote.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "accept_quote", id, parsed, true, async context => {
      const { previous, share, demand, received, projectAcceptance } = await this.acceptanceSourceIn(context, id, parsed);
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

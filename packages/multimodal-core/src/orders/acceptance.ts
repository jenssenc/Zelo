/** 当前承运企业只读原受理及成交收据；凭据、准确版本与现时关系均须成立，缺失不能推定未受理。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { expectedOrderRevision, orderDenied, type OrdersWorkflow } from "./context";
import type { OrdersContext, StoredOrdersReceipt } from "./ports";
import { OrderAcceptanceParams, OrderAcceptanceQuery, OrderAcceptanceView } from "./acceptance-contracts";

const conflict = (message: string): never => { throw new MultimodalError("operation_conflict", message); };
export class OrdersAcceptance {
  constructor(private readonly workflow: OrdersWorkflow) {}
  read(principal: CorePrincipal, enterpriseId: string, orderId: string, raw: unknown): Promise<OrderAcceptanceView> {
    const params = OrderAcceptanceParams.parse({ enterpriseId, id: orderId }), query = OrderAcceptanceQuery.parse(raw);
    return this.workflow.execution.run({ principal, permission: "orders:read", purpose: "original_receipt", write: false },
      (store, access) => this.readIn({ principal, store, access }, params.enterpriseId, params.id, query));
  }
  async readIn(context: OrdersContext, enterpriseId: string, orderId: string, raw: unknown): Promise<OrderAcceptanceView> {
    const params = OrderAcceptanceParams.parse({ enterpriseId, id: orderId }), query = OrderAcceptanceQuery.parse(raw), workflow = this.workflow;
    workflow.context(context.principal, context);
    if (context.principal.audience !== "operator" || context.access.supervisionRead || context.access.operationsRead || context.access.globalRead) return orderDenied("原运输受理凭据仅向本合同企业的当前获权成员开放");
    await workflow.enterprise(context, params.enterpriseId, "orders:read");
    const order = await workflow.get(context, "order", params.id);
    if (order.enterpriseId !== params.enterpriseId || order.kind !== "transport") return orderDenied("原受理凭据须属于当前企业的运输合同");
    expectedOrderRevision(order, query.expectedOrderRevision);
    const basis = { enterpriseId: params.enterpriseId, orderId: order.id, orderRevision: order.revision, state: order.state, businessEffect: "none" as const };
    const verifyCurrent = async () => {
      const current = await workflow.get(context, "order", order.id); await workflow.enterprise(context, params.enterpriseId, "orders:read");
      expectedOrderRevision(current, order.revision);
      if (current.enterpriseId !== params.enterpriseId || current.customerId !== order.customerId || current.customerUserId !== order.customerUserId
        || current.demandId !== order.demandId || current.shareId !== order.shareId || current.state !== order.state
        || current.quoteId !== order.quoteId || current.quoteVersion !== order.quoteVersion
        || requestFingerprint(current.acceptedQuote) !== requestFingerprint(order.acceptedQuote))
        return conflict("原合同关系在凭据读取期间已变化");
    };
    const unavailable = async (reason: "source_not_connected" | "receipt_missing" | "history_missing") => {
      await verifyCurrent(); return OrderAcceptanceView.parse({ ...basis, status: "unavailable", reason });
    };
    const lookup = context.store.orders.receiptForRecord;
    if (!lookup) return unavailable("source_not_connected");
    const received = await lookup.call(context.store.orders, params.enterpriseId, "receive_inquiry", { kind: "order", id: order.id, revision: 1 });
    if (!received) return unavailable("receipt_missing");
    const verify = async (receipt: StoredOrdersReceipt, action: "receive_inquiry" | "accept_quote", kinds: readonly string[]) => {
      if (receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== params.enterpriseId || receipt.action !== action
        || receipt.requesterUserId !== order.customerUserId || receipt.records.length !== kinds.length
        || new Set(receipt.records.map(value => value.kind)).size !== kinds.length
        || receipt.records.some(value => !kinds.includes(value.kind)) || receipt.coordinationResponse)
        return conflict("原受理或成交收据包含错误动作、企业或对象范围");
    };
    if (received.projects?.length) return conflict("原企业受理不能借其他项目收据替代");
    await verify(received, "receive_inquiry", ["inquiry", "order"]);
    const original = await context.store.orders.version("order", order.id, 1), inquiryRef = received.records.find(value => value.kind === "inquiry")!,
      orderRef = received.records.find(value => value.kind === "order")!, inquiry = await context.store.orders.version("inquiry", inquiryRef.id, inquiryRef.revision);
    if (!original || !inquiry) return unavailable("history_missing");
    if (orderRef.id !== order.id || orderRef.revision !== 1 || orderRef.state !== "received" || original.state !== "received"
      || original.kind !== order.kind || original.enterpriseId !== params.enterpriseId || original.customerId !== order.customerId
      || original.customerUserId !== order.customerUserId || original.demandId !== order.demandId || original.shareId !== order.shareId
      || original.createdBy !== received.actorId || original.updatedBy !== received.actorId || original.createdAt !== original.updatedAt
      || inquiry.enterpriseId !== params.enterpriseId || inquiry.demandId !== original.demandId || inquiry.shareId !== original.shareId
      || inquiry.customerPartyId !== original.customerId) return conflict("原企业受理收据与创建版本、询价或当前合同关系不符");
    await workflow.assertReceipt(context, received);
    let confirmed: { operationId: string; acceptedAt: string; quoteId: string; quoteRevision: number; quoteVersion: number; orderRevision: number } | null = null;
    if (order.quoteId || order.acceptedQuote) {
      const quote = order.acceptedQuote;
      if (order.state === "received" || !quote || order.quoteId !== quote.id || order.quoteVersion !== quote.version || quote.state !== "accepted" || !quote.releasedAt
        || !quote.reviewedAt || !quote.reviewedBy || !quote.acceptedAt || quote.acceptedBy !== order.customerUserId
        || order.acceptedAt !== quote.acceptedAt || order.acceptedBy !== quote.acceptedBy
        || quote.enterpriseId !== params.enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId
        || quote.shareId !== order.shareId || quote.demandId !== order.demandId || quote.inquiryId !== inquiry.id)
        return conflict("原客户成交缺少已发正式报价及同一合同关系");
      const receipt = await lookup.call(context.store.orders, params.enterpriseId, "accept_quote", { kind: "quote", id: quote.id, revision: quote.revision });
      if (!receipt) return unavailable("receipt_missing");
      if ((receipt.projects?.length ?? 0) > 1) return conflict("原成交不能引用多个无关项目");
      await verify(receipt, "accept_quote", ["order", "quote", "share", "demand"]);
      const ref = receipt.records.find(value => value.kind === "order")!, quoteRef = receipt.records.find(value => value.kind === "quote")!,
        shareRef = receipt.records.find(value => value.kind === "share")!, demandRef = receipt.records.find(value => value.kind === "demand")!;
      const saved = await context.store.orders.version("order", ref.id, ref.revision), savedQuote = await context.store.orders.version("quote", quoteRef.id, quoteRef.revision);
      if (!saved || !savedQuote) return unavailable("history_missing");
      if (ref.id !== order.id || ref.state !== "customer_confirmed" || ref.revision > order.revision || saved.state !== "customer_confirmed"
        || saved.enterpriseId !== params.enterpriseId || saved.customerId !== order.customerId || saved.customerUserId !== order.customerUserId
        || saved.demandId !== order.demandId || saved.shareId !== order.shareId || saved.quoteId !== quote.id || saved.quoteVersion !== quote.version
        || saved.acceptedAt !== quote.acceptedAt || saved.acceptedBy !== quote.acceptedBy || receipt.actorId !== quote.acceptedBy
        || quoteRef.id !== quote.id || quoteRef.revision !== quote.revision || quoteRef.state !== "accepted"
        || shareRef.id !== order.shareId || shareRef.state !== "accepted" || demandRef.id !== order.demandId
        || requestFingerprint(savedQuote) !== requestFingerprint(quote) || requestFingerprint(saved.acceptedQuote) !== requestFingerprint(quote))
        return conflict("原客户成交收据、正式报价和不可变合同版本不符");
      await workflow.assertReceipt(context, receipt);
      confirmed = { operationId: receipt.operationId, acceptedAt: quote.acceptedAt, quoteId: quote.id,
        quoteRevision: quote.revision, quoteVersion: quote.version, orderRevision: ref.revision };
    } else if (order.state === "customer_confirmed") return conflict("客户已接受状态缺少原正式报价与成交依据");
    await verifyCurrent();
    return OrderAcceptanceView.parse({ ...basis, status: "recorded", stage: order.state === "cancelled" ? "cancelled"
      : confirmed ? "already_in_original_flow" : "awaiting_customer", received: { operationId: received.operationId,
        receivedAt: original.createdAt, inquiryId: inquiry.id, inquiryRevision: inquiry.revision, orderRevision: 1 }, confirmed });
  }
}

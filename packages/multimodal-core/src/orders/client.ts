/** 客户贡献的业务适配，消费宿主已绑定的公共HTTP与寿命；只构造本模块登记路径，不接管会话、令牌、缓存或重试。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult, type ClientPageData,
  type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { AcceptQuote, ConfirmServiceDelivery, DemandShareSchema, OrdersReceiptLookup, OrdersReceiptSchema, RegisterSignature, SaveDemand, SubmitDemand, WithdrawDemand } from "./contracts";
import { CustomerOrderDocument, CustomerOrdersPage } from "./projections";
import { createOrdersProjectClient, PROJECT_CLIENT_ROUTES, type OrdersClientBuild } from "./project-client";
import { ADDRESS_CLIENT_ROUTES, addressSnapshotItems, createOrdersAddressClient, draftAddressInput } from "./address-client";
export interface OrdersClientRequest {
  request(path: string, input: { method: "get" | "post"; query?: Record<string, unknown>; body?: unknown; retryAuthentication?: false }, lifetime: ClientLifetime): Promise<unknown>;
}
const routes = { demands: "transport-demands", demand: "transport-demand", transportDraft: "transport-draft", serviceDraft: "service-draft", quotes: "transport-quotes",
  quote: "transport-quote", orders: "transport-orders", order: "transport-order", delivery: "service-delivery", recurring: "transport-recurring", ...PROJECT_CLIENT_ROUTES, ...ADDRESS_CLIENT_ROUTES } as const;
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().min(1), shareRevision: z.number().int().min(1).optional() }).strict();
const visibleState: Record<string, string> = { draft: "草稿", submitted: "待受理", assigned: "已分派询价", partially_accepted: "部分成交", accepted: "已确认", approved: "待您确认", superseded: "已替代",
  expired: "已过期", received: "受理中", customer_confirmed: "客户已接受", withdrawn: "已撤回", disputed: "存在争议", cancelled: "已取消", active: "已启用", paused: "已暂停", ended: "已结束" };
function current(scope: ClientScope, lifetime: ClientLifetime) { lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); }
function referenceTarget(request: ClientPageRequest) { return request.params.id ? z.string().uuid().parse(request.params.id) : "new-demand"; }
function observedBasis(request: ClientPageRequest) {
  if (!request.actionBasis) throw new ClientError("unavailable");
  const basis = Basis.parse(JSON.parse(request.actionBasis)); if (basis.id !== request.params.id) throw new ClientError("unavailable"); return basis;
}
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
const timestamp = (value: string) => {
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("请填写含时区的真实日期时间"); return new Date(value).toISOString();
};
const yesNo = (value: string) => ({ 是: "yes", 否: "no", 待核: "unknown" } as Record<string, string>)[value] ?? value;
export function createOrdersClientPort(http: OrdersClientRequest) {
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) => {
    current(scope, lifetime); const result = await http.request(path, { method: "get", query }, lifetime); current(scope, lifetime); return result;
  };
  const document = async (kind: string, request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const id = z.string().uuid().parse(request.params.id), result = CustomerOrderDocument.parse(await read(`/my/transport/records/${kind}/${id}`, scope, lifetime));
    if (result.kind !== kind || result.value.id !== id || result.value.tenantId !== scope.principal.tenantId) throw new ClientError("unavailable"); return result;
  };
  const receiptResult = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const receipt = OrdersReceiptSchema.parse(input);
    if (receipt.operationId !== reference.operationKey || receipt.tenantId !== scope.principal.tenantId || receipt.requesterUserId !== scope.principal.subjectId
      || reference.targetId !== "new-demand" && !receipt.records.some(value => value.id === reference.targetId)) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "原办理结果已记录；请重新读取需求或合同查看当前状态。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime); if (reference.coreId !== "multimodal" || !Object.values(routes).includes(reference.routeId as typeof routes[keyof typeof routes])) throw new ClientError("denied");
    const operationId = z.string().uuid().parse(reference.operationKey), lookup = OrdersReceiptLookup.parse(await read(`/my/transport/operations/${operationId}`, scope, lifetime));
    return lookup.status === "recorded" ? receiptResult(lookup.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare = (routeId: string, actionId: string, build: OrdersClientBuild): ClientAction["prepare"] =>
    async (request, values, scope, lifetime) => {
      current(scope, lifetime); const operationId = crypto.randomUUID(), command = await build(request, values, operationId, scope, lifetime); current(scope, lifetime);
      const reference: ClientOperationReference = Object.freeze({ coreId: "multimodal", routeId, actionId, operationKey: operationId, targetId: referenceTarget(request) });
      const body = JSON.parse(JSON.stringify(command.body));
      return { reference, execute: async currentLifetime => {
        current(scope, currentLifetime);
        try { const result = await http.request(command.path, { method: "post", body, retryAuthentication: false }, currentLifetime); current(scope, currentLifetime); return receiptResult(result, reference, scope); }
        catch (error) { current(scope, currentLifetime); return rejected(error) ? { status: "rejected", reference, message: "原服务拒绝本次办理，请重新读取当前版本、权限与业务条件。" } : { status: "unknown", reference }; }
      } };
    };
  const list = (kind: "demand" | "quote" | "order" | "template", title: string, routeId: string): ClientRoute["load"] => async (request, scope, lifetime) => {
    const offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0));
    const page = CustomerOrdersPage.parse(await read("/my/transport/records", scope, lifetime, { kind, offset, limit: 20 }));
    const items: ClientItem[] = page.rows.map(record => ({ id: record.value.id, title: record.kind === "quote" ? record.value.seller.legalName : record.kind === "order" ? record.value.internalNumber
      : record.kind === "template" ? record.value.title : record.kind === "demand" ? record.value.payload.kind === "transport" ? "运输需求" : "独立服务需求" : "需求资料",
      detail: record.kind === "quote" ? `含税销售报价 ${record.value.totals.gross} 元；有效至 ${record.value.validUntil}` : `原修订 ${record.value.revision}`,
      status: visibleState[record.value.state] ?? record.value.state, ...(kind === "template" ? {} : { destination: { routeId: kind === "demand" ? routes.demand : kind === "quote" ? routes.quote : routes.order, params: { id: record.value.id } } }) }));
    if (kind === "demand") items.unshift({ id: "new-transport", title: "提出运输需求", destination: { routeId: routes.transportDraft, params: {} } }, { id: "new-service", title: "提出独立服务需求", destination: { routeId: routes.serviceDraft, params: {} } });
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId, params: { offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId, params: { offset: String(offset + 20) } } });
    return { title, items, emptyText: "当前范围尚无记录。" };
  };
  const details = (kind: "demand" | "quote" | "order" | "delivery", title: string): ClientRoute["load"] => async (request, scope, lifetime) => {
    const record = await document(kind, request, scope, lifetime), items: ClientItem[] = [{ id: "state", title: "当前状态", detail: visibleState[record.value.state] ?? record.value.state }];
    const payload = "payload" in record.value ? record.value.payload : null;
    if ("addressSnapshots" in record.value) items.push(...addressSnapshotItems(record.value.addressSnapshots));
    if (record.kind === "demand" && record.value.state === "draft") items.push({ id: "edit-addresses", title: "修改草稿地址", destination: {
      routeId: routes.demandAddresses, params: { id: record.value.id, draftKind: record.value.payload.kind }
    } });
    if (payload) {
      if (payload.kind === "transport") items.push({ id: "route", title: "运输范围", detail: `${payload.origin.region} ${payload.origin.address} → ${payload.destination.region} ${payload.destination.address}` });
      for (const line of payload.kind === "transport" ? payload.cargo : payload.services) items.push({ id: line.lineId, title: line.title, detail: `${line.quantity} ${line.unit}` });
    }
    const quote = record.kind === "quote" ? record.value : record.kind === "order" ? record.value.acceptedQuote : null;
    if (record.kind === "demand" && record.value.payload.kind === "transport" && record.value.state !== "draft") {
      const shares = z.array(DemandShareSchema).parse(await read(`/my/transport/demands/${record.value.id}/shares`, scope, lifetime));
      for (const share of shares.filter(value => !value.projectScope && value.state !== "withdrawn")) items.push({ id: `project-${share.id}`, title: "查看项目并确认交易模式",
        detail: share.allocations.map(line => `${line.quantity} ${line.unit}`).join("；"), destination: { routeId: routes.project, params: { id: share.id } } });
    }
    if ((record.kind === "quote" || record.kind === "order") && record.value.projectScope) {
      const project = record.value.projectScope;
      items.push({ id: "project-mode", title: project.mode === "SINGLE_LEAD" ? "单主承运合同" : "多直接合同中的本段合同", detail: project.service.title },
        { id: "contract-scope", title: "本合同结构化服务范围", detail: `${project.service.fromAt} 至 ${project.service.untilAt}；${project.service.boundaryEvidence}` },
        { id: "project", title: "项目与其他合同", destination: { routeId: routes.project, params: { id: project.sourceShareId } } });
    }
    if (quote) {
      items.push({ id: "seller", title: "签约企业", detail: quote.seller.legalName }, { id: "buyer", title: "合同客户", detail: quote.customer.legalName },
        { id: "plan", title: "销售方案", detail: quote.planSummary }, { id: "total", title: "含税服务收费", detail: `${quote.totals.gross} 元（未税 ${quote.totals.net}，税额 ${quote.totals.tax}）` },
        { id: "validity", title: "报价有效期", detail: quote.validUntil }, { id: "invoice", title: "开票约定", detail: quote.terms.invoiceAgreement },
        { id: "compensation", title: "损耗与赔偿", detail: quote.terms.lossAndCompensation }, { id: "insurance", title: "保险安排", detail: quote.terms.insuranceArrangement },
        { id: "account", title: "合同收款账户", detail: `${quote.collectionAccount.accountName} · ${quote.collectionAccount.bankName} · ${quote.collectionAccount.accountNumber}` });
      for (const line of quote.lines) {
        const price = line.basis.pricing.kind === "fixed" ? `固定 ${line.basis.pricing.amount} 元` : line.basis.pricing.kind === "unit" ? `单价 ${line.basis.pricing.unitPrice} 元`
          : `${line.basis.pricing.mode === "graduated" ? "累进分段" : "整量阶梯"}：${line.basis.pricing.tiers.map(value => `至${value.upTo ?? "以上"}，单价${value.unitPrice}`).join("；")}`;
        items.push({ id: `fee-${line.lineId}`, title: line.title, detail: `${line.basis.priceBasis === "inclusive" ? "含税口径" : "未税口径"}；${price}；计费量 ${line.quantity} ${line.unit}；原含税 ${line.original.gross}，优惠 ${line.discount}，应付 ${line.payable.gross} 元` });
      }
      for (const milestone of quote.terms.paymentMilestones) items.push({ id: `payment-${milestone.code}`, title: milestone.title, detail: `${milestone.amount} 元；${milestone.terms}` });
    }
    if (record.kind === "order") {
      items.push({ id: "contract", title: "合同及付款条件", detail: record.value.gateProjection?.reasons.join("；") || "请按合同办理签署及履行；付款不代表已发运。" });
      if (record.value.kind === "service") {
        const deliveries = CustomerOrdersPage.parse(await read("/my/transport/records", scope, lifetime, { kind: "delivery", orderId: record.value.id, offset: 0, limit: 100 }));
        for (const delivery of deliveries.rows) items.push({ id: `service-${delivery.value.id}`, title: "服务完成回执", status: visibleState[delivery.value.state], destination: { routeId: routes.delivery, params: { id: delivery.value.id } } });
        if (deliveries.total > 100) items.push({ id: "more-services", title: "仍有更多服务回执", detail: "请联系原服务人员按合同核对完整记录。" });
      }
    }
    if (record.kind === "delivery") items.push({ id: "performed", title: "服务完成事实", detail: `${record.value.performedAt}，${record.value.providedBy}；${record.value.evidence}` },
      { id: "confirmed", title: "客户确认或争议", detail: record.value.customerEvidence ?? "待您核对本次服务完成量" },
      ...record.value.lines.map(line => ({ id: line.lineId, title: "本次服务完成量", detail: `${line.quantity} ${line.unit}` })));
    return { title, items, emptyText: "尚无可见资料。", description: kind === "demand" ? request.params.targetEnterpriseId ? "本次提交将询价已选择的企业。" : "本次提交将进入待受理池，由获权人员联系候选企业。" : undefined,
      actionBasis: JSON.stringify({ id: record.value.id, revision: record.value.revision, ...(record.kind === "quote" ? { shareRevision: record.value.shareRevision } : {}) }) };
  };
  return {
    ...createOrdersProjectClient({ read, prepare }),
    ...createOrdersAddressClient({ read, prepare }),
    demands: list("demand", "我的需求", routes.demands), quotes: list("quote", "我的报价", routes.quotes), orders: list("order", "我的合同订单", routes.orders), recurring: list("template", "我的周期需求模板", routes.recurring),
    demand: details("demand", "需求与询价"), quote: details("quote", "核对报价与合同"), order: details("order", "合同与履行"), delivery: details("delivery", "独立服务回执"), readReceipt,
    prepareTransportDraft: prepare(routes.transportDraft, "save-transport-draft", (request, values, operationId) => { const addresses = draftAddressInput(request, values, "transport"); return { path: "/my/transport/demands", body: SaveDemand.parse({ operationId, expectedRevision: 0, evidence: values.evidence,
      addressSelections: addresses.selections,
      payload: { kind: "transport", cargo: [{ lineId: crypto.randomUUID(), title: values.cargoTitle, category: values.cargoCategory, quantity: values.quantity,
        unit: ({ 吨: "tonne", 千克: "kg", 立方米: "m3", 件: "piece", 箱: "container", 车: "vehicle" } as Record<string, string>)[values.unit] ?? values.unit,
        weightTonnes: null, volumeM3: null, declaredValue: values.declaredValue || null, cargoSaleValue: values.cargoSaleValue || null, dangerousGoods: yesNo(values.dangerousGoods),
        coldChain: yesNo(values.coldChain), oversize: yesNo(values.oversize), specialRequirements: values.specialRequirements ?? "", evidence: values.evidence }],
        ...addresses.payload, readyFrom: timestamp(values.readyFrom), readyUntil: timestamp(values.readyUntil), requestedArrivalAt: timestamp(values.requestedArrivalAt),
        serviceRoute: null, preferredModes: [], servicePreferences: [] } }) }; }),
    prepareServiceDraft: prepare(routes.serviceDraft, "save-service-draft", (request, values, operationId) => { const addresses = draftAddressInput(request, values, "service"); return { path: "/my/transport/demands", body: SaveDemand.parse({ operationId, expectedRevision: 0, evidence: values.evidence,
      addressSelections: addresses.selections,
      payload: { kind: "service", services: [{ lineId: crypto.randomUUID(), title: values.serviceTitle, category: ({ 保险服务: "insurance_service", 报关: "customs", 仓储: "storage", 装卸: "handling", 其他: "other" } as Record<string, string>)[values.serviceCategory] ?? values.serviceCategory,
        quantity: values.quantity, unit: values.unit, description: values.description, completionCondition: values.completionCondition }], ...addresses.payload, serviceFrom: timestamp(values.serviceFrom), serviceUntil: timestamp(values.serviceUntil), documents: [] } }) }; }),
    prepareSubmitDemand: prepare(routes.demand, "submit-demand", (request, values, operationId) => ({ path: `/my/transport/demands/${observedBasis(request).id}/submit`, body: SubmitDemand.parse({ operationId, expectedRevision: observedBasis(request).revision,
      targetEnterpriseId: request.params.targetEnterpriseId ?? null, evidence: values.evidence }) })),
    prepareWithdrawDemand: prepare(routes.demand, "withdraw-demand", (request, values, operationId) => ({ path: `/my/transport/demands/${observedBasis(request).id}/withdraw`, body: WithdrawDemand.parse({ operationId, expectedRevision: observedBasis(request).revision, evidence: values.evidence }) })),
    prepareAcceptQuote: prepare(routes.quote, "accept-quote", (request, values, operationId) => ({ path: `/my/transport/quotes/${observedBasis(request).id}/accept`, body: AcceptQuote.parse({ operationId, expectedRevision: observedBasis(request).revision,
      expectedShareRevision: observedBasis(request).shareRevision, evidence: values.evidence }) })),
    prepareCustomerSignature: prepare(routes.order, "register-customer-signature", (request, values, operationId) => ({ path: `/my/transport/orders/${observedBasis(request).id}/signatures`, body: RegisterSignature.parse({ operationId, expectedRevision: observedBasis(request).revision,
      party: "customer", signedBy: values.signedBy, signedAt: timestamp(values.signedAt), method: ({ 纸签: "paper", 外部电子签: "external_electronic" } as Record<string, string>)[values.method] ?? values.method, evidence: values.evidence }) })),
    prepareConfirmService: prepare(routes.delivery, "confirm-service", (request, values, operationId) => ({ path: `/my/transport/deliveries/${observedBasis(request).id}/confirm`, body: ConfirmServiceDelivery.parse({ operationId, expectedRevision: observedBasis(request).revision, decision: "accept", evidence: values.evidence }) })),
    prepareDisputeService: prepare(routes.delivery, "dispute-service", (request, values, operationId) => ({ path: `/my/transport/deliveries/${observedBasis(request).id}/confirm`, body: ConfirmServiceDelivery.parse({ operationId, expectedRevision: observedBasis(request).revision, decision: "dispute", evidence: values.evidence }) }))
  };
}

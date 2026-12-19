/** 客户贡献的业务适配，消费宿主已绑定的公共HTTP与寿命；只构造本模块登记路径，不接管会话、令牌、缓存或重试。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult, type ClientPageData,
  type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { AcceptQuote, ConfirmServiceDelivery, CONTRACT_DELIVERY_LABELS, DemandCargo, DemandShareSchema, OrdersReceiptLookup, OrdersReceiptSchema, RegisterSignature, RequestedService, SaveDemand, SubmitDemand, WithdrawDemand } from "./contracts";
import { CustomerOrderDocument, CustomerOrdersPage } from "./projections";
import { effectiveOrderAllocations } from "./contract-obligations";
import { customerBenefitReturnDestination } from "../benefits/customer-returns/client";
import { createOrdersProjectClient, projectCargoUnit, PROJECT_CLIENT_ROUTES, type OrdersClientBuild } from "./project-client";
import { ADDRESS_CLIENT_ROUTES, addressSnapshotItems, createOrdersAddressClient, draftAddressInput } from "./address-client";
export interface OrdersClientRequest {
  request(path: string, input: { method: "get" | "post"; query?: Record<string, unknown>; body?: unknown; retryAuthentication?: false }, lifetime: ClientLifetime): Promise<unknown>;
}
export const DEMAND_DRAFT_LINES = { route: "transport-demand-lines", action: "save-demand-lines", field: "draftLines", maxRows: 100, maxLength: 600000 } as const;
const routes = { demands: "transport-demands", demand: "transport-demand", transportDraft: "transport-draft", serviceDraft: "service-draft", demandLines: DEMAND_DRAFT_LINES.route, quotes: "transport-quotes",
  quote: "transport-quote", orders: "transport-orders", order: "transport-order", delivery: "service-delivery", recurring: "transport-recurring", ...PROJECT_CLIENT_ROUTES, ...ADDRESS_CLIENT_ROUTES } as const;
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().min(1), shareRevision: z.number().int().min(1).optional() }).strict();
const DraftLineSource = Basis.omit({ shareRevision: true });
const DraftCargoLine = DemandCargo.omit({ evidence: true }).partial({ lineId: true });
const DraftServiceLine = RequestedService.partial({ lineId: true });
const lineList = <T extends z.ZodTypeAny>(item: T) => z.array(item).min(1).max(DEMAND_DRAFT_LINES.maxRows);
export const DemandDraftLinesBasis = z.discriminatedUnion("kind", [
  DraftLineSource.extend({ kind: z.literal("transport"), rows: lineList(DraftCargoLine.required({ lineId: true })) }),
  DraftLineSource.extend({ kind: z.literal("service"), rows: lineList(DraftServiceLine.required({ lineId: true })) })
]);
const DraftLineValue = z.object({ source: DraftLineSource.nullable(), rows: lineList(z.unknown()) }).strict();
function draftRows(value: string, source: z.infer<typeof DraftLineSource> | null) {
  if (value.length > DEMAND_DRAFT_LINES.maxLength) throw new ClientError("unavailable");
  const result = DraftLineValue.parse(JSON.parse(value));
  if (result.source?.id !== source?.id || result.source?.revision !== source?.revision) throw new ClientError("stale");
  return result.rows;
}
function draftLineIds<T extends { lineId?: string }>(rows: readonly T[], previous: readonly { lineId: string }[]) {
  const currentIds = new Set(previous.map(value => value.lineId)), seen = new Set<string>();
  return rows.map(row => {
    if (row.lineId && (!currentIds.has(row.lineId) || seen.has(row.lineId))) throw new ClientError("unavailable");
    const lineId = row.lineId ?? crypto.randomUUID(); seen.add(lineId);
    return { ...row, lineId };
  });
}
function editableDraftRows(payload: Extract<z.infer<typeof CustomerOrderDocument>, { kind: "demand" }>["value"]["payload"]) {
  return payload.kind === "transport" ? payload.cargo.map(({ evidence: _evidence, ...line }) => line) : payload.services;
}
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
export interface OrdersClientOptions {
  orderItems?(order: Extract<z.infer<typeof CustomerOrderDocument>, { kind: "order" }>["value"], scope: ClientScope): readonly ClientItem[];
}
export function createOrdersClientPort(http: OrdersClientRequest, options: OrdersClientOptions = {}) {
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) => {
    current(scope, lifetime); const result = await http.request(path, { method: "get", query }, lifetime); current(scope, lifetime); return result;
  };
  const document = async (kind: string, request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const id = z.string().uuid().parse(request.params.id), result = CustomerOrderDocument.parse(await read(`/my/transport/records/${kind}/${id}`, scope, lifetime));
    if (result.kind !== kind || result.value.id !== id || result.value.tenantId !== scope.principal.tenantId) throw new ClientError("unavailable"); return result;
  };
  const receiptResult = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const receipt = OrdersReceiptSchema.parse(input);
    if (receipt.operationId !== reference.operationKey || receipt.tenantId !== scope.principal.tenantId || receipt.requesterUserId !== scope.principal.subjectId)
      throw new ClientError("unavailable");
    if (reference.routeId === routes.demandLines) {
      const saved = receipt.records[0];
      if (reference.actionId !== DEMAND_DRAFT_LINES.action || receipt.action !== "save_demand" || receipt.enterpriseId !== null || receipt.records.length !== 1
        || saved.kind !== "demand" || saved.id !== reference.targetId || saved.state !== "draft") throw new ClientError("unavailable");
      return { status: "recorded", reference, message: "明细已保存。请返回需求核对后提交询价。" };
    }
    if (reference.targetId !== "new-demand" && !receipt.records.some(value => value.id === reference.targetId)) throw new ClientError("unavailable");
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
      let dispatched = false;
      return { reference, execute: async currentLifetime => {
        current(scope, currentLifetime);
        // 原准备只允许一次派发；后续调用只读同号结果。
        if (dispatched) return readReceipt(reference, scope, currentLifetime);
        dispatched = true;
        try { const result = await http.request(command.path, { method: "post", body, retryAuthentication: false }, currentLifetime); current(scope, currentLifetime); return receiptResult(result, reference, scope); }
        catch (error) { current(scope, currentLifetime); return rejected(error) ? { status: "rejected", reference, message: "原服务拒绝本次办理，请重新读取当前版本、权限与业务条件。" } : { status: "unknown", reference }; }
      } };
    };
  const demandLinesSource = async (request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const result = await document("demand", request, scope, lifetime);
    if (result.kind !== "demand" || result.value.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
    return result.value;
  };
  const demandDestination = (request: ClientPageRequest, id: string) => ({ routeId: routes.demand,
    params: { id, ...(request.params.targetEnterpriseId ? { targetEnterpriseId: z.string().uuid().parse(request.params.targetEnterpriseId) } : {}) } });
  const demandLines: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await demandLinesSource(request, scope, lifetime), payload = value.payload, draft = value.state === "draft";
    const back = { id: "original-demand", title: "返回原需求", destination: demandDestination(request, value.id) };
    return { title: payload.kind === "transport" ? "编辑货物明细" : "编辑服务明细", items: [back], emptyText: "原需求不可用。",
      description: draft ? "在提交询价前修改本草稿的明细。保存后仍可继续核对地址和时间。" : "该需求已离开草稿状态。请返回原需求办理。",
      availableActionIds: draft ? [DEMAND_DRAFT_LINES.action] : [],
      ...(draft ? { actionBasis: JSON.stringify(DemandDraftLinesBasis.parse({ id: value.id, revision: value.revision, kind: payload.kind, rows: editableDraftRows(payload) })) } : {}) };
  };
  const prepareDemandLines = prepare(routes.demandLines, DEMAND_DRAFT_LINES.action, async (request, values, operationId, scope, lifetime) => {
    const basis = DemandDraftLinesBasis.parse(JSON.parse(request.actionBasis ?? "null")), value = await demandLinesSource(request, scope, lifetime);
    if (value.id !== basis.id || value.revision !== basis.revision || value.state !== "draft" || value.payload.kind !== basis.kind) throw new ClientError("stale");
    const payload = value.payload, rows = values[DEMAND_DRAFT_LINES.field] === undefined ? editableDraftRows(payload)
      : draftRows(values[DEMAND_DRAFT_LINES.field], { id: basis.id, revision: basis.revision });
    const update = payload.kind === "transport" ? { ...payload, cargo: draftLineIds(lineList(DraftCargoLine).parse(rows), payload.cargo)
      .map(line => ({ ...line, evidence: payload.cargo.find(previous => previous.lineId === line.lineId)?.evidence ?? values.evidence })) }
      : { ...payload, services: draftLineIds(lineList(DraftServiceLine).parse(rows), payload.services) };
    return { path: "/my/transport/demands", body: SaveDemand.parse({ operationId, id: value.id, expectedRevision: value.revision, evidence: values.evidence, payload: update }) };
  });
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
    if (record.kind === "demand" && record.value.state === "draft") {
      const params = demandDestination(request, record.value.id).params;
      items.push({ id: "edit-demand-lines", title: record.value.payload.kind === "transport" ? "编辑货物明细" : "编辑服务明细", destination: { routeId: routes.demandLines, params } },
        { id: "edit-addresses", title: "修改草稿地址", destination: { routeId: routes.demandAddresses, params: { id: record.value.id, draftKind: record.value.payload.kind } } });
    }
    if (payload) {
      if (payload.kind === "transport") items.push({ id: "route", title: "运输范围", detail: `${payload.origin.region} ${payload.origin.address} → ${payload.destination.region} ${payload.destination.address}` });
      for (const line of payload.kind === "transport" ? payload.cargo : payload.services) items.push({ id: line.lineId, title: line.title, detail: `${line.quantity} ${projectCargoUnit(line.unit)}` });
    }
    const quote = record.kind === "quote" ? record.value : record.kind === "order" ? record.value.acceptedQuote : null;
    const hasEstimate = quote?.lines.some(line => line.contractPricing?.kind === "reference_estimate") ?? false;
    const provisionalPrice = hasEstimate || quote?.lines.some(line => line.contractPricing?.kind === "measured");
    const mayAcceptQuote = record.kind === "quote" && record.value.state === "approved" && !hasEstimate;
    if (record.kind === "demand" && record.value.payload.kind === "transport" && record.value.state !== "draft") {
      const shares = z.array(DemandShareSchema).parse(await read(`/my/transport/demands/${record.value.id}/shares`, scope, lifetime));
      for (const share of shares.filter(value => !value.projectScope && value.state !== "withdrawn")) items.push({ id: `project-${share.id}`, title: "查看项目并确认交易模式",
        detail: share.allocations.map(line => `${line.quantity} ${projectCargoUnit(line.unit)}`).join("；"), destination: { routeId: routes.project, params: { id: share.id } } });
    }
    if ((record.kind === "quote" || record.kind === "order") && record.value.projectScope) {
      const project = record.value.projectScope;
      items.push({ id: "project-mode", title: project.mode === "SINGLE_LEAD" ? "单主承运合同" : "多直接合同中的本段合同", detail: project.service.title },
        { id: "contract-scope", title: "本合同结构化服务范围", detail: `${project.service.fromAt} 至 ${project.service.untilAt}；${project.service.boundaryEvidence}` },
        { id: "project", title: "项目与其他合同", destination: { routeId: routes.project, params: { id: project.sourceShareId } } });
    }
    if (record.kind === "quote" && record.value.previousPublished) {
      const current = record.value, previous = record.value.previousPublished;
      items.push({ id: "previous-published-quote", title: "查看上一正式报价", detail: `版本 ${previous.version} → 版本 ${current.version}`,
        destination: { routeId: routes.quote, params: { id: previous.id } } });
      const change = (key: string, title: string, before: string, after: string) => {
        if (before !== after) items.push({ id: `quote-change-${key}`, title, detail: `${before} → ${after}` });
      };
      const amounts = (value: typeof previous.totals) => `${value.gross} 元（未税 ${value.net}，税额 ${value.tax}）`;
      change("total", "含税报价变化", amounts(previous.totals), amounts(current.totals));
      change("plan", "销售方案变化", previous.planSummary, current.planSummary);
      change("arrival", "约定到达时间变化", previous.promisedArrivalAt ?? "未约定", current.promisedArrivalAt ?? "未约定");
      change("validity", "有效截止变化", previous.validUntil, current.validUntil);
      const paymentNames = { prepaid: "先款后运", deposit_balance: "预付加尾款", monthly: "月结" } as const;
      const gateNames = { contract: "合同生效前", dispatch: "发运前", due: "约定付款" } as const;
      const payment = (mode: typeof previous.paymentMode, milestones: typeof previous.paymentMilestones) =>
        `${paymentNames[mode]}：${milestones.map(value => `${value.title} ${value.amount} 元（${value.preDeliveryRequired ? "交付前须核到账" : gateNames[value.gate]}${value.dueAt ? `，${value.dueAt}` : ""}）：${value.terms}`).join("；")}`;
      change("payment", "付款条件变化", payment(previous.paymentMode, previous.paymentMilestones), payment(current.terms.paymentMode, current.terms.paymentMilestones));
      const prices = { fixed_total: "固定包干", measured: "按实计量", reference_estimate: "参考估价" } as const;
      const fee = (line: typeof previous.lines[number]) => `${line.title} · 原含税 ${line.original.gross} 元，优惠 ${line.discount} 元，报价 ${amounts(line.payable)} · ${line.quantity} ${line.unit} · ${line.pricingKind ? prices[line.pricingKind] : "当时未记录价型"}${line.dueAt ? ` · ${line.pricingKind === "reference_estimate" ? "正式报价期限" : "结算期限"} ${line.dueAt}` : ""}`;
      const currentFee = (line: typeof current.lines[number]) => {
        const terms = line.contractPricing;
        return fee({ ...line, pricingKind: terms?.kind ?? null, dueAt: terms?.kind === "reference_estimate" ? terms.formalQuoteDueAt : terms?.dueAt ?? null });
      };
      for (const before of previous.lines) {
        const after = current.lines.find(line => line.lineId === before.lineId);
        change(`fee-${before.lineId}`, after ? "费用行变化" : "取消费用行", fee(before), after ? currentFee(after) : "本版未列");
      }
      for (const after of current.lines) if (!previous.lines.some(line => line.lineId === after.lineId))
        change(`fee-${after.lineId}`, "新增费用行", "上版未列", currentFee(after));
    }
    if (quote) {
      items.push({ id: "seller", title: "签约企业", detail: quote.seller.legalName }, { id: "buyer", title: "合同客户", detail: quote.customer.legalName },
        { id: "plan", title: "销售方案", detail: quote.planSummary }, { id: "total", title: provisionalPrice ? "本版本含税测算" : "含税服务收费", detail: `${quote.totals.gross} 元（未税 ${quote.totals.net}，税额 ${quote.totals.tax}）` },
        { id: "validity", title: "报价有效期", detail: quote.validUntil }, { id: "invoice", title: "开票约定", detail: quote.terms.invoiceAgreement },
        { id: "compensation", title: "损耗与赔偿", detail: quote.terms.lossAndCompensation }, { id: "insurance", title: "保险安排", detail: quote.terms.insuranceArrangement },
        { id: "account", title: "合同收款账户", detail: `${quote.collectionAccount.accountName} · ${quote.collectionAccount.bankName} · ${quote.collectionAccount.accountNumber}` });
      if (quote.terms.deliveryMethod) items.push({ id: "delivery-method", title: "约定交付方式", detail: CONTRACT_DELIVERY_LABELS[quote.terms.deliveryMethod] });
      for (const line of quote.lines) {
        const price = line.basis.pricing.kind === "fixed" ? `固定 ${line.basis.pricing.amount} 元` : line.basis.pricing.kind === "unit" ? `单价 ${line.basis.pricing.unitPrice} 元`
          : `${line.basis.pricing.mode === "graduated" ? "累进分段" : "整量阶梯"}：${line.basis.pricing.tiers.map(value => `至${value.upTo ?? "以上"}，单价${value.unitPrice}`).join("；")}`;
        const terms = line.contractPricing;
        const provisional = terms?.kind === "measured" || terms?.kind === "reference_estimate";
        const agreement = !terms ? "" : terms.kind === "reference_estimate"
          ? `；参考估价：${terms.unresolved}，由${terms.responsibleParty}在 ${terms.formalQuoteDueAt} 前提供正式报价；${terms.evidence}`
          : `；${terms.kind === "measured" ? "按首接实测净重结算" : terms.quantityReduction === "review_price" ? "固定包干，减量另议总价" : "固定包干，按约定保留原总价"}，到期 ${terms.dueAt}；${terms.evidence}`;
        items.push({ id: `fee-${line.lineId}`, title: line.title, detail: `${line.basis.priceBasis === "inclusive" ? "含税口径" : "未税口径"}；${price}；${provisional ? "本次测算量" : "计费量"} ${line.quantity} ${line.unit}；原含税 ${line.original.gross}，优惠 ${line.discount}，${provisional ? "测算金额" : "应付"} ${line.payable.gross} 元${agreement}` });
      }
      for (const milestone of quote.terms.paymentMilestones) items.push({ id: `payment-${milestone.code}`, title: milestone.title,
        detail: `${milestone.amount} 元；${milestone.preDeliveryRequired ? "本项须在交付前核到账；" : ""}${milestone.terms}` });
      if (quote.terms.measurementTolerances?.length) for (const tolerance of quote.terms.measurementTolerances) items.push({ id: `measurement-tolerance-${tolerance.lineId}`,
        title: `${tolerance.cargoTitle}的复磅约定`, detail: `净重差容差 ${tolerance.maximumDifference}‰，以原发货物净重为基数；${tolerance.evidence}` });
      else if (record.kind === "order" && record.value.kind === "transport") items.push({ id: "measurement-tolerance-unavailable", title: "复磅容差", detail: "原报价未约定结构化容差，需按原合同另行核对。" });
      if (quote.terms.trunkFormation) items.push({ id: "trunk-formation", title: "待干线成团生效", detail: `成团截止 ${quote.terms.trunkFormation.deadline}；${quote.terms.trunkFormation.evidence}。未发运范围按原条件无责解除，预付款须另核原路退款结果。` });
    }
    if (record.kind === "order") {
      if (record.value.benefitReservationId) items.push({ id: "benefit-returns", title: "原优惠与取消返还",
        destination: customerBenefitReturnDestination({ enterpriseId: record.value.enterpriseId, customerId: record.value.customerId, reservationId: record.value.benefitReservationId }) });
      items.push({ id: "contract", title: "合同及付款条件", detail: record.value.gateProjection?.reasons.join("；") || "请按合同办理签署及履行；付款不代表已发运。" });
      if (record.value.conditionalRelease) {
        const release = record.value.conditionalRelease;
        if (release.physicalDisposition === "origin_returned_before_departure")
          items.push({ id: "condition-returned", title: "原首接货物已实际交还", detail: "本次解除已核原收回凭据；累计首接与实际退回记录保留，预付款退还另行核对。" });
        items.push({ id: "condition-release", title: "已按原成团条件无责解除", detail: `${release.appliedAt}；${release.evidence}。原服务份额可重新询价，其他独立合同继续保留。` },
          { id: "condition-refund", title: "预付款原路退款待核", detail: "待核原付款及可退金额，尚未发起或完成退款。" },
          ...release.releasedCargo.map(line => ({ id: `condition-cargo-${line.lineId}`, title: "本次解除量", detail: `${line.quantity} ${line.unit}；本合同当前待履行量为0。` })));
      }
      if (record.value.contractAdjustments?.length) items.push(...effectiveOrderAllocations(record.value).map(line => ({ id: `effective-${line.lineId}`,
        title: record.value.payload.kind === "transport" ? record.value.payload.cargo.find(value => value.lineId === line.lineId)?.title ?? "本合同货物" : "本合同服务",
        detail: `原签约 ${record.value.allocations.find(value => value.lineId === line.lineId)?.quantity}；当前有效义务 ${line.quantity} ${line.unit}。已实收责任保留，运输及资金事项分别办理。` })),
        ...record.value.contractAdjustments.map(value => ({ id: `adjustment-${value.id}`, title: "原合同减量依据", detail: `${value.appliedAt}；${value.evidence}` })));
      if (record.value.kind === "service") {
        const deliveries = CustomerOrdersPage.parse(await read("/my/transport/records", scope, lifetime, { kind: "delivery", orderId: record.value.id, offset: 0, limit: 100 }));
        for (const delivery of deliveries.rows) items.push({ id: `service-${delivery.value.id}`, title: "服务完成回执", status: visibleState[delivery.value.state], destination: { routeId: routes.delivery, params: { id: delivery.value.id } } });
        if (deliveries.total > 100) items.push({ id: "more-services", title: "仍有更多服务回执", detail: "请联系原服务人员按合同核对完整记录。" });
      }
      items.push(...options.orderItems?.(record.value, scope) ?? []);
    }
    if (record.kind === "delivery") items.push({ id: "performed", title: "服务完成事实", detail: `${record.value.performedAt}，${record.value.providedBy}；${record.value.evidence}` },
      { id: "confirmed", title: "客户确认或争议", detail: record.value.customerEvidence ?? "待您核对本次服务完成量" },
      ...record.value.lines.map(line => ({ id: line.lineId, title: "本次服务完成量", detail: `${line.quantity} ${line.unit}` })));
    return { title, items, emptyText: "尚无可见资料。", description: kind === "demand" ? request.params.targetEnterpriseId ? "本次提交将询价已选择的企业。" : "本次提交将进入待受理池，由获权人员联系候选企业。" : undefined,
      ...(record.kind === "quote" ? { availableActionIds: mayAcceptQuote ? ["accept-quote"] : [] } : {}),
      actionBasis: JSON.stringify({ id: record.value.id, revision: record.value.revision, ...(record.kind === "quote" && mayAcceptQuote ? { shareRevision: record.value.shareRevision } : {}) }) };
  };
  return {
    demandLines, prepareDemandLines,
    ...createOrdersProjectClient({ read, prepare }),
    ...createOrdersAddressClient({ read, prepare }),
    demands: list("demand", "我的需求", routes.demands), quotes: list("quote", "我的报价", routes.quotes), orders: list("order", "我的合同订单", routes.orders), recurring: list("template", "我的周期需求模板", routes.recurring),
    demand: details("demand", "需求与询价"), quote: details("quote", "核对报价与合同"), order: details("order", "合同与履行"), delivery: details("delivery", "独立服务回执"), readReceipt,
    prepareTransportDraft: prepare(routes.transportDraft, "save-transport-draft", (request, values, operationId) => { const addresses = draftAddressInput(request, values, "transport"); return { path: "/my/transport/demands", body: SaveDemand.parse({ operationId, expectedRevision: 0, evidence: values.evidence,
      addressSelections: addresses.selections,
      payload: { kind: "transport", cargo: values[DEMAND_DRAFT_LINES.field] !== undefined
        ? draftLineIds(lineList(DraftCargoLine).parse(draftRows(values[DEMAND_DRAFT_LINES.field], null)), []).map(line => ({ ...line, evidence: values.evidence }))
        : [{ lineId: crypto.randomUUID(), title: values.cargoTitle, category: values.cargoCategory, quantity: values.quantity,
        unit: ({ 吨: "tonne", 千克: "kg", 立方米: "m3", 件: "piece", 箱: "container", 车: "vehicle" } as Record<string, string>)[values.unit] ?? values.unit,
        weightTonnes: null, volumeM3: null, declaredValue: values.declaredValue || null, cargoSaleValue: values.cargoSaleValue || null, dangerousGoods: yesNo(values.dangerousGoods),
        coldChain: yesNo(values.coldChain), oversize: yesNo(values.oversize), specialRequirements: values.specialRequirements ?? "", evidence: values.evidence }],
        ...addresses.payload, readyFrom: timestamp(values.readyFrom), readyUntil: timestamp(values.readyUntil), requestedArrivalAt: timestamp(values.requestedArrivalAt),
        serviceRoute: null, preferredModes: [], servicePreferences: [] } }) }; }),
    prepareServiceDraft: prepare(routes.serviceDraft, "save-service-draft", (request, values, operationId) => { const addresses = draftAddressInput(request, values, "service"); return { path: "/my/transport/demands", body: SaveDemand.parse({ operationId, expectedRevision: 0, evidence: values.evidence,
      addressSelections: addresses.selections,
      payload: { kind: "service", services: values[DEMAND_DRAFT_LINES.field] !== undefined
        ? draftLineIds(lineList(DraftServiceLine).parse(draftRows(values[DEMAND_DRAFT_LINES.field], null)), [])
        : [{ lineId: crypto.randomUUID(), title: values.serviceTitle, category: ({ 保险服务: "insurance_service", 报关: "customs", 仓储: "storage", 装卸: "handling", 其他: "other" } as Record<string, string>)[values.serviceCategory] ?? values.serviceCategory,
        quantity: values.quantity, unit: values.unit, description: values.description, completionCondition: values.completionCondition }], ...addresses.payload, serviceFrom: timestamp(values.serviceFrom), serviceUntil: timestamp(values.serviceUntil), documents: [] } }) }; }),
    prepareSubmitDemand: prepare(routes.demand, "submit-demand", (request, values, operationId) => ({ path: `/my/transport/demands/${observedBasis(request).id}/submit`, body: SubmitDemand.parse({ operationId, expectedRevision: observedBasis(request).revision,
      targetEnterpriseId: request.params.targetEnterpriseId ?? null, evidence: values.evidence }) })),
    prepareWithdrawDemand: prepare(routes.demand, "withdraw-demand", (request, values, operationId) => ({ path: `/my/transport/demands/${observedBasis(request).id}/withdraw`, body: WithdrawDemand.parse({ operationId, expectedRevision: observedBasis(request).revision, evidence: values.evidence }) })),
    prepareAcceptQuote: prepare(routes.quote, "accept-quote", (request, values, operationId) => {
      const basis = observedBasis(request);
      if (basis.shareRevision === undefined) throw new ClientError("unavailable");
      return { path: `/my/transport/quotes/${basis.id}/accept`, body: AcceptQuote.parse({ operationId, expectedRevision: basis.revision,
        expectedShareRevision: basis.shareRevision, evidence: values.evidence }) };
    }),
    prepareCustomerSignature: prepare(routes.order, "register-customer-signature", (request, values, operationId) => ({ path: `/my/transport/orders/${observedBasis(request).id}/signatures`, body: RegisterSignature.parse({ operationId, expectedRevision: observedBasis(request).revision,
      party: "customer", signedBy: values.signedBy, signedAt: timestamp(values.signedAt), method: ({ 纸签: "paper", 外部电子签: "external_electronic" } as Record<string, string>)[values.method] ?? values.method, evidence: values.evidence }) })),
    prepareConfirmService: prepare(routes.delivery, "confirm-service", (request, values, operationId) => ({ path: `/my/transport/deliveries/${observedBasis(request).id}/confirm`, body: ConfirmServiceDelivery.parse({ operationId, expectedRevision: observedBasis(request).revision, decision: "accept", evidence: values.evidence }) })),
    prepareDisputeService: prepare(routes.delivery, "dispute-service", (request, values, operationId) => ({ path: `/my/transport/deliveries/${observedBasis(request).id}/confirm`, body: ConfirmServiceDelivery.parse({ operationId, expectedRevision: observedBasis(request).revision, decision: "dispute", evidence: values.evidence }) }))
  };
}

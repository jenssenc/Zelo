/** 货主预订使用宿主公共HTTP与原操作寿命；只消费本人投影和登记路径，不导入服务端事务或Node模块。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult, type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "../orders/client";
import { BookingAction, BookingContractReference, BookingPreview, BookingPreviewQuery, BookingSchema, CustomerBooking, CustomerBookingReceipt, CustomerBookingReceiptLookup, CustomerBookingsPage, RequestBooking, RespondBooking } from "./booking-contracts";
import { railwayPhaseLabels } from "./rail-requests/contracts";

const routes = { bookings: "transport-bookings", booking: "transport-booking", request: "transport-booking-request" } as const;
const labels = { submitted: "待受理", offered: "待您确认", accepted: "您已接受，待外部确认", pending_external: "外部处理中", unknown: "外部结果未知", confirmed: "已确认份额", rejected: "已拒绝", cancel_requested: "取消待核", cancelled: "已取消", allocated: "已安排运单" };
const units = { tonne: "吨", kg: "千克", m3: "立方米", teu: "标准箱位（TEU）", wagon: "车皮", piece: "件", vehicle: "车" };
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().min(1), state: BookingSchema.shape.state, offerVersion: z.number().int().min(1).nullable(), railwayBulk: z.boolean().optional() }).strict();
const ScheduleBasis = BookingPreview.pick({ schedule: true }).extend({ contract: BookingContractReference.nullable().optional() }).strict();
function current(scope: ClientScope, lifetime: ClientLifetime) { lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); }
function basis(request: ClientPageRequest) {
  if (!request.actionBasis) throw new ClientError("unavailable"); const value = Basis.parse(JSON.parse(request.actionBasis));
  if (value.id !== request.params.id) throw new ClientError("unavailable"); return value;
}
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function createBookingsClientPort(http: OrdersClientRequest) {
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) => {
    current(scope, lifetime); const result = await http.request(path, { method: "get", query }, lifetime); current(scope, lifetime); return result;
  };
  const receiptResult = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const receipt = CustomerBookingReceipt.parse(input), expected = { "request-booking": "request_booking", "accept-booking": "respond_booking", "decline-booking": "respond_booking", "cancel-booking": "cancel_booking" }[reference.actionId];
    if (receipt.operationId !== reference.operationKey || receipt.tenantId !== scope.principal.tenantId || receipt.requesterUserId !== scope.principal.subjectId
      || receipt.action !== expected || reference.targetId !== "new-booking" && receipt.records[0].id !== reference.targetId) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "原预订办理已记录，请在我的班期申请中查看当前提议与确认结果。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime); if (reference.coreId !== "multimodal" || !Object.values(routes).includes(reference.routeId as typeof routes[keyof typeof routes])) throw new ClientError("denied");
    const lookup = CustomerBookingReceiptLookup.parse(await read(`/my/transport/booking-operations/${z.string().uuid().parse(reference.operationKey)}`, scope, lifetime));
    return lookup.status === "recorded" ? receiptResult(lookup.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare = (routeId: string, actionId: string, build: (request: ClientPageRequest, fields: Readonly<Record<string, string>>, operationId: string) => { path: string; body: unknown }): ClientAction["prepare"] => async (request, fields, scope, lifetime) => {
    current(scope, lifetime); const operationId = crypto.randomUUID(), command = build(request, fields, operationId);
    const reference: ClientOperationReference = Object.freeze({ coreId: "multimodal", routeId, actionId, operationKey: operationId, targetId: routeId === routes.request ? "new-booking" : z.string().uuid().parse(request.params.id) });
    const body = JSON.parse(JSON.stringify(command.body));
    let dispatched = false;
    return { reference, execute: async executionLifetime => {
      current(scope, executionLifetime);
      // 原准备只允许一次派发；后续调用只读同号结果。
      if (dispatched) return readReceipt(reference, scope, executionLifetime);
      dispatched = true;
      try { const result = await http.request(command.path, { method: "post", body, retryAuthentication: false }, executionLifetime); current(scope, executionLifetime); return receiptResult(result, reference, scope); }
      catch (error) { current(scope, executionLifetime); return rejected(error) ? { status: "rejected", reference, message: "当前版本或业务条件已变化，请重新读取原申请后办理。" } : { status: "unknown", reference }; }
    } };
  };
  const bookings: ClientRoute["load"] = async (request, scope, lifetime) => {
    const offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0));
    const page = CustomerBookingsPage.parse(await read("/my/transport/bookings", scope, lifetime, { offset, limit: 20 }));
    if (page.rows.some(value => value.tenantId !== scope.principal.tenantId || value.requesterUserId !== scope.principal.subjectId)) throw new ClientError("unavailable");
    const items: ClientItem[] = page.rows.map(value => ({ id: value.id, title: value.railwayRequest?.number ?? (value.requestedSchedule ? `${value.requestedSchedule.title} · ${value.requestedSchedule.code}` : "原班期待核"), status: value.railwayRequest ? railwayPhaseLabels[value.railwayRequest.phase] : labels[value.state],
      detail: `原申请 ${value.requested.map(line => `${line.quantity} ${units[line.unit]}`).join("、")}`, destination: { routeId: routes.booking, params: { id: value.id } } }));
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: routes.bookings, params: { offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId: routes.bookings, params: { offset: String(offset + 20) } } });
    return { title: "我的订舱与请车", items, emptyText: "尚无运输预约；班期申请从公开班期选择，铁路请车由原受权企业办理。" };
  };
  const booking: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = z.string().uuid().parse(request.params.id), value = CustomerBooking.parse(await read(`/my/transport/bookings/${id}`, scope, lifetime));
    if (value.id !== id || value.tenantId !== scope.principal.tenantId || value.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
    const items: ClientItem[] = [{ id: "state", title: "当前状态", detail: value.railwayRequest ? railwayPhaseLabels[value.railwayRequest.phase] : labels[value.state] }, { id: "original", title: "原申请班次", detail: value.requestedSchedule ? `${value.requestedSchedule.title} · ${value.requestedSchedule.code} · ${value.requestedSchedule.departureAt} → ${value.requestedSchedule.arrivalAt}` : "大宗铁路按实货、内部计划及真实配车办理，尚未据此推定已有班期。" },
      { id: "requested", title: "原申请量", detail: value.requested.map(line => `${line.quantity} ${units[line.unit]}`).join("、") }, { id: "cargo", title: "货物与要求", detail: `${value.cargoDescription}；${value.customerRequirements}` }];
    if (value.contractSource) items.push({ id: "contract", title: "本次关联的干线合同", detail: `${value.contractSource.orderNumber} · ${value.contractSource.projectNumber} · ${value.contractSource.scopeTitle}` });
    if (value.offer) items.push({ id: "offer", title: `待核对的提议版本 ${value.offer.version}`, detail: `${value.offer.schedule.title} · ${value.offer.schedule.code} · ${value.offer.schedule.departureAt} → ${value.offer.schedule.arrivalAt}` },
      { id: "capacity", title: "企业本次可供量", detail: value.offer.capacities.map(line => `${line.quantity} ${units[line.unit]}`).join("、") },
      { id: "gap", title: "仍需另行安排的余量", detail: value.unfulfilled.length ? value.unfulfilled.map(line => `${line.quantity} ${units[line.unit]}`).join("、") : "本提议覆盖原申请维度" },
      { id: "terms", title: "需确认的条件", detail: `${value.offer.terms}；有效至 ${value.offer.validUntil}` });
    if (value.customerDecision) items.push({ id: "decision", title: "您的原决定", detail: `${value.customerDecision.decision === "accept" ? "接受" : "拒绝"} · ${value.customerDecision.decidedAt} · ${value.customerDecision.evidence}` });
    value.observations.forEach((observed, index) => items.push({ id: `external-${index}`, title: `外部原申请 ${observed.reference}`, status: ({ pending: "处理中", unknown: "未知", confirmed: "已确认", rejected: "已拒绝", cancelled: "已取消", cancel_rejected: "取消未获准（原预订维持）" })[observed.status], detail: `${observed.provider}；发生 ${observed.occurredAt}；登记 ${observed.recordedAt}；${observed.evidence}` }));
    const cancelRefused = [...value.observations].reverse().find(observed => observed.status === "cancel_rejected");
    if (cancelRefused) items.push({ id: "cancel-refused", title: "外部取消未获准", detail: `原取消申请未被外部渠道批准，原预订及份额占用维持有效（${cancelRefused.occurredAt}：${cancelRefused.evidence}）。` });
    if (value.cancellationEvidence) items.push({ id: "cancel", title: "原取消申请", detail: value.cancellationEvidence });
    if (value.railwayRequest) {
      const rail = value.railwayRequest;
      items.push({ id: "rail-arrival", title: "本批实货到场", detail: rail.goodsOccurredAt ?? "尚未核对" },
        { id: "rail-plan", title: "内部请车计划", detail: rail.internalPlanNumber ?? "尚未记录" }, { id: "rail-submission", title: "95306原申请", detail: rail.submissionReference ?? "尚未提报" });
      rail.allocations.forEach((item, index) => items.push({ id: `rail-allocation-${index}`, title: `配车批复 ${item.reference}`, detail: `${item.wagonType} · ${item.confirmedWagons}辆 · ${item.confirmedAt}` }));
      rail.loadings.forEach((item, index) => items.push({ id: `rail-loading-${index}`, title: `铁路货票 ${item.railwayDocumentNumber}`, status: item.assessment === "needs_review" ? "实装差异待核" : "本单实装已核对",
        detail: `${item.reportedWagons}辆 · ${item.occurredAt}` }));
      rail.reasons.forEach((detail, index) => items.push({ id: `rail-reason-${index}`, title: "原事项待核", detail }));
      items.push({ id: "rail-order", title: "原合同与变更办理", detail: "改量、取消和退款按原合同分别办理；请车进度不等于交付完成。", destination: { routeId: "transport-order", params: { id: rail.orderId } } });
    }
    return { title: value.railwayRequest ? "原铁路请车进度" : "班期申请与确认", description: "外部系统未接入，结果按原凭证登记；处理中、未知或取消待核期间不重复申请。", items, emptyText: "原申请暂无可见信息。",
      actionBasis: JSON.stringify({ id: value.id, revision: value.revision, state: value.state, offerVersion: value.offer?.version ?? null, railwayBulk: Boolean(value.railwayRequest) }) };
  };
  const request: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = z.string().uuid().parse(request.params.id), version = z.number().int().min(1).parse(Number(request.params.version));
    const selected = BookingPreviewQuery.parse({ version, ...(request.params.orderId ? { orderId: request.params.orderId, orderRevision: Number(request.params.orderRevision) } : {}),
      offset: Number(request.params.offset ?? 0) });
    const value = BookingPreview.parse(await read(`/my/transport/booking-schedules/${id}`, scope, lifetime, selected));
    if (value.schedule.reference.id !== id || value.schedule.reference.version !== version) throw new ClientError("unavailable");
    if (selected.orderId ? value.contract?.orderId !== selected.orderId || value.contract.orderRevision !== selected.orderRevision : Boolean(value.contract)) throw new ClientError("unavailable");
    const contractItems: ClientItem[] = value.contract ? [{ id: "contract", title: "本次关联的干线合同", detail: `${value.contract.orderNumber} · ${value.contract.projectNumber} · ${value.contract.scopeTitle}` },
      { id: "unselect-contract", title: "改为独立班期申请", destination: { routeId: routes.request, params: { id, version: String(version) } } }]
      : [{ id: "contract", title: "当前为独立班期申请", detail: "如用于已签项目，请先选择下列对应干线合同。" }];
    for (const choice of value.contractChoices?.rows ?? []) contractItems.push({ id: `contract-${choice.orderId}`, title: `选择合同 ${choice.orderNumber}`,
      detail: `${choice.projectNumber} · ${choice.scopeTitle}`, destination: { routeId: routes.request, params: { id, version: String(version), orderId: choice.orderId, orderRevision: String(choice.orderRevision) } } });
    value.contractChoices?.reasons.forEach((reason, index) => contractItems.push({ id: `contract-reason-${index}`, title: "关联合同", detail: reason }));
    if (value.contractChoices) {
      const { offset, total } = value.contractChoices, params = { id, version: String(version), ...(selected.orderId ? { orderId: selected.orderId, orderRevision: String(selected.orderRevision) } : {}) };
      if (offset > 0) contractItems.push({ id: "contracts-previous", title: "上一页本人合同", destination: { routeId: routes.request, params: { ...params, offset: String(Math.max(0, offset - 20)) } } });
      if (offset + 20 < total) contractItems.push({ id: "contracts-next", title: "更多本人合同", destination: { routeId: routes.request, params: { ...params, offset: String(offset + 20) } } });
    }
    return { title: "申请所选班期", description: "提交后由企业核实真实份额；申请量不足时由您确认明确提议。", items: [{ id: "schedule", title: value.schedule.title, detail: `${value.schedule.code} · ${value.schedule.departureAt} → ${value.schedule.arrivalAt}` },
      { id: "enterprise", title: "受理企业", detail: value.enterpriseName }, { id: "source", title: "来源与时间", detail: `${value.source.provider} · ${value.source.observedAt} · ${value.source.confirmation === "confirmed" ? "原资料已确认" : "原资料待核"}；外部未接入` },
      ...contractItems, ...value.capacities.map(line => ({ id: line.unit, title: units[line.unit], detail: `已确认 ${line.confirmed ?? "未知"}，申报 ${line.declared ?? "未知"}；不是当前可售余量` }))], emptyText: "班期资料不可用。",
      actionBasis: JSON.stringify({ schedule: value.schedule, contract: value.contract ? { orderId: value.contract.orderId, orderRevision: value.contract.orderRevision } : null }) };
  };
  const respond = (decision: "accept" | "decline") => prepare(routes.booking, decision === "accept" ? "accept-booking" : "decline-booking", (request, fields, operationId) => {
    const observed = basis(request); if (observed.railwayBulk || observed.state !== "offered" || !observed.offerVersion) throw new ClientError("unavailable");
    return { path: `/my/transport/bookings/${observed.id}/respond`, body: RespondBooking.parse({ operationId, expectedRevision: observed.revision, offerVersion: observed.offerVersion, decision, evidence: fields.evidence }) };
  });
  return { bookings, booking, request, readReceipt, prepareAccept: respond("accept"), prepareDecline: respond("decline"),
    prepareCancel: prepare(routes.booking, "cancel-booking", (request, fields, operationId) => {
      const observed = basis(request); if (observed.railwayBulk || ["allocated", "cancelled", "rejected", "cancel_requested"].includes(observed.state)) throw new ClientError("unavailable");
      return { path: `/my/transport/bookings/${observed.id}/cancel`, body: BookingAction.parse({ operationId, expectedRevision: observed.revision, evidence: fields.evidence }) };
    }), prepareRequest: prepare(routes.request, "request-booking", (request, fields, operationId) => {
      if (!request.actionBasis) throw new ClientError("unavailable"); const observed = ScheduleBasis.parse(JSON.parse(request.actionBasis));
      if (observed.schedule.reference.id !== request.params.id || observed.schedule.reference.version !== Number(request.params.version)) throw new ClientError("unavailable");
      if (request.params.orderId ? observed.contract?.orderId !== request.params.orderId || observed.contract.orderRevision !== Number(request.params.orderRevision) : Boolean(observed.contract)) throw new ClientError("unavailable");
      return { path: "/my/transport/bookings", body: RequestBooking.parse({ operationId, schedule: observed.schedule.reference,
        ...(observed.contract ? { contract: observed.contract } : {}),
        requested: Object.keys(units).flatMap(unit => fields[unit]?.trim() ? [{ unit, quantity: fields[unit].trim() }] : []), cargoDescription: fields.cargoDescription,
        customerRequirements: fields.customerRequirements, contactName: fields.contactName, contactPhone: fields.contactPhone, evidence: fields.evidence }) };
    }) };
}

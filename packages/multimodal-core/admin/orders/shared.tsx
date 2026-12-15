/** 订单页面沿公共宿主、HTTP与原操作恢复；筛选控件不能授予企业、客户或财务权限。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Alert, Button, Input, ListSection, QueryState, Select, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { AccountSchema, EnterprisePage, PartyPage } from "@rental-os/multimodal-core/contracts";
import { PricingRulePage } from "../../src/billing/contracts";
import { CouponIssuePage } from "../../src/benefits/contracts";
import { CONTRACT_DELIVERY_LABELS, InquiryView, OrdersReceiptLookup, OrdersReceiptSchema, type DemandPayload, type OrderDocument } from "../../src/orders/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, useTransportNavigation } from "../transport-resources/shared";
import type { DemandAddressSnapshots } from "../../src/orders/address-selection";
import { effectiveOrderAllocations } from "../../src/orders/contract-obligations";
export { at, destination, options, permit } from "../transport-resources/shared";
export { dateField, noteField, quantityField, textField } from "../transport-resources/fields";
export const useOrdersNavigation = useTransportNavigation;
export const kindLabels = { inquiry: "询价受理", quote: "报价版本", order: "合同订单", delivery: "独立服务回执", demand: "客户需求", share: "需求份额", template: "周期模板" };
export const stateLabels: Record<string, string> = { draft: "草稿", invited: "已获邀", submitted: "待受理／确认", assigned: "已有询价", partially_accepted: "部分份额成交", accepted: "已确认",
  withdrawn: "已撤回", open: "待成交", split: "已拆分", under_review: "待审核", approved: "已发给客户", rejected: "已退回", expired: "已过期", superseded: "已替代",
  received: "已受理未成交", customer_confirmed: "客户已接受", cancelled: "已取消", disputed: "存在争议", active: "已启用", paused: "已暂停", ended: "已结束" };
const demandUnits: Record<string, string> = { tonne: "吨", kg: "千克", m3: "立方米", piece: "件", container: "箱", vehicle: "车" };
export const demandUnit = (unit: string) => Object.prototype.hasOwnProperty.call(demandUnits, unit) ? demandUnits[unit] : unit;
type Contract = Extract<OrderDocument, { kind: "order" }>["value"];
export const gateLabels = {
  pending_acceptance: "待客户接受", pending_signature: "待签署", pending_payment: "待付款",
  pending_trunk_formation: "待干线成团", needs_reconciliation: "待核对账务", effective: "已生效", cancelled: "已取消",
  contract_unavailable: "合同未就绪", ready_for_transport_checks: "可核发运条件", not_applicable: "不适用"
};
export function signatureSummary(order: Contract) {
  const terms = order.acceptedQuote?.terms;
  if (!terms) return order.state === "received" ? "尚未成交" : "要求待核";
  const signed = new Set(order.signatures.map(x => x.party));
  const missing = [terms.customerSignatureRequired && !signed.has("customer") ? "客户" : "",
    terms.enterpriseSignatureRequired && !signed.has("enterprise") ? "企业" : ""].filter(Boolean);
  if (missing.length) return "待" + missing.join("、") + "签署";
  if (terms.customerSignatureRequired || terms.enterpriseSignatureRequired) return "已按约签署";
  return signed.size ? "已登记签署" : "未约定必签";
}
export function orderStatus(record: OrderDocument) {
  if (record.kind === "inquiry" && record.value.state === "invited") return record.value.customerPartyId ? "已受理" : "待受理";
  if (record.kind === "demand" && record.value.state === "submitted") return "待分派";
  if (record.kind === "delivery" && record.value.state === "submitted") return "待客户确认";
  if (record.kind === "quote" && record.value.state === "approved" && Date.parse(record.value.validUntil) <= Date.now()) return "已发送 · 有效期已过";
  return stateLabels[record.value.state] ?? record.value.state;
}
function handlingNotes(row: Extract<DemandPayload, { kind: "transport" }>["cargo"][number]) {
  const condition = (label: string, value: "yes" | "no" | "unknown") =>
    value === "no" ? "" : value === "yes" ? label : label + "待核实";
  return [condition("危险品", row.dangerousGoods), condition("冷链", row.coldChain),
    condition("超限", row.oversize), row.specialRequirements].filter(Boolean).join("、") || "无特殊要求";
}
export function useOrderOperation(recordId?: string, enterpriseId?: string | null) {
  return useMultimodalOriginalOperation({ module: "orders", receipt: OrdersReceiptSchema.parse, lookup: OrdersReceiptLookup.parse,
    identity: receipt => ({ id: receipt.records.find(value => value.id === recordId)?.id ?? receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, recordId, enterpriseId);
}
export function OrderOperationFeedback({ operation, error }: { operation: ReturnType<typeof useOrderOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="本次办理已记录" description={`原操作 ${operation.receipt.operationId} 已保存，可读取当前对象继续办理。`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核对" description={`保留操作号 ${operation.operationId}，核清前不要重复提交。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次办理未保存" description={transportOperationFailure(operation.failure || error)} />}</>;
}
export function OrderChoice({ kind, enterpriseId, customerId, userId, value, onChange, disabled, multiple = false, invited }: {
  kind: "enterprise" | "customer" | "account" | "rule" | "coupon"; enterpriseId?: string; customerId?: string; userId?: string;
  value?: string | string[] | null; onChange?: (value: string | string[] | null) => void; disabled: boolean; multiple?: boolean; invited?: readonly string[];
}) {
  const { request, queryKey } = useCoreRequest(), { can } = useOrdersNavigation(), [offset, setOffset] = useState(0), [search, setSearch] = useState("");
  const permissions = { enterprise: "enterprise:read", customer: "parties:read", account: "accounts:read", rule: "billing:read", coupon: "benefits:read" }, allowed = can(permissions[kind]);
  const query = useQuery({ queryKey: [...queryKey, "order-choice", kind, enterpriseId, customerId, userId, offset, search], enabled: allowed && (kind === "enterprise" || Boolean(enterpriseId)),
    queryFn: async ({ signal }) => {
      if (kind === "enterprise") { const page = EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { offset, limit: 20, search, state: "active" } })); return { total: page.total, rows: page.rows.map(value => ({ value: value.id, label: value.legalName })) }; }
      if (kind === "customer") { const page = PartyPage.parse(await request(`/enterprises/${enterpriseId}/party-pages`, { signal, params: { offset, limit: 20, search, kind: "customer", state: "active" } })); return { total: page.total, rows: page.rows.map(value => ({ value: value.id, label: value.legalName })) }; }
      if (kind === "account") { const values = z.array(AccountSchema).parse(await request(`/enterprises/${enterpriseId}/accounts`, { signal })); return { total: values.length, rows: values.filter(value => value.partyId === null && value.state === "verified").map(value => ({ value: value.id, label: `${value.accountName} · ${value.bankName} · 尾号${value.accountNumber.slice(-4)}` })) }; }
      if (kind === "rule") { const page = PricingRulePage.parse(await request(`/enterprises/${enterpriseId}/billing/rules`, { signal, params: { offset, limit: 20, search, state: "published", direction: "sales" } })); return { total: page.total, rows: page.rows.map(value => ({ value: value.id, label: `${value.name} · 版本${value.version}` })) }; }
      const page = CouponIssuePage.parse(await request(`/enterprises/${enterpriseId}/benefits/coupons`, { signal, params: { offset, limit: 20, search, customerId } }));
      return { total: page.total, rows: page.rows.filter(value => value.state === "available" && value.customerId === customerId && (value.recipientId === null || value.recipientId === userId)).map(value => ({ value: value.id, label: `${value.rule.name} · ${at(value.validUntil)}` })) };
    } });
  const current = (Array.isArray(value) ? value : value ? [value] : []), options = [...query.data?.rows ?? []];
  for (const id of current) if (!options.some(option => option.value === id)) options.push({ value: id, label: `原已选资料 ${id}` });
  return <>{kind !== "account" && <Input value={search} aria-label="搜索原资料" placeholder="按名称搜索原资料" disabled={disabled || !allowed}
    onChange={event => { setSearch(event.target.value); setOffset(0); }} />}
    <Select value={value ?? undefined} mode={multiple ? "multiple" : undefined} disabled={disabled || !allowed || Boolean(query.error)} options={kind === "enterprise" && invited?.length ? options.map(row => invited.includes(row.value)
      ? { ...row, disabled: true, label: row.label + "（已询价）" } : row) : options} allowClear
      onChange={(next: string | string[] | undefined) => onChange?.(next ?? (multiple ? [] : null))} />
    {kind !== "account" && <><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button>
      <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button></>}
    {!allowed ? <Alert type="info" title="缺少原目录读取权限" description="请由原授权人员核对当前权限。" /> : <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}</>;
}
export function readInquiry(input: unknown, enterpriseId: string, inquiryId: string) {
  const source = InquiryView.parse(input), { inquiry, share } = source;
  if (inquiry.id !== inquiryId || inquiry.enterpriseId !== enterpriseId || share.id !== inquiry.shareId
    || inquiry.tenantId !== share.tenantId || share.demandId !== inquiry.demandId)
    throw new Error("询价、企业与原需求份额不一致");
  const range = source.range, ref = share.projectScope;
  if (range && (!ref || range.projectId !== ref.projectId || range.configurationRevision !== ref.configurationRevision
    || range.scopeId !== ref.scopeId || range.scopeRevision !== ref.scopeRevision)) throw new Error("询价引用的项目范围已变化");
  if (source.receivedOrder && !inquiry.customerPartyId) throw new Error("原询价尚未受理");
  return source;
}

export function InquiryFacts({ source }: { source: ReturnType<typeof readInquiry> }) {
  const { share, payload } = source, ref = share.projectScope;
  function rangeFacts() {
    if (!ref || share.state !== "open" || source.inquiry.state !== "invited") return null;
    const range = source.range;
    if (!range) return <Alert type="warning" title="原承运范围待核对" description={"范围 " + ref.scopeId.slice(0, 8) + " · 份额 " + share.id.slice(0, 8)} />;
    const modes = { road: "公路", water: "水运", rail: "铁路", air: "航空" };
    return <ListSection title={range.mode === "SINGLE_LEAD" ? "本企业全程承运" : "本企业直签段"}>
      <RecordFacts items={[
        { key: "route", label: "承运区间", value: range.from + " → " + range.to, wide: true },
        { key: "mode", label: "运输方式", value: range.modes.map(value => modes[value]).join(" → ") || "独立服务" },
        { key: "time", label: "服务时段", value: at(range.fromAt) + " 至 " + at(range.untilAt), wide: true },
        { key: "project", label: "项目编号", value: range.projectNumber },
        { key: "share", label: "需求份额", value: share.id.slice(0, 8) },
        { key: "scope", label: "范围版本", value: ref.scopeId.slice(0, 8) + " · 第 " + ref.scopeRevision + " 版" }
      ]} />
    </ListSection>;
  }
  return <RecordDetailStack>{rangeFacts()}<DemandFacts payload={payload} inquiry /></RecordDetailStack>;
}

export function DemandFacts({ payload, inquiry = false }: { payload: DemandPayload; inquiry?: boolean }) {
  return payload.kind === "transport" ? <RecordDetailStack><ListSection title={inquiry ? "货主整票要求" : "运输范围"}><RecordFacts items={[
    { key: "from", label: "起点", value: inquiry ? payload.origin.region : `${payload.origin.region} · ${payload.origin.address}`, wide: true }, { key: "to", label: "终点", value: inquiry ? payload.destination.region : `${payload.destination.region} · ${payload.destination.address}`, wide: true },
    { key: "ready", label: "备货窗口", value: `${at(payload.readyFrom)} 至 ${at(payload.readyUntil)}`, wide: true }, { key: "arrival", label: "要求到达", value: at(payload.requestedArrivalAt) }
  ]} /></ListSection><ListSection title="本份额货物"><Table rowKey="lineId" dataSource={payload.cargo} pagination={false} columns={[
    { title: "货物", dataIndex: "title" }, { title: "类别", dataIndex: "category" }, { title: "数量／单位", key: "quantity", render: (_, row) => `${row.quantity} ${demandUnit(row.unit)}` },
    { title: "申报价值", key: "value", render: (_, row) => row.declaredValue ?? "待核" }, { title: "特殊要求", key: "special", render: (_, row) => handlingNotes(row) }
  ]} /></ListSection></RecordDetailStack> : <ListSection title="独立服务范围"><RecordFacts items={[{ key: "at", label: "服务地点", value: inquiry ? payload.contact.region : payload.contact.address }, { key: "window", label: "服务窗口", value: `${at(payload.serviceFrom)} 至 ${at(payload.serviceUntil)}` }]} />
    <Table rowKey="lineId" dataSource={payload.services} pagination={false} columns={[{ title: "服务", dataIndex: "title" }, { title: "数量／单位", key: "quantity", render: (_, row) => `${row.quantity} ${demandUnit(row.unit)}` }, { title: "完成条件", dataIndex: "completionCondition" }]} /></ListSection>;
}
export function OrderFacts({ document }: { document: OrderDocument }) {
  const { kind, value } = document, quote = document.kind === "quote" ? document.value : document.kind === "order" ? document.value.acceptedQuote : null;
  const project = document.kind === "order" || document.kind === "quote" ? document.value.projectScope : undefined;
  return <RecordDetailStack><ListSection title="单据信息"><RecordFacts items={[
    { key: "type", label: "类型", value: kindLabels[kind] }, { key: "id", label: "原编号", value: "internalNumber" in value ? value.internalNumber : value.id },
    { key: "state", label: "状态", value: orderStatus(document) }, { key: "revision", label: "当前修订", value: value.revision }, { key: "at", label: "更新时间", value: at(value.updatedAt) },
    ...(document.kind === "inquiry" ? [
      { key: "demand", label: "需求单号", value: document.value.demandId },
      { key: "share", label: "需求份额", value: document.value.shareId },
      { key: "party", label: "客户档案编号", value: document.value.customerPartyId ?? "待关联" },
      { key: "received", label: "询价时间", value: at(document.value.createdAt) },
      { key: "evidence", label: "询价依据", value: document.value.inquiryEvidence, wide: true },
    ] : [])
  ]} /></ListSection>{"payload" in value && <DemandFacts payload={value.payload} />}
    {"addressSnapshots" in value && <OrderAddressFacts snapshots={value.addressSnapshots} />}
    {project && <ListSection title="本合同项目与结构化服务范围"><RecordFacts items={[
      { key: "mode", label: "交易模式", value: project.mode === "SINGLE_LEAD" ? "单主承运" : "多直接合同" },
      { key: "scope", label: "承接范围", value: project.service.title, wide: true },
      { key: "time", label: "服务期间", value: `${at(project.service.fromAt)} 至 ${at(project.service.untilAt)}`, wide: true },
      { key: "boundary", label: "责任及交接边界", value: project.service.boundaryEvidence, wide: true },
      { key: "included", label: "已包含服务", value: project.includedServices.map(service => service.title).join("；") || "未包含其他范围", wide: true },
      { key: "version", label: "范围版本", value: project.scopeRevision }
    ]} /></ListSection>}
    {quote && <><ListSection title="已保存报价"><RecordFacts items={[{ key: "seller", label: "签约企业", value: quote.seller.legalName }, { key: "buyer", label: "合同客户", value: quote.customer.legalName },
      { key: "version", label: "报价版本", value: quote.version }, { key: "valid", label: "有效期", value: at(quote.validUntil) }, { key: "summary", label: "方案", value: quote.planSummary, wide: true },
      { key: "gross", label: "含税销售报价", value: quote.benefitReservation?.snapshot.discounted.gross ?? quote.calculation?.totals?.gross ?? "尚未核价" },
      { key: "payment", label: "付款约定", value: { prepaid: "先款后运", deposit_balance: "预付加尾款", monthly: "月结" }[quote.terms.paymentMode] },
      ...(quote.terms.deliveryMethod ? [{ key: "delivery-method", label: "约定交付方式", value: CONTRACT_DELIVERY_LABELS[quote.terms.deliveryMethod] }] : []),
      { key: "invoice", label: "开票约定", value: quote.terms.invoiceAgreement }, { key: "loss", label: "损耗与赔偿", value: quote.terms.lossAndCompensation }, { key: "insurance", label: "保险安排", value: quote.terms.insuranceArrangement }
    ]} /></ListSection><ListSection title="费用定价条款"><RecordFacts items={quote.lines.map(line => {
      const pricing = line.contractPricing;
      const value = !pricing ? "原版本未记录价格类型" : pricing.kind === "reference_estimate"
        ? `参考估价 · ${pricing.unresolved} · 由${pricing.responsibleParty}在 ${at(pricing.formalQuoteDueAt)} 前提供正式报价 · ${pricing.evidence}`
        : `${pricing.kind === "fixed_total" ? `固定包干 · ${pricing.quantityReduction === "review_price" ? "减量另议总价" : "减量保持原总价"}` : "按首接实测净重计费"} · 到期 ${at(pricing.dueAt)} · ${pricing.evidence}`;
      return { key: line.lineId, label: line.title, value, wide: true };
    })} /></ListSection><ListSection title="付款节点"><Table rowKey="code" dataSource={quote.terms.paymentMilestones} pagination={false} columns={[
      { title: "节点", dataIndex: "title" }, { title: "金额", dataIndex: "amount" }, { title: "门槛", key: "gate", render: (_, row) => row.preDeliveryRequired ? "交付前须核到账" : ({ contract: "合同生效", dispatch: "发运前", due: "到期应付" })[row.gate] }, { title: "到期时间", key: "due", render: (_, row) => at(row.dueAt) }
    ]} /></ListSection></>}
    {quote && (quote.terms.measurementTolerances?.length || document.kind === "order" && document.value.kind === "transport") && <ListSection title="原合同复磅容差">{quote.terms.measurementTolerances?.length ? <RecordFacts items={quote.terms.measurementTolerances.map(row => ({
      key: row.lineId, label: row.cargoTitle, value: `净重差容差 ${row.maximumDifference}‰；以原发货物净重为基数；${row.evidence}`, wide: true
    }))} /> : <p>原报价未约定结构化复磅容差，保留待核。</p>}</ListSection>}
    {quote?.terms.trunkFormation && <ListSection title="关联干线成团条件"><RecordFacts items={[
      { key: "scope", label: "原干线范围", value: quote.terms.trunkFormation.trunk.scopeId },
      { key: "deadline", label: "成团截止", value: at(quote.terms.trunkFormation.deadline) },
      { key: "evidence", label: "原约定", value: quote.terms.trunkFormation.evidence, wide: true },
      { key: "failure", label: "失败处置", value: "关联干线失败后，未发运短驳无责解除并释放预留；预付款沿原支付退款，实际结果分别核对", wide: true },
      { key: "confirmed", label: "原成团确认", value: document.kind === "order" && document.value.trunkFormation ? at(document.value.trunkFormation.confirmedAt) : "尚无原确认" }
    ]} /></ListSection>}
    {document.kind === "order" && <ListSection title="当前合同与发运门槛"><RecordFacts items={[{ key: "contract", label: "合同", value: document.value.gateProjection ? gateLabels[document.value.gateProjection.contract] : "尚未核对" },
      { key: "dispatch", label: "发运", value: document.value.gateProjection ? gateLabels[document.value.gateProjection.dispatch] : "尚未核对" }, { key: "reasons", label: "依据", value: document.value.gateProjection?.reasons.join("；") || "须继续核原履约与运力事实", wide: true },
      { key: "requirement", label: "签署要求", value: signatureSummary(document.value) },
      { key: "evaluated", label: "核对时间", value: document.value.gateProjection ? at(document.value.gateProjection.evaluatedAt) : "尚未核对" },
      { key: "signature", label: "已登记签署", value: document.value.signatures.map(value => `${value.party === "customer" ? "客户" : "企业"}：${value.signedBy}，${at(value.signedAt)}`).join("；") || "尚未登记" }
    ]} /></ListSection>}
    {document.kind === "order" && document.value.trunkFailureRelease && <ListSection title="原成团条件解除"><RecordFacts items={[
      { key: "released", label: "解除结果", value: "已按原条件无责解除；原份额可重新询价" },
      { key: "at", label: "办理时间", value: at(document.value.trunkFailureRelease.appliedAt) },
      { key: "physical", label: "实物处置", value: document.value.trunkFailureRelease.transport.physicalDisposition === "origin_returned_before_departure"
        ? "原首接货物已全部实际交还，原收回凭据已核；累计首接保留" : "原合同未开始且无实物保管" },
      { key: "basis", label: "原依据", value: document.value.trunkFailureRelease.evidence, wide: true },
      { key: "refund", label: "预付款", value: "待核原付款及原路可退金额，未记为已退款", wide: true },
      { key: "transport", label: "原运输处置", value: `${document.value.trunkFailureRelease.transport.actions.length}项原取消结果；仍有其他运单的共享趟次保持` }
    ]} /></ListSection>}
    {document.kind === "order" && Boolean(document.value.contractAdjustments?.length || document.value.trunkFailureRelease) && <><ListSection title="原签约量与当前有效义务">
      <Table rowKey="lineId" dataSource={effectiveOrderAllocations(document.value)} pagination={false} columns={[
        { title: "货物行", dataIndex: "lineId" }, { title: "单位", dataIndex: "unit", render: unit => demandUnit(unit) },
        { title: "原签约量", key: "original", render: (_, line) => document.value.allocations.find(value => value.lineId === line.lineId)?.quantity },
        { title: "调整后有效义务", dataIndex: "quantity" }
      ]} />
    </ListSection>{Boolean(document.value.contractAdjustments?.length) && <ListSection title="原合同调整记录"><Table rowKey="id" dataSource={document.value.contractAdjustments} pagination={false} columns={[
      { title: "实施时间", key: "at", render: (_, value) => at(value.appliedAt) }, { title: "合同结果修订", dataIndex: "resultOrderRevision" },
      { title: "原实施依据", dataIndex: "evidence" }, { title: "后续安排", dataIndex: "implementationBasis" }
    ]} /></ListSection>}</>}
    {document.kind === "delivery" && <ListSection title="服务回执"><RecordFacts items={[{ key: "evidence", label: "完成依据", value: document.value.evidence, wide: true },
      { key: "customer", label: "客户确认或争议", value: document.value.customerEvidence ?? "待客户确认", wide: true }]} /></ListSection>}
  </RecordDetailStack>;
}
export function OrderAddressFacts({ snapshots }: { snapshots?: DemandAddressSnapshots }) {
  return <>{(["origin", "destination", "contact"] as const).map(key => {
    const snapshot = snapshots?.[key]; if (!snapshot) return null;
    const fields = snapshot.fields;
    return <ListSection key={key} title={`${({ origin: "发货", destination: "收货", contact: "服务联系" })[key]}地址快照`}><RecordFacts items={[
      { key: "book", label: "来源", value: snapshot.owner.kind === "personal" ? "个人地址簿" : "客户组织地址簿" },
      { key: "version", label: "原地址版本", value: snapshot.reference.revision }, { key: "captured", label: "采纳时间", value: at(snapshot.capturedAt) },
      { key: "label", label: "地址名称", value: fields.label || "未填写" }, { key: "region", label: "地区", value: `${fields.countryCode} ${fields.province} ${fields.city} ${fields.district}`, wide: true },
      { key: "address", label: "街道与门牌", value: fields.street, wide: true }, { key: "contact", label: "联系人", value: fields.contactName }, { key: "phone", label: "联系电话", value: fields.contactPhone },
      { key: "postal", label: "邮编", value: fields.postalCode || "未填写" }, { key: "notes", label: "补充说明", value: fields.notes || "无", wide: true }
    ]} /></ListSection>;
  })}</>;
}

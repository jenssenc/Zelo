/** 本人卡片读原领域服务；编辑只保存原需求草稿，金额、数量、签约和签收规则不在助手重算。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { createHash } from "node:crypto";
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { DemandPayload, SaveDemand, type Demand } from "../../src/orders/contracts";
import { CustomerOrderDocument } from "../../src/orders/projections";
import { CustomerBusinessObservation, CustomerDemandEdit, CustomerReviewCard, CustomerSourceReference } from "./contracts";
import { customerDenied, customerMissing } from "./authority";
import type { CustomerBusinessServices } from "./ports";

/** 人工复核字段保持原值和null，不把空量/未知金额转成0；不供模型直接外发。 */
const labels: Record<string, string> = {
  payload: "办理内容", kind: "类型", cargo: "货物", services: "服务", lineId: "原行号", title: "名称", category: "类别", unit: "单位", quantity: "数量",
  weightTonnes: "重量（吨）", volumeM3: "体积（立方米）", cargoSaleValue: "货值", declaredValue: "声明价值", dangerousGoods: "危险品", coldChain: "冷链", oversize: "超限",
  specialRequirements: "特殊要求", evidence: "办理依据", origin: "发货地址", destination: "收货地址", contact: "服务联系", countryCode: "国家", province: "省份",
  region: "地区", address: "详细地址",
  city: "城市", district: "区县", street: "详细地址", contactName: "联系人", contactPhone: "联系电话", postalCode: "邮编", notes: "补充说明",
  readyFrom: "最早可发时间", readyUntil: "最迟可发时间", requestedArrivalAt: "要求送达时间", serviceRoute: "服务线路", preferredModes: "运输方式偏好",
  servicePreferences: "附加服务", serviceFrom: "服务开始", serviceUntil: "服务结束", documents: "资料依据", description: "具体内容", completionCondition: "完成条件",
  seller: "卖方", customer: "客户", legalName: "法定名称", creditCode: "统一社会信用代码", shareId: "需求份额号", shareRevision: "份额版本", version: "版本",
  planSummary: "方案说明", lines: "本次明细", ruleId: "原计费规则号", ruleVersion: "计费版本", demandLineIds: "原需求行", measurements: "计费依据",
  basis: "原业务依据", original: "原金额", discount: "优惠", payable: "应付", totals: "价税合计", net: "未税金额", tax: "税额", gross: "含税金额",
  terms: "合同条件", paymentMode: "付款方式", paymentMilestones: "付款阶段", code: "阶段代码", gate: "办理条件", amount: "金额", dueAt: "到期时间",
  invoiceAgreement: "发票约定", lossAndCompensation: "货损赔偿", insuranceArrangement: "保险约定", customerSignatureRequired: "需客户签署", enterpriseSignatureRequired: "需企业签署",
  promisedArrivalAt: "承诺送达时间", validUntil: "有效截止", allocations: "本合同分配", contract: "合同办理条件", signatureConnection: "电子签署连接", quoteVersion: "报价版本",
  dispatch: "发运条件", reasons: "原因", evaluatedAt: "核对时间", orderId: "原合同号", actual: "实际签收", delivered: "实收", refused: "拒收", shortage: "短少",
  damagedDelivered: "破损实收", measurement: "实测依据", signature: "签收记录", authorities: "收货授权", signerName: "签收人", lineIds: "获权货物行",
  validFrom: "有效开始", state: "原状态", id: "原对象号", revision: "版本", proposal: "申请内容", impact: "当前影响", response: "企业回复",
  liability: "责任结论", occurredAt: "实际发生时间", charges: "费用", statements: "账单", movements: "款项", refunds: "退款", header: "票面信息",
  buyer: "购买方", amounts: "价税金额", resultEvidence: "处理依据", requestedAmount: "申请金额", reason: "原因", handling: "处理结果", sourceUpdatedAt: "来源更新时间",
  movementId: "原款项号", movementState: "款项状态", entries: "公开往来", resolution: "处理说明", closure: "办结核对", attachmentsStatus: "附件读取状态",
  responsibility: "办理责任", author: "回复方", text: "内容", recordedAt: "记录时间", attachmentCount: "附件数量", followUpStatus: "跟进状态", method: "办理方式",
  points: "真实轨迹", total: "记录数", location: "地点", latitude: "纬度", longitude: "经度", node: "站点", observedAt: "观察时间", status: "当前状态",
  items: "逐项原结果", sellerName: "卖方", buyerName: "买方", paymentConfirmedAt: "付款确认时间", settlementRecordedAt: "原账登记时间", debtApplied: "已核销债务",
  channelStatus: "支付渠道状态", unavailableReason: "未接或不可用原因", availableAmount: "当前可用金额", refundedAmount: "已退金额", reservedRefundAmount: "退款执行占额"
};
const fieldLabel = (name: string) => name.split(".").map(part => /^\d+$/.test(part) ? `第${part}项` : labels[part] ?? "原业务资料").join(" · ");
export function customerReviewFields(values: Readonly<Record<string, unknown>>, prefix = ""): CustomerReviewCard["fields"] {
  const fields: CustomerReviewCard["fields"] = [];
  for (const [key, value] of Object.entries(values)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(value)) {
      if (!value.length) fields.push({ name, label: fieldLabel(name), value: "无记录" });
      else value.forEach((item, index) => fields.push(...customerReviewFields({ [String(index + 1)]: item }, name)));
    } else if (value !== null && typeof value === "object") fields.push(...customerReviewFields(value as Record<string, unknown>, name));
    else if (value !== undefined) fields.push({ name, label: fieldLabel(name), value: value === null ? null : typeof value === "boolean" ? value ? "是" : "否" : String(value) });
  }
  return fields;
}
function demandBasis(value: Demand) { return { id: value.id, revision: value.revision, payload: value.payload, addressSnapshots: value.addressSnapshots ?? null, evidence: value.evidence }; }
const select = (value: object, fields: readonly string[]) => Object.fromEntries(fields.filter(key => Object.hasOwn(value, key)).map(key => [key, (value as Record<string, unknown>)[key]]));
export function customerCard(value: Omit<CustomerReviewCard, "sourceHash">, basis: unknown = value) {
  return CustomerReviewCard.parse({ ...value, sourceHash: requestFingerprint(basis) });
}
export function mergeCustomerDemand(payload: DemandPayload, edit: CustomerDemandEdit): DemandPayload {
  const patch = edit.patch;
  if (patch.kind !== payload.kind) throw new MultimodalError("revision_conflict", "不能更换原需求类型");
  const merge = <T extends { lineId: string }>(rows: T[], changes: Array<Partial<T> & { lineId: string }> | undefined) => {
    if (!changes) return rows;
    if (new Set(changes.map(row => row.lineId)).size !== changes.length || changes.some(row => !rows.some(original => original.lineId === row.lineId)))
      throw new MultimodalError("revision_conflict", "修改必须对应原货物或服务行");
    return rows.map(row => ({ ...row, ...changes.find(change => change.lineId === row.lineId), lineId: row.lineId }));
  };
  return DemandPayload.parse(payload.kind === "transport" && patch.kind === "transport"
    ? { ...payload, ...patch, cargo: merge(payload.cargo, patch.cargo) }
    : payload.kind === "service" && patch.kind === "service" ? { ...payload, ...patch, services: merge(payload.services, patch.services) } : customerDenied());
}
export function createCustomerBusinessSources(services: CustomerBusinessServices) {
  const client = (principal: CorePrincipal) => { if (principal.audience !== "client") customerDenied(); };
  const order = async (principal: CorePrincipal, kind: "demand" | "quote" | "order", id: string) => {
    const document = CustomerOrderDocument.parse(await services.orders.get(principal, kind, id, "customer"));
    if (document.kind !== kind || document.value.id !== id || document.value.tenantId !== principal.tenantId) customerDenied();
    return document;
  };
  async function read(principal: CorePrincipal, input: unknown): Promise<CustomerReviewCard> {
    client(principal); const source = CustomerSourceReference.parse(input);
    if (source.kind === "demand" || source.kind === "quote" || source.kind === "order") {
      const document = await order(principal, source.kind, source.id);
      if (document.kind === "demand") {
        const value = document.value;
        return customerCard({ source, title: "核对原需求", state: value.state, revision: value.revision,
          fields: customerReviewFields({ payload: value.payload, evidence: value.evidence }),
          destination: { routeId: "transport-demand", params: { id: value.id } },
          ...(value.state === "draft" ? { demand: { id: value.id, expectedRevision: value.revision, payload: value.payload, evidence: value.evidence } } : {}),
          meaning: "原需求已保存字段；提交后等待承运商处理，不代表成交。" }, demandBasis(value));
      }
      if (document.kind === "quote") {
        const value = document.value;
        return customerCard({ source, title: value.seller.legalName, state: value.state, revision: value.revision,
          fields: customerReviewFields({ seller: value.seller, customer: { legalName: value.customer.legalName }, shareId: value.shareId,
            shareRevision: value.shareRevision, version: value.version, planSummary: value.planSummary, payload: value.payload,
            lines: value.lines, totals: value.totals, terms: value.terms, promisedArrivalAt: value.promisedArrivalAt, validUntil: value.validUntil }),
          destination: { routeId: "transport-quote", params: { id: value.id } },
          meaning: "本张正式报价只对应本合同；确认后仍以原合同待签署、待付款及生效状态为准。" });
      }
      if (document.kind === "order") {
        const value = document.value;
        return customerCard({ source, title: value.internalNumber, state: value.state, revision: value.revision,
          fields: customerReviewFields({ payload: value.payload, allocations: value.allocations, contract: value.gateProjection,
            signatureConnection: value.externalSignatureConnection, quoteVersion: value.quoteVersion }),
          destination: { routeId: "transport-order", params: { id: value.id } }, meaning: "合同、付款与运输办理状态分别以原业务为准。" });
      }
      return customerDenied();
    }
    if (source.kind === "tracking") {
      if (!services.tracking) return customerMissing("原客户轨迹服务未接通");
      const value = await services.tracking.track(principal, { orderId: source.orderId, offset: 0, limit: 50 });
      return customerCard({ source, title: "原货物轨迹", state: "observed", revision: null,
        fields: customerReviewFields(value), destination: { routeId: "transport-tracking", params: { orderId: source.orderId } },
        meaning: "仅显示当前获权原节点及真实更新时间；未接定位不补坐标。此处至多50条，完整分页沿原入口。" });
    }
    if (source.kind === "delivery") {
      const value = await services.exceptions.deliveryPreparation(principal, null, source.id);
      return customerCard({ source, title: "核对本批签收", state: value.delivery.state, revision: value.delivery.revision,
        fields: customerReviewFields({ orderId: value.delivery.orderId, lines: value.lines, actual: value.delivery.actual,
          signature: value.delivery.signature, authorities: value.authorities.map(row => ({ id: row.id, revision: row.revision, signerName: row.signerName,
            lineIds: row.lineIds, validFrom: row.validFrom, validUntil: row.validUntil, state: row.state })) }),
        destination: { routeId: "transport-delivery-confirm", params: { id: source.id, orderId: value.delivery.orderId } },
        meaning: "实收、拒收、货况与证据由有权收货人确认；空值不代表全量签收。" });
    }
    if (source.kind === "change_request" || source.kind === "incident") {
      const record = await services.exceptions.get(principal, null, source.kind, source.id), value = record.value;
      if (record.kind !== source.kind || value.id !== source.id) return customerDenied();
      return customerCard({ source, title: source.kind === "change_request" ? "原变更申请" : "原异常报告", state: value.state, revision: value.revision,
        fields: customerReviewFields(record.kind === "change_request" ? { proposal: record.value.proposal, impact: record.value.impact, response: record.value.response }
          : record.kind === "incident" ? { category: record.value.category, description: record.value.description, occurredAt: record.value.occurredAt, liability: record.value.liability } : {}),
        destination: { routeId: source.kind === "change_request" ? "transport-change-submit" : "transport-exception", params: { id: source.id, kind: source.kind, orderId: value.orderId } },
        meaning: "原申请或报告不等于责任认定、合同变更或退款执行。" });
    }
    if (source.kind === "finance") {
      const value = await services.settlements.customer.businessFinance(principal, source.enterpriseId, source.customerId, source.business);
      return customerCard({ source, title: "本人业务原账务", state: "observed", revision: null,
        fields: customerReviewFields({ charges: value.charges.map(row => select(row, ["id", "revision", "serviceName", "amounts", "state", "sourceUpdatedAt"])),
          statements: value.statements.map(row => select(row, ["id", "revision", "amounts", "state", "sourceUpdatedAt"])),
          movements: value.movements.map(row => select(row, ["id", "revision", "amount", "state", "availableAmount", "refundedAmount", "reservedRefundAmount", "sourceUpdatedAt"])),
          refunds: value.refunds.map(row => select(row, ["id", "revision", "amount", "state", "reason", "sourceUpdatedAt"])) }),
        destination: { routeId: "finance-business", params: { enterpriseId: source.enterpriseId, customerId: source.customerId, businessKind: source.business.kind, businessId: source.business.id } },
        meaning: "金额与余额来自Core；用户沿原支付入口自行确认，助手没有资金执行器。" });
    }
    if (source.kind === "invoice_request") {
      const value = await services.invoices.customer.getRequest(principal, source.enterpriseId, source.customerId, source.id);
      return customerCard({ source, title: "原开票申请", state: value.state, revision: value.revision,
        fields: customerReviewFields({ header: value.header, lines: value.lines, amounts: value.amounts, evidence: value.evidence, resultEvidence: value.resultEvidence }),
        destination: { routeId: "finance-invoice-request", params: { enterpriseId: source.enterpriseId, customerId: source.customerId, id: source.id } },
        meaning: "申请提交与实际开票分开；不把草稿或已批准当作已开票。" });
    }
    if (source.kind === "payment") {
      const value = await services.settlements.customer.getPayment(principal, source.enterpriseId, source.customerId, source.id);
      return customerCard({ source, title: "原付款单结果", state: value.state, revision: value.revision,
        fields: customerReviewFields({ ...select(value, ["id", "revision", "amount", "state", "sourceUpdatedAt", "channelStatus", "unavailableReason"]),
          items: value.items.map(item => select(item, ["id", "amount", "state", "sellerName", "buyerName", "paymentConfirmedAt", "settlementRecordedAt", "debtApplied"])) }),
        destination: { routeId: "finance-payment-order", params: { enterpriseId: source.enterpriseId, customerId: source.customerId, id: source.id } },
        meaning: "只核对原付款单；付款确认和凭据沿原公共支付入口，不将付款密码或验证码交给助手。" });
    }
    if (source.kind === "refund_draft") {
      const value = await services.refunds.draft(principal, source.enterpriseId, source.customerId, source.id);
      return customerCard({ source, title: "原退款申请材料", state: "draft", revision: value.expectedRevision,
        fields: customerReviewFields({ requestedAmount: value.requestedAmount, reason: value.reason, movementState: value.movementState, sourceUpdatedAt: value.sourceUpdatedAt }),
        destination: { routeId: "finance-refund-applications", params: { enterpriseId: source.enterpriseId, customerId: source.customerId, refundId: source.id } },
        meaning: "原退款草稿尚未成为申请；申请仍不代表资金已经退回。" });
    }
    if (source.kind === "refund_application") {
      const value = await services.refunds.get(principal, source.enterpriseId, source.customerId, source.id);
      return customerCard({ source, title: "原退款申请", state: value.state, revision: value.revision,
        fields: customerReviewFields({ requestedAmount: value.requestedAmount, reason: value.reason, handling: value.handling, sourceUpdatedAt: value.updatedAt }),
        destination: { routeId: "finance-refund-application", params: { enterpriseId: source.enterpriseId, customerId: source.customerId, id: source.id } }, meaning: value.meaning });
    }
    const value = await services.support.supportDetail(principal, source.id);
    return customerCard({ source, title: value.value.title, state: value.value.state, revision: value.value.revision,
      fields: customerReviewFields({ description: value.value.description, resolution: value.value.resolution, closure: value.closure,
        entries: value.entries, attachmentsStatus: value.attachmentsStatus, responsibility: value.value.responsibility }),
      destination: { routeId: "customer-communications-support-detail", params: { id: source.id } },
      meaning: "沿原本人客服事项和可见回复；内部记录与附件定位不进入此卡片。" });
  }
  async function observeDraft(principal: CorePrincipal, operationId: string, demandId: string) {
    client(principal); z.string().uuid().parse(operationId); z.string().uuid().parse(demandId); const workflow = services.orders.workflow;
    return workflow.execution.run({ principal, permission: "orders:self", purpose: "original_receipt" }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); workflow.require(context, "orders:self");
      const original = await store.orders.operation(operationId);
      if (original.status !== "recorded") return CustomerBusinessObservation.parse({ operationId, status: "unknown", receiptReference: null, state: null,
        meaning: "未观察到原草稿结果，继续核对原操作号。", financialExecution: false });
      if (original.receipt.actorId !== access.userId || original.receipt.action !== "save_demand"
        || !original.receipt.records.some(row => row.kind === "demand" && row.id === demandId)) customerDenied();
      await workflow.assertReceipt(context, original.receipt, "orders:self");
      return CustomerBusinessObservation.parse({ operationId, status: "recorded", receiptReference: `multimodal:operation:${operationId}`, state: "draft",
        meaning: "已保存原需求草稿；尚未提交。", financialExecution: false });
    });
  }
  return { read, observeDraft,
    async reviseDemand(principal: CorePrincipal, input: unknown) {
      client(principal); const edit = CustomerDemandEdit.parse(input), workflow = services.orders.workflow;
      const prepared = await workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, async (store, access) => {
        const context = workflow.context(principal, { store, access }); workflow.require(context, "orders:self");
        const current = await workflow.get(context, "demand", edit.id); workflow.customer(context, current.requesterUserId);
        const original = await store.orders.operation(edit.operationId);
        const basis = original.status === "recorded" ? await store.orders.version("demand", edit.id, edit.expectedRevision) : current;
        if (!basis || basis.state !== "draft" || basis.revision !== edit.expectedRevision || basis.requesterUserId !== access.userId
          || requestFingerprint(demandBasis(basis)) !== edit.reviewedSourceHash)
          throw new MultimodalError("revision_conflict", "原草稿或已核对字段已变化，请保留输入重新核对");
        const command = SaveDemand.parse({ operationId: edit.operationId, id: edit.id, expectedRevision: edit.expectedRevision,
          payload: mergeCustomerDemand(basis.payload, edit), evidence: edit.evidence, ...(edit.addressSelections ? { addressSelections: edit.addressSelections } : {}) });
        if (original.status !== "absent") {
          const fingerprint = createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, "orders:self", "save_demand", edit.id, command])).digest("hex");
          if (original.status !== "recorded" || original.receipt.actorId !== access.userId || original.receipt.fingerprint !== fingerprint)
            throw new MultimodalError("operation_conflict", "原操作号已用于不同输入，请读取原结果");
          await workflow.assertReceipt(context, original.receipt, "orders:self");
          return { command, replayed: true };
        }
        return { command, replayed: false };
      });
      if (prepared.replayed) return observeDraft(principal, edit.operationId, edit.id);
      const command = prepared.command;
      try { await services.orders.demands.save(principal, command); }
      catch (error) { if (error instanceof MultimodalError) throw error; return observeDraft(principal, edit.operationId, edit.id); }
      return observeDraft(principal, edit.operationId, edit.id);
    }
  };
}

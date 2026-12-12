/** 标准Webhook原结果的浏览器事实投影；只消费获权返回，不导入服务端/签名，不把接收方处理当平台委托完成。 */
import type { WebhookReceipt } from "@rental-os/core-contracts/external-webhooks";
import type { WebhookDeliveryState } from "@rental-os/platform-contracts/external-webhooks";
import type { Commission } from "../../../../src/transport-plans/contracts";
import type { CarrierWebhookManagementRequest } from "../../../../src/integrations/carrier-webhook-management/contracts";
import type { CarrierWebhookOriginalResult, CarrierWebhookResultGap } from "../../../../src/integrations/carrier-webhook-results/contracts";

export interface CarrierWebhookFact { key: string; label: string; value: string; wide?: boolean }
export interface CarrierWebhookPresentation {
  availability: CarrierWebhookOriginalResult["availability"]; title: string; description: string;
  references: CarrierWebhookFact[]; transport: CarrierWebhookFact[]; reception: CarrierWebhookFact[]; source: CarrierWebhookFact[];
  recovery: CarrierWebhookManagementRequest;
}
const transportLabels: Record<WebhookDeliveryState, string> = { queued: "等待投递", sending: "正在传输", retry_wait: "原投递等待重试",
  accepted: "对方已接收", rejected: "对方已拒收", unknown: "传输结果待核", denied: "投递未获授权", expired: "投递已过期", manual: "待人工核对" };
const businessLabels: Record<WebhookReceipt["business"], string> = { pending: "接收方处理中", succeeded: "接收方处理成功", failed: "接收方处理失败", unknown: "接收方处理结果待核", denied: "接收方未获业务授权" };
const commissionLabels: Record<Commission["state"], string> = { draft: "委托草稿", pending: "待受托方答复", accepted: "受托方已接受",
  rejected: "受托方已拒绝", change_requested: "受托方要求调整", cancel_pending: "取消待确认", cancelled: "委托已取消" };
const gapLabels: Record<CarrierWebhookResultGap, string> = { connection_version_missing: "原连接版本尚未核实", connection_version_invalid: "原连接版本依据不完整",
  delivery_invalid: "原投递依据不完整", event_missing: "原源事件尚未取得", event_invalid: "原源事件依据不完整",
  source_evidence_unavailable: "原业务依据尚未核齐", receipt_missing: "原接收回执尚未取得", receipt_inconsistent: "原接收回执与原引用不符" };
const fieldLabels: Record<string, string> = { orderId: "原合同号", recordId: "源对象号", revision: "源修订", state: "原委托状态",
  enterpriseId: "原签发企业号", supplierEnterpriseId: "原受托企业号", projectId: "原项目号", occurredAt: "原发生时间" };
const valueText = (value: unknown): string => value === null ? "未提供" : typeof value === "boolean" ? value ? "是" : "否" : String(value);
const fact = (key: string, label: string, value: unknown): CarrierWebhookFact => ({ key, label, value: valueText(value) });

export function carrierWebhookPresentation(request: CarrierWebhookManagementRequest, result: CarrierWebhookOriginalResult): CarrierWebhookPresentation {
  const reference = result.availability === "available" ? result.reference : result.requested;
  if (reference.deliveryId !== request.deliveryId || reference.eventId !== request.eventId || reference.connectionId !== request.connectionId
    || reference.targetVersion !== request.targetVersion) throw new Error("返回结果不是本次原投递引用");
  const references = [fact("deliveryId", "原投递号", reference.deliveryId), fact("eventId", "源事件号", reference.eventId),
    fact("connectionId", "原连接号", reference.connectionId), fact("targetVersion", "原目标版本", reference.targetVersion)];
  // 恢复只保留本次完整原请求；不转换为旧outbox/作业号，也不生成下一次发送请求。
  const recovery = { ...request, fields: [...request.fields] };
  if (result.availability !== "available") return { availability: result.availability, title: result.availability === "pending_authority" ? "原结果依据待核" : "尚未找到原投递",
    description: result.availability === "pending_authority" ? gapLabels[result.reason] : "保留原投递引用，补齐来源后核对。",
    references, transport: [], reception: [], source: [], recovery };
  if (result.source.object.type !== "commission" || result.source.object.id !== request.commissionId || result.source.values.orderId !== request.contractId
    || Object.keys(result.source.values).length !== request.fields.length || new Set(request.fields).size !== request.fields.length
    || request.fields.some(field => !Object.prototype.hasOwnProperty.call(result.source.values, field))) throw new Error("返回源对象或字段不是本次获权委托范围");
  if (result.reception.availability === "available" && (result.reception.receipt.deliveryId !== reference.deliveryId
    || result.reception.receipt.eventId !== reference.eventId)) throw new Error("原接收回执不属于所查投递或源事件");
  const transport = [fact("transportState", "传输状态", transportLabels[result.transport.state]), fact("attempt", "原传输尝试", result.transport.attempt),
    fact("lastStatus", "原HTTP状态", result.transport.lastStatus), fact("createdAt", "原投递登记时间", result.transport.createdAt),
    fact("finishedAt", "原传输结束时间", result.transport.finishedAt), fact("currentVersion", "当前连接版本", result.connection.currentVersion),
    fact("enabled", "当前连接启用", result.connection.enabled)];
  const reception = result.reception.availability === "available" ? [fact("receiptId", "原接收回执号", result.reception.receipt.receiptId),
    fact("acceptance", "接收结论", result.reception.receipt.acceptance === "accepted" ? "对方已接收" : "对方已拒收"),
    fact("remoteBusiness", "接收方处理状态", businessLabels[result.reception.receipt.business]), fact("originalKey", "接收方原键", result.reception.receipt.originalKey),
    fact("resultReference", "接收方原结果引用", result.reception.receipt.resultReference ? `${result.reception.receipt.resultReference.type} · ${result.reception.receipt.resultReference.id}` : null)]
    : [fact("receiptAvailability", "原接收回执", "尚未观察到")];
  const source = [fact("sourceId", "原委托号", result.source.object.id), fact("sourceRevision", "原委托修订", result.source.object.revision),
    ...request.fields.map(field => { const value = result.source.values[field]; return fact(`source:${field}`, fieldLabels[field] ?? field,
      field === "state" && typeof value === "string" && Object.prototype.hasOwnProperty.call(commissionLabels, value)
        ? commissionLabels[value as Commission["state"]] : value); })];
  return { availability: "available", title: "已读取原投递和获权源字段", description: "传输、接收方处理与平台原委托分别核对；接收成功不表示平台委托已完成。",
    references, transport, reception, source, recovery };
}

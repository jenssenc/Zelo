/** 受托段结束只认原末端签收／实收及其移动和收据；到达、趟次完成、退回或认损不替代履约。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { add, compare, decimal, exact } from "../../billing/decimal";
import type { ExceptionsContext } from "../../exceptions/ports";
import { DeliverySchema, type Delivery } from "../../exceptions/contracts";
import { HandoverSchema, type Handover } from "../../handovers/contracts";
import { CargoMovementSchema } from "../../transport-plans/contracts";
import { ProjectMovementSchema } from "../../transport-plans/project-contracts";
import { CommissionWaybillSchema, type WaybillTaskSchema } from "../../waybills/contracts";
import { settlementConflict } from "../ledger";
import type { ProcurementReceivableSource } from "../procurement-receivables/contracts";
import type { RevenuePerformanceReference } from "../revenue-performance/contracts";
import type { SupplierRevenuePerformanceOptions } from "./ports";

type Task = typeof WaybillTaskSchema._type;
type Marker = { kind: "transport_delivery"; value: Delivery; completedAt: string; evidence: string }
  | { kind: "commission_handover"; value: Handover; completedAt: string; evidence: string };
function critical(value: Delivery | Handover) {
  const common = { tenantId: value.tenantId, enterpriseId: value.enterpriseId, operatorEnterpriseId: value.operatorEnterpriseId,
    orderId: value.orderId, waybillId: value.waybillId, movementId: value.movementId, lines: value.lines };
  return "signature" in value ? { ...common, actual: value.actual, signature: value.signature, projectExecution: value.projectExecution }
    : { ...common, accepted: value.accepted, receivedAt: value.receivedAt, projectTransfer: value.projectTransfer, reverseTransfer: value.reverseTransfer };
}

export async function supplierRevenueCompletionIn(context: ExceptionsContext, basis: ProcurementReceivableSource, task: Task,
  options: SupplierRevenuePerformanceOptions): Promise<{ complete: boolean; source: RevenuePerformanceReference | null; evidence: string;
    nodes: { source: RevenuePerformanceReference; evidence: string }[] }> {
  const rows = CommissionWaybillSchema.array().parse(await context.store.waybills.waybills({ commissionId: basis.source.id }));
  const waybills = new Map<string, typeof rows[number]>();
  for (const waybill of rows) {
    if (waybills.has(waybill.id) || waybill.tenantId !== basis.tenantId || waybill.enterpriseId !== basis.buyer.enterpriseId
      || waybill.operatorEnterpriseId !== basis.enterpriseId || waybill.orderId !== basis.business.id
      || waybill.commissionId !== basis.source.id || waybill.commissionVersion !== basis.commissionVersion || waybill.segmentId !== task.segment.id)
      return settlementConflict("原供应商运单重复或越出已接受委托");
    await options.waybills().assertReadIn(context, basis.enterpriseId, { kind: "waybill", value: waybill });
    const prior = await context.store.waybills.version("waybill", waybill.id, waybill.revision);
    if (!prior || requestFingerprint(prior) !== requestFingerprint(waybill)) return settlementConflict("原受托运单不可变版本缺失");
    if (!["draft", "cancelled", "deleted"].includes(waybill.state)) waybills.set(waybill.id, waybill);
  }
  const atEnd = (value: Delivery | Handover) => value.node.id === task.segment.to.id && value.node.version === task.segment.to.version;
  const deliveries = DeliverySchema.array().parse(await context.store.exceptions.records(basis.business.id, "delivery"));
  const handovers = HandoverSchema.array().parse(await context.store.handovers.records(basis.business.id, "handover"));
  const markers: Marker[] = [];
  for (const value of deliveries) if (waybills.has(value.waybillId) && value.state === "confirmed" && value.signature && value.movementId && atEnd(value))
    markers.push({ kind: "transport_delivery", value, completedAt: value.signature.signedAt, evidence: value.signature.signatureEvidence });
  for (const value of handovers) if (waybills.has(value.waybillId) && value.state === "confirmed" && value.receivedAt && value.decisionEvidence
    && value.movementId && !value.reverseTransfer && value.reversalDecision !== "requested" && atEnd(value))
    markers.push({ kind: "commission_handover", value, completedAt: value.receivedAt, evidence: value.decisionEvidence });
  markers.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt) || (a.value.id < b.value.id ? -1 : a.value.id > b.value.id ? 1 : 0));
  const required = new Map(task.cargo.map(row => [row.lineId, row])), totals = new Map<string, ReturnType<typeof decimal>>(), seen = new Set<string>();
  if (required.size !== task.cargo.length || !required.size || task.cargo.some(row => compare(decimal(row.quantity), exact(0n)) <= 0))
    return settlementConflict("原受托任务货物义务缺失或重复");
  let latest: { source: RevenuePerformanceReference; evidence: string } | null = null;
  const nodes: { source: RevenuePerformanceReference; evidence: string }[] = [];
  for (const marker of markers) {
    const value = marker.value, waybill = waybills.get(value.waybillId), movementId = value.movementId;
    if (!waybill || !movementId) return settlementConflict("原受托节点缺少本方运单或移动");
    if (value.tenantId !== basis.tenantId || value.enterpriseId !== basis.buyer.enterpriseId || value.operatorEnterpriseId !== basis.enterpriseId
      || value.orderId !== basis.business.id || seen.has(movementId)) return settlementConflict("原受托末端实收重复或业务关系不符");
    if (marker.kind === "transport_delivery") await options.exceptions().assertReadIn(context, { kind: "delivery", value: marker.value }, basis.enterpriseId);
    else await options.handovers().assertReadIn(context, { kind: "handover", value: marker.value }, basis.enterpriseId);
    const projectId = waybill.projectExecution?.projectId;
    const raw = projectId ? await context.store.transportPlans.projects.get("movement", movementId)
      : await context.store.transportPlans.get("movement", movementId);
    if (!raw) return settlementConflict("原受托末端实收缺少实际货物移动");
    const movement = projectId ? ProjectMovementSchema.parse(raw) : CargoMovementSchema.parse(raw);
    if (movement.id !== value.movementId || movement.tenantId !== basis.tenantId || ("projectId" in movement
      ? movement.projectId !== projectId || movement.contractId !== basis.business.id : movement.enterpriseId !== basis.buyer.enterpriseId || movement.orderId !== basis.business.id)
      || movement.movementType !== (marker.kind === "transport_delivery" ? "deliver" : "handover")
      || movement.source.kind !== (marker.kind === "transport_delivery" ? "exception" : "handover") || movement.source.id !== value.id
      || movement.source.revision > value.revision || movement.reversedMovementId !== null || movement.occurredAt !== marker.completedAt)
      return settlementConflict("原受托末端节点与移动或确认修订不符");
    if (marker.kind === "commission_handover" && projectId && (!("projectTransfer" in movement)
      || requestFingerprint(movement.projectTransfer) !== requestFingerprint(marker.value.projectTransfer)))
      return settlementConflict("受托交接与原项目移动的执行双方不一致");
    const original = projectId ? await context.store.transportPlans.projects.version("movement", movement.id, movement.revision)
      : await context.store.transportPlans.version("movement", movement.id, movement.revision);
    if (!original || requestFingerprint(original) !== requestFingerprint(movement)) return settlementConflict("原受托货物移动不可变版本缺失");
    const historical = marker.kind === "transport_delivery" ? await context.store.exceptions.version("delivery", value.id, movement.source.revision)
      : await context.store.handovers.version("handover", value.id, movement.source.revision);
    const snapshot = historical && (marker.kind === "transport_delivery" ? DeliverySchema.parse(historical) : HandoverSchema.parse(historical));
    if (!snapshot || snapshot.state !== "confirmed" || requestFingerprint(critical(snapshot)) !== requestFingerprint(critical(value)))
      return settlementConflict("原受托确认历史缺失或实际结果已变化");
    const operation = marker.kind === "transport_delivery" ? await context.store.exceptions.operation(movement.operationId)
      : await context.store.handovers.operation(movement.operationId);
    if (operation.status !== "recorded" || operation.receipt.tenantId !== basis.tenantId || operation.receipt.orderId !== basis.business.id
      || (marker.kind === "transport_delivery" ? !["confirm_delivery", "verify_delivery_proxy"].includes(operation.receipt.action) : operation.receipt.action !== "confirm_handover")
      || !operation.receipt.records.some(ref => ref.kind === (marker.kind === "transport_delivery" ? "delivery" : "handover")
        && ref.id === value.id && ref.revision === movement.source.revision)) return settlementConflict("原受托节点缺少准确原操作收据");
    seen.add(movement.id);
    for (const row of movement.to) {
      const obligation = required.get(row.lineId);
      if (!obligation || row.unit !== obligation.unit || !waybill.cargo.some(cargo => cargo.lineId === row.lineId && cargo.unit === row.unit))
        return settlementConflict("原受托实收量越出本委托货物范围");
      const total = add(totals.get(row.lineId) ?? exact(0n), decimal(row.quantity));
      if (compare(total, decimal(obligation.quantity)) > 0) return settlementConflict("原受托实收超过委托量，不能重复确认服务");
      totals.set(row.lineId, total);
    }
    if (movement.to.some(row => compare(decimal(row.quantity), exact(0n)) > 0)) {
      const node = { evidence: marker.evidence,
        source: { kind: marker.kind, id: value.id, revision: movement.source.revision, completedAt: marker.completedAt, operationId: movement.operationId } };
      nodes.push(node); if (!latest) latest = node;
    }
  }
  const complete = Boolean(latest) && task.cargo.every(row => compare(totals.get(row.lineId) ?? exact(0n), decimal(row.quantity)) === 0);
  return complete && latest ? { complete: true, ...latest, nodes }
    : { complete: false, source: null, evidence: "本供应商受托服务尚未全部末端签收或实际交接；部分阶段净额须本方独立核准", nodes };
}

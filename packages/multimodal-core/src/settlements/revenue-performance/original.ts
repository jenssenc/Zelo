/** 全行运输完成只取原签收或跨合同实收及其唯一移动；不把退回、认损、到达或收款算作已提供服务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { add, compare, decimal, exact } from "../../billing/decimal";
import { DeliverySchema, FulfillmentStatusSchema, type Delivery, type FulfillmentStatus } from "../../exceptions/contracts";
import type { ExceptionsContext } from "../../exceptions/ports";
import { HandoverSchema, type Handover } from "../../handovers/contracts";
import { effectiveOrderAllocations } from "../../orders/contract-obligations";
import type { Order } from "../../orders/contracts";
import { CargoMovementSchema } from "../../transport-plans/contracts";
import { ProjectMovementSchema } from "../../transport-plans/project-contracts";
import { MultimodalError } from "../../contracts";
import { assertOperationsObject } from "../../operations-sources";
import { assertOperationsEnterprises } from "../../reporting/operations/access";
import { assertStatisticalObject } from "../../reporting/statistics-scope";
import { settlementConflict } from "../ledger";
import type { RevenuePerformanceDependencies } from "./ports";
import type { RevenuePerformanceReference } from "./contracts";

type Marker = { kind: "transport_delivery"; value: Delivery; completedAt: string; evidence: string }
  | { kind: "project_handover"; value: Handover; completedAt: string; evidence: string };
const zero = exact(0n);
const key = (value: Marker) => JSON.stringify([value.kind, value.value.id]);
export interface TransportRevenueCompletion {
  fulfillment: FulfillmentStatus;
  source: RevenuePerformanceReference | null;
  evidence: string;
}

function critical(value: Marker["value"]) {
  const identity = { tenantId: value.tenantId, enterpriseId: value.enterpriseId, operatorEnterpriseId: value.operatorEnterpriseId };
  return "signature" in value ? { ...identity, orderId: value.orderId, waybillId: value.waybillId, movementId: value.movementId,
    lines: value.lines, actual: value.actual, signature: value.signature, projectExecution: value.projectExecution }
    : { ...identity, orderId: value.orderId, waybillId: value.waybillId, movementId: value.movementId, lines: value.lines,
      accepted: value.accepted, receivedAt: value.receivedAt, projectTransfer: value.projectTransfer };
}

async function originalMarker(context: ExceptionsContext, order: Order, marker: Marker, cargoIds: readonly string[]): Promise<RevenuePerformanceReference | null> {
  const { store } = context, projectId = order.projectScope?.projectId ?? null, repository = store.transportPlans;
  const movementId = marker.value.movementId;
  if (!movementId) return settlementConflict("履约节点缺少原实际货物移动");
  const raw = projectId ? await repository.projects.get("movement", movementId) : await repository.get("movement", movementId);
  if (!raw) return settlementConflict("履约节点的原货物移动不存在");
  const movement = projectId ? ProjectMovementSchema.parse(raw) : CargoMovementSchema.parse(raw);
  if (movement.id !== movementId || movement.tenantId !== order.tenantId || ("projectId" in movement
    ? movement.projectId !== projectId || movement.contractId !== order.id : movement.orderId !== order.id || movement.enterpriseId !== order.enterpriseId)
    || movement.movementType !== (marker.kind === "transport_delivery" ? "deliver" : "handover")
    || movement.source.kind !== (marker.kind === "transport_delivery" ? "exception" : "handover")
    || movement.source.id !== marker.value.id || movement.source.revision > marker.value.revision
    || movement.reversedMovementId !== null || movement.occurredAt !== marker.completedAt)
    return settlementConflict("原履约节点与实际货物移动、时间或确认修订不一致");
  if (marker.kind === "project_handover" && (!("projectTransfer" in movement)
    || requestFingerprint(movement.projectTransfer) !== requestFingerprint(marker.value.projectTransfer)))
    return settlementConflict("跨合同实收与原货物移动的双方执行依据不一致");
  const version = projectId ? await repository.projects.version("movement", movement.id, movement.revision)
    : await repository.version("movement", movement.id, movement.revision);
  if (!version || requestFingerprint(version) !== requestFingerprint(movement)) return settlementConflict("原履约货物移动的不可变版本缺失");
  const revision = movement.source.revision;
  const original = marker.kind === "transport_delivery"
    ? await store.exceptions.version("delivery", marker.value.id, revision)
    : await store.handovers.version("handover", marker.value.id, revision);
  if (!original) return settlementConflict("履约确认历史缺失");
  const snapshot = marker.kind === "transport_delivery" ? DeliverySchema.parse(original) : HandoverSchema.parse(original);
  if (snapshot.state !== "confirmed" || requestFingerprint(critical(snapshot)) !== requestFingerprint(critical(marker.value)))
    return settlementConflict("履约确认历史缺失或原实际结果已变化");
  if (marker.kind === "transport_delivery") {
    const operation = await store.exceptions.operation(movement.operationId);
    if (operation.status !== "recorded" || operation.receipt.tenantId !== order.tenantId || operation.receipt.orderId !== order.id
      || !["confirm_delivery", "verify_delivery_proxy"].includes(operation.receipt.action)
      || !operation.receipt.records.some(value => value.kind === "delivery" && value.id === marker.value.id && value.revision === revision))
      return settlementConflict("实际签收缺少同一原确认操作及不可变收据");
  } else {
    const operation = await store.handovers.operation(movement.operationId);
    if (operation.status !== "recorded" || operation.receipt.tenantId !== order.tenantId || operation.receipt.orderId !== order.id
      || operation.receipt.action !== "confirm_handover"
      || !operation.receipt.records.some(value => value.kind === "handover" && value.id === marker.value.id && value.revision === revision))
      return settlementConflict("跨合同实收缺少同一原确认操作及不可变收据");
  }
  // 签收表只带位置编号，费用货物范围须回原移动核对；不能选中同合同另一费用的较晚节点。
  if (!movement.to.some(value => cargoIds.includes(value.lineId) && compare(decimal(value.quantity), zero) > 0)) return null;
  return { kind: marker.kind, id: marker.value.id, revision, completedAt: marker.completedAt, operationId: movement.operationId };
}

export async function transportCompletionIn(context: ExceptionsContext, order: Order, cargoIds: readonly string[],
  dependencies: RevenuePerformanceDependencies): Promise<TransportRevenueCompletion> {
  const fulfillment = FulfillmentStatusSchema.parse(await dependencies.exceptions().fulfillmentIn(context, order.id));
  if (fulfillment.orderId !== order.id || (fulfillment.projectId ?? null) !== (order.projectScope?.projectId ?? null))
    throw new MultimodalError("denied", "运输履约来源越出原合同及项目");
  const effective = effectiveOrderAllocations(order), balances = new Map(fulfillment.balances.map(value => [value.lineId, value]));
  if (balances.size !== fulfillment.balances.length || balances.size !== effective.length || effective.some(value => {
    const balance = balances.get(value.lineId);
    return !balance || balance.unit !== value.unit || compare(decimal(balance.contracted), decimal(value.quantity)) !== 0;
  })) return settlementConflict("原运输履约未完整对应当前合同有效范围");
  const selected = effective.filter(value => cargoIds.includes(value.lineId));
  if (selected.length !== cargoIds.length || new Set(cargoIds).size !== cargoIds.length)
    return settlementConflict("收入费用的原货物范围缺失或重复");
  // 每笔费用核自己的完整交付；合同其他货物待运不等于本费用服务未提供。
  // 未结异常、变更、退运或理赔仍保留原阻断，不以费用范围选择抹掉。
  const noPending = fulfillment.pendingOriginReturnDispositionIds !== undefined
    && [fulfillment.pendingOriginReturnDispositionIds, fulfillment.openIncidentIds, fulfillment.pendingDeliveryIds,
      fulfillment.pendingDispositionIds, fulfillment.pendingChangeRequestIds, fulfillment.pendingClaimIds, fulfillment.pendingEmergencyIds]
      .every(values => values.length === 0);
  const complete = order.state === "customer_confirmed" && noPending && selected.some(value => compare(decimal(value.quantity), zero) > 0)
    && selected.every(value => {
      const balance = balances.get(value.lineId)!;
      return compare(decimal(balance.returned), zero) === 0 && compare(decimal(balance.lost), zero) === 0
        && compare(add(decimal(balance.delivered), decimal(balance.handedOver ?? "0")), decimal(value.quantity)) === 0;
    });
  if (!complete) return { fulfillment, source: null, evidence: "原费用对应运输服务尚未完整交付或跨合同实收；部分阶段收入须有该阶段核准净额" };
  const nodes = await transportRevenueNodesIn(context, order, cargoIds, dependencies), latest = nodes[0];
  if (!latest) return { fulfillment, source: null, evidence: "原履约余额已核实，但缺少本费用货物范围的原签收或跨合同实收节点" };
  return { fulfillment, ...latest };
}

/** 原已确认节点只证明实际提供的服务；部分阶段金额由财务核准，不按节点数量分摊价格。 */
export async function transportRevenueNodesIn(context: ExceptionsContext, order: Order, cargoIds: readonly string[],
  dependencies: RevenuePerformanceDependencies): Promise<{ source: RevenuePerformanceReference; evidence: string }[]> {
  return verifiedNodesIn(context, order, cargoIds, marker => marker.kind === "transport_delivery"
    ? dependencies.exceptions().assertReadIn(context, { kind: "delivery", value: marker.value }, order.enterpriseId)
    : dependencies.handovers().assertReadIn(context, { kind: "handover", value: marker.value }, order.enterpriseId));
}

/** 政府报表沿当前统计权核对原签收节点，向统计投影提供实际完成时间。 */
export async function reportingTransportCompletedAtIn(context: ExceptionsContext, order: Order, cargoIds: readonly string[]) {
  if (context.access.operationsRead) return operationsTransportCompletedAtIn(context, order, cargoIds);
  assertStatisticalObject(context, order.enterpriseId, order);
  const [latest] = await verifiedNodesIn(context, order, cargoIds, marker => {
    assertStatisticalObject(context, order.enterpriseId, marker.value);
  });
  return latest?.source.completedAt ?? null;
}

/** 独立运营按已授权的原参与企业复核，只投影最终时间，签收凭证与操作号留在本事务。 */
export async function operationsTransportCompletedAtIn(context: ExceptionsContext, order: Order, cargoIds: readonly string[]) {
  assertOperationsObject(context.access, order.enterpriseId, order);
  const [latest] = await verifiedNodesIn(context, order, cargoIds, marker => {
    assertOperationsObject(context.access, order.enterpriseId, marker.value);
    const parties = [marker.value.operatorEnterpriseId];
    if (marker.kind === "project_handover" && marker.value.receiverEnterpriseId) parties.push(marker.value.receiverEnterpriseId);
    assertOperationsEnterprises(context.access, parties);
  });
  return latest?.source.completedAt ?? null;
}

async function verifiedNodesIn(context: ExceptionsContext, order: Order, cargoIds: readonly string[], authorize: (marker: Marker) => Promise<void> | void) {
  const deliveries = (await context.store.exceptions.records(order.id, "delivery")).map(value => DeliverySchema.parse(value));
  const handovers = (await context.store.handovers.records(order.id, "handover")).map(value => HandoverSchema.parse(value));
  const markers: Marker[] = [], seen = new Set<string>();
  for (const value of deliveries) {
    if (value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId || value.orderId !== order.id)
      throw new MultimodalError("denied", "原签收记录不属于当前合同");
    if (value.state !== "confirmed" || !value.signature || !value.movementId) continue;
    const marker: Marker = { kind: "transport_delivery", value, completedAt: value.signature.signedAt, evidence: value.signature.signatureEvidence };
    if (seen.has(key(marker))) return settlementConflict("原履约签收重复");
    seen.add(key(marker)); markers.push(marker);
  }
  for (const value of handovers) {
    if (value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId || value.orderId !== order.id)
      throw new MultimodalError("denied", "原跨合同交接不属于当前合同");
    const transfer = value.projectTransfer;
    if (value.state !== "confirmed" || !value.receivedAt || !value.decisionEvidence || !value.movementId || !transfer
      || value.reverseTransfer || transfer.source.orderId !== order.id || transfer.receiver.orderId === order.id) continue;
    const marker: Marker = { kind: "project_handover", value, completedAt: value.receivedAt, evidence: value.decisionEvidence };
    if (seen.has(key(marker))) return settlementConflict("原履约交接重复");
    seen.add(key(marker)); markers.push(marker);
  }
  markers.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  const nodes: { source: RevenuePerformanceReference; evidence: string }[] = [];
  for (const marker of markers) {
    await authorize(marker);
    const source = await originalMarker(context, order, marker, cargoIds);
    if (source) nodes.push({ source, evidence: marker.evidence });
  }
  return nodes;
}

/** 同一报表事务读取原合同门槛、首接位置、装载及签收。当前读权和截止时已知的版本分别核验。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { add, compare, decimal, divide, exact, fixed, type Exact } from "../billing/decimal";
import { BillingDecimal } from "../billing/contracts";
import { financeContext } from "../finance-sources";
import { assertOperationsObject } from "../operations-sources";
import type { Order } from "../orders/contracts";
import { evaluateContractGates } from "../orders/rules";
import type { MultimodalService } from "../service";
import { reportingTransportCompletedAtIn, transportRevenueNodesIn } from "../settlements/revenue-performance/original";
import type { CargoMeasurement, CargoMovement } from "../transport-plans/contracts";
import type { ProjectMovement } from "../transport-plans/project-contracts";
import type { Trip, Waybill } from "../waybills/contracts";
import { knownBy, reportReference, reportingConflict } from "./rules";
import type { ReportingDataset } from "./sources";
import { assertStatisticalObject, usesStatisticalScope } from "./statistics-scope";

type Context = ReturnType<typeof financeContext>;
export type ReportServices = Pick<MultimodalService, "orders" | "transportPlans" | "waybills" | "exceptions" | "handovers" | "routePlans">;
type Movement = CargoMovement | ProjectMovement;

/** 接受、签署均有原时间。付款门槛和成团须有历史生效证据，不能借当前门槛状态推定日期。 */
export function contractEffectiveAt(order: Order, cutoff: string): string | null | undefined {
  if (!order.acceptedAt && !order.acceptedQuote && order.state !== "customer_confirmed") return null;
  const quote = order.acceptedQuote;
  if (!quote || !order.acceptedAt || !order.acceptedBy || !order.acceptanceEvidence || !knownBy(order.acceptedAt, cutoff)) return undefined;
  if (order.state !== "customer_confirmed" || quote.acceptedAt !== order.acceptedAt || quote.acceptedBy !== order.acceptedBy) return undefined;
  const gate = evaluateContractGates(order, null, new Date(cutoff));
  if (gate.contract === "pending_signature") return null;
  if (gate.contract !== "effective") return undefined;
  const required = order.signatures.filter(item => item.party === "customer" ? quote.terms.customerSignatureRequired : quote.terms.enterpriseSignatureRequired);
  if (required.some(item => !knownBy(item.registeredAt, cutoff))) return undefined;
  return required.reduce((at, item) => Date.parse(item.signedAt) > Date.parse(at) ? item.signedAt : at, order.acceptedAt);
}

function netTonnes(value: CargoMeasurement | null, at: string) {
  if (!value?.net || !knownBy(value.measuredAt, at)) return null;
  const net = decimal(value.net);
  if (net.numerator <= 0n) return null;
  return value.weightUnit === "kg" ? divide(net, exact(1000n)) : net;
}

function measuredValue(value: Exact) {
  const text = fixed(value, 6, "down");
  return BillingDecimal.safeParse(text).success && compare(value, decimal(text)) === 0 ? text : null;
}

export function loadedTonnes(bill: Waybill) {
  if (!bill.loadedAt || !bill.departedAt || bill.cargo.length !== bill.loadingMeasurements.length) return null;
  const lines = new Map(bill.loadingMeasurements.map(item => [item.lineId, item.measurement]));
  let total = exact(0n);
  for (const line of bill.cargo) {
    const measured = netTonnes(lines.get(line.lineId) ?? null, bill.loadedAt);
    if (!measured) return null;
    lines.delete(line.lineId);
    total = add(total, measured);
  }
  return measuredValue(total);
}

export function tripConsumption(trip: Trip, bills: Waybill[]): ReportingDataset["trips"][number]["consumption"] {
  const assignment = trip.assignment;
  if (assignment.mode === "road") return [{ unit: "车次", quantity: "1" }];
  if (assignment.mode === "water") return [{ unit: "航次", quantity: "1" }];
  if (assignment.mode === "rail") return [{ unit: "车皮", quantity: String(new Set(assignment.wagons.map(wagon => wagon.id)).size) }];
  if (!bills.length || bills.some(bill => bill.airChargeableWeightKg === null || !bill.chargeableWeightEvidence)) return [];
  const chargeable = bills.reduce((total, bill) => add(total, decimal(bill.airChargeableWeightKg!)), exact(0n));
  return [{ unit: "计费千克", quantity: measuredValue(chargeable) }];
}

async function receiptIn(context: Context, order: Order, movement: Movement, projectId: string) {
  const { transportPlans, transportResources } = context.store;
  const project = "projectId" in movement;
  const line = movement.to[0];
  // 首接可以事后登记。原办理时合同已获接受，统计归期仍取现场时间，不能用录入时间替换。
  if (movement.tenantId !== order.tenantId || movement.movementType !== "receive" || movement.state !== "recorded"
    || movement.source.kind !== "receipt" || movement.source.id !== movement.id || movement.source.revision !== movement.revision
    || movement.from.length || movement.to.length !== 1 || movement.reversedMovementId || !order.acceptedAt
    || !knownBy(order.acceptedAt, movement.createdAt) || !knownBy(movement.occurredAt, movement.createdAt)
    || !order.allocations.some(value => value.lineId === line.lineId && value.unit === line.unit)
    || (project ? movement.projectId !== projectId || movement.contractId !== order.id || movement.actorEnterpriseId !== order.enterpriseId
      : order.projectScope || movement.orderId !== order.id || movement.enterpriseId !== order.enterpriseId))
    return reportingConflict("首接原移动、责任企业或货物与原合同不一致");
  const repository = project ? transportPlans.projects : transportPlans;
  const stored = project ? await transportPlans.projects.version("movement", movement.id, movement.revision)
    : await transportPlans.version("movement", movement.id, movement.revision);
  if (!stored || requestFingerprint(stored) !== requestFingerprint(movement)) return reportingConflict("首接移动缺少准确的原版本");
  const result = await repository.operation(movement.operationId);
  if (result.status !== "recorded") return reportingConflict("首接移动缺少原受理收据");
  const { receipt } = result;
  if (receipt.tenantId !== order.tenantId || receipt.enterpriseId !== order.enterpriseId || receipt.operationId !== movement.operationId
    || ("projectId" in receipt ? !project || receipt.projectId !== projectId || receipt.action !== "receive_project_cargo"
      : project || receipt.orderId !== order.id || receipt.action !== "receive_cargo")
    || !receipt.records.some(item => item.kind === "movement" && item.id === movement.id && item.revision === movement.revision))
    return reportingConflict("首接移动与原办理收据不符");
  // 位置在装载、交接后会变更，区域只能取首接收据指向的节点版本。
  const original = receipt.records.find(item => item.kind === "position" && item.id === line.positionId);
  if (!original) return reportingConflict("首接收据缺少实际接收位置");
  const position = project ? await transportPlans.projects.version("position", line.positionId, original.revision)
    : await transportPlans.version("position", line.positionId, original.revision);
  if (!position || position.tenantId !== order.tenantId || position.batchId !== line.batchId || position.lineId !== line.lineId
    || position.unit !== line.unit || compare(decimal(position.quantity), decimal(line.quantity)) !== 0 || position.location.kind !== "node"
    || ("projectId" in position ? position.projectId !== projectId || position.contractId !== order.id || position.custodianEnterpriseId !== order.enterpriseId
      : position.orderId !== order.id || position.enterpriseId !== order.enterpriseId)) return reportingConflict("首接原位置与实收批次不一致");
  const node = await transportResources.version(position.location.node);
  if (node && (node.tenantId !== order.tenantId || node.enterpriseId !== null || node.state !== "published" || node.data.kind !== "node"
    || node.id !== position.location.node.id || node.revision !== position.location.node.version)) return reportingConflict("首接位置与原公共节点版本不符");
  const weight = netTonnes(movement.measurement, movement.occurredAt);
  if (weight && (line.unit === "tonne" || line.unit === "kg")) {
    const actual = line.unit === "kg" ? divide(decimal(line.quantity), exact(1000n)) : decimal(line.quantity);
    if (compare(weight, actual) !== 0) return reportingConflict("首接原计量净重与该批次的重量不一致");
  }
  return { reference: reportReference(order.enterpriseId, "freight", movement.id, movement.revision), business: { kind: order.kind, id: order.id },
    kind: "first_received" as const, at: movement.occurredAt, region: node?.data.kind === "node" ? node.data.region : null,
    quantityTonnes: weight && measuredValue(weight), firstReceiptSource: { projectId, cargoSourceId: line.lineId, firstReceiptId: movement.id,
      sourceVersion: String(movement.revision), sourceUpdatedAt: movement.updatedAt } };
}

async function receiptScope(context: Context, service: ReportServices, order: Order, statistical = false) {
  if (statistical && usesStatisticalScope(context)) assertStatisticalObject(context, order.enterpriseId, order);
  else if (context.access.operationsRead) assertOperationsObject(context.access, order.enterpriseId, order);
  else await service.transportPlans.workflow.enterprise(context, order.enterpriseId, "plans:read");
  return (await service.orders.projects.contractScopeIn(context, order)).project.id;
}

export async function firstReceiptsIn(context: Context, service: ReportServices, order: Order, cutoff: string) {
  const rows: ReportingDataset["freight"] = [];
  if (order.kind !== "transport" || !order.acceptedAt) return { rows, complete: true };
  if (!usesStatisticalScope(context) && !context.access.planPermissions.includes("plans:read")) return { rows, complete: false };
  const projectId = await receiptScope(context, service, order, true), { transportPlans } = context.store;
  const movements: Movement[] = order.projectScope
    ? (await transportPlans.projects.records(projectId, "movement")).filter(item => item.contractId === order.id)
    : await transportPlans.records(order.id, "movement");
  const known = movements.filter(item => knownBy(item.updatedAt, cutoff) && knownBy(item.occurredAt, cutoff));
  const reversals = known.filter(item => item.movementType === "receive_reversal");
  const operations = new Set<string>(), batches = new Set<string>();
  for (const movement of known) {
    if (movement.movementType !== "receive") continue;
    const row = await receiptIn(context, order, movement, projectId);
    const batch = movement.to[0].batchId;
    if (operations.has(movement.operationId) || batches.has(batch)) return reportingConflict("同一实收批次或首接操作重复");
    operations.add(movement.operationId);
    batches.add(batch);
    if (reversals.some(entry => entry.reversedMovementId === movement.id || entry.from.some(line => line.batchId === batch))) row.quantityTonnes = null;
    rows.push(row);
  }
  return { rows, complete: reversals.length === 0 && rows.every(row => row.quantityTonnes !== null) };
}

export async function receiptReferenceIn(context: Context, service: ReportServices, enterpriseId: string, id: string, revision: number) {
  const { transportPlans, orders } = context.store;
  const current = await transportPlans.projects.get("movement", id) ?? await transportPlans.get("movement", id);
  if (!current || current.revision !== revision || current.movementType !== "receive") return undefined;
  const order = await orders.get("order", "projectId" in current ? current.contractId : current.orderId);
  if (!order || order.tenantId !== context.access.tenantId || order.enterpriseId !== enterpriseId || order.kind !== "transport") return undefined;
  if (!context.access.operationsRead) await service.orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", enterpriseId);
  const projectId = await receiptScope(context, service, order);
  const row = await receiptIn(context, order, current, projectId);
  return { tenantId: order.tenantId, enterpriseId, reference: row.reference, sourceVersion: String(revision), attachments: [],
    fields: [{ label: "原合同", value: order.id }, { label: "项目", value: projectId }, { label: "首接", value: id },
      { label: "实际接收时间", value: row.at }, { label: "首接区域", value: row.region }, { label: "原实测净重（吨）", value: row.quantityTonnes },
      { label: "原计量时间", value: current.measurement?.measuredAt ?? null }, { label: "来源更新", value: current.updatedAt }] };
}

/** 先看本合同实际货物和未办完事项。完整交付再回查不可变签收或双边实收，运单到达时间不能代替完成时间。 */
export async function fulfillmentAt(context: Context, service: ReportServices, order: Order, cutoff: string) {
  const pending = { complete: false, completedAt: null, hasWaiting: null };
  if (order.kind !== "transport" || order.state !== "customer_confirmed") return { complete: true, completedAt: null, hasWaiting: false };
  const { access } = context;
  if (usesStatisticalScope(context)) assertStatisticalObject(context, order.enterpriseId, order);
  else {
    if (!access.exceptionPermissions.includes("exceptions:read")) return pending;
    await service.exceptions.workflow.owner(context, order, order.enterpriseId, "exceptions:read");
  }
  const { status, updatedAt } = await service.exceptions.fulfillmentObservationIn(context, order.id);
  if (!knownBy(updatedAt, cutoff)) return pending;
  const hasWaiting = status.balances.some(line => decimal(line.unreceived).numerator > 0n || decimal(line.atNodes).numerator > 0n);
  if (!status.fulfillmentComplete) return { complete: true, completedAt: null, hasWaiting };
  if ((!usesStatisticalScope(context) && !access.handoverPermissions.includes("handovers:read")) || status.balances.some(line =>
    decimal(line.returned).numerator > 0n || decimal(line.lost).numerator > 0n)) return { ...pending, hasWaiting };
  const cargoIds = status.balances.filter(line => decimal(line.contracted).numerator > 0n).map(line => line.lineId);
  const completedAt = usesStatisticalScope(context) ? await reportingTransportCompletedAtIn(context, order, cargoIds)
    : (await transportRevenueNodesIn(context, order, cargoIds, {
      contextIn: financeContext, orders: () => service.orders, exceptions: () => service.exceptions, handovers: () => service.handovers
    }))[0]?.source.completedAt;
  if (!completedAt || !knownBy(completedAt, cutoff)) return { ...pending, hasWaiting };
  return { complete: true, completedAt, hasWaiting };
}

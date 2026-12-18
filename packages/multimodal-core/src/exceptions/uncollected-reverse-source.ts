/** 未交付退运只引用原到站运单、未提货双记录收据和实际保管冻结；不重建签收或实收。 */
import { compare, decimal } from "../billing/decimal";
import { cargoDescendants } from "../handovers/containers/facts";
import type { Order } from "../orders/contracts";
import type { CargoMovement, ReverseUncollectedOrigin } from "../transport-plans/contracts";
import { planConflict, positive, quantity, sumQuantity } from "../transport-plans/rules";
import { acceptedReverseCommissionIn } from "../transport-plans/reverse-commissions";
import { UncollectedCustodyWork } from "./contracts";
import type { Waybill } from "../waybills/contracts";
import type { Disposition } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext } from "./ports";
import type { ReverseTransportSourceLineValue } from "./reverse-arrangement-contracts";
import type { TransportChangeProposal, UncollectedReturnChangeBasis } from "./change-contracts";

export const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;

export async function uncollectedReportIn(context: ExceptionsContext, workflow: ExceptionsWorkflow, order: Order, incidentId: string) {
  const repo = context.store.exceptions, initial = await repo.version("incident", incidentId, 1), source = initial?.nonCollection;
  if (!initial || !source?.reportOperationId || !initial.deliveryId || !initial.waybillId || initial.state !== "open"
    || initial.tenantId !== order.tenantId || initial.orderId !== order.id || initial.customerUserId !== order.customerUserId
    || initial.enterpriseId !== order.enterpriseId || initial.projectId !== order.projectScope?.projectId)
    return planConflict("缺少本合同原未提货报告和同号收据；旧文字记录不能建立退运来源");
  const [delivery, waybill, receipt] = await Promise.all([
    repo.version("delivery", initial.deliveryId, source.offerRevision + 1),
    context.store.waybills.version("waybill", initial.waybillId, source.waybillRevision), repo.operation(source.reportOperationId)
  ]);
  if (!delivery || !waybill || receipt.status !== "recorded" || receipt.receipt.action !== "report_incident"
    || receipt.receipt.operationId !== source.reportOperationId || receipt.receipt.orderId !== order.id
    || receipt.receipt.records.length !== 2 || !receipt.receipt.records.some(row => row.kind === "incident" && row.id === initial.id && row.revision === 1)
    || !receipt.receipt.records.some(row => row.kind === "delivery" && row.id === delivery.id && row.revision === delivery.revision && row.state === "cancelled")
    || delivery.state !== "cancelled" || delivery.nonCollectionIncidentId !== initial.id || delivery.waybillId !== waybill.id
    || delivery.orderId !== order.id || delivery.tenantId !== order.tenantId || delivery.operatorEnterpriseId !== initial.operatorEnterpriseId
    || delivery.signature || delivery.proxy || delivery.movementId || delivery.actual.length || delivery.deliveredPositionIds.length
    || ("wholeBoxTransfer" in delivery && delivery.wholeBoxTransfer)
    || waybill.state !== "arrived" || waybill.reverseExecution || waybill.orderId !== order.id || waybill.tenantId !== order.tenantId
    || waybill.operatorEnterpriseId !== initial.operatorEnterpriseId
    || waybill.arrivedAt !== source.arrivedAt || !waybill.receiver.node || !sameNode(waybill.receiver.node, source.node) || !sameNode(delivery.node, source.node))
    return planConflict("退运须有原未交付批次、实际到站及原承运保管依据；原箱货须先完成相应拆箱与保管办理");
  await workflow.assertReceiptFactsIn(context, receipt.receipt);
  const custodianEnterpriseId = waybill.operatorEnterpriseId;
  if (custodianEnterpriseId !== order.enterpriseId) {
    if (!workflow.dependencies.waybills || !waybill.commissionId) return planConflict("原受托保管缺少实际运单及原委托依据");
    const originalBasis = await workflow.dependencies.waybills.readBasisIn(context, waybill);
    const commission = originalBasis.commission;
    if (originalBasis.order.id !== order.id || !commission || commission.id !== waybill.commissionId
      || commission.supplierEnterpriseId !== custodianEnterpriseId || !commission.issuedAt || !commission.respondedAt)
      return planConflict("原受托保管与实际接受的正向委托不符");
  }
  return { initial, source, delivery, waybill, custodianEnterpriseId, reportOperationId: source.reportOperationId };
}

export async function assertUncollectedUnpackedIn(context: ExceptionsContext, order: Order, bill: Waybill, positionIds: ReadonlySet<string>,
  movements: Awaited<ReturnType<ExceptionCargoTransactions["facts"]>>["movements"]) {
  if (bill.cargo.some(row => row.containerIds.length || row.containerType || row.unit === "container")
    || (bill.directLoad && "wholeBoxes" in bill.directLoad && bill.directLoad.wholeBoxes))
    return planConflict("原箱货须先完成相应拆箱及保管办理，不能按散货退运卸货");
  if (!context.store.containers) return planConflict("缺原箱货仓储，无法确认原保管货物已不在箱");
  const packed = (await context.store.containers.bindings({ orderId: order.id })).filter(row => row.state === "packed");
  if (packed.some(row => row.tenantId !== order.tenantId || row.orderId !== order.id || row.enterpriseId !== order.enterpriseId))
    return planConflict("原在箱清单与本合同不符");
  if (order.projectScope && packed.length) return planConflict("项目原在箱数量须先依项目箱货范围核清");
  const contractMoves = movements.filter((row): row is CargoMovement => "orderId" in row);
  if (packed.some(row => row.cargo.some(line => [...cargoDescendants(line.positionId, line.lineId, contractMoves, row.packedAt)].some(id => positionIds.has(id)))))
    return planConflict("该批货物仍在原箱，须先完成原拆箱与保管办理");
}

export async function uncollectedReverseLinesIn(context: ExceptionsContext, workflow: ExceptionsWorkflow, cargo: ExceptionCargoTransactions,
  order: Order, incidentId: string, lines: Disposition["lines"], node: NonNullable<Disposition["node"]>, preparedAt: string): Promise<ReverseTransportSourceLineValue[]> {
  const report = await uncollectedReportIn(context, workflow, order, incidentId), incident = await workflow.get(context, "incident", incidentId),
    current = await workflow.finalWaybill(context, report.waybill.id), facts = await cargo.facts(context, order);
  if (incident.state !== "open" || !sameNode(node, report.source.node) || current.waybill.operatorEnterpriseId !== report.custodianEnterpriseId
    || Date.parse(report.initial.occurredAt) > Date.parse(preparedAt))
    return planConflict("未交付退运须从仍由原承运方实际保管的未提货到站节点起运");
  await assertUncollectedUnpackedIn(context, order, current.waybill, new Set(lines.map(line => line.positionId)), facts.movements);
  return lines.map(line => {
    const row = report.initial.affected.find(value => value.positionId === line.positionId && value.holdId === line.holdId),
      position = facts.positions.find(value => value.id === line.positionId), hold = facts.holds.find(value => value.id === line.holdId);
    if (!row || !position || !hold || position.revision !== line.expectedRevision || hold.state !== "frozen" || hold.sourceId !== incidentId
      || hold.positionId !== position.id || row.lineId !== position.lineId || row.unit !== position.unit
      || hold.lineId !== position.lineId || hold.unit !== position.unit || compare(positive(line.quantity, position.unit), decimal(hold.quantity)) !== 0
      || compare(decimal(row.quantity), decimal(hold.quantity)) !== 0 || !cargo.belongs(order, position)
      || position.location.kind !== "waybill" || position.location.phase !== "arrived" || position.location.waybillId !== current.waybill.id
      || "projectId" in position && (position.custodianEnterpriseId !== report.custodianEnterpriseId || !("projectId" in hold)
        || hold.responsibleEnterpriseId !== position.custodianEnterpriseId))
      return planConflict("退运范围须是本次仍冻结、未交付且未在箱的准确原到站货物");
    return { positionId: position.id, positionRevision: position.revision, batchId: position.batchId, lineId: position.lineId, unit: position.unit,
      quantity: quantity(positive(line.quantity, position.unit)), uncollectedOrigin: {
        incidentId, reportOperationId: report.reportOperationId, closedDeliveryId: report.delivery.id, closedDeliveryRevision: report.delivery.revision,
        ...(report.custodianEnterpriseId === order.enterpriseId ? {} : { custodianEnterpriseId: report.custodianEnterpriseId }),
        waybillId: report.waybill.id, waybillRevision: report.waybill.revision, arrivedAt: report.source.arrivedAt,
        heldPositionId: position.id, heldPositionRevision: position.revision, holdId: hold.id, holdRevision: hold.revision
      } };
  });
}

export function sameUncollectedReport(origin: ReverseUncollectedOrigin, report: Awaited<ReturnType<typeof uncollectedReportIn>>) {
  return origin.incidentId === report.initial.id && origin.reportOperationId === report.reportOperationId && origin.closedDeliveryId === report.delivery.id
    && origin.closedDeliveryRevision === report.delivery.revision && origin.waybillId === report.waybill.id
    && origin.waybillRevision === report.waybill.revision && origin.arrivedAt === report.source.arrivedAt
    && (origin.custodianEnterpriseId ?? report.initial.enterpriseId) === report.custodianEnterpriseId;
}

/** 只取本处置的原现场保管方；受托执行和收据读取必须再核原运单证据。 */
export function uncollectedCustodian(disposition: Disposition) {
  const lines = disposition.reverseArrangement?.source.lines, first = lines?.[0]?.uncollectedOrigin;
  if (disposition.kind !== "reverse_uncollected" || !first || !lines) return null;
  const custodian = first.custodianEnterpriseId ?? disposition.enterpriseId;
  if (lines.some(({ uncollectedOrigin: row }) => !row || row.reportOperationId !== first.reportOperationId || row.waybillId !== first.waybillId
    || row.incidentId !== disposition.incidentId || (row.custodianEnterpriseId ?? disposition.enterpriseId) !== custodian)) return null;
  return { custodianEnterpriseId: custodian, waybillId: first.waybillId };
}

/** 终止尚未完成的交付前，取同一未提货批的实退原收据；运输、交接和实收仍是已发生事实。 */
export async function uncollectedReturnChangeIn(context: ExceptionsContext, workflow: ExceptionsWorkflow, order: Order,
  reference: NonNullable<TransportChangeProposal["uncollectedReturn"]>, facts: Awaited<ReturnType<ExceptionCargoTransactions["facts"]>>): Promise<UncollectedReturnChangeBasis> {
  const repo = context.store.exceptions, final = await repo.get("disposition", reference.dispositionId), confirmed = final?.reverseReturnConfirmation;
  if (!final || final.revision !== reference.revision || final.kind !== "confirmed_return" || final.state !== "executed" || !confirmed
    || !final.reversePickupDispositionId || !final.reverseWaybillId || !final.movementId || !final.occurredAt
    || final.tenantId !== order.tenantId || final.enterpriseId !== order.enterpriseId || final.orderId !== order.id
    || final.customerUserId !== order.customerUserId || final.projectId !== order.projectScope?.projectId)
    return planConflict("须引用本合同已由货主核实实收的准确末段退回版本");
  const pickup = await repo.get("disposition", final.reversePickupDispositionId), origin = pickup && uncollectedCustodian(pickup),
    unload = pickup && facts.movements.find(value => value.id === pickup.movementId);
  if (!pickup || !origin || pickup.kind !== "reverse_uncollected" || pickup.state !== "executed" || pickup.incidentId !== final.incidentId
    || pickup.orderId !== order.id || pickup.tenantId !== order.tenantId || pickup.enterpriseId !== order.enterpriseId
    || pickup.projectId !== final.projectId || pickup.customerUserId !== order.customerUserId || !unload || unload.movementType !== "unload")
    return planConflict("本入口仅处理未提货后原站实卸并退运的批次，不能使用已签收退货或其它合同");
  const report = await uncollectedReportIn(context, workflow, order, final.incidentId),
    unloaded = await repo.operation(unload.operationId), returned = await repo.operation(confirmed.operationId);
  if (origin.waybillId !== report.waybill.id || origin.custodianEnterpriseId !== report.custodianEnterpriseId
    || !pickup.reverseArrangement?.source.lines.every(line => line.uncollectedOrigin && sameUncollectedReport(line.uncollectedOrigin, report))
    || unload.source.kind !== "exception" || unload.source.id !== pickup.id || unload.source.revision !== pickup.revision
    || unloaded.status !== "recorded" || unloaded.receipt.action !== (origin.custodianEnterpriseId === order.enterpriseId ? "execute_disposition" : "execute_uncollected_unload")
    || unloaded.receipt.orderId !== order.id || unloaded.receipt.actorEnterpriseId !== origin.custodianEnterpriseId
    || !unloaded.receipt.records.some(row => row.kind === "disposition" && row.id === pickup.id && row.revision === pickup.revision && row.state === "executed")
    || returned.status !== "recorded" || returned.receipt.action !== "confirm_reverse_return" || returned.receipt.orderId !== order.id
    || returned.receipt.actorEnterpriseId !== null || returned.receipt.actorId !== order.customerUserId
    || !returned.receipt.records.some(row => row.kind === "disposition" && row.id === final.id && row.revision === final.revision && row.state === "executed"))
    return planConflict("本批须有原到站实卸及货主核实退回的原操作收据");
  await workflow.assertReceiptFactsIn(context, unloaded.receipt);
  await workflow.assertReceiptFactsIn(context, returned.receipt);
  const movement = facts.movements.find(value => value.id === final.movementId), positions = facts.positions.filter(value => final.targetPositionIds.includes(value.id));
  if (!movement || movement.movementType !== "return" || movement.operationId !== confirmed.operationId || !positions.length
    || positions.length !== final.targetPositionIds.length || positions.length !== movement.to.length || positions.some(value => value.location.kind !== "returned"
    || value.location.evidenceId !== final.id || !order.allocations.some(line => line.lineId === value.lineId && line.unit === value.unit)
    || !movement.to.some(row => row.positionId === value.id && row.batchId === value.batchId && row.lineId === value.lineId && row.unit === value.unit
      && compare(positive(row.quantity, row.unit), decimal(value.quantity)) === 0)))
    return planConflict("原退回实物位置与本合同货物行不符");
  const cargo = [...new Set(positions.map(value => value.lineId))].sort().map(lineId => {
    const rows = positions.filter(value => value.lineId === lineId);
    return { lineId, unit: rows[0].unit, quantity: quantity(sumQuantity(rows, value => value.quantity)) };
  });
  return { dispositionId: final.id, revision: final.revision, pickupDispositionId: pickup.id, incidentId: final.incidentId,
    originalWaybillId: report.waybill.id, reverseWaybillId: final.reverseWaybillId, confirmationOperationId: confirmed.operationId, receivedAt: final.occurredAt, cargo };
}

/** 受托方只读本运单需办的卸货和实际可交接范围，不返回整单方案、费用或客户决定原文。 */
export async function uncollectedCustodyWorkIn(context: ExceptionsContext, workflow: ExceptionsWorkflow, cargo: ExceptionCargoTransactions,
  enterpriseId: string, deliveryId: string) {
  await workflow.enterprise(context, enterpriseId, "exceptions:read");
  const delivery = await workflow.get(context, "delivery", deliveryId), order = await workflow.order(context, delivery.orderId);
  if (enterpriseId === order.enterpriseId || delivery.operatorEnterpriseId !== enterpriseId || delivery.state !== "cancelled" || !delivery.nonCollectionIncidentId
    || context.access.supervisionRead) return planConflict("此待办仅供原实际受托保管方按未提货批次读取");
  const report = await uncollectedReportIn(context, workflow, order, delivery.nonCollectionIncidentId);
  if (report.delivery.id !== delivery.id || report.custodianEnterpriseId !== enterpriseId) return planConflict("待办不属于原受托运单");
  const [dispositions, facts] = await Promise.all([context.store.exceptions.records(order.id, "disposition"), cargo.facts(context, order)]);
  const related = dispositions.filter(value => value.incidentId === report.initial.id && value.orderId === order.id
    && value.enterpriseId === order.enterpriseId && value.tenantId === order.tenantId && uncollectedCustodian(value)?.custodianEnterpriseId === enterpriseId
    && uncollectedCustodian(value)?.waybillId === report.waybill.id);
  const unloads = related.filter(value => value.state === "accepted" && value.customerDecision?.decision === "accept" && !value.movementId
    && value.lines.every(line => facts.positions.some(row => row.id === line.positionId && row.revision === line.expectedRevision
      && row.location.kind === "waybill" && row.location.phase === "arrived" && row.location.waybillId === report.waybill.id)
      && facts.holds.some(hold => hold.id === line.holdId && hold.sourceId === report.initial.id && hold.state === "frozen")))
    .map(value => ({ id: value.id, revision: value.revision, signer: value.reverseArrangement!.pickupSignerName, lines: value.lines.map(line => {
      const position = facts.positions.find(row => row.id === line.positionId)!;
      const title = order.payload.kind === "transport" ? order.payload.cargo.find(row => row.lineId === position.lineId)?.title : undefined;
      return { positionId: line.positionId, title: title ?? position.lineId, unit: position.unit, quantity: line.quantity };
    }) }));
  const physical = new Set(related.filter(value => value.state === "executed" && value.movementId && facts.positions.some(position =>
    value.targetPositionIds.includes(position.id) && position.uncollectedReturnId === value.id && position.location.kind === "node"
    && compare(decimal(position.quantity), decimal("0")) > 0)).map(value => value.id));
  const handoffs = [];
  if (physical.size) for (const commission of await context.store.transportPlans.records(order.id, "commission")) {
    if (commission.state !== "accepted" || !commission.supplierEnterpriseId || !commission.reverseExecution || !physical.has(commission.reverseExecution.pickupId)) continue;
    const { plan, flow } = await acceptedReverseCommissionIn(context, commission, true);
    if (flow.sources.length || plan.continuation?.roots.some(row => row.flowId === flow.id) || !plan.source.origins.every(row =>
      row.uncollectedOrigin?.custodianEnterpriseId === enterpriseId) || commission.reverseCustodyHandover) continue;
    handoffs.push({ commissionId: commission.id, supplierEnterpriseId: commission.supplierEnterpriseId, custodyDispositionId: plan.source.pickupId });
  }
  return UncollectedCustodyWork.parse({ enterpriseId, deliveryId, waybillId: report.waybill.id, unloads, handoffs });
}

/** 装车资料只回链原实装和铁路原单；批复、车数填写或附件齐全不能代替已发生装载。 */
import { compare, decimal, exact } from "../../billing/decimal";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict, sumQuantity } from "../../transport-plans/rules";
import type { Booking } from "../booking-contracts";
import type { WaybillExecutionScope, WaybillsWorkflow } from "../context";
import type { WaybillsContext } from "../ports";
import type { z } from "zod";
import { railwayCargoFactsIn } from "./cargo";
import { RailwayLoading, type RecordRailLoading } from "./contracts";
import { railwayLoading } from "./facts";

export async function recordRailwayLoadingIn(workflow: WaybillsWorkflow, context: WaybillsContext, booking: Booking,
  scope: WaybillExecutionScope, command: z.infer<typeof RecordRailLoading>) {
  const bill = await workflow.get(context, "waybill", command.waybillId), request = booking.railwayRequest,
    assignment = request?.assignments.find(value => value.waybillId === bill.id && value.state === "allocated"),
    allocation = assignment && request!.allocations.find(value => value.operationId === assignment.allocationOperationId);
  expectPlanRevision(bill, command.expectedWaybillRevision);
  if (!request || !assignment || !allocation || bill.railwayBookingId !== booking.id || bill.operatorEnterpriseId !== booking.enterpriseId
    || bill.mode !== "rail" || !bill.loadedAt || !bill.tripId || !["loaded", "departed", "arrived", "handover", "completed"].includes(bill.state)
    || Date.parse(command.occurredAt) < Date.parse(bill.loadedAt)) planConflict("装车资料须沿本批原实际运单装载，不能把批复当作实装");
  const facts = await railwayCargoFactsIn(workflow, context, scope), loads = facts.movements.filter(value => value.movementType === "load"
    && value.source.kind === "waybill" && value.source.id === bill.id && value.occurredAt === bill.loadedAt
    && !facts.movements.some(reverse => reverse.reversedMovementId === value.id));
  if (loads.length !== 1) planConflict("铁路货票须回链本运单唯一未撤销装载");
  const previous = railwayLoading(request!, bill.id);
  if (previous?.load.operationId === loads[0].operationId ? command.correctsOperationId !== previous.operationId : command.correctsOperationId !== null)
    planConflict("同一次实装的后继核对须明确引用上一原操作更正，不能直接覆盖或借其他装载结果");
  const load = loads[0], operation = await context.store.waybills.operation(load.operationId), original = await context.store.waybills.version("waybill", bill.id, load.source.revision),
    trip = await context.store.waybills.version("trip", assignment!.tripId, assignment!.tripRevision), document = await workflow.get(context, "document", command.documentId);
  if (!original || original.state !== "loaded" || original.loadedAt !== bill.loadedAt || original.tripId !== bill.tripId || original.railwayBookingId !== booking.id
    || !trip || trip.assignment.mode !== "rail" || trip.id !== bill.tripId || operation.status !== "recorded" || operation.receipt.action !== "load_waybill"
    || operation.receipt.enterpriseId !== booking.enterpriseId || operation.receipt.actorId !== original.updatedBy
    || !operation.receipt.records.some(value => value.kind === "waybill" && value.id === bill.id && value.revision === original.revision && value.state === "loaded")
    || document.mode !== "rail" || document.documentType !== "rail_original" || document.operatorEnterpriseId !== booking.enterpriseId
    || Date.parse(document.issuedAt) > Date.parse(command.occurredAt)) planConflict("实际装车或铁路货票缺少唯一收据、原历史及时间依据");
  const lines = document.allocations.filter(value => value.waybillId === bill.id);
  if (lines.length !== 1 || lines[0].cargo.length !== bill.cargo.length || bill.cargo.some(line => compare(sumQuantity(lines[0].cargo
    .filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) !== 0))
    planConflict("铁路货票须逐行完整覆盖本批实装量");
  const capacityVersions = await Promise.all(operation.receipt.records.filter(value => value.kind === "capacity")
    .map(value => context.store.waybills.version("capacity", value.id, value.revision)));
  const wagons = trip!.assignment.mode === "rail" ? trip!.assignment.wagons.filter(reference => capacityVersions.some(value => value?.waybillId === bill.id
    && value.state === "occupied" && value.target.id === reference.id && value.target.version === reference.version
    && compare(decimal(value.quantity), exact(0n)) > 0)) : [];
  if (!wagons.length || wagons.length !== assignment!.wagons.length || wagons.some(value => !assignment!.wagons.some(wagon => wagon.id === value.id && wagon.version === value.version)))
    planConflict("本批实际车皮缺少原实装容量历史，不能用整趟车皮数量代替");
  return RailwayLoading.parse({ operationId: command.operationId, userId: context.access.userId, recordedAt: workflow.clock().toISOString(), evidence: command.evidence,
    waybillId: bill.id, allocationOperationId: allocation!.operationId, correctsOperationId: command.correctsOperationId, occurredAt: command.occurredAt, reportedWagons: command.reportedWagons, allocatedWagons: wagons.length,
    assessment: command.reportedWagons === wagons.length ? "matches_original_allocation" : "needs_review",
    load: { operationId: load.operationId, occurredAt: original!.loadedAt, waybillRevision: original!.revision, tripId: trip!.id, tripRevision: trip!.revision, wagons },
    document: { id: document.id, revision: document.revision, number: document.number, issuer: document.issuer, issuedAt: document.issuedAt } });
}

/** 新铁路分派沿原请车批复与本运单实际车皮；内部撤配只恢复原订舱，外部取消须另核原结果。 */
import { compare, decimal, exact } from "../../billing/decimal";
import { planConflict } from "../../transport-plans/rules";
import type { CapacityUse, Trip, Waybill } from "../contracts";
import type { WaybillsWorkflow } from "../context";
import type { WaybillsContext } from "../ports";
import { railwayAllocation, railwayLoading, railwayObservation } from "./facts";
import { railwayBookingBasis, railwayBookingScopeIn } from "./source";
const basisKeys = ["tenantId", "enterpriseId", "operatorEnterpriseId", "orderId", "planId", "segmentId", "flowId", "commissionId", "commissionVersion", "projectExecution", "reverseExecution"] as const;

export function assertRailwayCancellation(bill: Waybill, remove: boolean) {
  if (remove && bill.railwayBookingId) planConflict("已有原铁路请车分派关系，内部运单及历史不能删除");
}
export async function railwayRestorationIn(workflow: WaybillsWorkflow, context: WaybillsContext, bill: Waybill) {
  if (!bill.railwayBookingId) return undefined;
  const booking = await workflow.get(context, "booking", bill.railwayBookingId), request = booking.railwayRequest;
  if (!request) planConflict("铁路撤配缺少原请车订舱");
  await railwayBookingScopeIn(workflow, context, booking, "release");
  const basis = railwayBookingBasis(booking), assignment = request!.assignments.find(value => value.waybillId === bill.id && value.state === "allocated");
  if (!assignment || basisKeys.some(key => JSON.stringify(basis[key]) !== JSON.stringify(bill[key]))
    || JSON.stringify([...assignment.cargoReservationIds].sort()) !== JSON.stringify([...bill.cargoReservationIds].sort()))
    planConflict("铁路撤配只能恢复本运单原份额，不能解除其他批次");
  const operation = await context.store.waybills.operation(assignment!.operationId);
  if (operation.status !== "recorded" || operation.receipt.action !== "assign_waybill" || operation.receipt.enterpriseId !== bill.operatorEnterpriseId
    || !operation.receipt.records.some(value => value.kind === "waybill" && value.id === bill.id && value.revision === assignment!.waybillRevision && value.state === "planned"))
    planConflict("铁路撤配缺少本次真实分派原操作");
  return booking;
}
export async function assertRailwayTransportIn(workflow: WaybillsWorkflow, context: WaybillsContext, bill: Waybill, trip: Trip,
  stage: "assign" | "load" | "depart", uses?: readonly CapacityUse[], bookingId?: string | null, allocationOperationId?: string, mode: "lock" | "read" = "lock") {
  if (bill.mode !== "rail") return undefined;
  if (!bill.railwayService) planConflict("须先明确本铁路运单的班列／大宗业务类型，缺历史字段不能推定请车已完成");
  if (bill.railwayService === "container_train") {
    if (bill.cargo.some(line => !line.containerIds.length || !line.containerType)) planConflict("集装箱班列须有本批真实箱号与箱型");
    return undefined;
  }
  const id = stage === "assign" ? bookingId : bill.railwayBookingId;
  if (!id || trip.assignment.mode !== "rail" || bill.cargo.some(line => line.containerIds.length)) planConflict("大宗铁路须引用同一原订舱，不能把请车主记录嵌入单张运单");
  const booking = await workflow.get(context, "booking", id!), request = booking.railwayRequest;
  if (!request || booking.enterpriseId !== bill.operatorEnterpriseId) planConflict("本批铁路运单没有当前受权原请车来源");
  await railwayBookingScopeIn(workflow, context, booking, stage === "assign" ? "reserve" : stage, mode);
  const basis = railwayBookingBasis(booking);
  for (const key of basisKeys)
    if (JSON.stringify(basis[key]) !== JSON.stringify(bill[key])) planConflict("实际运单不属于原请车合同、委托或批次流");
  const assignment = stage === "assign" ? undefined : request!.assignments.find(value => value.state === "allocated" && value.waybillId === bill.id),
    lotId = stage === "assign" ? allocationOperationId : assignment?.allocationOperationId, allocation = lotId ? railwayAllocation(request!, lotId) : undefined;
  if (!allocation || !request!.internalPlan || railwayObservation(request!).conflict || ["unknown", "cancel_requested", "cancelled", "rejected"].includes(booking.state))
    planConflict("须沿同一真实95306申请的明确分批配车批复，未知或取消请求不能新增分派／装车");
  if (trip.assignment.schedule.id !== allocation!.schedule.id || trip.assignment.schedule.version !== allocation!.schedule.version
    || Date.parse(trip.loadFrom) < Date.parse(request!.internalPlan.loadingFrom) || Date.parse(trip.loadFrom) > Date.parse(request!.internalPlan.loadingUntil))
    planConflict("实际趟次不属于本次批复的准确班期与装车窗口");
  const capacities = stage === "assign" ? [] : await context.store.waybills.capacities({ waybillId: bill.id }),
    wagons = trip.assignment.wagons.filter(reference => stage === "assign" ? uses?.some(value => value.target.id === reference.id && value.target.version === reference.version
      && compare(decimal(value.quantity), exact(0n)) > 0) : capacities.some(value => value.target.id === reference.id && value.target.version === reference.version
        && value.state !== "released" && compare(decimal(value.quantity), exact(0n)) > 0));
  const actual = new Set(request!.assignments.filter(value => value.state === "allocated" && value.allocationOperationId === allocation!.operationId)
    .flatMap(value => value.wagons.map(wagon => value.tripId + ":" + wagon.id + ":" + wagon.version)));
  for (const wagon of wagons) actual.add(trip.id + ":" + wagon.id + ":" + wagon.version);
  if (!wagons.length || actual.size > allocation!.confirmedWagons) planConflict("本批及其他实际运单累计车皮超过同一原批复，不能各自使用整份配車数");
  for (const reference of wagons) {
    const value = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
    if (!value || !current || value.tenantId !== bill.tenantId || value.enterpriseId !== bill.operatorEnterpriseId || value.data.kind !== "resource"
      || value.data.resourceType !== "rail_wagon" || current.publishedVersion !== reference.version || value.data.railWagon?.wagonType !== allocation!.wagonType)
      planConflict("实际车皮须有原已核结构化车种并匹配本批配车，不能解析说明文字放行");
  }
  if (stage === "depart") {
    const loading = railwayLoading(request!, bill.id);
    if (!assignment || !loading || loading.assessment !== "matches_original_allocation" || loading.allocationOperationId !== allocation!.operationId
      || loading.reportedWagons !== wagons.length || loading.load.tripId !== trip.id || loading.load.wagons.length !== wagons.length
      || loading.load.wagons.some(value => !wagons.some(reference => reference.id === value.id && reference.version === value.version)))
      planConflict("本运单实际装车数、车皮及铁路货票尚未与原装载核对，不能以批复替代起运");
    const operation = await context.store.waybills.operation(loading!.load.operationId), original = await context.store.waybills.version("waybill", bill.id, loading!.load.waybillRevision),
      document = await context.store.waybills.version("document", loading!.document.id, loading!.document.revision);
    if (operation.status !== "recorded" || operation.receipt.action !== "load_waybill" || operation.receipt.enterpriseId !== bill.operatorEnterpriseId
      || !original || original.state !== "loaded" || original.loadedAt !== bill.loadedAt || original.tripId !== trip.id
      || !operation.receipt.records.some(value => value.kind === "waybill" && value.id === bill.id && value.revision === original.revision && value.state === "loaded")
      || !document || document.documentType !== "rail_original" || document.operatorEnterpriseId !== bill.operatorEnterpriseId
      || document.number !== loading!.document.number || !document.allocations.some(value => value.waybillId === bill.id))
      planConflict("铁路起运缺少本次原实装收据、准确历史或铁路货票");
  }
  return { booking, request: request!, allocation: allocation!, wagons };
}

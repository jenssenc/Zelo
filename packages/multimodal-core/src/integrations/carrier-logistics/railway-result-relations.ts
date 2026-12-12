/** 铁路订舱的原父来源和完整分派关系；只读准确版本/收据，不造运单或用当前状态修复历史。
 * 无实际运单时须显式接原物流权威的当前facts；旧调用缺该依据仍待核。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { OrderSchema } from "../../orders/contracts";
import { BookingSchema, type Booking } from "../../waybills/booking-contracts";
import { TripSchema, WaybillRecordSchema, WaybillSchema, type Waybill, type WaybillRecord } from "../../waybills/contracts";
import { CommissionSchema, ReverseTransportPlanSchema, TransportPlanSchema } from "../../transport-plans/contracts";
import { ProjectPlanSchema } from "../../transport-plans/project-contracts";
import { contractFlowIds } from "../../transport-plans/project-rules";
import { CreateRailRequest, type RailwayAssignment, type RailwayRequest } from "../../waybills/rail-requests/contracts";
import { railwayBookingBasis, railwayOperationFingerprint } from "../../waybills/rail-requests/source";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import type { LogisticsFacts } from "./authority";
import type { LogisticsRepositories } from "./ports";

export type RailwayReadFacts<Native extends CarrierSourceNative> = Pick<LogisticsFacts<Native>, "source" | "order" | "project" | "commission" | "scope" | "anchor">;
type Receipt = Extract<Awaited<ReturnType<LogisticsRepositories<CarrierSourceNative>["waybills"]["operation"]>>, { status: "recorded" }>["receipt"];
export interface RailwayResultParent {
  type: "rail_request"; bookingId: string; originalRevision: number; currentRevision: number;
  source: RailwayRequest["source"]; scopeBound: boolean;
  order: { originalRevision: number; currentRevision: number };
  plan: { kind: "plan" | "project_plan" | "reverse_plan"; originalRevision: number; currentRevision: number; version: number };
  commission: { id: string; originalRevision: number; currentRevision: number; version: number } | null;
}
export interface WaybillResultRelations { historical: Waybill[]; current: Waybill[]; parent?: RailwayResultParent }
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
const assignmentKey = ({ state: _state, restoredOperationId: _operation, restoredAt: _at, ...value }: RailwayAssignment) => snapshot(value);

export async function railwayBookingResultRelationsIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, input: Booking,
  receiptIn: (record: WaybillRecord) => Promise<Receipt | undefined>, facts?: RailwayReadFacts<Native>): Promise<WaybillResultRelations | undefined> {
  const native = source.native, tenantId = source.tenantId, orders = source.orders, plans = source.plans, projects = plans.projects, waybills = source.waybills;
  if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
    return fail("denied", "铁路原结果只能参加同一Native事务");
  const query = native.$queryRaw, execute = native.$executeRaw, methods = [orders.get, orders.version, plans.get, plans.version,
    projects.get, projects.version, waybills.get, waybills.version, waybills.operation];
  const fixed = snapshot({ input, order: facts?.order, project: facts?.project, commission: facts?.commission, scope: facts?.scope, anchor: facts?.anchor });
  const observed: Array<{ value: unknown; digest: string }> = [];
  const assert = () => {
    if (source.native !== native || source.tenantId !== tenantId || source.orders !== orders || source.plans !== plans || plans.projects !== projects || source.waybills !== waybills
      || "$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute
      || methods.some((method, index) => method !== [orders.get, orders.version, plans.get, plans.version, projects.get, projects.version,
        waybills.get, waybills.version, waybills.operation][index]) || facts && facts.source !== source)
      return fail("denied", "铁路原结果离开原仓储或当前权威范围");
    if (snapshot({ input, order: facts?.order, project: facts?.project, commission: facts?.commission, scope: facts?.scope, anchor: facts?.anchor }) !== fixed
      || observed.some(item => snapshot(item.value) !== item.digest)) return fail("revision_conflict", "铁路原来源在读取中变化");
  };
  const read = async <T>(work: () => PromiseLike<T>): Promise<T> => {
    assert(); const value = await work(); assert(); observed.push({ value, digest: snapshot(value) }); return value;
  };
  const booking = BookingSchema.parse(input), request = booking.railwayRequest;
  if (!request || booking.tenantId !== tenantId || booking.linkedWaybillId !== null) return undefined;
  const basis = railwayBookingBasis(booking);
  const command = CreateRailRequest.parse(request.origin), origin = request.source;
  if (basis.orderId !== origin.orderId || basis.flowId !== origin.flowId) return undefined;
  const sameBooking = (value: Booking) => value.id === booking.id && value.tenantId === tenantId && value.enterpriseId === booking.enterpriseId
    && value.requesterUserId === booking.requesterUserId && value.requestedSchedule === null && value.linkedWaybillId === null
    && value.railwayRequest && snapshot(value.railwayRequest.source) === snapshot(origin) && snapshot(value.railwayRequest.origin) === snapshot(command);
  const bookingVersion = async (revision: number) => {
    const raw = await read(() => waybills.version("booking", booking.id, revision));
    if (!raw) return undefined;
    const value = BookingSchema.parse(raw);
    return sameBooking(value) && value.revision === revision ? value : undefined;
  };
  const first = await bookingVersion(1), rawCurrent = await read(() => waybills.get("booking", booking.id));
  if (!first || first.state !== "submitted" || !rawCurrent) return undefined;
  const currentBooking = BookingSchema.parse(rawCurrent), currentSaved = await bookingVersion(currentBooking.revision);
  if (!sameBooking(currentBooking) || currentBooking.revision < booking.revision || !currentSaved || snapshot(currentSaved) !== snapshot(currentBooking)) return undefined;
  const originalSaved = booking.revision === 1 ? first : booking.revision === currentBooking.revision ? currentSaved : await bookingVersion(booking.revision);
  if (!originalSaved || snapshot(originalSaved) !== snapshot(booking)) return undefined;
  const currentRequest = currentBooking.railwayRequest!;
  if (request.history.length !== booking.revision || currentRequest.history.length !== currentBooking.revision
    || snapshot(currentRequest.history.slice(0, request.history.length)) !== snapshot(request.history)) return undefined;
  for (const version of [booking, currentBooking]) {
    const history = version.railwayRequest!.history;
    if (new Set(history.map(value => value.operationId)).size !== history.length || history.some((value, index) => value.bookingRevision !== index + 1)) return undefined;
  }

  const operationCache = new Map<string, Receipt>(), versionCache = new Map<string, WaybillRecord>();
  const operation = async (id: string) => {
    if (operationCache.has(id)) return operationCache.get(id);
    const value = await read(() => waybills.operation(id));
    if (value.status !== "recorded") return undefined;
    const receipt = value.receipt;
    if (receipt.operationId !== id || receipt.tenantId !== tenantId || receipt.enterpriseId !== booking.enterpriseId
      || !receipt.actorId || !/^[a-f0-9]{64}$/.test(receipt.fingerprint)
      || new Set(receipt.records.map(ref => `${ref.kind}:${ref.id}`)).size !== receipt.records.length) return undefined;
    operationCache.set(id, receipt); return receipt;
  };
  const exact = async (ref: Receipt["records"][number]) => {
    const key = `${ref.kind}:${ref.id}:${ref.revision}`;
    let record = versionCache.get(key);
    if (!record) {
      const raw = await read(() => waybills.version(ref.kind, ref.id, ref.revision)); if (!raw) return undefined;
      record = WaybillRecordSchema.parse({ kind: ref.kind, value: raw }); versionCache.set(key, record);
    }
    return record.value.tenantId === tenantId && record.value.id === ref.id && record.value.revision === ref.revision && record.value.state === ref.state ? record : undefined;
  };
  const checkedBookingReceipt = async (value: Booking, expectedId?: string) => {
    const receipt = await read(() => receiptIn({ kind: "booking", value })); if (!receipt || expectedId && receipt.operationId !== expectedId) return undefined;
    const indexed = await operation(receipt.operationId); if (!indexed || snapshot(indexed) !== snapshot(receipt)) return undefined;
    const history = value.railwayRequest!.history.filter(item => item.operationId === receipt.operationId), refs = receipt.records.filter(ref => ref.kind === "booking");
    if (history.length !== 1 || refs.length !== 1 || refs[0].id !== value.id || refs[0].revision !== value.revision || refs[0].state !== value.state
      || history[0].action !== receipt.action || history[0].bookingRevision !== value.revision || history[0].userId !== value.updatedBy
      || history[0].recordedAt !== value.updatedAt || receipt.actorId !== value.updatedBy) return undefined;
    // 全部原引用都回到准确版本；不截取100项或过滤损坏/其他对象后冒称完整。
    for (const ref of receipt.records) {
      const record = await exact(ref); if (!record) return undefined;
      const owner = "operatorEnterpriseId" in record.value ? record.value.operatorEnterpriseId : record.value.enterpriseId;
      if (owner !== booking.enterpriseId) return undefined;
      if (record.kind === "waybill" && (record.value.orderId !== origin.orderId || record.value.enterpriseId !== origin.enterpriseId
        || record.value.planId !== origin.planId || record.value.segmentId !== origin.segmentId || record.value.flowId !== origin.flowId
        || record.value.railwayBookingId !== booking.id || record.value.commissionId !== (basis.commissionId ?? null)
        || record.value.commissionVersion !== (basis.commissionVersion ?? null))) return undefined;
      if (record.kind === "capacity" && record.value.bookingId !== booking.id
        && (!record.value.waybillId || !value.railwayRequest!.assignments.some(item => item.waybillId === record.value.waybillId))) return undefined;
      if (record.kind === "document" && (record.value.mode !== "rail"
        || record.value.allocations.some(item => !value.railwayRequest!.assignments.some(assignment => assignment.waybillId === item.waybillId)))) return undefined;
    }
    return receipt;
  };
  const firstReceipt = await checkedBookingReceipt(first, command.operationId), receipt = await checkedBookingReceipt(booking), currentReceipt = await checkedBookingReceipt(currentBooking);
  if (!firstReceipt || !receipt || !currentReceipt || firstReceipt.action !== "create_rail_request" || firstReceipt.records.length !== 1
    || firstReceipt.requesterUserId !== booking.requesterUserId || firstReceipt.actorId !== first.createdBy
    // 此三字段仅验证原指纹预像，来自初版/原收据，不生成当前Actor或授权。
    || firstReceipt.fingerprint !== railwayOperationFingerprint({ tenantId, subjectId: first.createdBy, audience: "operator" }, booking.enterpriseId,
      "create_rail_request", null, command)) return undefined;

  const rawOrder = await read(() => orders.version("order", origin.orderId, origin.orderRevision)), latestOrder = await read(() => orders.get("order", origin.orderId));
  if (!rawOrder || !latestOrder) return undefined;
  const order = OrderSchema.parse(rawOrder), currentOrder = OrderSchema.parse(latestOrder), savedOrder = await read(() => orders.version("order", currentOrder.id, currentOrder.revision));
  if (!savedOrder || snapshot(savedOrder) !== snapshot(currentOrder) || order.id !== origin.orderId || order.revision !== origin.orderRevision
    || order.revision !== command.execution.orderRevision || [order, currentOrder].some(value => value.tenantId !== tenantId
      || value.id !== origin.orderId || value.enterpriseId !== origin.enterpriseId || value.customerUserId !== booking.requesterUserId || value.kind !== "transport")) return undefined;
  const execution = command.execution, kind = execution.kind === "project" ? "project_plan" : execution.kind === "reverse" ? "reverse_plan" : "plan";
  const readPlan = async (revision?: number): Promise<ReturnType<typeof ProjectPlanSchema.parse> | ReturnType<typeof ReverseTransportPlanSchema.parse>
    | ReturnType<typeof TransportPlanSchema.parse> | undefined> => kind === "project_plan"
    ? revision === undefined ? projects.get("plan", origin.planId) : projects.version("plan", origin.planId, revision)
    : kind === "reverse_plan" ? revision === undefined ? plans.get("reverse_plan", origin.planId) : plans.version("reverse_plan", origin.planId, revision)
      : revision === undefined ? plans.get("plan", origin.planId) : plans.version("plan", origin.planId, revision);
  const rawPlan = await read(() => readPlan(origin.planRevision)), latestPlan = await read(() => readPlan());
  if (!rawPlan || !latestPlan) return undefined;
  const plan = kind === "project_plan" ? ProjectPlanSchema.parse(rawPlan) : kind === "reverse_plan" ? ReverseTransportPlanSchema.parse(rawPlan) : TransportPlanSchema.parse(rawPlan);
  const currentPlan = kind === "project_plan" ? ProjectPlanSchema.parse(latestPlan) : kind === "reverse_plan" ? ReverseTransportPlanSchema.parse(latestPlan) : TransportPlanSchema.parse(latestPlan);
  const savedPlan = await read(() => readPlan(currentPlan.revision));
  if (!savedPlan || snapshot(savedPlan) !== snapshot(currentPlan) || plan.revision !== origin.planRevision
    || [plan, currentPlan].some(value => value.id !== origin.planId || value.tenantId !== tenantId || value.version !== origin.planVersion
      || !["confirmed", "superseded"].includes(value.state) || !value.flows.some(flow => flow.id === origin.flowId && flow.segmentId === origin.segmentId)
      || !value.segments.some(segment => segment.id === origin.segmentId && segment.mode === "rail" && snapshot(segment.from) === snapshot(origin.from) && snapshot(segment.to) === snapshot(origin.to)))) return undefined;
  if (execution.kind === "commission" && (execution.planId !== plan.id || execution.planVersion !== plan.version || execution.flowId !== origin.flowId || execution.orderId !== order.id)) return undefined;
  if (kind === "project_plan") {
    if (execution.kind !== "project" || !order.projectScope || !currentOrder.projectScope || !("projectId" in plan) || !("projectId" in currentPlan)
      || plan.projectId !== execution.reference.projectId || currentPlan.projectId !== plan.projectId || order.projectScope.projectId !== plan.projectId
      || currentOrder.projectScope.projectId !== plan.projectId || plan.configurationRevision !== order.projectScope.configurationRevision
      || currentPlan.configurationRevision !== currentOrder.projectScope.configurationRevision || execution.reference.planId !== plan.id
      || execution.reference.planVersion !== plan.version || execution.reference.orderId !== order.id || execution.reference.flowId !== origin.flowId
      || !contractFlowIds(ProjectPlanSchema.parse(plan), order.id).includes(origin.flowId) || !contractFlowIds(ProjectPlanSchema.parse(currentPlan), order.id).includes(origin.flowId)) return undefined;
  } else if (!("orderId" in plan) || !("orderId" in currentPlan) || plan.orderId !== order.id || currentPlan.orderId !== order.id
    || kind === "plan" && (plan.enterpriseId !== origin.enterpriseId || currentPlan.enterpriseId !== origin.enterpriseId || order.projectScope)) return undefined;

  const commissionId = execution.kind === "commission" ? execution.commissionId : execution.kind === "project"
    ? execution.reference.basis.kind === "commission" ? execution.reference.basis.id : undefined : execution.reference.commission?.id;
  const commissionVersion = execution.kind === "commission" ? execution.commissionVersion : execution.kind === "project"
    ? execution.reference.basis.kind === "commission" ? execution.reference.basis.version : undefined : execution.reference.commission?.version;
  let commission: ReturnType<typeof CommissionSchema.parse> | undefined, currentCommission: typeof commission;
  if (commissionId) {
    const originalRevision = origin.commissionRevision;
    if (!originalRevision) return undefined;
    const raw = await read(() => plans.version("commission", commissionId, originalRevision)), current = await read(() => plans.get("commission", commissionId));
    if (!raw || !current) return undefined;
    commission = CommissionSchema.parse(raw); currentCommission = CommissionSchema.parse(current);
    const saved = await read(() => plans.version("commission", commissionId, currentCommission!.revision));
    if (!saved || snapshot(saved) !== snapshot(currentCommission) || commission.revision !== origin.commissionRevision
      || [commission, currentCommission].some(value => value.id !== commissionId || value.tenantId !== tenantId || value.orderId !== origin.orderId
        || value.enterpriseId !== origin.enterpriseId || value.planId !== origin.planId || value.segmentId !== origin.segmentId || value.version !== commissionVersion
        || !value.issuedAt || value.state === "draft" || (value.supplierEnterpriseId ?? value.enterpriseId) !== booking.enterpriseId
        || value.arrangement === "delegated" && value.supplier?.linkedEnterpriseId !== booking.enterpriseId)) return undefined;
    if (kind === "project_plan" && (!commission.projectScope || !currentCommission.projectScope
      || snapshot(commission.projectScope) !== snapshot(order.projectScope && { projectId: order.projectScope.projectId, mode: order.projectScope.mode,
        scopeId: order.projectScope.scopeId, scopeRevision: order.projectScope.scopeRevision, configurationRevision: order.projectScope.configurationRevision })
      || snapshot(currentCommission.projectScope) !== snapshot(commission.projectScope))) return undefined;
  } else if (origin.commissionRevision !== undefined || booking.enterpriseId !== origin.enterpriseId && kind !== "reverse_plan") return undefined;
  if (execution.kind === "reverse") {
    const ref = execution.reference, confirmed = await read(() => plans.version("reverse_plan", ref.planId, ref.confirmedRevision));
    const result = await read(() => plans.operation(ref.confirmationOperationId));
    if (!confirmed || result.status !== "recorded" || ref.planId !== origin.planId || ref.planVersion !== origin.planVersion || ref.orderId !== origin.orderId
      || confirmed.id !== ref.planId || confirmed.revision !== ref.confirmedRevision || confirmed.tenantId !== tenantId || confirmed.orderId !== origin.orderId
      || confirmed.confirmedOperationId !== ref.confirmationOperationId || confirmed.source.sourceHash !== ref.sourceHash || confirmed.source.pickupId !== ref.pickupId
      || [plan, currentPlan].some(value => !("direction" in value) || value.source.sourceHash !== ref.sourceHash
        || value.source.pickupId !== ref.pickupId || value.confirmedOperationId !== ref.confirmationOperationId)
      || result.receipt.operationId !== ref.confirmationOperationId || !result.receipt.records.some(value => value.kind === "reverse_plan"
        && value.id === ref.planId && value.revision === ref.confirmedRevision && value.state === "confirmed")) return undefined;
    if (ref.commission) {
      const accepted = await read(() => plans.version("commission", ref.commission!.id, ref.commission!.acceptedRevision));
      const result = await read(() => plans.operation(ref.commission!.acceptanceOperationId));
      if (!accepted || result.status !== "recorded" || accepted.reverseAcceptance?.operationId !== ref.commission.acceptanceOperationId
        || accepted.reverseAcceptance.revision !== ref.commission.acceptedRevision || !result.receipt.records.some(value => value.kind === "commission"
          && value.id === accepted.id && value.revision === accepted.revision && value.state === "accepted")) return undefined;
    }
  }

  if (facts && (facts.scope.tenantId !== tenantId || facts.scope.contractId !== order.id || snapshot(facts.order) !== snapshot(currentOrder)
    || facts.commission && (facts.commission.id !== commissionId || !currentCommission || snapshot(facts.commission) !== snapshot(currentCommission)
      || facts.scope.enterpriseId !== booking.enterpriseId) || !facts.commission && facts.scope.enterpriseId !== currentOrder.enterpriseId))
    return fail("denied", "铁路父来源不属于当前原合同或受托范围");

  const historical = new Map<string, Waybill>(), current = new Map<string, Waybill>();
  const billMatches = (bill: Waybill) => bill.tenantId === tenantId && bill.orderId === origin.orderId && bill.enterpriseId === origin.enterpriseId
    && bill.operatorEnterpriseId === booking.enterpriseId && bill.planId === origin.planId && bill.segmentId === origin.segmentId && bill.flowId === origin.flowId
    && bill.mode === "rail" && bill.commissionId === (commissionId ?? null) && bill.commissionVersion === (commissionVersion ?? null)
    && (execution.kind === "project" ? snapshot(bill.projectExecution) === snapshot(execution.reference) && !bill.reverseExecution
      : execution.kind === "reverse" ? snapshot(bill.reverseExecution) === snapshot(execution.reference) && !bill.projectExecution : !bill.projectExecution && !bill.reverseExecution);
  const allocated = new Map<string, { bill: Waybill; digest: string }>();
  const assignments = [...request.assignments, ...currentRequest.assignments];
  for (const version of [request, currentRequest]) if (new Set(version.assignments.map(value => `${value.operationId}:${value.waybillId}`)).size !== version.assignments.length) return undefined;
  for (const assignment of assignments) {
    const key = `${assignment.operationId}:${assignment.waybillId}`, digest = assignmentKey(assignment);
    let original = allocated.get(key);
    if (original && original.digest !== digest) return undefined;
    if (!original) {
      const entry = currentRequest.history.find(value => value.operationId === assignment.operationId && value.action === "assign_waybill");
      const savedBooking = entry ? await bookingVersion(entry.bookingRevision) : undefined;
      const savedAssignment = savedBooking?.railwayRequest!.assignments.find(value => value.operationId === assignment.operationId && value.waybillId === assignment.waybillId);
      const operation = savedBooking ? await checkedBookingReceipt(savedBooking, assignment.operationId) : undefined;
      if (!operation || !savedAssignment || savedAssignment.state !== "allocated" || assignmentKey(savedAssignment) !== digest) return undefined;
      const ref = operation.records.find(value => value.kind === "waybill" && value.id === assignment.waybillId && value.revision === assignment.waybillRevision);
      const record = ref ? await exact(ref) : undefined;
      if (!record || record.kind !== "waybill" || record.value.updatedBy !== operation.actorId || !billMatches(record.value)
        || record.value.railwayService !== "bulk_request" || record.value.railwayBookingId !== booking.id || record.value.tripId !== assignment.tripId
        || snapshot(record.value.cargo.map(({ lineId, unit, quantity }) => ({ lineId, unit, quantity }))) !== snapshot(assignment.cargo)
        || snapshot(record.value.cargoReservationIds) !== snapshot(assignment.cargoReservationIds)) return undefined;
      const rawTrip = await read(() => waybills.version("trip", assignment.tripId, assignment.tripRevision));
      const allocation = savedBooking!.railwayRequest!.allocations.find(value => value.operationId === assignment.allocationOperationId);
      if (!rawTrip || !allocation) return undefined;
      const allocationEntry = currentRequest.history.find(value => value.operationId === allocation.operationId && value.action === "record_rail_allocation");
      const allocationBooking = allocationEntry ? await bookingVersion(allocationEntry.bookingRevision) : undefined;
      const originalAllocation = allocationBooking?.railwayRequest!.allocations.find(value => value.operationId === allocation.operationId);
      const allocationReceipt = allocationBooking ? await checkedBookingReceipt(allocationBooking, allocation.operationId) : undefined;
      if (!originalAllocation || !allocationReceipt) return undefined;
      // 分派/恢复会更新批复内容量ID集合；其余原批复字段须保持，不能借后来批复或当前班期。
      const { capacityReservationIds: _assigned, ...assignedAllocation } = allocation;
      const { capacityReservationIds: _original, ...allocationBasis } = originalAllocation;
      if (snapshot(assignedAllocation) !== snapshot(allocationBasis) || originalAllocation.userId !== allocationReceipt.actorId
        || originalAllocation.capacityReservationIds.some(id => !allocationReceipt.records.some(ref => ref.kind === "capacity" && ref.id === id))) return undefined;
      const trip = TripSchema.parse(rawTrip);
      if (trip.id !== assignment.tripId || trip.revision !== assignment.tripRevision || trip.tenantId !== tenantId || trip.enterpriseId !== booking.enterpriseId
        || trip.assignment.mode !== "rail" || snapshot(trip.assignment.schedule) !== snapshot(allocation.schedule)
        || new Set(assignment.wagons.map(value => `${value.id}:${value.version}`)).size !== assignment.wagons.length
        || assignment.wagons.some(wagon => trip.assignment.mode !== "rail" || !trip.assignment.wagons.some(value => snapshot(value) === snapshot(wagon)))) return undefined;
      // 预留ID在同号准确Booking/Waybill内逐项相符；来源未带预留修订，不猜第1版或拿当前版替历史。
      if (new Set(assignment.cargoReservationIds).size !== assignment.cargoReservationIds.length
        || assignment.cargoReservationIds.some(id => !savedBooking!.railwayRequest!.reservationIds.includes(id))) return undefined;
      original = { bill: record.value, digest }; allocated.set(key, original);
    }
    if (request.assignments.some(value => value.operationId === assignment.operationId && value.waybillId === assignment.waybillId))
      historical.set(`${original.bill.id}:${original.bill.revision}`, original.bill);
    if (assignment.state === "restored") {
      const entry = currentRequest.history.find(value => value.operationId === assignment.restoredOperationId && ["unload_waybill", "cancel_waybill"].includes(value.action));
      const savedBooking = entry ? await bookingVersion(entry.bookingRevision) : undefined;
      const restored = savedBooking?.railwayRequest!.assignments.find(value => value.operationId === assignment.operationId && value.waybillId === assignment.waybillId);
      const operation = savedBooking && assignment.restoredOperationId ? await checkedBookingReceipt(savedBooking, assignment.restoredOperationId) : undefined;
      const ref = operation?.records.find(value => value.kind === "waybill" && value.id === assignment.waybillId);
      const record = ref ? await exact(ref) : undefined;
      if (!restored || snapshot(restored) !== snapshot(assignment) || !assignment.restoredAt || !operation || !record || record.kind !== "waybill"
        || record.value.revision <= original.bill.revision || record.value.updatedBy !== operation.actorId || !billMatches(record.value)) return undefined;
      if (request.assignments.some(value => snapshot(value) === snapshot(assignment))) historical.set(`${record.value.id}:${record.value.revision}`, record.value);
    } else if (assignment.restoredOperationId !== null || assignment.restoredAt !== null) return undefined;
  }
  for (const ref of receipt.records.filter(value => value.kind === "waybill")) {
    const record = await exact(ref);
    if (!record || record.kind !== "waybill" || !billMatches(record.value) || !assignments.some(value => value.waybillId === record.value.id)) return undefined;
    historical.set(`${record.value.id}:${record.value.revision}`, record.value);
  }
  for (const id of new Set(assignments.map(value => value.waybillId))) {
    const raw = await read(() => waybills.get("waybill", id)); if (!raw) return undefined;
    const bill = WaybillSchema.parse(raw), saved = await read(() => waybills.version("waybill", id, bill.revision));
    if (!saved || snapshot(saved) !== snapshot(bill) || !billMatches(bill) || [...historical.values()].some(value => value.id === id && value.revision > bill.revision)) return undefined;
    const active = currentRequest.assignments.filter(value => value.waybillId === id && value.state === "allocated");
    if (active.length > 1 || active.some(value => bill.railwayService !== "bulk_request" || bill.railwayBookingId !== booking.id || bill.tripId !== value.tripId)) return undefined;
    current.set(id, bill);
  }
  if (!historical.size && !facts) return undefined;
  if (snapshot(await read(() => waybills.get("booking", booking.id))) !== snapshot(currentBooking)
    || snapshot(await read(() => orders.get("order", order.id))) !== snapshot(currentOrder) || snapshot(await read(() => readPlan())) !== snapshot(currentPlan)
    || currentCommission && snapshot(await read(() => plans.get("commission", currentCommission!.id))) !== snapshot(currentCommission))
    return fail("revision_conflict", "铁路当前父来源或分派在返回前变化");
  assert();
  return { historical: [...historical.values()], current: [...current.values()], parent: { type: "rail_request", bookingId: booking.id,
    originalRevision: booking.revision, currentRevision: currentBooking.revision, source: origin, scopeBound: Boolean(facts),
    order: { originalRevision: order.revision, currentRevision: currentOrder.revision },
    plan: { kind, originalRevision: plan.revision, currentRevision: currentPlan.revision, version: plan.version },
    commission: commission && currentCommission ? { id: commission.id, originalRevision: commission.revision, currentRevision: currentCommission.revision, version: commission.version } : null } };
}

/** 阶段从同一原订舱的事实导出；批复是分批记录，同发生时间冲突不以录入先后覆盖。 */
import { compare } from "../../billing/decimal";
import { sumQuantity } from "../../transport-plans/rules";
import type { Booking } from "../booking-contracts";
import { CustomerRailwayRequest, type RailwayRequest, type RailwayRequestAction } from "./contracts";

export function railwayObservation(request: RailwayRequest) {
  const submission = request.submission;
  const related = request.observations.filter(value => submission && value.provider === submission.provider && value.reference === submission.reference);
  const latestAt = related.reduce((at, value) => Date.parse(value.occurredAt) > Date.parse(at) ? value.occurredAt : at, submission?.submittedAt ?? "1970-01-01T00:00:00.000Z");
  const latest = related.filter(value => Date.parse(value.occurredAt) === Date.parse(latestAt)), statuses = new Set(latest.map(value => value.status));
  return { value: latest.at(-1), conflict: statuses.size > 1 };
}
export function railwayAllocation(request: RailwayRequest, operationId?: string) {
  const observed = railwayObservation(request);
  if (observed.conflict || observed.value?.status !== "approved") return undefined;
  return operationId ? request.allocations.find(value => value.operationId === operationId) : request.allocations.at(-1);
}
export function railwayLoading(request: RailwayRequest, waybillId: string) {
  return request.loadings.filter(value => value.waybillId === waybillId).at(-1);
}
export function railwayFullyAllocated(request: RailwayRequest) {
  const active = request.assignments.filter(value => value.state === "allocated");
  return request.goods.lines.every(line => compare(sumQuantity(active.flatMap(value => value.cargo).filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity),
    sumQuantity(request.goods.lines.filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity)) === 0);
}
export function railwayRequestPhase(request?: RailwayRequest) {
  if (!request) return "not_started" as const;
  const observed = railwayObservation(request);
  if (observed.conflict || observed.value?.status === "unknown") return "unknown" as const;
  if (observed.value?.status === "cancel_requested") return "cancel_requested" as const;
  if (observed.value?.status === "cancelled") return "cancelled" as const;
  if (observed.value?.status === "rejected") return "rejected" as const;
  const active = request.assignments.filter(value => value.state === "allocated"), loadings = active.map(value => railwayLoading(request, value.waybillId));
  if (loadings.some(value => value?.assessment === "needs_review")) return "loading_needs_review" as const;
  if (active.length && loadings.every(value => Boolean(value))) return railwayFullyAllocated(request) ? "loading_documented" as const : "partially_loaded" as const;
  if (loadings.some(value => Boolean(value))) return "partially_loaded" as const;
  if (active.length) return railwayFullyAllocated(request) ? "allocated" as const : "partially_allocated" as const;
  if (railwayAllocation(request)) return "allocation_confirmed" as const;
  if (observed.value?.status === "approved") return "awaiting_allocation" as const;
  if (request.submission) return "submitted_95306" as const;
  return request.internalPlan ? "internal_plan" as const : "goods_arrived" as const;
}
export function railwayBookingState(request: RailwayRequest): Booking["state"] {
  const phase = railwayRequestPhase(request), active = request.assignments.some(value => value.state === "allocated");
  if (phase === "unknown") return "unknown";
  if (phase === "cancel_requested") return "cancel_requested";
  if (phase === "rejected" || phase === "cancelled") return active ? "unknown" : phase;
  if (active && railwayFullyAllocated(request)) return "allocated";
  if (railwayAllocation(request)) return "confirmed";
  return request.submission ? "pending_external" : "submitted";
}
export function railwayCustomerProgress(booking: Booking) {
  const request = booking.railwayRequest;
  if (!request) throw new Error("原订舱没有铁路请车进度");
  const active = request.assignments.filter(value => value.state === "allocated");
  return CustomerRailwayRequest.parse({ bookingId: booking.id, revision: booking.revision, number: request.number, orderId: request.source.orderId,
    bookingState: booking.state,
    phase: railwayRequestPhase(request), reasons: railwayObservation(request).conflict ? ["原申请同时间结果冲突，等待原号核对"] : [],
    goodsOccurredAt: request.goods.occurredAt, internalPlanNumber: request.internalPlan?.number ?? null, submissionReference: request.submission?.reference ?? null,
    requestedWagonType: request.internalPlan?.wagonType ?? null, requestedWagons: request.internalPlan?.requestedWagons ?? null,
    allocations: request.allocations.map(value => ({ reference: value.allocationReference, confirmedAt: value.confirmedAt, wagonType: value.wagonType, confirmedWagons: value.confirmedWagons })),
    loadings: active.flatMap(value => { const loaded = railwayLoading(request, value.waybillId); return loaded ? [{ waybillId: loaded.waybillId, occurredAt: loaded.occurredAt,
      reportedWagons: loaded.reportedWagons, assessment: loaded.assessment, railwayDocumentNumber: loaded.document.number }] : []; }) });
}
export function isRailwayRequestAction(action: string): action is RailwayRequestAction {
  return ["create_rail_request", "record_rail_arrival", "record_rail_plan", "submit_rail_request", "observe_rail_request", "record_rail_allocation", "record_rail_loading", "request_rail_cancellation", "release_rail_request"].includes(action);
}

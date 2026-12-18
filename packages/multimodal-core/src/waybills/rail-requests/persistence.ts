/** 请车、实际配载和恢复在原订舱历史内固定；本文件不保存收据或启动另一个事务。 */
import { BookingSchema, type Booking } from "../booking-contracts";
import type { WaybillsWorkflow } from "../context";
import type { WaybillsContext } from "../ports";
import { RailwayRequest, type RailwayRequestAction } from "./contracts";
import { railwayBookingState, railwayRequestPhase } from "./facts";
import { planConflict } from "../../transport-plans/rules";

export async function saveRailwayBookingIn(workflow: WaybillsWorkflow, context: WaybillsContext, booking: Booking,
  request: RailwayRequest, operationId: string, action: RailwayRequest["history"][number]["action"], evidence: string,
  extra: Partial<Pick<Booking, "capacityReservationIds" | "cancellationEvidence">> = {}) {
  const stamp = workflow.stamp(context, booking.enterpriseId, booking), computed = railwayBookingState(request),
    state = ["cancel_waybill", "unload_waybill"].includes(action) && ["rejected", "cancelled"].includes(computed) ? "unknown" : computed;
  const value = BookingSchema.parse({ ...booking, ...stamp, ...extra, state, linkedWaybillId: null, evidence,
    railwayRequest: RailwayRequest.parse({ ...request, history: [...request.history, { operationId, action, userId: context.access.userId,
      recordedAt: stamp.updatedAt, bookingRevision: stamp.revision }] }),
    ...(state === "rejected" ? { failureOperation: { operationId, bookingId: booking.id, bookingRevision: stamp.revision } } : {}) });
  await context.store.waybills.save({ kind: "booking", value }, booking.revision); return value;
}
export async function railwayStageEventIn(workflow: WaybillsWorkflow, context: WaybillsContext, value: Booking,
  operationId: string, action: RailwayRequestAction, evidence: string) {
  const events = workflow.dependencies.railwayRequests?.events, request = value.railwayRequest;
  if (!events || !request) planConflict("原铁路阶段消息参加者尚未装配，本次资料及预留未提交");
  await events.appendIn(context, { tenantId: value.tenantId, enterpriseId: request.source.enterpriseId, actorEnterpriseId: value.enterpriseId,
    orderId: request.source.orderId, requesterUserId: value.requesterUserId, operationId, action,
    record: { kind: "booking", id: value.id, revision: value.revision, state: value.state }, phase: railwayRequestPhase(request),
    occurredAt: value.updatedAt, evidence });
}

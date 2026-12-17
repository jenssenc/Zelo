/** 关联成团条件只消费原铁路明确拒绝及已释放事实；部分配车、未知或仍有实际责任不能形成整份失败。 */
import { OriginalBookingFailure, type Booking, type BookingContractSnapshot } from "../booking-contracts";
import type { WaybillsWorkflow } from "../context";
import type { WaybillsContext } from "../ports";
import { planConflict } from "../../transport-plans/rules";
import { ObserveRailRequest, ReleaseRailRequest } from "./contracts";
import { railwayObservation } from "./facts";
import { railwayCargoFactsIn } from "./cargo";
import { assertRailwayReceiptIn } from "./receipts";
import { railwayBookingScopeIn, railwayOperationFingerprint } from "./source";

export async function originalRailwayFailureIn(workflow: WaybillsWorkflow, context: WaybillsContext, reference: {
  operationId: string; bookingId: string; bookingRevision: number }, booking: Booking, source: BookingContractSnapshot & { requestOperationId: string }) {
  const operation = await context.store.waybills.operation(reference.operationId);
  if (operation.status === "absent") return null;
  if (operation.status !== "recorded") planConflict("铁路失败原号被其他办理占用");
  const original = await context.store.waybills.version("booking", booking.id, reference.bookingRevision), before = reference.bookingRevision > 1
    ? await context.store.waybills.version("booking", booking.id, reference.bookingRevision - 1) : undefined;
  if (!original?.railwayRequest || !before?.railwayRequest || booking.state !== "rejected" || original.state !== "rejected"
    || booking.revision !== reference.bookingRevision || JSON.stringify(booking.failureOperation) !== JSON.stringify(reference)
    || original.tenantId !== booking.tenantId || original.enterpriseId !== booking.enterpriseId || original.requesterUserId !== booking.requesterUserId
    || JSON.stringify(original.contractSource) !== JSON.stringify(source) || JSON.stringify(before.contractSource) !== JSON.stringify(source)
    || original.railwayRequest.assignments.some(value => value.state === "allocated")) planConflict("所选原号不是原铁路申请已解除占用的完整拒绝结果");
  const observed = railwayObservation(original!.railwayRequest!), receipt = operation.receipt;
  if (observed.conflict || observed.value?.status !== "rejected" || !["observe_rail_request", "release_rail_request"].includes(receipt.action)
    || receipt.actorId !== original!.updatedBy || receipt.requesterUserId !== booking.requesterUserId || receipt.enterpriseId !== booking.enterpriseId
    || receipt.records[0]?.kind !== "booking" || receipt.records[0].id !== booking.id || receipt.records[0].revision !== original!.revision
    || receipt.records[0].state !== "rejected") planConflict("铁路失败缺少原明确拒绝及本次订舱结果收据");
  const actual = observed.value!, action = receipt.action as "observe_rail_request" | "release_rail_request", command = action === "observe_rail_request"
    ? ObserveRailRequest.parse({ operationId: reference.operationId, expectedRevision: before!.revision, provider: actual.provider, reference: actual.reference,
      occurredAt: actual.occurredAt, status: "rejected", evidence: actual.evidence })
    : ReleaseRailRequest.parse({ operationId: reference.operationId, expectedRevision: before!.revision, evidence: original!.evidence });
  if (action === "observe_rail_request" ? actual.operationId !== reference.operationId
    || original!.railwayRequest!.observations.length !== before!.railwayRequest!.observations.length + 1
    || JSON.stringify(original!.railwayRequest!.observations.slice(0, -1)) !== JSON.stringify(before!.railwayRequest!.observations)
    : JSON.stringify(original!.railwayRequest!.observations) !== JSON.stringify(before!.railwayRequest!.observations)) planConflict("铁路拒绝或后继释放没有沿同一原外部事实");
  if (receipt.fingerprint !== railwayOperationFingerprint({ ...context.principal, subjectId: original!.updatedBy, audience: "operator" }, booking.enterpriseId, action, booking.id, command))
    planConflict("铁路原失败命令指纹不符");
  await assertRailwayReceiptIn(context, receipt);
  const sourceOperation = await context.store.waybills.operation(actual.operationId);
  if (sourceOperation.status !== "recorded" || sourceOperation.receipt.action !== "observe_rail_request") planConflict("原铁路拒绝观察收据缺失");
  await assertRailwayReceiptIn(context, sourceOperation.receipt);
  const scope = await railwayBookingScopeIn(workflow, context, booking, "read"), facts = await railwayCargoFactsIn(workflow, context, scope);
  if (facts.reservations.some(value => value.bookingId === booking.id && value.state !== "released")
    || (await context.store.waybills.capacities({ bookingId: booking.id })).some(value => value.state !== "released")) planConflict("原拒绝仍有未核明的货物或班期占用");
  return OriginalBookingFailure.parse({ ...reference, tenantId: booking.tenantId, enterpriseId: booking.enterpriseId, requesterUserId: booking.requesterUserId,
    contractSource: source, reason: "external_rejected", occurredAt: actual.occurredAt, evidence: actual.evidence,
    external: { status: "rejected", provider: actual.provider, reference: actual.reference, occurredAt: actual.occurredAt, recordedAt: actual.recordedAt, evidence: actual.evidence } });
}

/** 运单、资源占用参加唯一Core事务；货物只通过MM06，安全只通过MM18，事件只交原消息参加者。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { PlansAccess, PlansStore } from "../transport-plans/ports";
import type { OrdersDependencies } from "../orders/ports";
import type { ResourceSafetyRepository } from "../resource-safety/ports";
import type { CapacityReservation, CarrierDocument, Trip, Waybill, WaybillPermission, WaybillReceipt, WaybillRecord, WaybillRecordKind, WaybillRecordOf, WaybillsQuery } from "./contracts";
import type { Booking, BookingQuery } from "./booking-contracts";
import type { MultimodalProjectPlansService } from "../transport-plans/project-service";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { HandoversRepository } from "../handovers/ports";
import type { ContainersRepository } from "../handovers/containers/ports";
import type { RailwayRequestsDependencies } from "./rail-requests/ports";

export type WaybillsStore = PlansStore & { waybills: WaybillsRepository; resourceSafety: ResourceSafetyRepository;
  handovers?: Pick<HandoversRepository, "records" | "version" | "operation">;
  containers?: Pick<ContainersRepository, "bindings" | "get"> };
export type WaybillsAccess = PlansAccess & { waybillPermissions: readonly WaybillPermission[] };
export interface WaybillsContext { store: WaybillsStore; access: WaybillsAccess; principal: CorePrincipal }
export interface WaybillsExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: WaybillPermission }, work: (store: WaybillsStore, access: WaybillsAccess) => Promise<Result>): Promise<Result>;
}
export interface StoredWaybillReceipt extends WaybillReceipt { actorId: string; fingerprint: string }
export type WaybillOperation = { status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredWaybillReceipt };
export type WaybillPageQuery = WaybillsQuery & { recordId?: string | null; projectId?: string; region?: string; numberContains?: string };
export interface WaybillsRepository {
  get<Kind extends WaybillRecordKind>(kind: Kind, id: string): Promise<WaybillRecordOf<Kind> | undefined>;
  version<Kind extends WaybillRecordKind>(kind: Kind, id: string, revision: number): Promise<WaybillRecordOf<Kind> | undefined>;
  page(enterpriseId: string, query: WaybillPageQuery): Promise<{ rows: WaybillRecord[]; total: number }>;
  waybills(filter: { orderId?: string; tripId?: string; commissionId?: string; planId?: string; projectId?: string }): Promise<Waybill[]>;
  capacities(filter: { targetIds?: readonly string[]; tripId?: string; waybillId?: string; bookingId?: string }): Promise<CapacityReservation[]>;
  /** 仅核本页已结束趟次的原发运、释放记录。旧仓储未提供时不能推定空载。 */
  tripReceipts?(enterpriseId: string, tripIds: readonly string[]): Promise<WaybillReceipt[]>;
  bookings(userId: string, query: BookingQuery): Promise<{ rows: Booking[]; total: number }>;
  documents(filter: { waybillId?: string; parentDocumentId?: string }): Promise<CarrierDocument[]>;
  save(record: WaybillRecord, expectedRevision: number): Promise<void>;
  lockResources(ids: readonly string[]): Promise<void>;
  operation(operationId: string): Promise<WaybillOperation>;
  saveReceipt(receipt: StoredWaybillReceipt): Promise<void>;
}
export interface WaybillsEvent { tenantId: string; enterpriseId: string; actorEnterpriseId: string; operatorEnterpriseId: string; orderId: string;
  operationId: string; type: "waybill_assigned" | "waybill_loaded" | "waybill_departed" | "waybill_arrived" | "waybill_cancelled";
  record: { kind: "waybill"; id: string; revision: number; state: string }; evidence: string; occurredAt: string }
export interface WaybillsDependencies extends Pick<OrdersDependencies, "payments" | "trunkFormation"> {
  railwayRequests?: RailwayRequestsDependencies;
  projects?: Pick<MultimodalProjectPlansService, "execution" | "workflow">;
  reverseTransport?: Pick<MultimodalTransportPlansService, "reverseExecution">;
  events?: { appendIn(context: WaybillsContext, event: WaybillsEvent): Promise<void> };
  /** MM08沿同一原事务核场站交接及作业实绩；无场站实收的首接货物仍由既有数量门槛管理。 */
  handovers?: { assertLoadIn(context: WaybillsContext, waybill: Waybill, occurredAt: string): Promise<void> };
  containers?: {
    assertLoadIn(context: WaybillsContext, waybill: Waybill, occurredAt: string): Promise<void>;
    assertDepartIn(context: WaybillsContext, trip: Trip): Promise<void>;
  };
  bookingEvents?: { appendIn(context: WaybillsContext, event: BookingEvent): Promise<void> };
}
export interface BookingEvent { tenantId: string; enterpriseId: string; requesterUserId: string; operationId: string;
  type: "booking_requested" | "booking_offered" | "booking_responded" | "booking_external_recorded" | "booking_cancel_requested" | "booking_cancelled" | "booking_rejected" | "booking_allocated" | "booking_restored";
  record: { kind: "booking"; id: string; revision: number; state: Booking["state"] }; evidence: string; occurredAt: string }
export function waybillAuditProjection(receipt: StoredWaybillReceipt) {
  const record = receipt.records[0]; return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: `multimodal-${record.kind}`, targetId: record.id, revision: record.revision, state: record.state, fingerprint: receipt.fingerprint, action: receipt.action };
}

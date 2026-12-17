/** MM08参加原事务、数量仓储和操作收据；公共节点不归企业，实际经营关系从原合同及委托取得。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { WaybillsAccess, WaybillsStore } from "../waybills/ports";
import type { Handover, HandoverPermission, HandoverRecord, HandoverRecordKind, HandoverRecordOf, HandoversQuery, HandoversReceipt } from "./contracts";
import type { WaybillsWorkflow } from "../waybills/context";
import type { WaybillLifecycle } from "../waybills/lifecycle";
import type { MultimodalProjectPlansService } from "../transport-plans/project-service";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { HandoverWeighingDocuments } from "./weighing/ports";
import type { ContainersRepository } from "./containers/ports";
export type HandoversAccess = WaybillsAccess & { handoverPermissions: readonly HandoverPermission[] };
export type HandoversStore = WaybillsStore & { handovers: HandoversRepository;
  containers?: Pick<ContainersRepository, "bindings"> & Partial<Pick<ContainersRepository, "get" | "seals">> };
export interface HandoversContext { store: HandoversStore; access: HandoversAccess; principal: CorePrincipal }
export interface HandoversExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: HandoverPermission }, work: (store: HandoversStore, access: HandoversAccess) => Promise<Result>): Promise<Result>;
}
export interface StoredHandoversReceipt extends HandoversReceipt { actorId: string; fingerprint: string }
export interface HandoversRepository {
  get<Kind extends HandoverRecordKind>(kind: Kind, id: string): Promise<HandoverRecordOf<Kind> | undefined>;
  version<Kind extends HandoverRecordKind>(kind: Kind, id: string, revision: number): Promise<HandoverRecordOf<Kind> | undefined>;
  page(enterpriseId: string, query: HandoversQuery): Promise<{ rows: HandoverRecord[]; total: number }>;
  records<Kind extends HandoverRecordKind>(orderId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]>;
  projectRecords<Kind extends "handover" | "stay" | "task">(projectId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]>;
  stationRecords<Kind extends "stay" | "task">(stationId: string, kind: Kind): Promise<HandoverRecordOf<Kind>[]>;
  /** 只用于本租户人员/设备交叉占用核对，不作为跨企业列表出口。 */
  activeTasks(): Promise<HandoverRecordOf<"task">[]>;
  save(record: HandoverRecord, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredHandoversReceipt }>;
  saveReceipt(receipt: StoredHandoversReceipt): Promise<void>;
}
export interface HandoverEvent { tenantId: string; enterpriseId: string; actorEnterpriseId: string; operatorEnterpriseId: string; receiverEnterpriseId: string | null;
  orderId: string | null; operationId: string; type: "pickup_handover_correction_requested" | "pickup_handover_correction_rejected" | "pickup_handover_correction_withdrawn" | "pickup_handover_reversed" | "pickup_handover_submitted" | "pickup_handover_confirmed" | "pickup_handover_rejected" | "pickup_handover_withdrawn" | "handover_submitted" | "handover_confirmed" | "handover_rejected" | "handover_withdrawn" | "handover_correction_requested" | "handover_correction_rejected" | "handover_correction_withdrawn" | "handover_reversed" | "cargo_quality_recorded" | "station_task_scheduled" | "station_task_updated";
  record: HandoversReceipt["records"][number]; evidence: string; occurredAt: string }
export interface HandoversDependencies {
  weighingDocuments?: HandoverWeighingDocuments;
  waybills?: Pick<WaybillsWorkflow, "basis">;
  directLoad?: Pick<WaybillLifecycle, "inspectDirectLoadTargetIn" | "loadDirectIn">;
  projects?: Pick<MultimodalProjectPlansService, "execution" | "handovers" | "workflow">;
  reverseTransport?: Pick<MultimodalTransportPlansService, "reverseExecution">;
  events?: { appendIn(context: HandoversContext, event: HandoverEvent): Promise<void> };
}
export function handoversAuditProjection(receipt: StoredHandoversReceipt) {
  const record = receipt.records[0]; return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: `multimodal-${record.kind}`, targetId: record.id, revision: record.revision, state: record.state, fingerprint: receipt.fingerprint, action: receipt.action };
}

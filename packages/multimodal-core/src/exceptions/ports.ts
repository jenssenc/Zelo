/** 只参加原Core事务/数量仓储/操作表；消息与逆向运输必须由真实同事务业务参加者提供。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { HandoversAccess, HandoversStore } from "../handovers/ports";
import type { MultimodalOrdersService } from "../orders/service";
import type { WaybillsWorkflow } from "../waybills/context";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { Delivery, DeliveryProxy, DeliveryProxyDocumentStatus, Disposition, ExceptionPermission, ExceptionRecord, ExceptionRecordKind, ExceptionRecordOf, OperatorExceptionsQuery, ExceptionsReceipt } from "./contracts";
import type { InsurancePolicy } from "./insurance-contracts";
import type { ClaimFeeBasis, ClaimFinanceStatus } from "./claim-contracts";
export type ExceptionsStore = HandoversStore & { exceptions: ExceptionsRepository };
export type ExceptionsAccess = HandoversAccess & { exceptionPermissions: readonly ExceptionPermission[] };
export interface ExceptionsContext { principal: CorePrincipal; store: ExceptionsStore; access: ExceptionsAccess }
export interface ExceptionsExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: ExceptionPermission | "orders:self" },
    work: (store: ExceptionsStore, access: ExceptionsAccess) => Promise<Result>): Promise<Result>;
}
export interface StoredExceptionsReceipt extends ExceptionsReceipt { actorId: string; fingerprint: string }
export interface IncidentPageQuery {
  recordId: string | null; offset: number; limit: number; from?: string; until?: string;
  orderId?: string; waybillId?: string; state?: ExceptionRecordOf<"incident">["state"]; category?: ExceptionRecordOf<"incident">["category"];
}
export interface ExceptionsRepository {
  get<K extends ExceptionRecordKind>(kind: K, id: string): Promise<ExceptionRecordOf<K> | undefined>;
  version<K extends ExceptionRecordKind>(kind: K, id: string, revision: number): Promise<ExceptionRecordOf<K> | undefined>;
  records<K extends ExceptionRecordKind>(orderId: string, kind: K): Promise<ExceptionRecordOf<K>[]>;
  policies(orderId: string, projectId: string | null): Promise<InsurancePolicy[]>;
  operationsIncidents?(enterpriseId: string, query: IncidentPageQuery):
    Promise<{ rows: ExceptionRecordOf<"incident">[]; total: number }>;
  page(query: OperatorExceptionsQuery, operatorEnterpriseId?: string, drafts?: { userId: string; enterpriseId: string | null }): Promise<{ rows: ExceptionRecord[]; total: number }>;
  save(record: ExceptionRecord, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredExceptionsReceipt }>;
  saveReceipt(receipt: StoredExceptionsReceipt): Promise<void>;
}
export interface ExceptionEvent { tenantId: string; enterpriseId: string; actorEnterpriseId: string | null; orderId: string; requesterUserId: string; projectId?: string;
  operationId: string; type: "delivery_offered" | "delivery_proxy_recorded" | "delivery_proxy_disputed" | "delivery_confirmed" | "delivery_cancelled" | "incident_reported" | "incident_resolved" | "disposition_proposed" | "disposition_withdrawn" | "disposition_decided" | "reverse_return_handed_over" | "disposition_executed" | "change_submitted" | "change_withdrawn" | "change_responded" | "change_agreement_offered" | "change_agreement_decided" | "change_contract_applied" | "change_commissions_applied" | "policy_documented" | "policy_cancelled" | "claim_submitted" | "claim_offered" | "claim_decided" | "claim_closed" | "emergency_recorded" | "emergency_decided" | "emergency_closed";
  record: ExceptionsReceipt["records"][number]; occurredAt: string; evidence: string }
export interface ExceptionsDependencies {
  orders?: Pick<MultimodalOrdersService, "assertReadIn" | "workflow" | "projects" | "contractAdjustments">;
  /** 减量须先存原实施收据再返还权益，两者参加同一写事务。 */
  reductionBenefits?: Pick<ReturnType<typeof import("../benefits/contract-reduction").createContractReductionBenefitParticipant>, "preview" | "afterReceiptIn">;
  waybills?: Pick<WaybillsWorkflow, "readBasisIn">;
  /** 原计划服务及真实执行观察；取消调用绑定同一Native，仍保存原计划操作并要求其当前权限。 */
  transportPlans?: Pick<MultimodalTransportPlansService, "workflow"> & Partial<Pick<MultimodalTransportPlansService, "reverseExecution">>;
  events?: { appendIn(context: ExceptionsContext, event: ExceptionEvent): Promise<void> };
  /** 原项目全部在箱关系的同Native只读核验；未接时不得把在箱货物当作起点散货交还。 */
  originReturnCargo?: { assertUnpackedIn(context: ExceptionsContext, order: import("../orders/contracts").Order): Promise<void> };
  /** 原MM10费用/收付只读投影；未连接须明确，异常模块不另建账。 */
  claimFinance?: { readIn(context: ExceptionsContext, basis: ClaimFeeBasis): Promise<ClaimFinanceStatus> };
  /** 原文件服务按proxy.receiptFileId核delivery_receipt/{proxy.recordedEnterpriseId}/{delivery.id}真实关联、active内容/摘要及当前ACL，持有版本至Native提交；说明文字不算文件关系。 */
  deliveryDocuments?: { readIn(context: ExceptionsContext, delivery: Delivery, proxy: DeliveryProxy): Promise<DeliveryProxyDocumentStatus> };
  /** 同事务只读核本处置的正式逆向安排：原签收分配、路径/承运人、费用依据、目的地与接收人；数量仍只由原cargo移动。 */
  reverseTransport?: {
    assertPickupIn(context: ExceptionsContext, disposition: Disposition, occurredAt: string, receipt?: NonNullable<Disposition["counterpartyReceipt"]>): Promise<void>;
    assertReturnIn(context: ExceptionsContext, disposition: Disposition, occurredAt: string, receipt?: NonNullable<Disposition["counterpartyReceipt"]>): Promise<void>;
  };
}
export function exceptionsAuditProjection(receipt: StoredExceptionsReceipt) {
  const first = receipt.records[0]; return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId,
    operationId: receipt.operationId, targetType: `multimodal-exception-${first.kind}`, targetId: first.id, revision: first.revision, state: first.state,
    action: receipt.action, fingerprint: receipt.fingerprint };
}

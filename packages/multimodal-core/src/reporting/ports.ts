/** 报表复用原事务、账务及票据；政府原权限只授读取和监管意见，不授企业期间财务写入。 */
import type { Enterprise } from "../contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest, MultimodalAccess, StoredReceipt } from "../service";
import type { SettlementRepository } from "../settlements/ports";
import type { BusinessReference } from "../settlements/contracts";
import type { InvoiceRepository } from "../invoices/ports";
import type { PerformancePolicy, PerformanceReview, PeriodData, ReportQuery, ReportReference, ReportSnapshot, ReportingPermission, ReportingQuery, ReportingResult, SupervisionCase, SupervisionCaseEvent, SupervisionNote } from "./contracts";
import type { ReportingDataset } from "./sources";
import type { CostTaxBasisReader } from "../settlements/charge-history";
import type { CostPeriodReader } from "../settlements/cost-periods/reporting";
import type { SupervisionTermsRepository } from "./supervision-submissions/ports";
import type { PeriodListQuery, ReplyWorkIndex, SupervisionReminder } from "./contracts";
export type SupervisionStepIndex = Pick<SupervisionCaseEvent, "tenantId" | "enterpriseId" | "caseId" | "caseRevision" | "kind" | "actorKind" | "createdAt">;
export interface ReportingRepository {
  /** 只比对原业务版本。费用是否齐备由原结算服务核定。 */
  periodSources?(enterpriseId: string, query: ReportQuery, businessIds: string[]): Promise<{ fingerprint: string; businessIds: string[] }>;
  periods(enterpriseId: string, query: PeriodListQuery): Promise<{ rows: PeriodData[]; total: number }>;
  period(enterpriseId: string, id: string): Promise<PeriodData | undefined>;
  confirmedPeriods(enterpriseId: string): Promise<PeriodData[]>;
  savePeriod(value: PeriodData, expectedRevision: number): Promise<void>;
  reports(enterpriseId: string, query: ReportingQuery): Promise<{ rows: ReportSnapshot[]; total: number }>;
  report(enterpriseId: string, id: string): Promise<ReportSnapshot | undefined>;
  appendReport(value: ReportSnapshot): Promise<void>;
  notes(enterpriseId: string, reference: ReportReference): Promise<SupervisionNote[]>;
  appendNote(value: SupervisionNote): Promise<void>;
  supervisionCases(enterpriseId: string, query: ReportingQuery): Promise<{ rows: SupervisionCase[]; total: number }>;
  supervisionBatch(enterpriseIds: readonly string[], offset: number, window?: Pick<ReportingQuery, "from" | "until">): Promise<SupervisionCase[]>;
  supervisionSteps(records: readonly Pick<SupervisionCase, "enterpriseId" | "id">[]): Promise<SupervisionStepIndex[]>;
  supervisionCase(enterpriseId: string, id: string): Promise<SupervisionCase | undefined>;
  replyAssignments(enterpriseId: string, caseIds: readonly string[]): Promise<ReplyWorkIndex[]>;
  reminders(enterpriseId: string, caseId: string): Promise<SupervisionReminder[]>;
  caseEvents(enterpriseId: string, caseId: string): Promise<SupervisionCaseEvent[]>;
  caseInboxTimes(record: SupervisionCase, steps: readonly SupervisionCaseEvent[]): Promise<ReadonlyMap<number, string>>;
  saveCase(value: SupervisionCase, event: SupervisionCaseEvent, expectedRevision: number): Promise<void>;
  performancePolicies(enterpriseId: string): Promise<PerformancePolicy[]>;
  appendPerformancePolicy(value: PerformancePolicy): Promise<void>;
  performanceReviews(enterpriseId: string, query: ReportingQuery): Promise<{ rows: PerformanceReview[]; total: number }>;
  performanceReview(enterpriseId: string, id: string): Promise<PerformanceReview | undefined>;
  appendPerformanceReview(value: PerformanceReview): Promise<void>;
}
export type ReportingAccess = EnterpriseAccess & import("./operations/access").PlatformOperationsReadAccess & Partial<Pick<MultimodalAccess,
  "reportingPermissions" | "supervisionSigner" | "settlementPermissions" | "invoicePermissions" | "orderPermissions" | "waybillPermissions" | "planPermissions" | "handoverPermissions" | "revalidate">>;
export type ReportingStoredReceipt = StoredReceipt & { reporting?: ReportingResult };
export interface ReportingStore extends EnterpriseRepository {
  settlements: SettlementRepository; invoices: InvoiceRepository; reporting: ReportingRepository;
  supervisionTerms?: SupervisionTermsRepository;
  receipt(operationId: string): Promise<ReportingStoredReceipt | undefined>;
  saveReceipt(value: ReportingStoredReceipt): Promise<void>;
}
export interface ReportingExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: ReportingPermission }, work: (store: ReportingStore, access: ReportingAccess) => Promise<Result>): Promise<Result>;
}
export type ReportingEnterpriseReader = (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => Promise<Enterprise>;
export interface ReportingContext { store: ReportingStore; access: ReportingAccess; enterprise: Enterprise }
export interface ReportingSources {
  supervisionEvent?(context: ReportingContext, operationId: string, record: SupervisionCase | SupervisionReminder): Promise<void>;
  replyOperator?(context: ReportingContext, userId: string): Promise<{ name: string; access: ReportingAccess } | undefined>;
  /** 读取原抵扣确认是否覆盖已知税额调整；缺来源不把旧登记额当作当前确定成本。 */
  costTaxBasis?: CostTaxBasisReader;
  /** 读取企业已核准的采购期间归属，和费用、调整、原抵扣一起校验。 */
  costPeriods?: CostPeriodReader;
  periodObligations?(context: ReportingContext, business: BusinessReference): Promise<{ fingerprint: string; missing: string[] }>;
  attachment(store: ReportingStore, access: ReportingAccess, enterpriseId: string, attachmentId: string): Promise<{
    tenantId: string; enterpriseId: string; attachmentId: string; fileName: string; sha256: string
  } | undefined>;
  dataset(store: ReportingStore, access: ReportingAccess, enterpriseIds: readonly string[], query: ReportQuery): Promise<ReportingDataset>;
  supervisionEnterprises(store: ReportingStore, access: ReportingAccess): Promise<readonly string[]>;
  reference(store: ReportingStore, access: ReportingAccess, reference: ReportReference): Promise<{
    tenantId: string; enterpriseId: string; reference: ReportReference; sourceVersion: string; fields: Array<{ label: string; value: string | null }>;
    attachments: Array<{ attachmentId: string; fileName: string }>
  } | undefined>;
}

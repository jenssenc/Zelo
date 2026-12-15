/** 原事务内的账务端口。运输、履约、变更和票据事实由唯一责任模块提供，不由客户端或模型补造。 */
import type { Enterprise } from "../contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest, StoredReceipt } from "../service";
import type { BillingCalculatedLine, BillingTotals } from "../billing/contracts";
import type { BenefitPreview } from "../benefits/contracts";
import type { PaymentOrderRepository, PaymentOrderSources } from "./payment-orders/ports";
import type { BusinessReference, Charge, ChargeAdjustment, Closeout, CloseoutDetails, CostAllocation, FeeSourceReference, LegalPartySnapshot,
  MoneyMovement, ReconciliationDraft, Refund, RevenueRecognition, SettlementAllocation, SettlementPermission, SettlementQuery, SettlementResult, Statement, TradeLink } from "./contracts";

export interface SettlementRepository {
  paymentOrders: PaymentOrderRepository;
  charges(enterpriseId: string, query: SettlementQuery): Promise<{ rows: Charge[]; total: number }>;
  charge(enterpriseId: string, id: string): Promise<Charge | undefined>;
  chargeBySource(enterpriseId: string, source: FeeSourceReference): Promise<Charge | undefined>;
  saveCharge(value: Charge, expectedRevision: number): Promise<void>;
  trade(id: string): Promise<TradeLink | undefined>;
  saveTrade(value: TradeLink): Promise<void>;
  adjustments(enterpriseId: string, chargeId: string): Promise<ChargeAdjustment[]>;
  adjustmentBySource(enterpriseId: string, chargeId: string, sourceId: string): Promise<ChargeAdjustment | undefined>;
  appendAdjustment(value: ChargeAdjustment): Promise<void>;
  revenues(enterpriseId: string, chargeId: string): Promise<RevenueRecognition[]>;
  revenue(enterpriseId: string, id: string): Promise<RevenueRecognition | undefined>;
  appendRevenue(value: RevenueRecognition): Promise<void>;
  movements(enterpriseId: string, query: SettlementQuery): Promise<{ rows: MoneyMovement[]; total: number }>;
  movement(enterpriseId: string, id: string): Promise<MoneyMovement | undefined>;
  movementByBankReference(enterpriseId: string, accountId: string, kind: MoneyMovement["kind"], bankReference: string): Promise<MoneyMovement | undefined>;
  saveMovement(value: MoneyMovement, expectedRevision: number): Promise<void>;
  allocations(enterpriseId: string, filter: { movementId?: string; chargeId?: string }): Promise<SettlementAllocation[]>;
  allocation(enterpriseId: string, id: string): Promise<SettlementAllocation | undefined>;
  appendAllocation(value: SettlementAllocation): Promise<void>;
  refunds(enterpriseId: string, query: SettlementQuery): Promise<{ rows: Refund[]; total: number }>;
  movementRefunds(enterpriseId: string, movementId: string): Promise<Refund[]>;
  refundsBySource(enterpriseId: string, sourceId: string): Promise<Refund[]>;
  refund(enterpriseId: string, id: string): Promise<Refund | undefined>;
  refundByResult(enterpriseId: string, accountId: string, resultReference: string): Promise<Refund | undefined>;
  saveRefund(value: Refund, expectedRevision: number): Promise<void>;
  statements(enterpriseId: string, query: SettlementQuery): Promise<{ rows: Statement[]; total: number }>;
  statement(enterpriseId: string, id: string): Promise<Statement | undefined>;
  statementsForCharge(enterpriseId: string, chargeId: string): Promise<Statement[]>;
  saveStatement(value: Statement, expectedRevision: number): Promise<void>;
  costs(enterpriseId: string, query: SettlementQuery): Promise<{ rows: CostAllocation[]; total: number }>;
  cost(enterpriseId: string, id: string): Promise<CostAllocation | undefined>;
  costReplacement(enterpriseId: string, id: string): Promise<CostAllocation | undefined>;
  costBySource(enterpriseId: string, sourceId: string): Promise<CostAllocation | undefined>;
  appendCost(value: CostAllocation): Promise<void>;
  businessCharges(enterpriseId: string, business: BusinessReference): Promise<Charge[]>;
  businessMovements(enterpriseId: string, business: BusinessReference): Promise<MoneyMovement[]>;
  businessCosts(enterpriseId: string, business: BusinessReference): Promise<CostAllocation[]>;
  closeouts(enterpriseId: string, business: BusinessReference): Promise<Closeout[]>;
  appendCloseout(value: Closeout): Promise<void>;
  reconciliationDrafts(enterpriseId: string, query: SettlementQuery): Promise<{ rows: ReconciliationDraft[]; total: number }>;
  reconciliationDraft(enterpriseId: string, id: string): Promise<ReconciliationDraft | undefined>;
  appendReconciliationDraft(value: ReconciliationDraft): Promise<void>;
}
export type SettlementAccess = EnterpriseAccess & import("../reporting/operations/access").PlatformOperationsReadAccess & { settlementPermissions?: readonly SettlementPermission[] };
export type SettlementStoredReceipt = StoredReceipt & { settlement?: SettlementResult };
export interface SettlementStore extends EnterpriseRepository {
  settlements: SettlementRepository;
  receipt(operationId: string): Promise<SettlementStoredReceipt | undefined>;
  saveReceipt(receipt: SettlementStoredReceipt): Promise<void>;
}
export interface SettlementExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: SettlementPermission }, work: (store: SettlementStore, access: SettlementAccess) => Promise<Result>): Promise<Result>;
}
export type SettlementEnterpriseReader = (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => Promise<Enterprise>;
export interface SettlementFeeFact {
  tenantId: string; enterpriseId: string; tradeId: string; source: FeeSourceReference; business: BusinessReference;
  direction: Charge["direction"]; counterpartyId: string; seller: LegalPartySnapshot; buyer: LegalPartySnapshot;
  segmentId: string | null; waybillId: string | null; jobId: string | null; billing: BillingCalculatedLine; benefits: BenefitPreview | null;
  amounts: BillingTotals; amountAuthority: "core_calculation" | "verified_external"; amountEvidence: string;
  occurredAt: string; dueAt: string; evidence: string; contractEffective: boolean;
  /** 原Order.projectScope的窄快照；缺失不得用当前项目配置补写历史费用。 */
  project?: import("./contracts").FinancialProjectSnapshot | null;
}
export interface SettlementAdjustmentFact {
  tenantId: string; enterpriseId: string; sourceId: string; chargeId: string; kind: ChargeAdjustment["kind"];
  amounts: BillingTotals; reason: string; evidence: string; occurredAt: string; state: "confirmed";
}
export interface SettlementPerformanceFact {
  tenantId: string; enterpriseId: string; chargeId: string; performanceId: string;
  maximumRecognizableNet: string; completedAt: string; evidence: string;
}
export interface SettlementRefundFact {
  tenantId: string; enterpriseId: string; movementId: string; sourceId: string; maximumRefundAmountForMovement: string; evidence: string; state: "confirmed";
}
export interface SettlementCloseoutFact {
  tenantId: string; enterpriseId: string; business: BusinessReference; fulfillmentComplete: boolean | null;
  documentsComplete: boolean | null; invoicesComplete: boolean | null; financialSourceComplete: boolean;
  reasons: string[]; sourceVersion: string;
  details?: CloseoutDetails;
}
export interface SettlementSources {
  paymentOrders?: Partial<PaymentOrderSources>;
  attachment(store: SettlementStore, access: SettlementAccess, enterpriseId: string, attachmentId: string): Promise<{
    tenantId: string; enterpriseId: string; attachmentId: string; fileName: string } | undefined>;
  customerBusiness(store: SettlementStore, access: SettlementAccess, enterpriseId: string, customerId: string, business: BusinessReference): Promise<{
    tenantId: string; enterpriseId: string; customerId: string; userId: string; business: BusinessReference } | undefined>;
  business(store: SettlementStore, access: SettlementAccess, enterpriseId: string, business: BusinessReference): Promise<{ tenantId: string; enterpriseId: string;
    business: BusinessReference; counterpartyId: string; direction: Charge["direction"] } | undefined>;
  fee(store: SettlementStore, access: SettlementAccess, enterpriseId: string, source: FeeSourceReference): Promise<SettlementFeeFact | undefined>;
  adjustment(store: SettlementStore, access: SettlementAccess, enterpriseId: string, chargeId: string, sourceId: string): Promise<SettlementAdjustmentFact | undefined>;
  performance(store: SettlementStore, access: SettlementAccess, enterpriseId: string, chargeId: string, performanceId: string): Promise<SettlementPerformanceFact | undefined>;
  refund(store: SettlementStore, access: SettlementAccess, enterpriseId: string, movementId: string, sourceId: string): Promise<SettlementRefundFact | undefined>;
  directCost(store: SettlementStore, access: SettlementAccess, enterpriseId: string, sourceId: string): Promise<{ tenantId: string; enterpriseId: string; sourceId: string;
    replacesSourceId?: string | null; amount: string; items: CostAllocation["items"]; basis: CostAllocation["basis"]; category: CostAllocation["category"]; occurredAt: string; taxStatus: CostAllocation["taxStatus"]; evidence: string } | undefined>;
  closeout(store: SettlementStore, access: SettlementAccess, enterpriseId: string, business: BusinessReference): Promise<SettlementCloseoutFact | undefined>;
}

/** 原事务内的账务端口。运输、履约、变更和票据事实由唯一责任模块提供，不由客户端或模型补造。 */
import type { Enterprise } from "../contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest, StoredReceipt } from "../service";
import type { BillingCalculatedLine, BillingTotals } from "../billing/contracts";
import type { BenefitPreview } from "../benefits/contracts";
import type { PaymentOrderRepository, PaymentOrderSources } from "./payment-orders/ports";
import type { SettlementReadScope } from "./list-scope/contracts";
import type { SettlementContext } from "./context";
import type { StatementRepositoryQuery } from "./contracts";
import type { BusinessReference, Charge, ChargeAdjustment, Closeout, CloseoutDetails, CostAllocation, FeeSourceReference, LegalPartySnapshot,
  MoneyMovement, ReconciliationDraft, Refund, RevenueRecognition, SettlementAllocation, SettlementPermission, SettlementQuery, SettlementResult, Statement, TradeLink } from "./contracts";

export interface SettlementRepository {
  paymentOrders: PaymentOrderRepository;
  /** 无scope仅供已独立核完整企业读权的内部投影；营运列表必须传同事务readScope。 */
  charges(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope): Promise<{ rows: Charge[]; total: number }>;
  charge(enterpriseId: string, id: string): Promise<Charge | undefined>;
  receivableRevision?(enterpriseId: string, id: string, revision: number): Promise<Charge | undefined>;
  chargeBySource(enterpriseId: string, source: FeeSourceReference): Promise<Charge | undefined>;
  saveCharge(value: Charge, expectedRevision: number): Promise<void>;
  chargeDue(enterpriseId: string, chargeId: string, cutoff?: string): Promise<import("./contracts").ChargeDue | undefined>;
  chargeDueById(enterpriseId: string, id: string): Promise<import("./contracts").ChargeDue | undefined>;
  appendChargeDue(value: import("./contracts").ChargeDue): Promise<void>;
  trade(id: string): Promise<TradeLink | undefined>;
  saveTrade(value: TradeLink): Promise<void>;
  adjustments(enterpriseId: string, chargeId: string): Promise<ChargeAdjustment[]>;
  adjustmentBySource(enterpriseId: string, chargeId: string, sourceId: string): Promise<ChargeAdjustment | undefined>;
  appendAdjustment(value: ChargeAdjustment): Promise<void>;
  revenues(enterpriseId: string, chargeId: string): Promise<RevenueRecognition[]>;
  revenue(enterpriseId: string, id: string): Promise<RevenueRecognition | undefined>;
  appendRevenue(value: RevenueRecognition): Promise<void>;
  movements(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope): Promise<{ rows: MoneyMovement[]; total: number }>;
  movement(enterpriseId: string, id: string): Promise<MoneyMovement | undefined>;
  movementByBankReference(enterpriseId: string, accountId: string, kind: MoneyMovement["kind"], bankReference: string): Promise<MoneyMovement | undefined>;
  saveMovement(value: MoneyMovement, expectedRevision: number): Promise<void>;
  allocations(enterpriseId: string, filter: { movementId?: string; chargeId?: string }): Promise<SettlementAllocation[]>;
  allocation(enterpriseId: string, id: string): Promise<SettlementAllocation | undefined>;
  appendAllocation(value: SettlementAllocation): Promise<void>;
  refunds(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope): Promise<{ rows: Refund[]; total: number }>;
  movementRefunds(enterpriseId: string, movementId: string): Promise<Refund[]>;
  refundsBySource(enterpriseId: string, sourceId: string): Promise<Refund[]>;
  refund(enterpriseId: string, id: string): Promise<Refund | undefined>;
  refundByResult(enterpriseId: string, accountId: string, resultReference: string): Promise<Refund | undefined>;
  saveRefund(value: Refund, expectedRevision: number): Promise<void>;
  statements(enterpriseId: string, query: StatementRepositoryQuery, scope?: SettlementReadScope): Promise<{ rows: Statement[]; total: number }>;
  /** 付款状态须在原资金读取后才能确定；候选必须在相同授权范围内按原登记时间和编号续读。 */
  statementPaymentCandidates(enterpriseId: string, query: StatementRepositoryQuery, scope: SettlementReadScope,
    after?: Pick<Statement, "createdAt" | "id">): Promise<Statement[]>;
  statement(enterpriseId: string, id: string): Promise<Statement | undefined>;
  /** 原首次提交收据定位。确认和换单均沿此版本核对已出账行。 */
  statementSubmissions?(enterpriseId: string, ids: readonly string[]): Promise<Map<string, string>>;
  statementsForCharge(enterpriseId: string, chargeId: string): Promise<Statement[]>;
  saveStatement(value: Statement, expectedRevision: number): Promise<void>;
  costs(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope): Promise<{ rows: CostAllocation[]; total: number }>;
  cost(enterpriseId: string, id: string): Promise<CostAllocation | undefined>;
  costReplacement(enterpriseId: string, id: string): Promise<CostAllocation | undefined>;
  costBySource(enterpriseId: string, sourceId: string): Promise<CostAllocation | undefined>;
  appendCost(value: CostAllocation): Promise<void>;
  businessCharges(enterpriseId: string, business: BusinessReference): Promise<Charge[]>;
  /** 内部候选定位，不是客户可读范围；调用方须逐原业务复权后才能投影。 */
  scanCustomerReceivableIds(enterpriseId: string, customerId: string, after: string | undefined, limit: number): Promise<string[]>;
  businessMovements(enterpriseId: string, business: BusinessReference): Promise<MoneyMovement[]>;
  businessCosts(enterpriseId: string, business: BusinessReference): Promise<CostAllocation[]>;
  closeouts(enterpriseId: string, business: BusinessReference): Promise<Closeout[]>;
  appendCloseout(value: Closeout): Promise<void>;
  reconciliationDrafts(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope): Promise<{ rows: ReconciliationDraft[]; total: number }>;
  reconciliationDraft(enterpriseId: string, id: string): Promise<ReconciliationDraft | undefined>;
  appendReconciliationDraft(value: ReconciliationDraft): Promise<void>;
}
export type SettlementAccess = EnterpriseAccess & import("../reporting/operations/access").PlatformOperationsReadAccess & { settlementPermissions?: readonly SettlementPermission[]; revalidate?(): Promise<void> };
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
  occurredAt: string; dueAt: string | null; evidence: string; contractEffective: boolean;
  /** 已取消委托只按另行核准的单笔历史费用入账，不恢复原委托生效或后续执行。 */
  cancelledCommissionFee?: { basisId: string; approvalId: string;
    cancellation: import("./additional-charge-bases/contracts").AdditionalCommissionCancellation };
  /** 仅由原成交合同与计量参加者供给；历史及其他费用没有此依据时不补写。 */
  contractPricing?: import("../billing/contract-line-pricing").ContractChargePricing;
  /** 原Order.projectScope的窄快照；缺失不得用当前项目配置补写历史费用。 */
  project?: import("./contracts").FinancialProjectSnapshot | null;
  /** 双方确认的理赔债务；历史销购主体仍单独保留，不按收付方向互换。 */
  claim?: import("../exceptions/claim-contracts").ClaimFeeBasis;
}
export interface SettlementAdjustmentFact {
  tenantId: string; enterpriseId: string; sourceId: string; chargeId: string; kind: ChargeAdjustment["kind"];
  amounts: BillingTotals; reason: string; evidence: string; occurredAt: string; state: "confirmed";
}
export interface SettlementPerformanceFact {
  tenantId: string; enterpriseId: string; chargeId: string; performanceId: string;
  maximumRecognizableNet: string; completedAt: string; evidence: string;
  /** 本次原履约修订及净额上限；历史来源未提供时不以当前对象补写。 */
  basis?: import("./revenue-performance/contracts").RevenuePerformanceBasis;
}
export interface SettlementRefundFact {
  tenantId: string; enterpriseId: string; movementId: string; sourceId: string; maximumRefundAmountForMovement: string; evidence: string; state: "confirmed";
  /** 合同余款本次可新增占用的原账范围；总额上界另含同来源已有占用。 */
  surplusScope?: { accountId: string; unallocatedAmount: string;
    corrections: ReadonlyArray<{ allocationId: string; amount: string }> };
}
/** 普通变更的原财务核准，限一笔原款项的一个核销范围；重复读取保持原编号及核准总额。 */
export interface SettlementChangeRefundBasis extends SettlementRefundFact {
  customerId: string; business: BusinessReference; accountId: string; allocationId: string | null; confirmedAt: string;
  /** 费用调减退款的当前全费用余额；与历史核准总额分开，只用于新的正式占额。 */
  feeCreditAvailableAmount?: string;
}
/** 本企业核准的原采购付款退回，限定供应商及原正向核销，不进入客户本人退款来源。 */
export interface SettlementSupplierRefundBasis extends SettlementRefundFact {
  supplierId: string; business: BusinessReference; accountId: string; allocationId: string; confirmedAt: string;
  feeCreditAvailableAmount?: string;
}
export interface SettlementCloseoutFact {
  /** 实际来源返回的待办；从原账重新形成，不作为历史报告的第二套结论。 */
  pendingReview?: import("./contracts").CloseoutFinancialBlocker[];
  tenantId: string; enterpriseId: string; business: BusinessReference; fulfillmentComplete: boolean | null;
  documentsComplete: boolean | null; invoicesComplete: boolean | null; financialSourceComplete: boolean;
  reasons: string[]; sourceVersion: string;
  details?: CloseoutDetails;
  contractFees?: import("./contracts").CloseoutContractFees;
  additionalFees?: Closeout["additionalFees"];
}
/** 同一原银行款项的用途投影；消费者保留银行余额，只按已执行结转限制本合同可用资金。 */
export interface SettlementPrepaidSources {
  funding(context: SettlementContext, movementId: string, excludingRefundId?: string): Promise<{
    movementId: string; purposeHeldAmount: string; availableUnallocatedAmount: string; availableForRefund: string; sourceFingerprint: string;
  } | null>;
  paymentPurpose(context: SettlementContext, movementId: string, business: BusinessReference): Promise<{
    movementId: string; business: BusinessReference; mode: "original_contract" | "prepaid_use" | "none"; status: "known" | "unknown";
    confirmedNetReceived: string | null; refundPending: boolean; sourceFingerprint: string;
  }>;
  closeoutMovement(context: SettlementContext, movementId: string, business: BusinessReference): Promise<{
    movementId: string; business: BusinessReference; bankAvailableAmount: string; undisposedAmount: string;
    purposeHeldAmount: string; sourceFingerprint: string;
    /** 原双签结转或本合同使用的依据，不随其他合同使用同一笔银行款而变化。 */
    contractDispositionFingerprint?: string;
    /** 结转用途实际关联的正向核销；仅供原结单核对跨合同分配。 */
    carryoverAllocationIds?: readonly string[];
  } | null>;
}
/** 准确原往来关系只用于选择同合同下的债权债务；调用方仍须复核返回事实，不能由此授予业务权限。 */
export type SettlementBusinessRelation = Pick<Charge, "counterpartyId" | "direction">;
export type SettlementDeductibleInvoiceSource = (context: SettlementContext, charge: Charge,
  references: readonly import("./contracts").DeductibleInvoiceReference[]) => Promise<{
    tenantId: string; enterpriseId: string; chargeId: string; chargeRevision: number; matchedTaxLimit: string;
  }>;
export interface SettlementSources {
  /** 同事务核已选原来票税务事实与有效分配；返回票据上限，实际抵扣仍沿原费用核准。 */
  deductibleInvoice?: SettlementDeductibleInvoiceSource;
  /** 新原动作已落业务及唯一收据后、原事务提交前执行；重放原收据不重复调用。 */
  changedIn?(context: SettlementContext, change: { permission: SettlementPermission; action: string; receipt: SettlementStoredReceipt }): Promise<void>;
  /** 原完整来源存在后只追加票据阻断与来源版本，不补造履约、采购或资金完整性。 */
  invoiceCloseout?(store: SettlementStore, access: SettlementAccess, enterpriseId: string, business: BusinessReference,
    original: SettlementCloseoutFact): Promise<SettlementCloseoutFact>;
  /** 同Native当前原业务范围，完整性未知返回undefined，不用空集合或dataScope字段推定全企业授权。 */
  readScope(store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<SettlementReadScope | undefined>;
  paymentOrders?: Partial<PaymentOrderSources>;
  /** 原核销、退款、分配、支付与结单共用；不能在基础paymentFunding内回调造成递归。 */
  prepaid?: SettlementPrepaidSources;
  attachment(store: SettlementStore, access: SettlementAccess, enterpriseId: string, attachmentId: string, use?: { business: BusinessReference; write: boolean }): Promise<{
    tenantId: string; enterpriseId: string; attachmentId: string; fileName: string } | undefined>;
  customerBusiness(store: SettlementStore, access: SettlementAccess, enterpriseId: string, customerId: string, business: BusinessReference): Promise<{
    tenantId: string; enterpriseId: string; customerId: string; userId: string; business: BusinessReference } | undefined>;
  /** 缺省沿原销售读取；有原费用或款项时传其已保存关系，采购由原委托权威核定。 */
  business(store: SettlementStore, access: SettlementAccess, enterpriseId: string, business: BusinessReference,
    relation?: SettlementBusinessRelation): Promise<{ tenantId: string; enterpriseId: string;
    business: BusinessReference; counterpartyId: string; direction: Charge["direction"] } | undefined>;
  fee(store: SettlementStore, access: SettlementAccess, enterpriseId: string, source: FeeSourceReference,
    revisedFixedTotal?: import("../billing/contract-line-pricing").RevisedFixedTotal): Promise<SettlementFeeFact | undefined>;
  /** 同Native原理赔及合同当前复权；读取不重算历史金额，确认新费用另比准确版本。 */
  claimBasis?(store: SettlementStore, access: SettlementAccess, enterpriseId: string, claimId: string, revision?: number): Promise<import("../exceptions/claim-contracts").ClaimFeeBasis | undefined>;
  adjustment(store: SettlementStore, access: SettlementAccess, enterpriseId: string, chargeId: string, sourceId: string): Promise<SettlementAdjustmentFact | undefined>;
  performance(store: SettlementStore, access: SettlementAccess, enterpriseId: string, chargeId: string, performanceId: string): Promise<SettlementPerformanceFact | undefined>;
  refund(store: SettlementStore, access: SettlementAccess, enterpriseId: string, movementId: string, sourceId: string): Promise<SettlementRefundFact | undefined>;
  /** 在同一 Native 内读原财务核准；运输变更接受或资金余额都不能单独作为核准依据。 */
  refundBases?(store: SettlementStore, access: SettlementAccess, enterpriseId: string, movementId: string,
    sourceId?: string): Promise<readonly SettlementChangeRefundBasis[] | undefined>;
  supplierRefundBases?(store: SettlementStore, access: SettlementAccess, enterpriseId: string, movementId: string,
    sourceId?: string): Promise<readonly SettlementSupplierRefundBasis[] | undefined>;
  directCost(store: SettlementStore, access: SettlementAccess, enterpriseId: string, sourceId: string): Promise<{ tenantId: string; enterpriseId: string; sourceId: string;
    replacesSourceId?: string | null; amount: string; items: CostAllocation["items"]; remainderBusinessId: string; basis: CostAllocation["basis"]; category: CostAllocation["category"]; occurredAt: string; taxStatus: CostAllocation["taxStatus"]; evidence: string } | undefined>;
  /** 原报告、导出及收据按当前各域读权放行，不重算历史数量或票额。 */
  closeoutDetailsRead?(context: SettlementContext, business: BusinessReference, details: CloseoutDetails): Promise<void>;
  closeout(store: SettlementStore, access: SettlementAccess, enterpriseId: string, business: BusinessReference): Promise<SettlementCloseoutFact | undefined>;
  /** 原保存报告和收据也须核当前采购委托读权；不以当前应付金额改写历史。 */
  closeoutContractFeesRead?(context: SettlementContext, value: NonNullable<Closeout["contractFees"]>): Promise<void>;
  projectCloseoutScopeIn?(context: SettlementContext, projectId: string): Promise<{
    tenantId: string; enterpriseId: string; projectId: string; projectRevision: number; mode: "SINGLE_LEAD" | "MULTI_DIRECT";
    contracts: Array<{ orderId: string; orderRevision: number }>;
  }>;
  /** 原结单附加费明细按核准历史和当前原合同权限复核，不从当前核准替换旧版。 */
  closeoutAdditionalFeesRead?(context: SettlementContext, business: BusinessReference, rows: NonNullable<Closeout["additionalFees"]>): Promise<void>;
}

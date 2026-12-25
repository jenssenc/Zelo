/** PostgreSQL私有仓储只访问multimodal表；原宿主先锁主体与授权，再锁本Core租户，提交前复权。 */
import { PostgresProcurementReceivableRepository } from "./settlements/procurement-receivables/postgres";
import { PostgresAdditionalChargeRepository } from "./settlements/additional-charge-bases/postgres";
import { decodeIndependentAdditionalChargeReceipt, type AdditionalChargeReceiptRow } from "./settlements/additional-charge-bases/operations";
import { PostgresPlanEtaRepository } from "./optimization/eta-postgres";
import { decodeIndependentPlanEtaReceipt, type PlanEtaReceiptRow } from "./optimization/eta-operations";
import { decodeIndependentProcurementReceivableReceipt, type ProcurementReceivableReceiptRow } from "./settlements/procurement-receivables/operations";
import { empty, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "./postgres-sql";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CoreBusinessAuditInput } from "@rental-os/platform-core-host";
import { createCostPeriodRepository } from "./settlements/cost-periods/operations";
import { policyInterventionAuditProjection } from "./optimization/policy-intervention-postgres";
import { PostgresOptimizationRepository } from "./optimization/postgres";
import { optimizationAuditProjection } from "./optimization/ports";
import { PostgresRouteSearchRepository } from "./optimization/route-postgres";
import { routeSearchAuditProjection } from "./optimization/route-ports";
import { PostgresRoutePreferenceRepository } from "./optimization/route-preference-postgres";
import { routePreferenceAuditProjection } from "./optimization/route-preference-ports";
import { PostgresRoutePlanRepository } from "./optimization/route-plan-postgres";
import { routePlanAuditProjection } from "./optimization/route-plan-ports";
import { PostgresCapacityForecastRepository } from "./optimization/forecast-postgres";
import { forecastAuditProjection } from "./optimization/forecast-ports";
import { PostgresForecastOriginalRepository } from "./optimization/forecast-source-postgres";
import { PostgresCarrierPolicyRepository } from "./optimization/policy-postgres";
import { policyAuditProjection } from "./optimization/policy-ports";
import { decodeOptimizationOperationReceipt } from "./optimization/receipts";
import { decodeIndependentCarrierPolicyReceipt, decodeIndependentCarrierPolicyInterventionReceipt, type CarrierPolicyReceiptRow, type CarrierPolicyInterventionReceiptRow } from "./optimization/policy-operations";
import { PostgresSupervisionTermsRepository } from "./reporting/supervision-submissions/postgres";
import { PostgresContainerUsageRepository } from "./handovers/container-usage/postgres";
import { PostgresDeliveredUnpackingRepository } from "./handovers/delivered-unpacking/postgres";
import { decodeMultimodalOperationIndex, findMultimodalOperationIndex, saveMultimodalOperationIndex } from "./operation-index";
import { decodeCarrierConnectionScopeReceipt, type CarrierConnectionScopeReceiptRow } from "./subdomains/carrier-connection-scopes-receipts";
import { decodeIndependentInvoiceRequestSplitReceipt, type InvoiceRequestSplitReceiptRow } from "./invoices/request-splits/operations";
import { PostgresInvoiceRequestSplitRepository } from "./invoices/request-splits/postgres";
import { EnterpriseSchema, EnterpriseMemberSchema, MultimodalError, type Enterprise, type EnterpriseMember, type EnterpriseQuery } from "./contracts";
import { PostgresDirectoryRepository } from "./directory-postgres";
import { createPublishingRepository } from "./publishing-storage";
import { createSupportDraftRepository } from "./support-draft-storage";
import { decodeSupportReplyDraftReceipt } from "./communications/support-drafts/postgres";
import { decodePublishingReceipt } from "./communications/publishing/postgres";
import type { PublishingEvent } from "./communications/publishing/contracts";
import { decodePortalReceipt, PostgresPortalRepository } from "./portal/postgres";
import { decodeProfileReceipt, PostgresCustomerProfileRepository } from "./customer-profile/postgres";
import { PartySchema, QualificationSchema, AccountSchema, CustomerMemberSchema } from "./directory-contracts";
import type { EnterpriseAccess, MultimodalAccess, MultimodalExecution, MultimodalRepository, ExecutionRequest, StoredReceipt, StoredOperationReceipt } from "./service";
import { PostgresBillingRepository } from "./billing/postgres";
import { PostgresDirectCostBasisRepository } from "./settlements/direct-cost-basis/postgres";
import { createRefundChangeApprovalRepository, decodeIndependentRefundChangeApprovalReceipt, type RefundChangeApprovalRepository, type RefundChangeApprovalReceiptRow } from "./settlements/refund-change-approvals/operations";
import { createRevenueStageApprovalRepository, decodeIndependentRevenueStageApprovalReceipt, type RevenueStageApprovalRepository, type RevenueStageApprovalReceiptRow } from "./settlements/revenue-stage-approvals/operations";
import { PostgresQuoteNegotiationRepository, decodeQuoteNegotiationReceipt, type QuoteNegotiationReceiptRow } from "./quote-negotiation/postgres";
import { PostgresRefundFollowupRepository } from "./settlements/refund-followups/postgres";
import { decodeIndependentRefundFollowupReceipt, type RefundFollowupReceiptRow } from "./settlements/refund-followups/operations";
import { decodeIndependentDirectCostBasisReceipt, type DirectCostBasisReceiptRow } from "./settlements/direct-cost-basis/operations";
import { PostgresClaimAccountingRepository } from "./settlements/claim-accounting/postgres";
import { decodeIndependentClaimAccountingReceipt, type ClaimAccountingReceiptRow } from "./settlements/claim-accounting/operations";
import { decodeBillingResult } from "./billing/receipts";
import { decodeTransportReceipt, PostgresTransportResourcesRepository } from "./transport-resources/postgres";
import { decodeSafetyReceipt, PostgresResourceSafetyRepository } from "./resource-safety/postgres";
import { decodeCommunicationReceipt, PostgresCommunicationRepository } from "./communications/postgres";
import { createSmsDeliveryRepository } from "./communications/delivery/storage";
import { decodeIndependentSmsReceipt, type SmsReceiptRow } from "./communications/delivery/operations";
import { createKnowledgeBindingStorageOperations } from "./knowledge-bindings/storage";
import { decodeIndependentKnowledgeBindingReceipt, type KnowledgeBindingReceiptRow } from "./knowledge-bindings/operations";
import type { CommunicationEvent } from "./communications/contracts";
import { PostgresBenefitsRepository } from "./benefits/postgres";
import { decodeBenefitsResult } from "./benefits/receipts";
import { decodeOrdersReceipt, PostgresOrdersRepository } from "./orders/postgres";
import { decodePlansReceipt, PostgresTransportPlansRepository } from "./transport-plans/postgres";
import { decodeWaybillReceipt, PostgresWaybillsRepository } from "./waybills/postgres";
import { PostgresTransportEventDraftRepository, decodeTransportEventDraftReceipt, type TransportEventDraftOperationRow } from "./waybills/event-drafts/postgres";
import { decodeHandoversReceipt, PostgresHandoversRepository } from "./handovers/postgres";
import { PostgresExceptionsRepository, decodeIndependentExceptionReceipt, type ExceptionOperationRow } from "./exceptions/postgres";
import { decodeContainerReceipt, PostgresContainersRepository } from "./handovers/containers/postgres";
import { createWaybillSafetyImpacts } from "./waybills/facts";

import { PostgresSettlementRepository } from "./settlements/postgres";
import { PostgresRefundApplicationRepository } from "./settlements/refund-applications/postgres";
import { createRefundApplicationOperations, decodeIndependentRefundApplicationReceipt, isRefundApplicationOperationReceipt,
  type RefundApplicationReceiptRow } from "./settlements/refund-applications/operations";
import { decodeSettlementResult } from "./settlements/receipts";
import { PostgresPrepaidRepository } from "./settlements/prepaid-balances/postgres";
import { createPrepaidOperations, decodeIndependentPrepaidReceipt, type PrepaidReceiptRow } from "./settlements/prepaid-balances/operations";
import { PostgresStatementDisputeRepository } from "./settlements/statement-disputes/postgres";
import { decodeIndependentStatementDisputeReceipt, type StatementDisputeReceiptRow } from "./settlements/statement-disputes/operations";
import { PostgresInvoiceRepository } from "./invoices/postgres";
import { PostgresInvoiceRedTaskRepository } from "./invoices/red-correction-tasks/postgres";
import { decodeInvoiceResult } from "./invoices/receipts";
import { PostgresReportingRepository } from "./reporting/postgres";
import { decodeReportingResult } from "./reporting/receipts";
import { createOperationsCaseRepository, decodeOperationsCaseReceipt } from "./operations-storage";
import { platformOperationsAuthority, requirePlatformOperations } from "./operations-sources";
import { isKnowledgeBindingOperationReceipt, isOperationsCaseReceipt, isPrepaidOperationReceipt, isCarrierConnectionScopeOperationReceipt, isInvoiceRequestSplitOperationReceipt } from "./service";
import { PostgresPaymentIntegrationRepository, decodePaymentIntegrationReceipt } from "./integrations/payments/postgres";
import { decodeCarrierReceipt, PostgresCarrierRepository } from "./integrations/carriers/postgres";
import { decodeMerchantVerificationReceipt } from "./integrations/merchant-verification/postgres";
import { createMerchantVerificationRepository } from "./merchant-verification-storage";
import { decodeProjectPlansReceipt } from "./transport-plans/project-postgres";

export { multimodalSql, multimodalSqlArguments } from "./postgres-sql";

export interface MultimodalSqlTransaction {
  $queryRaw<T>(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<T>;
  $executeRaw(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<number>;
}
export interface MultimodalSqlClient<Tx extends MultimodalSqlTransaction> {
  $transaction<T>(work: (tx: Tx) => Promise<T>, options: { isolationLevel: "ReadCommitted" }): Promise<T>;
}
type EnterpriseRow = Omit<Enterprise, "revision" | "createdAt" | "updatedAt" | "reviewedAt"> & {
  revision: number | bigint; createdAt: Date; updatedAt: Date; reviewedAt: Date | null };
const columns = sql`e.id,e.tenant_id AS "tenantId",e.legal_name AS "legalName",e.credit_code AS "creditCode",
  e.contact_name AS "contactName",e.contact_phone AS "contactPhone",e.evidence,e.created_by AS "createdBy",
  e.organization_id AS "organizationId",e.state,e.revision,e.review_note AS "reviewNote",e.reviewed_by AS "reviewedBy",
  e.reviewed_at AS "reviewedAt",e.administrator_id AS "administratorId",e.created_at AS "createdAt",e.updated_at AS "updatedAt"`;
const decode = (row: EnterpriseRow): Enterprise => EnterpriseSchema.parse({ ...row, revision: Number(row.revision),
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), reviewedAt: row.reviewedAt?.toISOString() ?? null });

const repositoryNatives = new WeakMap<MultimodalRepository, MultimodalSqlTransaction>();
/** 仅接受原执行器构建的仓储，供宿主同Native当前身份参加者使用。 */
export function withMultimodalNative<T>(store: MultimodalRepository, work: (tx: MultimodalSqlTransaction) => Promise<T>): Promise<T> {
  return work(multimodalNative(store));
}
/** 只暴露已登记仓储的原句柄；同步领域来源不能从请求对象伪造事务。 */
export function multimodalNative(store: MultimodalRepository): MultimodalSqlTransaction {
  const native = repositoryNatives.get(store); if (!native) throw new MultimodalError("denied", "仓储不属于当前原事务"); return native;
}
class PostgresEnterpriseRepository implements MultimodalRepository {
  readonly carriers: PostgresCarrierRepository;
  readonly paymentIntegrations: PostgresPaymentIntegrationRepository;
  readonly merchantVerifications: ReturnType<typeof createMerchantVerificationRepository>;
  readonly operationsCases: ReturnType<typeof createOperationsCaseRepository>;
  readonly supportReplyDrafts: ReturnType<typeof createSupportDraftRepository>;
  readonly publishing: ReturnType<typeof createPublishingRepository>;
  readonly portal: PostgresPortalRepository;
  readonly customerProfile: PostgresCustomerProfileRepository;
  readonly settlements: PostgresSettlementRepository;
  readonly claimAccounting: PostgresClaimAccountingRepository;
  readonly directCostBasis: PostgresDirectCostBasisRepository;
  readonly procurementReceivables: PostgresProcurementReceivableRepository;
  readonly additionalChargeBases: PostgresAdditionalChargeRepository;
  readonly refundFollowups: PostgresRefundFollowupRepository;
  readonly refundChangeApprovals: RefundChangeApprovalRepository;
  readonly revenueStageApprovals: RevenueStageApprovalRepository;
  readonly quoteNegotiations: PostgresQuoteNegotiationRepository;
  readonly optimization: PostgresOptimizationRepository;
  readonly routeSearches: PostgresRouteSearchRepository;
  readonly routePreferences: PostgresRoutePreferenceRepository;
  readonly routePlans: PostgresRoutePlanRepository;
  readonly capacityForecasts: PostgresCapacityForecastRepository;
  readonly forecastOriginals: PostgresForecastOriginalRepository;
  readonly carrierPolicies: PostgresCarrierPolicyRepository;
  readonly containerUsage: PostgresContainerUsageRepository;
  readonly deliveredUnpacking: PostgresDeliveredUnpackingRepository;
  readonly costPeriods: ReturnType<typeof createCostPeriodRepository>;
  readonly planEtas: PostgresPlanEtaRepository;
  readonly transportEventDrafts: PostgresTransportEventDraftRepository;
  readonly refundApplications: PostgresRefundApplicationRepository;
  readonly prepaidBalances: PostgresPrepaidRepository;
  readonly statementDisputes: PostgresStatementDisputeRepository;
  readonly invoices: PostgresInvoiceRepository;
  readonly invoiceRequestSplits: PostgresInvoiceRequestSplitRepository;
  readonly invoiceRedTasks: PostgresInvoiceRedTaskRepository;
  readonly reporting: PostgresReportingRepository;
  readonly supervisionTerms: PostgresSupervisionTermsRepository;
  readonly directory: PostgresDirectoryRepository;
  readonly billing: PostgresBillingRepository;
  readonly transportResources: PostgresTransportResourcesRepository;
  readonly resourceSafety: PostgresResourceSafetyRepository;
  readonly communications: PostgresCommunicationRepository;
  readonly smsDelivery: ReturnType<typeof createSmsDeliveryRepository>;
  readonly knowledgeBindingOperations: ReturnType<typeof createKnowledgeBindingStorageOperations>;
  readonly benefits: PostgresBenefitsRepository;
  readonly orders: PostgresOrdersRepository;
  readonly transportPlans: PostgresTransportPlansRepository;
  readonly waybills: PostgresWaybillsRepository;
  readonly handovers: PostgresHandoversRepository;
  readonly exceptions: PostgresExceptionsRepository;
  readonly containers: PostgresContainersRepository;
  readonly transportImpacts: ReturnType<typeof createWaybillSafetyImpacts>;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string,
    private readonly audit: (receipt: StoredOperationReceipt) => Promise<void>, private readonly writable: boolean, append?: (event: CommunicationEvent) => Promise<void>, appendPublishing?: (event: PublishingEvent) => Promise<void>,
    actor?: { id: string; audit(event: CoreBusinessAuditInput): Promise<void> }) {
    repositoryNatives.set(this, tx);
    const enterprise = (id: string) => this.find(id);
    const index = { find: findMultimodalOperationIndex, save: saveMultimodalOperationIndex };
    const record = (event: CoreBusinessAuditInput) => {
      if (!writable || !actor || actor.id !== event.userId || event.tenantId !== tenantId || event.coreId !== "multimodal")
        throw new MultimodalError("denied", "本次业务收据缺少原事务的主体或审计");
      return actor.audit(event);
    };
    this.optimization = new PostgresOptimizationRepository(tx, tenantId, writable, { enterprise,
      audit: value => record(optimizationAuditProjection(value)) });
    this.routeSearches = new PostgresRouteSearchRepository(tx, tenantId, writable, { enterprise,
      audit: value => record({ ...routeSearchAuditProjection(value), state: value.action }) });
    this.routePreferences = new PostgresRoutePreferenceRepository(tx, tenantId, writable, { enterprise,
      audit: value => record({ ...routePreferenceAuditProjection(value), state: value.action }) });
    this.routePlans = new PostgresRoutePlanRepository(tx, tenantId, writable, { enterprise,
      audit: value => record({ ...routePlanAuditProjection(value), state: value.action }) });
    this.capacityForecasts = new PostgresCapacityForecastRepository(tx, tenantId, writable, { enterprise,
      audit: value => record(forecastAuditProjection(value)) });
    this.forecastOriginals = new PostgresForecastOriginalRepository(tx, tenantId);
    this.carrierPolicies = new PostgresCarrierPolicyRepository(tx, tenantId, writable, { enterprise,
      audit: value => record(policyAuditProjection(value)),
      auditIntervention: value => record(policyInterventionAuditProjection(value)),
      auditUsage: value => {
        if (!actor) throw new MultimodalError("denied", "政策计量缺少原操作主体");
        return record({ coreId: "multimodal", tenantId: value.tenantId, userId: actor.id, operationId: value.operationId,
          fingerprint: value.inputHash, targetType: "multimodal-policy-usage", targetId: value.id, revision: value.revision, state: value.state });
      }
    });
    this.containerUsage = new PostgresContainerUsageRepository(tx, tenantId, writable, { index, enterprise,
      audit: value => record({ coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId,
        fingerprint: value.fingerprint, targetType: "multimodal-container-usage", targetId: value.record.id, revision: value.record.version, state: value.action }) });
    this.deliveredUnpacking = new PostgresDeliveredUnpackingRepository(tx, tenantId, writable, { index,
      audit: value => record({ coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId,
        fingerprint: value.fingerprint, targetType: "multimodal-delivered-unpacking", targetId: value.record.id, revision: value.record.version, state: value.action }) });
    this.costPeriods = createCostPeriodRepository(tx, tenantId, writable, receipt => record({ coreId: "multimodal", tenantId: receipt.tenantId,
      userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint, targetType: "multimodal-cost-period",
      targetId: receipt.value.id, revision: receipt.value.revision, state: "approved" }));
    this.carriers = new PostgresCarrierRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit,
      async assertDomainReceipt() { throw new MultimodalError("state_conflict", "当前尚未登记服务主体的领域写入参加者"); } });
    this.paymentIntegrations = new PostgresPaymentIntegrationRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.merchantVerifications = createMerchantVerificationRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.operationsCases = createOperationsCaseRepository(tx, tenantId, writable, audit);
    this.supportReplyDrafts = createSupportDraftRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.publishing = createPublishingRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit, append: appendPublishing });
    this.portal = new PostgresPortalRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.customerProfile = new PostgresCustomerProfileRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.settlements = new PostgresSettlementRepository(tx, tenantId, writable);
    this.claimAccounting = new PostgresClaimAccountingRepository(tx, tenantId, writable, audit);
    this.directCostBasis = new PostgresDirectCostBasisRepository(tx, tenantId, writable, audit);
    this.procurementReceivables = new PostgresProcurementReceivableRepository(tx, tenantId, writable, audit);
    this.additionalChargeBases = new PostgresAdditionalChargeRepository(tx, tenantId, writable, audit);
    this.refundFollowups = new PostgresRefundFollowupRepository(tx, tenantId, writable, audit);
    this.refundChangeApprovals = createRefundChangeApprovalRepository(tx, tenantId, writable, audit);
    this.revenueStageApprovals = createRevenueStageApprovalRepository(tx, tenantId, writable, audit);
    this.quoteNegotiations = new PostgresQuoteNegotiationRepository(tx, tenantId, writable, audit);
    this.planEtas = new PostgresPlanEtaRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.refundApplications = new PostgresRefundApplicationRepository(tx, tenantId, writable,
      createRefundApplicationOperations(tx, tenantId, writable, { operation: id => this.operationReceipt(id), audit }));
    this.prepaidBalances = new PostgresPrepaidRepository(tx, tenantId, writable, createPrepaidOperations(tx, tenantId, writable, audit));
    this.statementDisputes = new PostgresStatementDisputeRepository(tx, tenantId, writable, audit);
    this.invoices = new PostgresInvoiceRepository(tx, tenantId, writable);
    this.invoiceRequestSplits = new PostgresInvoiceRequestSplitRepository(tx, tenantId, writable, audit);
    this.invoiceRedTasks = new PostgresInvoiceRedTaskRepository(tx, tenantId, writable);
    this.reporting = new PostgresReportingRepository(tx, tenantId, writable);
    this.supervisionTerms = new PostgresSupervisionTermsRepository(tx, tenantId, writable);
    this.directory = new PostgresDirectoryRepository(tx, tenantId, writable);
    this.billing = new PostgresBillingRepository(tx, tenantId, writable);
    this.transportResources = new PostgresTransportResourcesRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.resourceSafety = new PostgresResourceSafetyRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.communications = new PostgresCommunicationRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit, append });
    this.smsDelivery = createSmsDeliveryRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.knowledgeBindingOperations = createKnowledgeBindingStorageOperations(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.benefits = new PostgresBenefitsRepository(tx, tenantId, writable);
    this.orders = new PostgresOrdersRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.transportPlans = new PostgresTransportPlansRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit, projectAudit: audit });
    this.waybills = new PostgresWaybillsRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.transportEventDrafts = new PostgresTransportEventDraftRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.handovers = new PostgresHandoversRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.exceptions = new PostgresExceptionsRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.containers = new PostgresContainersRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.transportImpacts = createWaybillSafetyImpacts(this);
  }
  async flushCommunications() { await this.communications.flushEvents(); }
  private write() { if (!this.writable) throw new MultimodalError("denied", "只读事务不能办理业务"); }
  private own(value: Enterprise) { if (value.tenantId !== this.tenantId) throw new MultimodalError("denied", "对象不属于当前租户"); }
  async operationsDirectory(access: import("./reporting/operations/service").OperationsAccess) {
    requirePlatformOperations(access);
    if (access.tenantId !== this.tenantId) throw new MultimodalError("denied", "运营目录不属于当前租户");
    // 当前企业集合仍须完整。按原主键顺读有限批次，避免每次读取联系人、登记材料和每页重复 COUNT。
    const entry = EnterpriseSchema.pick({ id: true, tenantId: true, legalName: true, revision: true }).strict();
    const result: Array<Pick<Enterprise, "id" | "tenantId" | "legalName" | "revision">> = [];
    let after: string | undefined;
    const seen = new Set<string>();
    for (;;) {
      const rows = await this.tx.$queryRaw<Array<{ id: string; tenantId: string; legalName: string; revision: number | bigint }>>(
        sql`SELECT e.id,e.tenant_id AS "tenantId",e.legal_name AS "legalName",e.revision FROM "multimodal_enterprises" e
          WHERE e.tenant_id=${this.tenantId} ${after ? sql`AND e.id>${after}` : empty} ORDER BY e.id LIMIT 500`);
      for (const row of rows) {
        if (row.tenantId !== this.tenantId || seen.has(row.id)) throw new MultimodalError("state_conflict", "运营企业目录来源异常");
        seen.add(row.id);
        result.push(entry.parse({ ...row, revision: Number(row.revision) }));
      }
      if (rows.length < 500) return result;
      after = rows[rows.length - 1].id;
    }
  }
  async page(query: EnterpriseQuery, access: EnterpriseAccess) {
    const member = sql`(e.created_by=${access.userId} OR EXISTS (SELECT 1 FROM "multimodal_enterprise_members" m
      WHERE m.tenant_id=e.tenant_id AND m.enterprise_id=e.id AND m.user_id=${access.userId} AND m.active=TRUE))`;
    const scope = access.dataScope === "own" ? sql`AND e.created_by=${access.userId}`
      : access.dataScope === "organization" ? sql`AND e.organization_id=${access.organizationId}` : empty;
    // ACL先于筛选与分页；正文和总数来自同一语句，空末页仍返回正确total。
    const rows = await this.tx.$queryRaw<Array<EnterpriseRow & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns} FROM "multimodal_enterprises" e WHERE e.tenant_id=${this.tenantId}
        ${access.globalRead ? empty : sql`AND ${member} ${scope}`}
        ${query.state ? sql`AND e.state=${query.state}` : empty}
        ${query.search ? sql`AND (strpos(e.legal_name, ${query.search})>0 OR strpos(e.credit_code, ${query.search})>0)` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY "createdAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page."createdAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("企业分页缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.flatMap(({ total: _total, ...row }) => row.id ? [decode(row)] : []) };
  }
  async find(id: string) {
    const rows = await this.tx.$queryRaw<EnterpriseRow[]>(sql`SELECT ${columns} FROM "multimodal_enterprises" e
      WHERE e.tenant_id=${this.tenantId} AND e.id=${id}`);
    return rows[0] && decode(rows[0]);
  }
  async findByCreditCode(code: string) {
    const rows = await this.tx.$queryRaw<EnterpriseRow[]>(sql`SELECT ${columns} FROM "multimodal_enterprises" e
      WHERE e.tenant_id=${this.tenantId} AND e.credit_code=${code}`);
    return rows[0] && decode(rows[0]);
  }
  async hasMembership(enterpriseId: string, userId: string) {
    const rows = await this.tx.$queryRaw<Array<{ user_id: string }>>(sql`SELECT user_id FROM "multimodal_enterprise_members"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND user_id=${userId} AND active=TRUE`);
    return rows.length === 1;
  }
  async members(enterpriseId: string) {
    const rows = await this.tx.$queryRaw<Array<Omit<EnterpriseMember, "active" | "revision" | "updatedAt"> & {
      active: boolean | number; revision: number | bigint; updatedAt: Date | null }>>(sql`
      SELECT enterprise_id AS "enterpriseId",user_id AS "userId",role,active,evidence,revision,updated_at AS "updatedAt"
      FROM "multimodal_enterprise_members" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} ORDER BY user_id`);
    return rows.map(row => EnterpriseMemberSchema.parse({ ...row, active: row.active === true || row.active === 1,
      revision: Number(row.revision), updatedAt: row.updatedAt?.toISOString() ?? null }));
  }
  async setMember(value: EnterpriseMember, expectedRevision: number) {
    this.write();
    if (!expectedRevision) {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_enterprise_members" (tenant_id,enterprise_id,user_id,role,active,evidence,revision,updated_at)
        VALUES (${this.tenantId},${value.enterpriseId},${value.userId},${value.role},${value.active},${value.evidence},${value.revision},${new Date(value.updatedAt!)})`);
    } else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_enterprise_members" SET role=${value.role},active=${value.active},evidence=${value.evidence},
        revision=${value.revision},updated_at=${new Date(value.updatedAt!)} WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId}
        AND user_id=${value.userId} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "成员关系已变化");
    }
  }
  async insert(value: Enterprise) {
    this.write(); this.own(value);
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_enterprises"
      (tenant_id,id,legal_name,credit_code,contact_name,contact_phone,evidence,created_by,organization_id,state,revision,
       review_note,reviewed_by,reviewed_at,administrator_id,created_at,updated_at)
      VALUES (${this.tenantId},${value.id},${value.legalName},${value.creditCode},${value.contactName},${value.contactPhone},
        ${value.evidence},${value.createdBy},${value.organizationId},${value.state},${value.revision},NULL,NULL,NULL,NULL,
        ${new Date(value.createdAt)},${new Date(value.updatedAt)})`);
  }
  async update(value: Enterprise, expectedRevision: number) {
    this.write(); this.own(value);
    const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_enterprises" SET state=${value.state},revision=${value.revision},
      legal_name=${value.legalName},credit_code=${value.creditCode},contact_name=${value.contactName},contact_phone=${value.contactPhone},evidence=${value.evidence},
      review_note=${value.reviewNote},reviewed_by=${value.reviewedBy},reviewed_at=${value.reviewedAt ? new Date(value.reviewedAt) : null},
      administrator_id=${value.administratorId},updated_at=${new Date(value.updatedAt)}
      WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision}`);
    if (changed !== 1) throw new MultimodalError("revision_conflict", "企业资料已变化");
  }
  async activateAdministrator(enterpriseId: string, userId: string, evidence: string) {
    this.write();
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_enterprise_members" (tenant_id,enterprise_id,user_id,role,active,evidence)
      VALUES (${this.tenantId},${enterpriseId},${userId},'administrator',TRUE,${evidence})`);
  }
  async receipt(operationId: string) {
    const receipt = await this.operationReceipt(operationId);
    if (receipt && ("etaId" in receipt || "runId" in receipt || "policyId" in receipt || "interventionId" in receipt || "forecastId" in receipt || "routeSearchId" in receipt || "routePlanId" in receipt || "routePreferenceId" in receipt || isInvoiceRequestSplitOperationReceipt(receipt) || isCarrierConnectionScopeOperationReceipt(receipt) || "value" in receipt || isKnowledgeBindingOperationReceipt(receipt) || isRefundApplicationOperationReceipt(receipt) || isPrepaidOperationReceipt(receipt) || "bindingId" in receipt || "verificationReference" in receipt || isOperationsCaseReceipt(receipt) || "profile" in receipt || "record" in receipt || "safety" in receipt || "communications" in receipt || "records" in receipt)) throw new MultimodalError("operation_conflict", "操作号已用于其他业务，请核对原结果");
    return receipt;
  }
  async operationReceipt(operationId: string): Promise<StoredOperationReceipt | undefined> {
    const rows = await this.tx.$queryRaw<Array<RefundApplicationReceiptRow & Omit<PrepaidReceiptRow, "enterprise"> & SmsReceiptRow & KnowledgeBindingReceiptRow & StatementDisputeReceiptRow & ExceptionOperationRow & ClaimAccountingReceiptRow & TransportEventDraftOperationRow & CarrierConnectionScopeReceiptRow & InvoiceRequestSplitReceiptRow & DirectCostBasisReceiptRow & RefundFollowupReceiptRow & ProcurementReceivableReceiptRow & AdditionalChargeReceiptRow & RefundChangeApprovalReceiptRow & RevenueStageApprovalReceiptRow & QuoteNegotiationReceiptRow & PlanEtaReceiptRow & {
      storageKind: string; legacyOperationId: string | null; legacyActorId: string | null; legacyFingerprint: string | null; legacyEnterpriseId: string | null; legacyResult: unknown;
      memberResult: unknown; partyResult: unknown; qualificationResult: unknown; accountResult: unknown; customerMemberResult: unknown; transportResult: unknown; billingResult: unknown; resourceSafetyResult: unknown; communicationResult: unknown; benefitsResult: unknown; ordersResult: unknown; plansResult: unknown; waybillResult: unknown; settlementResult: unknown; invoiceResult: unknown; reportingResult: unknown; handoverResult: unknown; containerResult: unknown; profileResult: unknown; portalResult: unknown; paymentIntegrationResult: unknown; merchantVerificationResult: unknown; carrierResult: unknown }>>(sql`
      SELECT operation_row.tenant_id AS "operationTenantId",operation_row.operation_id AS "operationId",
      operation_row.actor_id AS "actorId",operation_row.request_sha256 AS fingerprint,operation_row.enterprise_id AS "enterpriseId",
      operation_row.enterprise_snapshot AS result,operation_row.storage_kind AS "storageKind",
      plan_eta_row.tenant_id AS "planEtaTenantId",plan_eta_row.operation_id AS "planEtaOperationId",plan_eta_row.enterprise_id AS "planEtaEnterpriseId",
      plan_eta_row.eta_id AS "planEtaRecordId",plan_eta_row.revision AS "planEtaRevision",plan_eta_row.schema_version AS "planEtaSchemaVersion",plan_eta_row.result_json AS "planEtaResult",
      legacy_row.operation_id AS "legacyOperationId",legacy_row.actor_id AS "legacyActorId",legacy_row.fingerprint AS "legacyFingerprint",
      legacy_row.enterprise_id AS "legacyEnterpriseId",legacy_row.result AS "legacyResult",
      member_result AS "memberResult",party_result AS "partyResult",qualification_result AS "qualificationResult",
      account_result AS "accountResult",customer_member_result AS "customerMemberResult",transport_result AS "transportResult",billing_result AS "billingResult",resource_safety_result AS "resourceSafetyResult",
      communications_result AS "communicationResult",benefits_result AS "benefitsResult",orders_result AS "ordersResult",plans_result AS "plansResult",waybill_result AS "waybillResult",settlement_result AS "settlementResult",invoice_result AS "invoiceResult",reporting_result AS "reportingResult",handover_result AS "handoverResult",container_result AS "containerResult",customer_profile_result AS "profileResult",portal_result AS "portalResult",payment_integration_result AS "paymentIntegrationResult",merchant_verification_result AS "merchantVerificationResult",carrier_result AS "carrierResult",
      application_row.operation_id AS "applicationOperationId",application_row.enterprise_id AS "applicationEnterpriseId",application_row.application_id AS "applicationId",
      application_row.action AS "applicationAction",application_row.application_revision AS "applicationRevision",application_row.schema_version AS "applicationSchemaVersion",
      application_row.recorded_at AS "applicationRecordedAt",application_row.result_json AS "applicationResult",
      prepaid_row.operation_id AS "receiptOperationId",prepaid_row.enterprise_id AS "receiptEnterpriseId",prepaid_row.carryover_id AS "carryoverId",
      prepaid_row.carryover_revision AS "carryoverRevision",prepaid_row.action,prepaid_row.audience,prepaid_row.schema_version AS "schemaVersion",
      prepaid_row.recorded_at AS "recordedAt",prepaid_row.result_json AS receipt,
      sms_row.tenant_id AS "smsTenantId",sms_row.operation_id AS "smsOperationId",sms_row.enterprise_id AS "smsEnterpriseId",
      sms_row.actor_id AS "smsActorId",sms_row.fingerprint AS "smsFingerprint",sms_row.target_id AS "smsTargetId",
      sms_row.event_id AS "smsEventId",sms_row.action AS "smsAction",sms_row.audience AS "smsAudience",
      sms_row.delivery_count AS "smsDeliveryCount",sms_row.deliveries_sha256 AS "smsDeliveriesHash",
      sms_row.schema_version AS "smsSchemaVersion",sms_row.recorded_at AS "smsRecordedAt",sms_row.result_json AS "smsResult",
      knowledge_row.tenant_id AS "knowledgeBindingTenantId",knowledge_row.operation_id AS "knowledgeBindingOperationId",
      knowledge_row.enterprise_id AS "knowledgeBindingEnterpriseId",knowledge_row.actor_id AS "knowledgeBindingActorId",
      knowledge_row.fingerprint AS "knowledgeBindingFingerprint",knowledge_row.binding_id AS "knowledgeBindingId",
      knowledge_row.binding_revision AS "knowledgeBindingRevision",knowledge_row.action AS "knowledgeBindingAction",
      knowledge_row.state AS "knowledgeBindingState",knowledge_row.audience AS "knowledgeBindingAudience",
      knowledge_row.schema_version AS "knowledgeBindingSchemaVersion",knowledge_row.recorded_at AS "knowledgeBindingRecordedAt",
      knowledge_row.result_json AS "knowledgeBindingResult",
      review_row.tenant_id AS "statementDisputeTenantId",review_row.operation_id AS "statementDisputeOperationId",
      review_row.enterprise_id AS "statementDisputeEnterpriseId",review_row.statement_id AS "statementDisputeStatementId",
      review_row.revision AS "statementDisputeRevision",review_row.action AS "statementDisputeAction",review_row.audience AS "statementDisputeAudience",
      review_row.recorded_at AS "statementDisputeRecordedAt",review_row.schema_version AS "statementDisputeSchemaVersion",
      review_row.result_json AS "statementDisputeResult",
      exception_row.tenant_id AS "exceptionTenantId",exception_row.operation_id AS "exceptionOperationId",
      exception_row.enterprise_id AS "exceptionEnterpriseId",exception_row.order_id AS "exceptionOrderId",
      exception_row.action AS "exceptionAction",exception_row.schema_version AS "exceptionSchemaVersion",exception_row.result_json AS "exceptionResult",
      claim_accounting_row.tenant_id AS "claimAccountingTenantId",claim_accounting_row.operation_id AS "claimAccountingOperationId",
      claim_accounting_row.enterprise_id AS "claimAccountingEnterpriseId",claim_accounting_row.claim_id AS "claimAccountingClaimId",
      claim_accounting_row.record_id AS "claimAccountingRecordId",claim_accounting_row.version AS "claimAccountingVersion",
      claim_accounting_row.recorded_at AS "claimAccountingRecordedAt",claim_accounting_row.schema_version AS "claimAccountingSchemaVersion",
      claim_accounting_row.result_json AS "claimAccountingResult",
      event_draft_row.tenant_id AS "eventDraftTenantId",event_draft_row.operation_id AS "eventDraftOperationId",
      event_draft_row.enterprise_id AS "eventDraftEnterpriseId",event_draft_row.draft_id AS "eventDraftId",
      event_draft_row.revision AS "eventDraftRevision",event_draft_row.action AS "eventDraftAction",
      event_draft_row.schema_version AS "eventDraftSchemaVersion",event_draft_row.result_json AS "transportEventDraftResult",
      carrier_scope_row.tenant_id AS "carrierScopeTenantId",carrier_scope_row.operation_id AS "carrierScopeOperationId",
      carrier_scope_row.connection_id AS "carrierScopeConnectionId",carrier_scope_row.target_version AS "carrierScopeTargetVersion",
      carrier_scope_row.revision AS "carrierScopeRevision",carrier_scope_row.body AS "carrierScopeBody",carrier_scope_row.body_sha256 AS "carrierScopeBodyHash",
      carrier_scope_version.tenant_id AS "carrierScopeVersionTenantId",carrier_scope_version.connection_id AS "carrierScopeVersionConnectionId",
      carrier_scope_version.target_version AS "carrierScopeVersionTargetVersion",carrier_scope_version.revision AS "carrierScopeVersionRevision",
      carrier_scope_version.service_id AS "carrierScopeVersionServiceId",carrier_scope_version.operation_id AS "carrierScopeVersionOperationId",
      carrier_scope_version.state AS "carrierScopeVersionState",carrier_scope_version.body AS "carrierScopeVersionBody",
      carrier_scope_version.body_sha256 AS "carrierScopeVersionBodyHash",
      invoice_split_row.tenant_id AS "splitTenantId",invoice_split_row.enterprise_id AS "splitEnterpriseId",
      invoice_split_row.operation_id AS "splitOperationId",invoice_split_row.parent_request_id AS "splitParentRequestId",
      invoice_split_row.parent_revision AS "splitParentRevision",invoice_split_row.schema_version AS "splitSchemaVersion",
      invoice_split_row.recorded_at AS "splitRecordedAt",invoice_split_row.result_json AS "splitResult",
      cost_basis_row.tenant_id AS "costBasisTenantId",cost_basis_row.operation_id AS "costBasisOperationId",
      cost_basis_row.enterprise_id AS "costBasisEnterpriseId",cost_basis_row.basis_id AS "costBasisId",
      cost_basis_row.record_id AS "costBasisRecordId",cost_basis_row.version AS "costBasisVersion",
      cost_basis_row.schema_version AS "costBasisSchemaVersion",cost_basis_row.recorded_at AS "costBasisRecordedAt",
      cost_basis_row.result_json AS "costBasisResult",
      refund_approval_row.tenant_id AS "refundApprovalTenantId",refund_approval_row.operation_id AS "refundApprovalOperationId",
      refund_approval_row.enterprise_id AS "refundApprovalEnterpriseId",refund_approval_row.record_id AS "refundApprovalRecordId",
      refund_approval_row.movement_id AS "refundApprovalMovementId",refund_approval_row.recorded_at AS "refundApprovalRecordedAt",
      refund_approval_row.schema_version AS "refundApprovalSchemaVersion",refund_approval_row.result_json AS "refundApprovalResult",
      revenue_stage_row.tenant_id AS "stageApprovalTenantId",revenue_stage_row.operation_id AS "stageApprovalOperationId",
      revenue_stage_row.enterprise_id AS "stageApprovalEnterpriseId",revenue_stage_row.record_id AS "stageApprovalRecordId",
      revenue_stage_row.charge_id AS "stageApprovalChargeId",revenue_stage_row.recorded_at AS "stageApprovalRecordedAt",
      revenue_stage_row.schema_version AS "stageApprovalSchemaVersion",revenue_stage_row.result_json AS "stageApprovalResult",
      refund_followup_row.tenant_id AS "followupTenantId",refund_followup_row.operation_id AS "followupOperationId",
      refund_followup_row.enterprise_id AS "followupEnterpriseId",refund_followup_row.record_id AS "followupRecordId",
      refund_followup_row.original_refund_id AS "followupOriginalId",refund_followup_row.successor_refund_id AS "followupSuccessorId",
      refund_followup_row.recorded_at AS "followupRecordedAt",refund_followup_row.schema_version AS "followupSchemaVersion",
      refund_followup_row.result_json AS "followupResult",
      procurement_receivable_row.tenant_id AS "procurementReceivableTenantId",procurement_receivable_row.operation_id AS "procurementReceivableOperationId",
      procurement_receivable_row.enterprise_id AS "procurementReceivableEnterpriseId",procurement_receivable_row.mapping_id AS "procurementReceivableMappingId",
      procurement_receivable_row.record_id AS "procurementReceivableRecordId",procurement_receivable_row.version AS "procurementReceivableVersion",
      procurement_receivable_row.recorded_at AS "procurementReceivableRecordedAt",procurement_receivable_row.schema_version AS "procurementReceivableSchemaVersion",
      procurement_receivable_row.result_json AS "procurementReceivableResult",
      additional_row.tenant_id AS "additionalChargeTenantId",additional_row.operation_id AS "additionalChargeOperationId",
      additional_row.enterprise_id AS "additionalChargeEnterpriseId",additional_row.basis_id AS "additionalChargeBasisId",
      additional_row.record_id AS "additionalChargeRecordId",additional_row.version AS "additionalChargeVersion",
      additional_row.recorded_at AS "additionalChargeRecordedAt",additional_row.schema_version AS "additionalChargeSchemaVersion",
      additional_row.result_json AS "additionalChargeResult",
      negotiation_row.operation_id AS "negotiationReceiptId",negotiation_row.negotiation_id AS "negotiationReceiptRecord",
      negotiation_row.revision AS "negotiationReceiptRevision",negotiation_row.recorded_at AS "negotiationReceiptRecordedAt",
      negotiation_row.result_json AS "negotiationReceiptResult"
      FROM "multimodal_operation_index" operation_row LEFT JOIN "multimodal_operations" legacy_row
        ON legacy_row.tenant_id=operation_row.tenant_id AND legacy_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_refund_application_receipts" application_row
        ON application_row.tenant_id=operation_row.tenant_id AND application_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_prepaid_receipts" prepaid_row
        ON prepaid_row.tenant_id=operation_row.tenant_id AND prepaid_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_sms_delivery_receipts" sms_row
        ON sms_row.tenant_id=operation_row.tenant_id AND sms_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_knowledge_binding_receipts" knowledge_row
        ON knowledge_row.tenant_id=operation_row.tenant_id AND knowledge_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_statement_review_receipts" review_row
        ON review_row.tenant_id=operation_row.tenant_id AND review_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_exception_receipts" exception_row
        ON exception_row.tenant_id=operation_row.tenant_id AND exception_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_claim_accounting_receipts" claim_accounting_row
        ON claim_accounting_row.tenant_id=operation_row.tenant_id AND claim_accounting_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_transport_event_draft_receipts" event_draft_row
        ON event_draft_row.tenant_id=operation_row.tenant_id AND event_draft_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_carrier_scope_operations" carrier_scope_row
        ON carrier_scope_row.tenant_id=operation_row.tenant_id AND carrier_scope_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_carrier_scope_versions" carrier_scope_version
        ON carrier_scope_version.tenant_id=carrier_scope_row.tenant_id AND carrier_scope_version.connection_id=carrier_scope_row.connection_id
          AND carrier_scope_version.target_version=carrier_scope_row.target_version AND carrier_scope_version.revision=carrier_scope_row.revision
      LEFT JOIN "multimodal_invoice_split_receipts" invoice_split_row
        ON invoice_split_row.tenant_id=operation_row.tenant_id AND invoice_split_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_direct_cost_basis_receipts" cost_basis_row
        ON cost_basis_row.tenant_id=operation_row.tenant_id AND cost_basis_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_refund_change_approval_receipts" refund_approval_row
        ON refund_approval_row.tenant_id=operation_row.tenant_id AND refund_approval_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_revenue_stage_approval_receipts" revenue_stage_row
        ON revenue_stage_row.tenant_id=operation_row.tenant_id AND revenue_stage_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_refund_followup_receipts" refund_followup_row
        ON refund_followup_row.tenant_id=operation_row.tenant_id AND refund_followup_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_procurement_receivable_receipts" procurement_receivable_row
        ON procurement_receivable_row.tenant_id=operation_row.tenant_id AND procurement_receivable_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_additional_charge_receipts" additional_row
        ON additional_row.tenant_id=operation_row.tenant_id AND additional_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_plan_eta_receipts" plan_eta_row
        ON plan_eta_row.tenant_id=operation_row.tenant_id AND plan_eta_row.operation_id=operation_row.operation_id
      LEFT JOIN "multimodal_quote_negotiation_receipts" negotiation_row
        ON negotiation_row.tenant_id=operation_row.tenant_id AND negotiation_row.operation_id=operation_row.operation_id
      WHERE operation_row.tenant_id=${this.tenantId} AND operation_row.operation_id=${operationId}`);
    if (rows.length > 1) throw new Error("原操作索引重复或领域关联不唯一");
    if (!rows[0]) return;
    const index = decodeMultimodalOperationIndex(this.tenantId, operationId, rows[0]);
    const legacyResult = typeof rows[0].legacyResult === "string" ? JSON.parse(rows[0].legacyResult) : rows[0].legacyResult;
    if (index.storageKind === "legacy") {
      if (rows[0].legacyOperationId !== operationId || rows[0].legacyActorId !== index.actorId
        || rows[0].legacyFingerprint !== index.fingerprint || rows[0].legacyEnterpriseId !== index.enterpriseId
        || requestFingerprint(legacyResult) !== requestFingerprint(index.result))
        throw new MultimodalError("state_conflict", "历史收据与统一操作号索引不一致");
    } else if ([rows[0].legacyOperationId, rows[0].legacyActorId, rows[0].legacyFingerprint, rows[0].legacyEnterpriseId, rows[0].legacyResult]
      .some(value => value !== null)) throw new MultimodalError("state_conflict", "独立领域操作号混入旧表结果");
    const domainResults = [rows[0].carrierResult, rows[0].paymentIntegrationResult, rows[0].merchantVerificationResult, rows[0].portalResult, rows[0].profileResult, rows[0].containerResult, rows[0].handoverResult, rows[0].settlementResult, rows[0].invoiceResult, rows[0].reportingResult, rows[0].transportResult, rows[0].billingResult, rows[0].resourceSafetyResult, rows[0].communicationResult, rows[0].benefitsResult, rows[0].ordersResult, rows[0].plansResult, rows[0].waybillResult,
      rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult];
    if (domainResults.filter(value => value !== null).length > 1) throw new Error("原操作包含冲突的业务结果类型");
    const applicationReceipt = decodeIndependentRefundApplicationReceipt(this.tenantId, operationId, rows[0]);
    const prepaidReceipt = decodeIndependentPrepaidReceipt(this.tenantId, operationId, { ...rows[0], enterprise: rows[0].result });
    const smsReceipt = decodeIndependentSmsReceipt(this.tenantId, operationId, rows[0]);
    const knowledgeReceipt = decodeIndependentKnowledgeBindingReceipt(this.tenantId, operationId, rows[0]);
    const statementDisputeReceipt = decodeIndependentStatementDisputeReceipt(this.tenantId, operationId, rows[0]);
    const exceptionReceipt = decodeIndependentExceptionReceipt(this.tenantId, operationId, rows[0]);
    const claimAccountingReceipt = decodeIndependentClaimAccountingReceipt(this.tenantId, operationId, rows[0]);
    const transportEventDraftReceipt = decodeTransportEventDraftReceipt(this.tenantId, operationId, rows[0]);
    const carrierScopeReceipt = decodeCarrierConnectionScopeReceipt(this.tenantId, operationId, rows[0]);
    const invoiceSplitReceipt = decodeIndependentInvoiceRequestSplitReceipt(this.tenantId, operationId, rows[0]);
    const directCostBasisReceipt = decodeIndependentDirectCostBasisReceipt(this.tenantId, operationId, rows[0]);
    const refundApprovalReceipt = decodeIndependentRefundChangeApprovalReceipt(this.tenantId, operationId, rows[0]);
    const revenueStageReceipt = decodeIndependentRevenueStageApprovalReceipt(this.tenantId, operationId, rows[0]);
    const refundFollowupReceipt = decodeIndependentRefundFollowupReceipt(this.tenantId, operationId, rows[0]);
    const procurementReceivableReceipt = decodeIndependentProcurementReceivableReceipt(this.tenantId, operationId, rows[0]);
    const additionalReceipt = decodeIndependentAdditionalChargeReceipt(this.tenantId, operationId, rows[0]);
    const planEtaReceipt = decodeIndependentPlanEtaReceipt(this.tenantId, operationId, rows[0]);
    const negotiationReceipt = decodeQuoteNegotiationReceipt(this.tenantId, operationId, rows[0]);
    let optimizationReceipt: ReturnType<typeof decodeOptimizationOperationReceipt> | undefined;
    if (index.storageKind === "optimization") {
      const optRows = await this.tx.$queryRaw<Array<{
        optTenantId: string; optOperationId: string; optEnterpriseId: string; optSchemaVersion: number | bigint; optResult: unknown;
      }>>(sql`SELECT tenant_id AS "optTenantId",operation_id AS "optOperationId",enterprise_id AS "optEnterpriseId",
        schema_version AS "optSchemaVersion",result_json AS "optResult"
        FROM "multimodal_optimization_receipts" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
      if (optRows.length !== 1) throw new MultimodalError("state_conflict", "原优化收据与全域操作索引不一致");
      const opt = optRows[0];
      if (opt.optTenantId !== this.tenantId || opt.optOperationId !== operationId
        || opt.optEnterpriseId !== index.enterpriseId || Number(opt.optSchemaVersion) !== 1 || !index.result)
        throw new MultimodalError("state_conflict", "原优化收据与全域操作索引不一致");
      optimizationReceipt = decodeOptimizationOperationReceipt(this.tenantId, operationId, { actorId: index.actorId, fingerprint: index.fingerprint,
        enterpriseId: index.enterpriseId, result: index.result, optimizationResult: opt.optResult });
    }
    let policyReceipt: ReturnType<typeof decodeIndependentCarrierPolicyReceipt> | undefined;
    if (index.storageKind === "carrier_policy") {
      const policyRows = await this.tx.$queryRaw<Array<Pick<CarrierPolicyReceiptRow,
        "policyResultTenantId" | "policyResultOperationId" | "policyResultEnterpriseId" | "policyResultId" | "policyResultRevision" | "policyResultSchemaVersion" | "policyResult">>>(sql`
        SELECT tenant_id AS "policyResultTenantId",operation_id AS "policyResultOperationId",enterprise_id AS "policyResultEnterpriseId",
          policy_id AS "policyResultId",revision AS "policyResultRevision",schema_version AS "policyResultSchemaVersion",result AS "policyResult"
        FROM "multimodal_carrier_policy_results" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
      if (policyRows.length > 1) throw new MultimodalError("state_conflict", "原政策收据与全域操作号或独立结果不一致");
      const empty = { policyResultTenantId: null, policyResultOperationId: null, policyResultEnterpriseId: null,
        policyResultId: null, policyResultRevision: null, policyResultSchemaVersion: null, policyResult: null };
      policyReceipt = decodeIndependentCarrierPolicyReceipt(this.tenantId, operationId, { ...rows[0], ...(policyRows[0] ?? empty) });
    }
    let policyInterventionReceipt: ReturnType<typeof decodeIndependentCarrierPolicyInterventionReceipt> | undefined;
    if (index.storageKind === "carrier_policy_intervention") {
      const interventionRows = await this.tx.$queryRaw<Array<Pick<CarrierPolicyInterventionReceiptRow,
        "interventionResultTenantId" | "interventionResultOperationId" | "interventionResultEnterpriseId" | "interventionResultId" | "interventionResultRevision" | "interventionResultSchemaVersion" | "interventionResult">>>(sql`
        SELECT tenant_id AS "interventionResultTenantId",operation_id AS "interventionResultOperationId",enterprise_id AS "interventionResultEnterpriseId",
          intervention_id AS "interventionResultId",revision AS "interventionResultRevision",schema_version AS "interventionResultSchemaVersion",result AS "interventionResult"
        FROM "multimodal_carrier_policy_intervention_results" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
      if (interventionRows.length > 1) throw new MultimodalError("state_conflict", "原政策收据与全域操作号或独立结果不一致");
      const empty = { interventionResultTenantId: null, interventionResultOperationId: null, interventionResultEnterpriseId: null,
        interventionResultId: null, interventionResultRevision: null, interventionResultSchemaVersion: null, interventionResult: null };
      policyInterventionReceipt = decodeIndependentCarrierPolicyInterventionReceipt(this.tenantId, operationId, { ...rows[0], ...(interventionRows[0] ?? empty) });
    }
    if ([optimizationReceipt, policyReceipt, policyInterventionReceipt, planEtaReceipt, negotiationReceipt, refundApprovalReceipt, revenueStageReceipt, procurementReceivableReceipt, additionalReceipt, refundFollowupReceipt, directCostBasisReceipt, applicationReceipt, prepaidReceipt, smsReceipt, knowledgeReceipt, statementDisputeReceipt, exceptionReceipt, claimAccountingReceipt, transportEventDraftReceipt, carrierScopeReceipt, invoiceSplitReceipt].filter(Boolean).length > 1) throw new Error("原操作包含多个独立领域收据");
    if (optimizationReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原优化操作包含其他领域结果");
      return optimizationReceipt;
    }
    if (policyReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原企业政策操作包含其他领域结果");
      return policyReceipt;
    }
    if (policyInterventionReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原政策人工接管操作包含其他领域结果");
      return policyInterventionReceipt;
    }
    if (additionalReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原附加费核准操作包含其他领域结果");
      return additionalReceipt;
    }
    if (planEtaReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原ETA操作包含其他领域结果");
      return planEtaReceipt;
    }
    if (revenueStageReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原阶段收入核准操作包含其他领域结果");
      return revenueStageReceipt;
    }
    if (negotiationReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原议价操作包含其他领域结果");
      return negotiationReceipt;
    }
    if (procurementReceivableReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原委托应收核准操作包含其他领域结果");
      return procurementReceivableReceipt;
    }
    if (refundApprovalReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原退款核准操作包含其他领域结果");
      return refundApprovalReceipt;
    }
    if (refundFollowupReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原退款后继操作包含其他领域结果");
      return refundFollowupReceipt;
    }
    if (directCostBasisReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原成本依据操作包含其他领域结果");
      return directCostBasisReceipt;
    }
    if (invoiceSplitReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原分票操作包含其他领域结果");
      return invoiceSplitReceipt;
    }
    if (carrierScopeReceipt) {
      if (domainResults.some(value => value !== null)) throw new MultimodalError("state_conflict", "原企业范围操作包含其他领域结果");
      return carrierScopeReceipt;
    }
    if (transportEventDraftReceipt) {
      if (domainResults.some(value => value !== null)) throw new Error("原物流材料操作包含其他领域结果");
      return transportEventDraftReceipt;
    }
    if (claimAccountingReceipt) {
      if (domainResults.some(value => value !== null)) throw new Error("原理赔财务操作包含其他领域结果");
      return claimAccountingReceipt;
    }
    if (exceptionReceipt) {
      if (domainResults.some(value => value !== null)) throw new Error("原异常操作包含其他领域结果");
      return exceptionReceipt;
    }
    if (statementDisputeReceipt) {
      if (domainResults.some(value => value !== null)) throw new Error("原逐行对账操作包含其他领域结果");
      return statementDisputeReceipt;
    }
    if (knowledgeReceipt) {
      if (index.storageKind !== "legacy" && index.storageKind !== "knowledge_binding") throw new Error("知识绑定收据与原操作号定位不符");
      if (domainResults.some(value => value !== null)) throw new Error("原知识绑定操作包含其他领域结果");
      return knowledgeReceipt;
    }
    if (smsReceipt) {
      if (index.storageKind !== "legacy" && index.storageKind !== "sms_delivery") throw new Error("短信收据与原操作号定位不符");
      if (domainResults.some(value => value !== null)) throw new Error("原短信操作包含其他领域结果");
      return smsReceipt;
    }
    if (applicationReceipt) {
      if (index.storageKind !== "legacy") throw new Error("退款申请收据与原操作号定位不符");
      if (domainResults.some(value => value !== null)) throw new Error("原申请操作包含其他领域结果");
      return applicationReceipt;
    }
    if (prepaidReceipt) {
      if (index.storageKind !== "legacy") throw new Error("预收用途收据与原操作号定位不符");
      if (domainResults.some(value => value !== null)) throw new Error("原预收操作包含其他领域结果");
      return prepaidReceipt;
    }
    if (index.storageKind !== "legacy") throw new MultimodalError("state_conflict", "独立领域原收据缺失，不能推断业务结果");
    if (rows[0].carrierResult !== null) return decodeCarrierReceipt(this.tenantId, operationId, { ...rows[0], enterpriseId: rows[0].enterpriseId ?? "" });
    if (rows[0].paymentIntegrationResult !== null) return decodePaymentIntegrationReceipt(this.tenantId, operationId, { ...rows[0], enterpriseId: rows[0].enterpriseId ?? "" });
    if (rows[0].merchantVerificationResult !== null) return decodeMerchantVerificationReceipt(this.tenantId, operationId, rows[0]);
    const operationsCase = decodeOperationsCaseReceipt(this.tenantId, operationId, rows[0]);
    if (operationsCase) return operationsCase;
    if (rows[0].portalResult !== null) return decodePortalReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].profileResult !== null) return decodeProfileReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].containerResult !== null) return decodeContainerReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].handoverResult !== null) return decodeHandoversReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].waybillResult !== null) return decodeWaybillReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].plansResult !== null) return decodeProjectPlansReceipt(this.tenantId, operationId, rows[0]) ?? decodePlansReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].ordersResult !== null) return decodeOrdersReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].communicationResult !== null) {
      if ([rows[0].transportResult, rows[0].billingResult, rows[0].resourceSafetyResult, rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
        throw new Error("原操作包含冲突的业务结果类型");
      return decodeSupportReplyDraftReceipt(this.tenantId, operationId, rows[0]) ?? decodePublishingReceipt(this.tenantId, operationId, rows[0]) ?? decodeCommunicationReceipt(this.tenantId, operationId, rows[0]);
    }
    if (rows[0].resourceSafetyResult !== null) {
      if ([rows[0].transportResult, rows[0].billingResult, rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
        throw new Error("原操作包含冲突的业务结果类型");
      return decodeSafetyReceipt(this.tenantId, operationId, rows[0]);
    }
    if (rows[0].transportResult !== null) {
      if ([rows[0].billingResult, rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
        throw new Error("原操作包含冲突的业务结果类型");
      return decodeTransportReceipt(this.tenantId, operationId, rows[0]);
    }
    const enterprise = EnterpriseSchema.parse(rows[0].result); this.own(enterprise);
    if (enterprise.id !== rows[0].enterpriseId) throw new Error("原收据的企业索引不一致");
    const billing = decodeBillingResult(rows[0].billingResult, this.tenantId, enterprise.id);
    const benefits = decodeBenefitsResult(rows[0].benefitsResult, this.tenantId, enterprise.id);
    if (billing && [rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
      throw new Error("计费原操作包含冲突的目录结果");
    const settlement = decodeSettlementResult(rows[0].settlementResult, this.tenantId, enterprise.id);
    const invoice = decodeInvoiceResult(rows[0].invoiceResult, this.tenantId, enterprise.id);
    const reporting = decodeReportingResult(rows[0].reportingResult, this.tenantId, enterprise.id);
    const receipt = { operationId, actorId: rows[0].actorId, fingerprint: rows[0].fingerprint, enterprise,
      ...(settlement ? { settlement } : {}),
      ...(invoice ? { invoice } : {}),
      ...(reporting ? { reporting } : {}),
      ...(billing ? { billing } : {}),
      ...(benefits ? { benefits } : {}),
      ...(rows[0].memberResult !== null ? { member: EnterpriseMemberSchema.parse(rows[0].memberResult) } : {}),
      ...(rows[0].partyResult !== null ? { party: PartySchema.parse(rows[0].partyResult) } : {}),
      ...(rows[0].qualificationResult !== null ? { qualification: QualificationSchema.parse(rows[0].qualificationResult) } : {}),
      ...(rows[0].accountResult !== null ? { account: AccountSchema.parse(rows[0].accountResult) } : {}),
      ...(rows[0].customerMemberResult !== null ? { customerMember: CustomerMemberSchema.parse(rows[0].customerMemberResult) } : {}) };
    if (!receipt.actorId || !/^[a-f0-9]{64}$/.test(receipt.fingerprint)
      || [receipt.party, receipt.qualification, receipt.account].some(value => value && (value.tenantId !== this.tenantId || value.enterpriseId !== enterprise.id))
      || [receipt.member, receipt.customerMember].some(value => value && value.enterpriseId !== enterprise.id))
      throw new Error("原企业收据的主体资料或操作身份与索引不符");
    return receipt;
  }
  async saveReceipt(receipt: StoredReceipt) {
    this.write(); this.own(receipt.enterprise);
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: receipt.operationId, actorId: receipt.actorId,
      fingerprint: receipt.fingerprint, enterpriseId: receipt.enterprise.id, enterprise: receipt.enterprise });
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,member_result,party_result,qualification_result,account_result,customer_member_result,billing_result,benefits_result,settlement_result,invoice_result,reporting_result)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.actorId},${receipt.fingerprint},${receipt.enterprise.id},CAST(${JSON.stringify(receipt.enterprise)} AS JSONB),
        CAST(${receipt.member ? JSON.stringify(receipt.member) : null} AS JSONB),CAST(${receipt.party ? JSON.stringify(receipt.party) : null} AS JSONB),
        CAST(${receipt.qualification ? JSON.stringify(receipt.qualification) : null} AS JSONB),CAST(${receipt.account ? JSON.stringify(receipt.account) : null} AS JSONB),
        CAST(${receipt.customerMember ? JSON.stringify(receipt.customerMember) : null} AS JSONB),CAST(${receipt.billing ? JSON.stringify(decodeBillingResult(receipt.billing, this.tenantId, receipt.enterprise.id)) : null} AS JSONB),
        CAST(${receipt.benefits ? JSON.stringify(decodeBenefitsResult(receipt.benefits, this.tenantId, receipt.enterprise.id)) : null} AS JSONB),
        CAST(${receipt.settlement ? JSON.stringify(decodeSettlementResult(receipt.settlement, this.tenantId, receipt.enterprise.id)) : null} AS JSONB),
        CAST(${receipt.invoice ? JSON.stringify(decodeInvoiceResult(receipt.invoice, this.tenantId, receipt.enterprise.id)) : null} AS JSONB),
        CAST(${receipt.reporting ? JSON.stringify(decodeReportingResult(receipt.reporting, this.tenantId, receipt.enterprise.id)) : null} AS JSONB))`);
    await this.audit(receipt);
  }
}
/** 原宿主同事务读取器及事件下游使用同一仓储；未给审计的只读仓储不能保存原收据。 */
export function createPostgresMultimodalRepository(tx: MultimodalSqlTransaction, tenantId: string, writable = false,
  original: { actor?: { id: string; audit(event: CoreBusinessAuditInput): Promise<void> };
    audit?(receipt: StoredOperationReceipt): Promise<void>; append?(event: CommunicationEvent): Promise<void>; appendPublishing?(event: PublishingEvent): Promise<void> } = {}) {
  return new PostgresEnterpriseRepository(tx, tenantId, original.audit ?? (async () => { throw new Error("原审计参加者未装配"); }), writable, original.append, original.appendPublishing, original.actor);
}
/** 原主体已锁定Tenant后使用；服务身份参加者加入同一Native，不另开事务或升级只读仓储。 */
export async function lockMultimodalTenant(tx: MultimodalSqlTransaction, tenantId: string, write: boolean): Promise<void> {
  if (!tx || "$transaction" in tx) throw new MultimodalError("denied", "业务锁只能加入原Native事务");
  if (write) {
    await tx.$executeRaw(sql`INSERT INTO "multimodal_tenant_locks" (tenant_id) VALUES (${tenantId}) ON CONFLICT (tenant_id) DO NOTHING`);
    await tx.$queryRaw(sql`SELECT tenant_id FROM "multimodal_tenant_locks" WHERE tenant_id=${tenantId} FOR UPDATE`);
  } else {
    // 已有企业必有锁行；空租户读取不制造初始化数据。
    await tx.$queryRaw(sql`SELECT tenant_id FROM "multimodal_tenant_locks" WHERE tenant_id=${tenantId} FOR SHARE`);
  }
}
export function createPostgresMultimodalExecution<Tx extends MultimodalSqlTransaction>(database: MultimodalSqlClient<Tx>, authority: {
  authorize(tx: Tx, request: ExecutionRequest): Promise<MultimodalAccess & { revalidate(): Promise<void> }>;
  audit(tx: Tx, receipt: StoredOperationReceipt): Promise<void>;
  auditBusiness?(tx: Tx, event: CoreBusinessAuditInput): Promise<void>;
  event?(tx: Tx, event: CommunicationEvent): Promise<void>;
  publishingEvent?(tx: Tx, event: PublishingEvent): Promise<void>;
}): MultimodalExecution {
  return { run: (request, work) => database.$transaction(async tx => {
    const access = await authority.authorize(tx, request);
    if (access.tenantId !== request.principal.tenantId || access.userId !== request.principal.subjectId)
      throw new MultimodalError("denied", "原认证主体与同事务业务范围不一致");
    await lockMultimodalTenant(tx, access.tenantId, Boolean(request.write));
    const repository = createPostgresMultimodalRepository(tx, access.tenantId, Boolean(request.write), { audit: receipt => authority.audit(tx, receipt),
      ...(authority.auditBusiness ? { actor: { id: access.userId, audit: event => authority.auditBusiness!(tx, event) } } : {}),
      ...(authority.event ? { append: event => authority.event!(tx, event) } : {}),
      ...(authority.publishingEvent ? { appendPublishing: event => authority.publishingEvent!(tx, event) } : {}) });
    const current = { ...access, principal: request.principal };
    // 原Auth只给角色；当前企业集合须在同一租户锁/事务内从正式登记读取，不能从请求或缓存带入。
    const operationsEnterpriseIds = current.operationsRead ? (await platformOperationsAuthority(repository, current)).enterpriseIds : undefined;
    const result = await work(repository, { ...current, operationsEnterpriseIds });
    await repository.flushCommunications();
    await access.revalidate(); return result;
  }, { isolationLevel: "ReadCommitted" }) };
}

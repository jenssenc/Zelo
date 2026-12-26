/** 主体申请、审核与分步开通。复用宿主事务及当前身份；业务、原收据、平台审计一起提交。 */
import { StoredProcurementReceivableReceipt as ProcurementReceivableStoredSchema, type StoredProcurementReceivableReceipt } from "./settlements/procurement-receivables/contracts";
import type { ProcurementReceivableRepository } from "./settlements/procurement-receivables/ports";
import type { AdditionalChargeRepository } from "./settlements/additional-charge-bases/ports";
import { StoredAdditionalChargeReceipt } from "./settlements/additional-charge-bases/contracts";
import { createProcurementAcceptanceReader } from "./finance-procurement-receivable-source";
import { createHash, randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { createWorkspaceServices } from "./enterprise-workspace/service";
import { createOptimizationModuleServices, type OptimizationModuleServices } from "./optimization/services";
import { createEnterpriseAccountServices, type EnterpriseAccountServices, type EnterpriseAccountContext } from "./employee-applications/assembly";
import { linkStore } from "./portal/account-applications/link-store";
import { createContainerUsageServices, type ContainerUsagePort } from "./handovers/container-usage/services";
import { createDeliveredUnpackingServices, type DeliveredUnpackingPort } from "./handovers/delivered-unpacking/services";
import { createCustomerProjectUsageSource, CustomerContainerUsageService } from "./handovers/container-usage/customer";
import { createCostPeriodServices, type CostPeriodModuleServices } from "./settlements/cost-periods/services";
import { createCostPeriodReportingSource } from "./settlements/cost-periods/reporting";
import { createChargeHistoryReportingSources, type ChargeHistorySourceOptions } from "./settlements/charge-history";
import { createFinancialReferenceReader } from "./reporting/financial-references";
import { createCustomerEvaluationServices, type CustomerEvaluationHost } from "./communications/customer/evaluation-services";
import type { CustomerEvaluationService } from "./communications/customer/evaluation-service";
import type { PlanEtaRepository, StoredPlanEtaReceipt } from "./optimization/eta-ports";
import type { StoredOptimizationReceipt } from "./optimization/ports";
import type { StoredPolicyReceipt, StoredPolicyInterventionReceipt } from "./optimization/policy-ports";
import type { StoredCapacityForecastReceipt } from "./optimization/forecast-ports";
import type { StoredRouteSearchReceipt } from "./optimization/route-ports";
import type { StoredRoutePlanReceipt } from "./optimization/route-plan-ports";
import type { StoredRoutePreferenceReceipt } from "./optimization/route-preference-ports";
import { createRoutePlanCommunicationSource, routePlanCommunicationEvent } from "./route-plan-communications";
import { SupervisionSubmissionService } from "./reporting/supervision-submissions/service";
import type { SupervisionTermsRepository } from "./reporting/supervision-submissions/ports";
import type { OptimizationPermission } from "./optimization/contracts";
import { createMultimodalAttachmentParticipants } from "./attachments/participants";
import type { MultimodalAttachmentApplication } from "./attachments/application";
import type { AttachmentContexts, AttachmentFileApplication, AttachmentFiles, AttachmentOwner, DeliveryAttachmentDependencies, SupportAttachmentDependencies, WeighingAttachmentDependencies } from "./attachments/ports";
import type { FinanceAttachmentDependencies } from "./attachments/finance";
import type { PortalAttachmentDependencies } from "./attachments/portal";
import type { FileStorageAuthority, FileContentReadResult } from "@rental-os/platform-server/files";
import { multimodalNative, type MultimodalSqlTransaction } from "./postgres";
import type { CarrierManagementHost } from "./carrier-management";
import type { CarrierSourceNative } from "./integrations/carrier-sources/ports";
import { createCarrierCommunicationSources } from "./integrations/carrier-communications";
import { createMultimodalSubdomainServices, type MultimodalSubdomainServices, createBenefitCustomerReadServices, type BenefitCustomerReadServices, createProjectBatchesServices, type ProjectBatchesServices } from "./subdomains/services";
import { createPostgresEventConsumerServices } from "./communications/work-items/services";
import type { MultimodalEventConsumerService } from "./communications/work-items/service";
import type { CarrierPermission } from "./integrations/carriers/contracts";
import type { CarrierRepository, StoredCarrierReceipt } from "./integrations/carriers/ports";
import type { PaymentIntegrationPermission } from "./integrations/payments/contracts";
import type { PaymentIntegrationRepository, StoredPaymentIntegrationReceipt } from "./integrations/payments/ports";
import type { MerchantVerificationRepository, StoredMerchantVerificationReceipt } from "./integrations/merchant-verification/ports";
import { createPaymentManagement, type PaymentManagementHost } from "./payment-management";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ActivateEnterprise, EnterpriseQuery, Id, MULTIMODAL_CORE_VERSION, MultimodalError, ResubmitEnterprise, ReviewEnterprise, SetEnterpriseAvailability,
  SetEnterpriseMember, SubmitEnterprise, type Enterprise, type EnterpriseMember, type Permission, type Receipt } from "./contracts";

import { MultimodalDirectoryService, type DirectoryRepository } from "./directory";
import { MultimodalBillingService } from "./billing/service";
import type { BillingPermission } from "./billing/contracts";
import type { BillingRepository } from "./billing/ports";
import { MultimodalTransportResourcesService } from "./transport-resources/service";
import type { TransportPermission } from "./transport-resources/contracts";
import type { StoredTransportReceipt, TransportResourcesRepository } from "./transport-resources/ports";
import { MultimodalResourceSafetyService } from "./resource-safety/service";
import type { ResourceSafetyPermission } from "./resource-safety/contracts";
import type { ResourceSafetyRepository, StoredSafetyReceipt } from "./resource-safety/ports";
import { MultimodalCommunicationService } from "./communications/service";
import { createSmsDeliveryServices, type SmsDeliveryHost } from "./communications/delivery/services";
import type { SmsRepository, StoredSmsReceipt } from "./communications/delivery/ports";
export type { SmsDeliveryHost, SmsDeliveryHostSources } from "./communications/delivery/services";
import { createKnowledgeBindingAssembly } from "./knowledge-bindings/assembly";
import type { KnowledgeBindingHost } from "./knowledge-bindings/host";
import type { MultimodalScheduledPublishing } from "./portal/scheduled-publishing/service";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { BindingOperations, StoredBindingReceipt } from "./knowledge-bindings/ports";
export type { KnowledgeBindingHost } from "./knowledge-bindings/host";
import { MultimodalSupportReplyDraftService } from "./communications/support-drafts/service";
import type { SupportReplyDraftRepository, StoredSupportReplyDraftReceipt } from "./communications/support-drafts/ports";
import { createSupportReplyDraftSender } from "./support-reply";
import { MultimodalCustomerCommunicationService } from "./communications/customer/service";
import { createCustomerCommunicationSources, customerSupportOrganizationsIn } from "./communications/customer/sources";
import { CommunicationEvent, type CommunicationPermission } from "./communications/contracts";
import type { CommunicationRepository, CommunicationSources, StoredCommunicationReceipt } from "./communications/ports";
import { MultimodalBenefitsService } from "./benefits/service";
import type { BenefitsPermission } from "./benefits/contracts";
import type { BenefitsRepository } from "./benefits/ports";
import { createMultimodalBenefitSources } from "./business-sources";
import { createContractReductionBenefitParticipant } from "./benefits/contract-reduction";
import { MultimodalOrdersService } from "./orders/service";
import { CustomerOrderTransportService } from "./orders/customer-transport/service";
import { CustomerProjectTransportService } from "./orders/customer-transport/project-progress";
import type { OrderPermission } from "./orders/contracts";
import type { OrdersRepository, StoredOrdersReceipt } from "./orders/ports";
import { createOrderCommunicationSources } from "./order-communications";
import { createSupportClosureSource } from "./support-closure";
import { MultimodalTransportPlansService } from "./transport-plans/service";
import type { PlanPermission } from "./transport-plans/contracts";
import type { StoredPlansReceipt, TransportPlansRepository } from "./transport-plans/ports";
import { createPlanCommunicationSource } from "./plan-communications";
import { WaybillReceiptSchema, type WaybillPermission } from "./waybills/contracts";
import type { StoredWaybillReceipt, WaybillsRepository } from "./waybills/ports";
import { MultimodalWaybillsService } from "./waybills/service";
import type { TransportEventDraftRepository, StoredTransportEventDraftReceipt } from "./waybills/event-drafts/ports";
import { createTransportEventDraftServices, type TransportEventDraftModuleServices,
  createHandoverWeighingServices, type HandoverWeighingModuleServices,
  createPickupHandoverServices, type PickupHandoverModuleServices,
  createProjectQualityServices, type ProjectQualityModuleServices,
  createRailwayRequestsServices, type RailwayRequestsModuleServices } from "./subdomains/services";
import { isRailwayRequestAction } from "./waybills/rail-requests/facts";
import { assertRailwayReceiptIn } from "./waybills/rail-requests/receipts";
import { railwayBookingOriginalIn } from "./waybills/rail-requests/source";
import { createCarrierConnectionScopeAssembly, type CarrierConnectionScopeAssemblyHost,
  type CarrierConnectionScopeApi } from "./subdomains/carrier-connection-scopes-services";
import { createCarrierWebhookReadAssembly, type CarrierWebhookReadAssemblyHost,
  type CarrierWebhookReadApi, type CarrierWebhookReadAssembly } from "./subdomains/carrier-webhook-reads-services";
import { createCarrierWebhookSupportAssembly, type CarrierWebhookSupportApi } from "./subdomains/carrier-webhook-support-services";
import { CARRIER_CONNECTION_SCOPE_STORAGE, type CarrierConnectionScopeReceipt } from "./integrations/carrier-webhook-management/connection-scopes/contracts";
import { createTrunkFailureReleaseParticipant } from "./waybills/trunk-failure-release";
import { createWaybillExecutionFacts, createWaybillSafetyImpacts } from "./waybills/facts";
import { createWaybillCommunicationSource, createWaybillMessageSource } from "./waybill-communications";
import { bookingCommunicationEventIn, railwayStageCommunicationEvent } from "./railway-communications";
import { HandoversReceiptSchema, type HandoverPermission } from "./handovers/contracts";
import type { HandoversRepository, StoredHandoversReceipt } from "./handovers/ports";
import { MultimodalHandoversService } from "./handovers/service";
import { ExceptionsReceiptSchema, type ExceptionPermission } from "./exceptions/contracts";
import type { ExceptionsRepository, StoredExceptionsReceipt } from "./exceptions/ports";
import { createExceptionsServices, type ExceptionsModuleServices } from "./subdomains/services";
import { createOriginReturnCargoParticipant } from "./exceptions/origin-return-source";
import { createOriginReturnReleaseParticipant } from "./exceptions/origin-return-release";
import { createTransportContractChangesSource } from "./exceptions/change-contract-execution";
import { createReverseTransportPlanSource } from "./exceptions/reverse-plan-sources";
import { createReverseTransportArrangementsSource } from "./exceptions/reverse-arrangements";
import { createExceptionCommunicationSource, exceptionCommunicationEvent, isExceptionEventKind } from "./exception-communications";
import { createHandoverCommunicationSource } from "./handover-communications";
import { ContainerReceiptSchema } from "./handovers/containers/contracts";
import { MultimodalContainersService } from "./handovers/containers/service";
import type { ContainersRepository, StoredContainerReceipt } from "./handovers/containers/ports";
import { containerCommunicationEvent, createContainerCommunicationSource } from "./container-communications";

import { MultimodalSettlementService } from "./settlements/service";
import type { SettlementPermission } from "./settlements/contracts";
import type { SettlementRepository } from "./settlements/ports";
import { createSettlementClaimParticipants } from "./settlements/claim-finance";
import type { ClaimAccountingRepository } from "./settlements/claim-accounting/ports";
import { StoredClaimAccountingReceipt as ClaimAccountingReceiptSchema, type StoredClaimAccountingReceipt } from "./settlements/claim-accounting/contracts";
import type { StatementDisputeRepository } from "./settlements/statement-disputes/ports";
import type { StoredStatementDisputeReceipt } from "./settlements/statement-disputes/contracts";
import type { RefundApplicationRepository, StoredRefundApplicationReceipt } from "./settlements/refund-applications/ports";
import { isRefundApplicationOperationReceipt } from "./settlements/refund-applications/operations";
import type { PrepaidRepository, StoredPrepaidReceipt } from "./settlements/prepaid-balances/ports";
import type { PrepaidFinalBasisHost } from "./settlements/prepaid-balances/services";
import { MultimodalInvoiceService } from "./invoices/service";
import type { InvoicePermission } from "./invoices/contracts";
import type { InvoiceRepository } from "./invoices/ports";
import type { InvoiceRedTaskRepository } from "./invoices/red-correction-tasks/ports";
import { StoredInvoiceRequestSplitReceipt as InvoiceRequestSplitReceiptSchema, type StoredInvoiceRequestSplitReceipt } from "./invoices/request-splits/contracts";
import type { InvoiceRequestSplitRepository, InvoiceRequestSplitOptions } from "./invoices/request-splits/ports";
import { createInvoiceSplitCommunicationReader, createInvoiceSplitCommunicationMessageSource } from "./subdomains/invoice-split-communications";
import { MultimodalReportingService } from "./reporting/service";
import type { ReportingPermission } from "./reporting/contracts";
import type { ReportingRepository } from "./reporting/ports";

import { createMultimodalFinanceSources, financeContext } from "./finance-sources";
import { createCloseoutContractFeesSource } from "./settlements/closeout-obligations";
import { reviewCloseoutReductionIn } from "./settlements/closeout-reduction-review";
import { createCloseoutDetailsParticipant } from "./settlements/closeout-details";
import { createMultimodalCloseoutSource } from "./finance-closeout-sources";
import { createMultimodalReportingSources } from "./finance-reporting-sources";
import { MultimodalCustomerProfileService } from "./customer-profile/service";
import type { AccountView, ProfilePermission } from "./customer-profile/contracts";
import type { CustomerProfileRepository, StoredProfileReceipt } from "./customer-profile/ports";
import { MultimodalPublishingService } from "./communications/publishing/service";
import type { PublishingRepository, PublishingContext, ReportJobs, ReportingSources as PublishingReportSources, StoredPublishingReceipt } from "./communications/publishing/ports";
import type { PublishingPermission } from "./communications/publishing/contracts";
import { createMultimodalPublishingSources, type PublishingRecipientAuthority } from "./publishing-sources";
import { readPublishingEvent } from "./communications/publishing/events";
import { createReportingSubscriptionSources } from "./reporting/subscriptions";
import { assertSupervisionMessage, supervisionEvent } from "./reporting/supervision-events";
import { MultimodalPortalService } from "./portal/service";
import type { PortalPermission } from "./portal/contracts";
import type { PortalRepository, PortalSources, StoredPortalReceipt } from "./portal/ports";
import { createMultimodalPortalSources } from "./portal-sources";
import { createPortalCommunicationSource, portalCommunicationEvent } from "./portal-communications";
import { createMultimodalAccountSource } from "./profile-sources";
import { createOperationsSources } from "./reporting/operations/finance";
import { MultimodalOperationsReadService } from "./reporting/operations/service";
import type { PlatformOperationsReadAccess } from "./reporting/operations/access";
import { OperationsCaseService } from "./reporting/operations-cases/service";
import type { OperationsCaseRepository, StoredOperationsCaseDraftReceipt } from "./reporting/operations-cases/ports";
import { createGovernanceIntakeSources } from "./communications/governance-intake/participant";
import { createGovernanceSources, type GovernanceSubjectAuthority } from "./governance-sources";
import { coreOperationsPage, platformOperationsAuthority } from "./operations-sources";
import { SettlementContextRunner } from "./settlements/context";
import { InvoiceContextRunner } from "./invoices/context";
import type { StoredProjectPlansReceipt } from "./transport-plans/project-ports";
import { createProjectWaybillExecutionFacts } from "./waybills/facts";
import { createProjectCommunicationSource, projectCommunicationEvent } from "./project-communications";
import { StoredDirectCostBasisReceipt as DirectCostBasisStoredSchema, type StoredDirectCostBasisReceipt } from "./settlements/direct-cost-basis/contracts";
import type { DirectCostBasisRepository } from "./settlements/direct-cost-basis/ports";
import { StoredRefundChangeApprovalReceipt as RefundChangeApprovalStoredSchema, type StoredRefundChangeApprovalReceipt } from "./settlements/refund-change-approvals/contracts";
import type { RefundChangeApprovalRepository } from "./settlements/refund-change-approvals/operations";
import { createRevenuePerformanceServices, type RevenuePerformanceServices } from "./settlements/revenue-performance/services";
import { createSupplierRevenuePerformanceSource } from "./settlements/supplier-revenue-performance";
import { StoredRevenueStageApprovalReceipt as RevenueStageApprovalStoredSchema, type StoredRevenueStageApprovalReceipt } from "./settlements/revenue-stage-approvals/contracts";
import type { RevenueStageApprovalRepository } from "./settlements/revenue-stage-approvals/operations";
import { createRevenueStageApprovalServices, type RevenueStageApprovalModuleServices } from "./settlements/revenue-stage-approvals/services";
import type { QuoteNegotiationRepository } from "./quote-negotiation/postgres";
import type { StoredQuoteNegotiationReceipt } from "./quote-negotiation/contracts";
import { QuoteNegotiationService } from "./quote-negotiation/service";
import { StoredRefundFollowupReceipt as RefundFollowupStoredSchema, type StoredRefundFollowupReceipt } from "./settlements/refund-followups/contracts";
import type { RefundFollowupRepository } from "./settlements/refund-followups/ports";

export interface StoredReceipt extends Receipt { actorId: string; fingerprint: string }
export interface EnterpriseAccess {
  customerAvailable?(id: string): Promise<boolean>;
  /** 仅原执行器写入的当前认证主体，跨业务原事务参加者据此复权。 */
  principal?: CorePrincipal;
  tenantId: string; userId: string; organizationId: string | null;
  dataScope: "all" | "organization" | "own";
  /** 政府跨企业读取须有独立权限且原数据范围为all；企业成员关系仍由仓储逐对象核对。 */
  globalRead: boolean;
  supervisionRead?: boolean; admissionRead?: boolean; directoryPermissions?: Permission[];
  membersRead?: boolean; enterpriseRead?: boolean;
  authorizedAdministratorId?: string;
  administratorScope?: { dataScope: "all" | "organization" | "own"; organizationId: string | null };
}
export interface EnterpriseRepository {
  directory: DirectoryRepository;
  /** 同租户锁内的运营授权索引，不能用于客户、政府或企业成员查询。 */
  operationsDirectory?(access: import("./reporting/operations/service").OperationsAccess):
    Promise<readonly Pick<Enterprise, "id" | "tenantId" | "legalName" | "revision">[]>;
  page(query: EnterpriseQuery, access: EnterpriseAccess): Promise<{ rows: Enterprise[]; total: number }>;
  find(id: string): Promise<Enterprise | undefined>;
  findByCreditCode(code: string): Promise<Enterprise | undefined>;
  hasMembership(enterpriseId: string, userId: string): Promise<boolean>;
  members(enterpriseId: string): Promise<EnterpriseMember[]>;
  setMember(value: EnterpriseMember, expectedRevision: number): Promise<void>;
  insert(value: Enterprise): Promise<void>;
  update(value: Enterprise, expectedRevision: number): Promise<void>;
  activateAdministrator(enterpriseId: string, userId: string, evidence: string): Promise<void>;
  receipt(operationId: string): Promise<StoredReceipt | undefined>;
  saveReceipt(receipt: StoredReceipt): Promise<void>;
}
export interface ExecutionRequest { principal: CorePrincipal; permission: Permission;
  purpose: "business" | "original_receipt"; write?: boolean; startsNewBusiness?: boolean; administratorId?: string; enablingMember?: boolean; targetAudience?: "operator" | "client" }
export interface EnterpriseExecution {
  run<T>(request: ExecutionRequest, work: (repository: EnterpriseRepository, access: EnterpriseAccess) => Promise<T>): Promise<T>;
}
export type StoredOperationReceipt = StoredCarrierReceipt | StoredPaymentIntegrationReceipt | StoredMerchantVerificationReceipt | StoredReceipt | StoredTransportReceipt | StoredSafetyReceipt | StoredCommunicationReceipt | StoredOrdersReceipt | StoredPlansReceipt | StoredProjectPlansReceipt | StoredWaybillReceipt | StoredHandoversReceipt | StoredContainerReceipt | StoredProfileReceipt | StoredPortalReceipt | StoredPublishingReceipt | StoredSupportReplyDraftReceipt | StoredOperationsCaseDraftReceipt | StoredRefundApplicationReceipt | StoredPrepaidReceipt | StoredSmsReceipt | StoredBindingReceipt | StoredStatementDisputeReceipt | StoredExceptionsReceipt | StoredClaimAccountingReceipt | StoredTransportEventDraftReceipt | CarrierConnectionScopeReceipt | StoredInvoiceRequestSplitReceipt | StoredDirectCostBasisReceipt | StoredRefundFollowupReceipt | StoredProcurementReceivableReceipt | StoredAdditionalChargeReceipt | StoredRefundChangeApprovalReceipt | StoredRevenueStageApprovalReceipt | StoredQuoteNegotiationReceipt | StoredPlanEtaReceipt | StoredOptimizationReceipt | StoredPolicyReceipt | StoredPolicyInterventionReceipt | StoredCapacityForecastReceipt | StoredRouteSearchReceipt | StoredRoutePlanReceipt | StoredRoutePreferenceReceipt;
export function isPlanEtaOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPlanEtaReceipt {
  return "etaId" in receipt && receipt.action === "save_plan_eta";
}
export function isOptimizationOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredOptimizationReceipt {
  return "runId" in receipt;
}
export function isPolicyOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPolicyReceipt {
  return "policyId" in receipt;
}
export function isPolicyInterventionOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPolicyInterventionReceipt {
  return "interventionId" in receipt;
}
export function isCapacityForecastOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredCapacityForecastReceipt {
  return "forecastId" in receipt;
}
export function isRouteSearchOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredRouteSearchReceipt {
  return "routeSearchId" in receipt;
}
export function isRoutePlanOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredRoutePlanReceipt {
  return "routePlanId" in receipt;
}
export function isRoutePreferenceOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredRoutePreferenceReceipt {
  return "routePreferenceId" in receipt;
}
export function isAdditionalChargeOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredAdditionalChargeReceipt {
  return StoredAdditionalChargeReceipt.safeParse(receipt).success;
}
export function isProcurementReceivableOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredProcurementReceivableReceipt {
  return ProcurementReceivableStoredSchema.safeParse(receipt).success;
}
export function isRefundChangeApprovalOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredRefundChangeApprovalReceipt {
  return RefundChangeApprovalStoredSchema.safeParse(receipt).success;
}
export function isRevenueStageApprovalOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredRevenueStageApprovalReceipt {
  return RevenueStageApprovalStoredSchema.safeParse(receipt).success;
}
export function isRefundFollowupOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredRefundFollowupReceipt {
  return RefundFollowupStoredSchema.safeParse(receipt).success;
}
export function isDirectCostBasisOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredDirectCostBasisReceipt {
  return DirectCostBasisStoredSchema.safeParse(receipt).success;
}
export function isInvoiceRequestSplitOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredInvoiceRequestSplitReceipt {
  return InvoiceRequestSplitReceiptSchema.safeParse(receipt).success;
}
export function isCarrierConnectionScopeOperationReceipt(receipt: StoredOperationReceipt): receipt is CarrierConnectionScopeReceipt {
  return "domain" in receipt && receipt.domain === CARRIER_CONNECTION_SCOPE_STORAGE;
}
export function isTransportEventDraftOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredTransportEventDraftReceipt {
  return "domain" in receipt && receipt.domain === "transport_event_draft";
}
export function isClaimAccountingOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredClaimAccountingReceipt {
  return ClaimAccountingReceiptSchema.safeParse(receipt).success;
}
export function isExceptionOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredExceptionsReceipt {
  return "requesterUserId" in receipt && "actorEnterpriseId" in receipt && "records" in receipt
    && ExceptionsReceiptSchema.shape.action.safeParse(receipt.action).success;
}
export function isStatementDisputeOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredStatementDisputeReceipt {
  return "record" in receipt && "basis" in receipt.record && "lastOperationId" in receipt.record;
}
export function isKnowledgeBindingOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredBindingReceipt {
  return "domain" in receipt && receipt.domain === "knowledge_binding";
}
export function isSmsOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredSmsReceipt {
  return "communications" in receipt && receipt.communications.kind === "sms_delivery";
}
export function isPrepaidOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPrepaidReceipt {
  return "prepaid" in receipt && receipt.prepaid.kind === "prepaid_carryover";
}
export function isProjectPlansOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredProjectPlansReceipt {
  return "projectId" in receipt && "records" in receipt;
}
export function isOperationsCaseReceipt(receipt: StoredOperationReceipt): receipt is StoredOperationsCaseDraftReceipt {
  return "reporting" in receipt && receipt.reporting?.kind === "operations_case_draft";
}
export function isSupportDraftOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredSupportReplyDraftReceipt {
  return "communications" in receipt && receipt.communications.kind === "support_reply_draft";
}
export function isPublishingOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPublishingReceipt {
  return "communications" in receipt && ["notification", "report_subscription", "news_subscription"].includes(receipt.communications.kind);
}
export function isPortalOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPortalReceipt {
  return "domain" in receipt && receipt.domain === "portal";
}
export function isContainerOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredContainerReceipt {
  return "records" in receipt && ContainerReceiptSchema.shape.action.safeParse(receipt.action).success;
}
export function isHandoverOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredHandoversReceipt {
  return "records" in receipt && HandoversReceiptSchema.shape.action.safeParse(receipt.action).success;
}
/** 原领域解码已经核完整收据；此处分派显式动作目录，避免同名document或records结构混淆。 */
export function isWaybillOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredWaybillReceipt {
  return "records" in receipt && WaybillReceiptSchema.shape.action.safeParse(receipt.action).success;
}
export interface MultimodalRepository extends EnterpriseRepository {
  carriers: CarrierRepository;
  paymentIntegrations: PaymentIntegrationRepository;
  merchantVerifications: MerchantVerificationRepository;
  operationsCases: OperationsCaseRepository;
  supportReplyDrafts: SupportReplyDraftRepository;
  publishing: PublishingRepository;
  portal: PortalRepository;
  customerProfile: CustomerProfileRepository;
  settlements: SettlementRepository;
  claimAccounting: ClaimAccountingRepository;
  directCostBasis: DirectCostBasisRepository;
  procurementReceivables: ProcurementReceivableRepository;
  additionalChargeBases: AdditionalChargeRepository;
  refundFollowups: RefundFollowupRepository;
  refundChangeApprovals: RefundChangeApprovalRepository;
  revenueStageApprovals: RevenueStageApprovalRepository;
  quoteNegotiations: QuoteNegotiationRepository;
  refundApplications: RefundApplicationRepository;
  prepaidBalances: PrepaidRepository;
  statementDisputes: StatementDisputeRepository;
  invoices: InvoiceRepository;
  invoiceRequestSplits: InvoiceRequestSplitRepository;
  invoiceRedTasks: InvoiceRedTaskRepository;
  reporting: ReportingRepository;
  supervisionTerms: SupervisionTermsRepository;
  billing: BillingRepository;
  transportResources: TransportResourcesRepository;
  resourceSafety: ResourceSafetyRepository;
  communications: CommunicationRepository;
  smsDelivery: SmsRepository;
  knowledgeBindingOperations: BindingOperations;
  benefits: BenefitsRepository;
  orders: OrdersRepository;
  transportPlans: TransportPlansRepository;
  waybills: WaybillsRepository;
  optimization: import("./optimization/ports").OptimizationRepository;
  routeSearches: import("./optimization/route-ports").RouteSearchRepository;
  routePreferences: import("./optimization/route-preference-ports").RoutePreferenceRepository;
  routePlans: import("./optimization/route-plan-ports").RoutePlanRepository;
  capacityForecasts: import("./optimization/forecast-ports").CapacityForecastRepository;
  forecastOriginals: import("./optimization/forecast-source-ports").ForecastOriginalRepository;
  carrierPolicies: import("./optimization/policy-ports").CarrierPolicyRepository;
  containerUsage: import("./handovers/container-usage/ports").ContainerUsageRepository;
  deliveredUnpacking: import("./handovers/delivered-unpacking/ports").DeliveredUnpackingRepository;
  costPeriods: { records: import("./settlements/cost-periods/ports").CostPeriodRepository;
    operations: import("./settlements/cost-periods/ports").CostPeriodOperations };
  planEtas: PlanEtaRepository;
  transportEventDrafts: TransportEventDraftRepository;
  handovers: HandoversRepository;
  exceptions: ExceptionsRepository;
  containers: ContainersRepository;
  transportImpacts: ReturnType<typeof createWaybillSafetyImpacts>;
  operationReceipt(operationId: string): Promise<StoredOperationReceipt | undefined>;
}
export interface MultimodalAccess extends EnterpriseAccess, PlatformOperationsReadAccess {
  /** 原执行器随当前权限交付的提交前复权，只在本次内存上下文内使用。 */
  revalidate?(): Promise<void>;
  carrierPermissions: readonly CarrierPermission[];
  paymentIntegrationPermissions: readonly PaymentIntegrationPermission[];
  publishingPermissions: readonly PublishingPermission[];
  portalPermissions: readonly PortalPermission[];
  profilePermissions: readonly ProfilePermission[];
  /** 仅由原宿主的当前client主体锁投影，不能从请求字段或客户缓存补入。 */
  profileAccount?: AccountView;
  settlementPermissions: readonly SettlementPermission[];
  invoicePermissions: readonly InvoicePermission[];
  reportingPermissions: readonly ReportingPermission[];
  supervisionSigner?: import("./reporting/contracts").SupervisionIssuance["signer"];
  billingPermissions: readonly BillingPermission[];
  transportPermissions: readonly TransportPermission[];
  resourceSafetyPermissions: readonly ResourceSafetyPermission[];
  communicationPermissions: readonly CommunicationPermission[];
  benefitsPermissions: readonly BenefitsPermission[];
  orderPermissions: readonly OrderPermission[];
  planPermissions: readonly PlanPermission[];
  waybillPermissions: readonly WaybillPermission[];
  handoverPermissions: readonly HandoverPermission[];
  exceptionPermissions: readonly ExceptionPermission[];
  optimizationPermissions: readonly OptimizationPermission[];
  policyPermissions: readonly import("./optimization/policy-contracts").PolicyPermission[];
}
export interface MultimodalExecution {
  run<T>(request: ExecutionRequest, work: (repository: MultimodalRepository, access: MultimodalAccess) => Promise<T>): Promise<T>;
}

export interface MultimodalBusinessHost {
  supervisionNotifications?: boolean;
  replyOperator?: import("./reporting/ports").ReportingSources["replyOperator"];
  accounts?: Omit<EnterpriseAccountContext, "execution" | "communications" | "directory" | "handovers">;
  evaluations: CustomerEvaluationHost;
}
export class MultimodalService {
  private attachmentConnected = false;
  private attachmentApplication?: MultimodalAttachmentApplication<MultimodalSqlTransaction>;
  private portalMediaReader?: (principal: CorePrincipal, input: unknown) => Promise<FileContentReadResult>;
  readPortalMedia(principal: CorePrincipal, input: unknown) {
    if (!this.portalMediaReader) throw new MultimodalError("state_conflict", "门户原文件字节读取尚未装配");
    return this.portalMediaReader(principal, input);
  }
  get attachments() { if (!this.attachmentApplication) throw new MultimodalError("state_conflict", "原文件宿主尚未装配"); return this.attachmentApplication; }
  private readonly financeSources: ReturnType<typeof createMultimodalFinanceSources>;
  private readonly carrierManagement: MultimodalSubdomainServices["carrierManagement"];
  get carriers() { if (!this.carrierManagement) throw new MultimodalError("state_conflict", "原承运商身份来源未装配"); return this.carrierManagement.service; }
  get carrierChoices() { if (!this.carrierManagement) throw new MultimodalError("state_conflict", "原承运商对象来源未装配"); return this.carrierManagement.choices; }
  get carrierLogistics() { if (!this.carrierManagement) throw new MultimodalError("state_conflict", "原承运物流来源未装配"); return this.carrierManagement.logistics; }
  carrierServiceIdentityParticipants<Tx extends CarrierSourceNative & MultimodalSqlTransaction>(assertBoundIn: (native: Tx, tenantId: string) => Promise<void>) {
    if (!this.carrierManagement) throw new MultimodalError("state_conflict", "原承运商服务身份来源未装配");
    return this.carrierManagement.serviceIdentityParticipants<Tx>(assertBoundIn);
  }
  private readonly paymentManagement?: ReturnType<typeof createPaymentManagement>;
  get paymentIntegrations() { if (!this.paymentManagement) throw new MultimodalError("state_conflict", "原支付配置参加者尚未装配"); return this.paymentManagement.payments; }
  get merchantVerifications() { if (!this.paymentManagement) throw new MultimodalError("state_conflict", "原商户核验参加者尚未装配"); return this.paymentManagement.merchants; }
  readonly operations: MultimodalOperationsReadService;
  readonly operationsCases: OperationsCaseService;
  readonly supportReplyDrafts: MultimodalSupportReplyDraftService;
  readonly customerCommunications: MultimodalCustomerCommunicationService;
  readonly publishing: MultimodalPublishingService;
  readonly portal: MultimodalPortalService;
  readonly customerProfile: MultimodalCustomerProfileService;
  readonly settlements: MultimodalSettlementService;
  readonly refundApplications: MultimodalSubdomainServices["refundApplications"];
  readonly prepaidBalances: MultimodalSubdomainServices["prepaidBalances"];
  readonly statementDisputes: MultimodalSubdomainServices["statementDisputes"];
  readonly claimAccounting: MultimodalSubdomainServices["claimAccounting"];
  readonly directCostBasis: MultimodalSubdomainServices["directCostBasis"];
  readonly procurementReceivable: MultimodalSubdomainServices["procurementReceivable"];
  readonly additionalChargeBases: MultimodalSubdomainServices["additionalChargeBases"];
  readonly refundFollowups: MultimodalSubdomainServices["refundFollowups"];
  readonly refundChangeApprovals: MultimodalSubdomainServices["refundChangeApprovals"];
  readonly settlementRevenuePerformance: RevenuePerformanceServices["settlementRevenuePerformance"];
  readonly revenueStageApprovals: RevenueStageApprovalModuleServices["revenueStageApprovals"];
  readonly quoteNegotiation: QuoteNegotiationService;
  readonly pickupHandovers: PickupHandoverModuleServices["pickupHandovers"];
  readonly costReversals: MultimodalSubdomainServices["costReversals"];
  readonly settlementMovementFunding: MultimodalSubdomainServices["settlementMovementFunding"];
  readonly settlementMovementImport: MultimodalSubdomainServices["settlementMovementImport"];
  readonly settlementChargeImport: MultimodalSubdomainServices["settlementChargeImport"];
  readonly orderAcceptance: MultimodalSubdomainServices["orderAcceptance"];
  readonly invoices: MultimodalInvoiceService;
  readonly invoiceRequestSplits: MultimodalSubdomainServices["invoiceRequestSplits"];
  readonly invoiceRedCorrectionTasks: MultimodalSubdomainServices["invoiceRedCorrectionTasks"];
  readonly reporting: MultimodalReportingService;
  readonly supervisionSubmissions: SupervisionSubmissionService;
  readonly directory: MultimodalDirectoryService;
  readonly billing: MultimodalBillingService;
  readonly transportResources: MultimodalTransportResourcesService;
  readonly resourceSafety: MultimodalResourceSafetyService;
  readonly communications: MultimodalCommunicationService;
  readonly eventConsumers: MultimodalEventConsumerService;
  private readonly smsDeliveryService: ReturnType<typeof createSmsDeliveryServices>["smsDelivery"];
  private carrierConnectionScopeParticipants?: Pick<ReturnType<typeof createCarrierConnectionScopeAssembly>, "carrierConnectionScopes" | "receiptIn">;
  get carrierConnectionScopes(): CarrierConnectionScopeApi {
    if (!this.carrierConnectionScopeParticipants) throw new MultimodalError("state_conflict", "原人工企业范围宿主尚未装配");
    return this.carrierConnectionScopeParticipants.carrierConnectionScopes;
  }
  private carrierWebhookReadParticipants?: CarrierWebhookReadAssembly;
  private carrierWebhookSupportParticipants?: CarrierWebhookSupportApi;
  get carrierWebhookSupport(): CarrierWebhookSupportApi {
    if (!this.carrierWebhookSupportParticipants) throw new MultimodalError("state_conflict", "原Webhook工单受理宿主尚未装配");
    return this.carrierWebhookSupportParticipants;
  }
  get carrierWebhookReads(): CarrierWebhookReadApi {
    if (!this.carrierWebhookReadParticipants) throw new MultimodalError("state_conflict", "原Webhook普通读取宿主尚未装配");
    return this.carrierWebhookReadParticipants;
  }
  get smsDelivery() { if (!this.smsDeliveryService) throw new MultimodalError("state_conflict", "原短信手机号、许可及模板来源尚未装配"); return this.smsDeliveryService; }
  private readonly knowledgeBindingParticipants: ReturnType<typeof createKnowledgeBindingAssembly>;
  get knowledgeBindings() { return this.knowledgeBindingParticipants.knowledgeBindings; }
  readonly benefits: MultimodalBenefitsService;
  readonly customerBenefitReturns: MultimodalSubdomainServices["customerBenefitReturns"];
  readonly customerBenefitPointsLedger: BenefitCustomerReadServices["customerBenefitPointsLedger"];
  readonly customerSuggestionRewards: BenefitCustomerReadServices["customerSuggestionRewards"];
  readonly orders: MultimodalOrdersService;
  readonly enterpriseWorkspace: ReturnType<typeof createWorkspaceServices>["enterpriseWorkspace"];
  readonly containerUsage: ContainerUsagePort;
  readonly deliveredUnpacking: DeliveredUnpackingPort;
  readonly customerContainerUsage: CustomerContainerUsageService;
  readonly costPeriods: CostPeriodModuleServices["costPeriods"];
  private readonly accountServices?: EnterpriseAccountServices;
  private readonly evaluationService?: CustomerEvaluationService;
  private get accounts(): EnterpriseAccountServices {
    if (!this.accountServices) throw new MultimodalError("state_conflict", "原开户与任职服务尚未装配");
    return this.accountServices;
  }
  get customerEvaluations(): CustomerEvaluationService {
    if (!this.evaluationService) throw new MultimodalError("state_conflict", "原交付评价服务尚未装配");
    return this.evaluationService;
  }
  get accountApplications(): EnterpriseAccountServices["accountApplications"] { return this.accounts.accountApplications; }
  get employeeHandoffs(): EnterpriseAccountServices["employeeHandoffs"] { return this.accounts.employeeHandoffs; }
  get staffApplications(): EnterpriseAccountServices["staffApplications"] { return this.accounts.staffApplications; }
  get enterpriseOrganization(): EnterpriseAccountServices["enterpriseOrganization"] { return this.accounts.enterpriseOrganization; }
  get customerVerification(): EnterpriseAccountServices["customerVerification"] { return this.accounts.customerVerification; }
  readonly optimization: OptimizationModuleServices["optimization"];
  readonly carrierPolicies: OptimizationModuleServices["carrierPolicies"];
  readonly routeSearches: OptimizationModuleServices["routeSearches"];
  readonly routePlans: OptimizationModuleServices["routePlans"];
  readonly routePreferences: OptimizationModuleServices["routePreferences"];
  readonly planEtas: OptimizationModuleServices["planEtas"];
  readonly capacityForecasts: OptimizationModuleServices["capacityForecasts"];
  readonly capacityObservations: OptimizationModuleServices["capacityObservations"];

  readonly customerOrderTransport: CustomerOrderTransportService;
  readonly customerProjectTransport: CustomerProjectTransportService;
  readonly transportPlans: MultimodalTransportPlansService;
  readonly projectBatches: ProjectBatchesServices["projectBatches"];
  readonly waybills: MultimodalWaybillsService;
  readonly handoverWeighing: HandoverWeighingModuleServices["handoverWeighing"];
  readonly projectQualitySources: ProjectQualityModuleServices["projectQualitySources"];
  readonly railwayRequests: RailwayRequestsModuleServices["railwayRequests"];
  readonly transportEventDrafts: TransportEventDraftModuleServices["transportEventDrafts"];
  readonly transportEventSubmissions: TransportEventDraftModuleServices["transportEventSubmissions"];
  readonly handovers: MultimodalHandoversService;
  readonly exceptions: ExceptionsModuleServices["exceptions"];
  readonly containers: MultimodalContainersService;
  private readonly scheduledPublishingService?: Pick<MultimodalScheduledPublishing<AutomationTransaction>, "confirm" | "cancel" | "read" | "forContent">;
  get scheduledPublishing() {
    if (!this.scheduledPublishingService) throw new MultimodalError("state_conflict", "原定时发布宿主未装配");
    return this.scheduledPublishingService;
  }
  constructor(private readonly execution: MultimodalExecution, private readonly clock: () => Date = () => new Date(), communicationSources: CommunicationSources = {}, portalSources: Pick<PortalSources, "files" | "targets" | "prices" | "scheduledPublishing" | "websiteBrandIn"> = {}, publishingHost: { recipientContext?: PublishingRecipientAuthority; jobs?: ReportJobs; createReportJobs?: (reporting: PublishingReportSources) => ReportJobs; governanceSubject?: GovernanceSubjectAuthority; invoiceSplitAfterIn?: InvoiceRequestSplitOptions["afterSplitIn"]; scheduledPublishing?: Pick<MultimodalScheduledPublishing<AutomationTransaction>, "confirm" | "cancel" | "read" | "forContent"> } = {}, paymentHost?: PaymentManagementHost, carrierHost?: CarrierManagementHost, prepaidHost?: PrepaidFinalBasisHost, smsHost?: SmsDeliveryHost, knowledgeHost?: KnowledgeBindingHost,
    businessHost?: MultimodalBusinessHost) {
    this.scheduledPublishingService = publishingHost.scheduledPublishing;
    this.paymentManagement = paymentHost ? createPaymentManagement(execution, () => this, paymentHost, clock) : undefined;
    this.portal = new MultimodalPortalService(execution, { ...createMultimodalPortalSources(() => this.portal), ...portalSources,
      events: { appendIn: async (context, event) => {
        if (Date.parse(event.effectiveAt) > clock().getTime()) throw new MultimodalError("state_conflict", "未来生效发布尚需原定时作业接点，请保留审核稿或到时发布");
        await this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
          await portalCommunicationEvent(context.store as MultimodalRepository, event));
      } } }, clock);
    this.customerProfile = new MultimodalCustomerProfileService(execution, createMultimodalAccountSource(), undefined, clock);
    const financeSources = createMultimodalFinanceSources(() => this, async (store, access, enterpriseId) => {
      // 未绑定业务的款项仍由原财务入口单独授权，票据读权或合同集合本身不授予此权。
      try {
        await settlementAuthority.authorize(await settlementAuthority.context(store, access, enterpriseId), "settlements:read");
        return true;
      } catch (error) {
        if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) return false;
        throw error;
      }
    });
    this.financeSources = financeSources;
    if (this.paymentManagement) financeSources.settlements.paymentOrders = { ...financeSources.settlements.paymentOrders, ...this.paymentManagement.paymentSources };
    const visible = async (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => this.visible(store, await store.find(id), access);
    const settlementAuthority = new SettlementContextRunner(execution, visible, financeSources.settlements, clock);
    const procurementAcceptanceIn: Parameters<typeof createMultimodalSubdomainServices>[0]["procurementAcceptanceIn"] =
      (context, reference) => createProcurementAcceptanceReader(this.transportPlans)(context, reference);
    const supplierPerformance = createSupplierRevenuePerformanceSource({
      runner: settlementAuthority, contextIn: financeContext, plans: () => this.transportPlans, waybills: () => this.waybills,
      handovers: () => this.handovers, exceptions: () => this.exceptions, acceptedIn: procurementAcceptanceIn,
      feeIn: (principal, store, access, enterpriseId, reference) => this.procurementReceivable.feeIn(principal, store, access, enterpriseId, reference)
    });
    const revenueDependencies = { contextIn: financeContext, orders: () => this.orders,
      exceptions: () => this.exceptions, handovers: () => this.handovers, supplierPerformance };
    const { settlementRevenuePerformance } = createRevenuePerformanceServices({ ...revenueDependencies, settlementRunner: settlementAuthority });
    this.settlementRevenuePerformance = settlementRevenuePerformance;
    const { revenueStageApprovals } = createRevenueStageApprovalServices({ execution, runner: settlementAuthority, dependencies: revenueDependencies,
      // 捕获原完整履约服务，避免接管公共 performance 之后从阶段核准回调到自己。
      basePerformance: settlementRevenuePerformance.performance,
      supplierStageNodesIn: supplierPerformance.stageNodesIn,
      nativeIn: context => multimodalNative(financeContext(context.store, context.access).store),
      async repositoriesIn(context, native) {
        const original = financeContext(context.store, context.access);
        if (multimodalNative(original.store) !== native || context.enterprise.tenantId !== original.access.tenantId)
          throw new MultimodalError("denied", "阶段收入核准须参加当前企业的原财务事务");
        return { ...original.store.revenueStageApprovals, native, store: original.store, tenantId: original.access.tenantId };
      }
    });
    this.revenueStageApprovals = revenueStageApprovals;
    const originalPerformance = financeSources.settlements.performance;
    financeSources.settlements.performance = async (store, access, enterpriseId, chargeId, performanceId) => {
      const charge = await store.settlements.charge(enterpriseId, chargeId);
      if (charge?.source.kind === "order" || charge?.source.kind === "service" || charge?.source.kind === "commission")
        return revenueStageApprovals.performance!(store, access, enterpriseId, chargeId, performanceId);
      return originalPerformance?.(store, access, enterpriseId, chargeId, performanceId);
    };
    const invoiceAuthority = new InvoiceContextRunner(execution, visible, financeSources.invoices, clock);
    this.billing = new MultimodalBillingService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), clock);
    const reductionBenefits = createContractReductionBenefitParticipant({
      orders: () => this.orders, exceptions: () => this.exceptions, transactions: () => this.benefits.transactions
    });
    const benefitSources = createMultimodalBenefitSources(() => this.orders, reductionBenefits.cancellation);
    const subdomains: MultimodalSubdomainServices = createMultimodalSubdomainServices({ execution, carrierHost, prepaidHost, clock, visible, sources: benefitSources, orders: () => this.orders,
      settlementRunner: settlementAuthority, settlementSources: financeSources.settlements, settlementMoney: () => this.settlements.money,
      invoiceRunner: invoiceAuthority, invoiceSources: financeSources.invoices, billing: this.billing,
      procurementAcceptanceIn, plans: () => this.transportPlans,
      invoiceSplitQuotaSources: { disputeExposureIn: (context, chargeId, excludingRequestId, excludingBookId) =>
        subdomains.statementDisputeParticipants.invoiceExposureIn(context, chargeId, excludingRequestId, excludingBookId) },
      invoiceSplitAfterIn: (context, receipt) => {
        if (!publishingHost.invoiceSplitAfterIn) throw new MultimodalError("state_conflict", "原分票结果的同事务事件及领域来源尚未装配");
        return publishingHost.invoiceSplitAfterIn(context, receipt);
      } });
    this.carrierManagement = subdomains.carrierManagement;
    this.refundApplications = subdomains.refundApplications;
    this.prepaidBalances = subdomains.prepaidBalances;
    this.statementDisputes = subdomains.statementDisputes;
    this.claimAccounting = subdomains.claimAccounting;
    this.directCostBasis = subdomains.directCostBasis;
    this.procurementReceivable = subdomains.procurementReceivable;
    this.additionalChargeBases = subdomains.additionalChargeBases;
    this.refundFollowups = subdomains.refundFollowups;
    this.refundChangeApprovals = subdomains.refundChangeApprovals;
    financeSources.settlements.refundBases = subdomains.refundChangeApprovals.refundBases;
    financeSources.settlements.supplierRefundBases = subdomains.refundChangeApprovals.supplierRefundBases;
    this.costReversals = subdomains.costReversals;
    financeSources.settlements.directCost = subdomains.directCostSource;
    this.settlementMovementFunding = subdomains.settlementMovementFunding;
    this.settlementMovementImport = subdomains.settlementMovementImport;
    this.settlementChargeImport = subdomains.settlementChargeImport;
    this.orderAcceptance = subdomains.orderAcceptance;
    const claimParticipants = createSettlementClaimParticipants<MultimodalSqlTransaction>({
      nativeIn: context => multimodalNative(context.store as MultimodalRepository),
      async repositoriesIn(input, native) {
        const context = financeContext(input.store, input.access);
        if (multimodalNative(context.store) !== native || input.principal && input.principal !== context.principal)
          throw new MultimodalError("denied", "理赔费用来源须保留原财务身份及同一Native");
        return { native, context };
      }, exceptions: () => this.exceptions, accountingIn: subdomains.claimAccountingIn
    });
    const originalFee = financeSources.settlements.fee;
    financeSources.settlements.fee = async (store, access, enterpriseId, source, revisedFixedTotal) => {
      if (revisedFixedTotal && (source.kind !== "order" || source.lineId.startsWith("additional-")))
        throw new MultimodalError("state_conflict", "减量核价只适用于原运输销售合同收费行");
      if (source.kind === "claim") return claimParticipants.fee(store, access, enterpriseId, source);
      if (source.lineId.startsWith("additional-")) {
        const origin = subdomains.additionalChargeParticipants.feeIn;
        if (!origin) throw new MultimodalError("state_conflict", "附加费核准来源尚未装配");
        return origin(store, access, enterpriseId, source);
      }
      if (source.kind === "commission") {
        const context = financeContext(store, access), commission = await context.store.transportPlans.get("commission", source.id);
        if (commission?.tenantId === access.tenantId && commission.enterpriseId !== enterpriseId && commission.supplierEnterpriseId === enterpriseId) {
          if (!subdomains.procurementReceivableFeeIn) throw new MultimodalError("state_conflict", "原供应商应收核准来源尚未装配");
          return subdomains.procurementReceivableFeeIn(store, access, enterpriseId, source);
        }
      }
      if (!originalFee) throw new MultimodalError("state_conflict", "原运输费用来源尚未装配");
      return originalFee(store, access, enterpriseId, source, revisedFixedTotal);
    };
    financeSources.settlements.claimBasis = claimParticipants.claimBasis;
    this.customerBenefitReturns = subdomains.customerBenefitReturns;
    financeSources.settlements.prepaid = subdomains.prepaidBalanceParticipants.sources;
    financeSources.settlements.refund = subdomains.prepaidBalanceParticipants.refund;
    this.invoiceRedCorrectionTasks = subdomains.invoiceRedCorrectionTasks;
    this.invoiceRequestSplits = subdomains.invoiceRequestSplits;
    const invoiceSplitCommunication = createInvoiceSplitCommunicationReader(MULTIMODAL_CORE_VERSION, this.invoiceRequestSplits);
    const invoiceSplitMessageSource = createInvoiceSplitCommunicationMessageSource(MULTIMODAL_CORE_VERSION, this.invoiceRequestSplits);
    financeSources.invoices.changes = subdomains.statementDisputeParticipants.wrapInvoiceChanges(subdomains.invoiceRedCorrectionParticipants.invoiceChanges);
    const closeoutDetails = createCloseoutDetailsParticipant({
      runner: settlementAuthority, invoiceRunner: invoiceAuthority,
      invoiceQuotaSources: { disputeExposureIn: subdomains.statementDisputeParticipants.invoiceExposureIn },
      contextIn: financeContext, nativeIn: context => multimodalNative(financeContext(context.store, context.access).store),
      orders: () => this.orders, plans: () => this.transportPlans, waybills: () => this.waybills, exceptions: () => this.exceptions,
    });
    financeSources.settlements.closeoutDetailsRead = closeoutDetails.assertReadIn;
    financeSources.settlements.projectCloseoutScopeIn = async (context, projectId) => {
      const joined = financeContext(context.store, context.access), enterpriseId = context.enterprise.id;
      const workflow = this.transportPlans.projects.workflow;
      await workflow.original.enterprise(joined, enterpriseId, "plans:read");
      const { project, orders } = await workflow.authority(joined, enterpriseId, projectId, false, true);
      // 协调授权只提供运输衔接信息，不能转为其他卖方的账务读取权。
      const contracts = [];
      for (const order of orders) {
        if (order.enterpriseId !== enterpriseId) continue;
        await this.orders.assertReadIn(joined, { kind: "order", value: order }, "enterprise", enterpriseId);
        contracts.push({ orderId: order.id, orderRevision: order.revision });
      }
      if (!contracts.length) throw new MultimodalError("denied", "本企业在此项目没有可核对的销售合同");
      return { tenantId: project.tenantId, enterpriseId, projectId: project.id, projectRevision: project.revision,
        mode: project.mode, contracts: contracts.sort((a, b) => a.orderId.localeCompare(b.orderId)) };
    };
    const contractFees = createCloseoutContractFeesSource({
      reviewReductionIn: reviewCloseoutReductionIn,
      runner: settlementAuthority, readOrder: financeSources.readOrder, contextIn: financeContext,
      nativeIn: (store, access) => multimodalNative(financeContext(store, access).store),
      plans: () => this.transportPlans,
    });
    financeSources.settlements.closeoutContractFeesRead = contractFees.assertReadIn;
    const originalCloseout = createMultimodalCloseoutSource({ runner: settlementAuthority, readOrder: financeSources.readOrder,
      orders: () => this.orders, exceptions: () => this.exceptions, costBasis: this.directCostBasis,
      claimFinance: claimParticipants.claimFinance, failedRefundIn: subdomains.refundFollowupResolutionIn });
    const closeoutWithDetails = closeoutDetails.wrapCloseoutSource(originalCloseout);
    financeSources.settlements.closeoutAdditionalFeesRead = subdomains.additionalChargeParticipants.closeoutReadIn;
    const withAdditionalCharges = contractFees.wrapCloseoutSource(async (store, access, enterpriseId, business) => {
      const report = await closeoutWithDetails(store, access, enterpriseId, business);
      return report && subdomains.additionalChargeParticipants.closeoutIn(store, access, enterpriseId, business, report);
    });
    financeSources.settlements.closeout = subdomains.statementDisputeParticipants.wrapCloseoutSource(withAdditionalCharges);
    // 期间核账沿用原费用、采购、理赔、成本依据及逐行对账，不要求本期所有业务已完成交付或开票。
    const periodSource = subdomains.statementDisputeParticipants.wrapCloseoutSource(originalCloseout);
    financeSources.settlements.changedIn = subdomains.invoiceRedCorrectionParticipants.settlementChangedIn;
    financeSources.settlements.invoiceCloseout = subdomains.invoiceRedCorrectionParticipants.invoiceCloseout;
    this.settlements = new MultimodalSettlementService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), financeSources.settlements, clock);
    this.invoices = new MultimodalInvoiceService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), financeSources.invoices, clock,
      { disputeExposureIn: subdomains.statementDisputeParticipants.invoiceExposureIn });
    this.costPeriods = createCostPeriodServices({ execution, runner: settlementAuthority,
      nativeIn: context => multimodalNative(financeContext(context.store, context.access).store),
      async repositoriesIn(context) {
        const { store, access } = financeContext(context.store, context.access);
        return { store, native: multimodalNative(store), tenantId: access.tenantId, ...store.costPeriods };
      }
    }).costPeriods;
    const reportingSources = createMultimodalReportingSources(() => this,
      createFinancialReferenceReader(settlementAuthority, invoiceAuthority, this.directCostBasis));
    const reportingNative: ChargeHistorySourceOptions["nativeIn"] = (store, access) => multimodalNative(financeContext(store, access).store);
    const history = createChargeHistoryReportingSources({ nativeIn: reportingNative, referenceIn: reportingSources.reference,
      assertReceiptIn: (store, access, receipt) => this.settlements.assertReceipt(store, access, receipt) });
    const notify: import("./reporting/ports").ReportingSources["supervisionEvent"] = businessHost?.supervisionNotifications
      ? (context, operationId, value) => this.communications.appendIn(financeContext(context.store, context.access), supervisionEvent(operationId, value))
      : undefined;
    this.reporting = new MultimodalReportingService(execution, visible, {
      ...reportingSources, ...history, replyOperator: businessHost?.replyOperator, supervisionEvent: notify,
      async periodObligations(context, business) {
        const { store, access } = financeContext(context.store, context.access), enterpriseId = context.enterprise.id;
        const source = await periodSource?.(store, access, enterpriseId, business);
        if (!source) throw new MultimodalError("state_conflict", "原业务的期间核账来源不可用");
        const original = await subdomains.additionalChargeParticipants.closeoutIn(store, access, enterpriseId, business, source);
        const fees = await contractFees.readIn({ store, access, enterpriseId, business }, original.additionalFees ?? []);
        if (!fees) throw new MultimodalError("state_conflict", "缺少原合同的费用核对结果");
        const missing = (original.pendingReview ?? []).filter(item => item.area !== "refund").map(item => item.reason);
        if (!fees.covered) missing.push(...fees.reasons, "原合同销售或采购收费行尚未核齐");
        if (original.additionalFees?.some(item => item.charge?.state !== "confirmed")) missing.push("核准附加费尚未确认入账");
        return { fingerprint: requestFingerprint([original.sourceVersion, fees.sourceVersion]), missing };
      },
      costPeriods: createCostPeriodReportingSource({ referenceIn: reportingSources.costPeriodReference, nativeIn: reportingNative })
    }, clock);
    this.supervisionSubmissions = new SupervisionSubmissionService(execution, visible, { reference: history.reference, supervisionEvent: notify }, clock, this.reporting);
    const operationsSources = createOperationsSources(platformOperationsAuthority, coreOperationsPage, this.reporting);
    this.operations = new MultimodalOperationsReadService(execution, operationsSources, clock);
    const governance = createGovernanceSources({ operations: operationsSources, services: () => this, subject: publishingHost.governanceSubject,
      connectionRead: this.carrierManagement?.assertConnectionReadIn,
      financeRead: async (context, enterpriseId, domain) => {
        if (domain === "settlements") await settlementAuthority.authorize(await settlementAuthority.context(context.store, context.access, enterpriseId), "settlements:read");
        else await invoiceAuthority.authorize(await invoiceAuthority.context(context.store, context.access, enterpriseId), "invoices:read");
      } });
    this.directory = new MultimodalDirectoryService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), clock,
      (store, tenant) => linkStore(multimodalNative(store as MultimodalRepository), tenant));
    const publishingReports = createReportingSubscriptionSources(this.reporting,
      context => ({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }));
    if (publishingHost.jobs && publishingHost.createReportJobs)
      throw new MultimodalError("state_conflict", "报告作业只能由一份原宿主装配提供");
    // MM13就绪后只创建一次；Publishing和原自动化参加者消费同一报告适配与jobs。
    const reportJobs = publishingHost.createReportJobs?.(publishingReports) ?? publishingHost.jobs;
    this.publishing = new MultimodalPublishingService(execution, createMultimodalPublishingSources(() => this, publishingHost.recipientContext),
      publishingReports, reportJobs, clock);
    this.transportResources = new MultimodalTransportResourcesService(execution, clock);
    this.resourceSafety = new MultimodalResourceSafetyService(execution, clock);
    const orderCommunications = createOrderCommunicationSources(() => this.orders), planCommunications = createPlanCommunicationSource(() => this.transportPlans),
      waybillCommunications = createWaybillCommunicationSource(() => this.waybills, () => this.orders),
      waybillMessageSource = createWaybillMessageSource(() => this.orders), handoverCommunications = createHandoverCommunicationSource(() => this.handovers), containerCommunications = createContainerCommunicationSource(() => this.containers);
    this.communications = new MultimodalCommunicationService(execution, createCarrierCommunicationSources(this.carrierManagement, { ...orderCommunications,
      governance: governance.governance,
      reportDelivery: (context, operationId) => this.publishing.reportDeliveryIn({ ...context,
        store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, operationId),
      closure: createSupportClosureSource(orderCommunications.business!, subdomains.refundApplicationClosure),
      publishedMessage: (context, event) => { const value = readPublishingEvent(event); return value ? this.publishing.messageIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, value) : Promise.resolve(undefined); },
      messageSource: (context, event) => event.object.objectType === "waybill"
        ? waybillMessageSource(context, event) : invoiceSplitMessageSource(context, event),
      event: (context, event) => readPublishingEvent(event) ? this.publishing.messageIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, readPublishingEvent(event)!).then(() => undefined) : event.object.objectType === "project-plan" ? createProjectCommunicationSource(() => this.transportPlans.projects, () => this.orders)(context, event)
        : event.object.objectType === "supervision-case" ? assertSupervisionMessage(this.reporting, context, event)
        : event.object.objectType === "route-plan" ? createRoutePlanCommunicationSource(() => this.routePlans)(context, event)
        : event.object.objectType === "invoice-request-split" ? invoiceSplitCommunication(context, event)
        : ["content", "cooperation"].includes(event.object.objectType) ? createPortalCommunicationSource(() => this.portal)(context, event)
        : ["grant", "binding", "seal", "tracking"].includes(event.object.objectType) ? containerCommunications(context, event)
        : isExceptionEventKind(event.object.objectType) ? createExceptionCommunicationSource(() => this.exceptions)(context, event)
        : ["handover", "pickup-handover", "quality", "task"].includes(event.object.objectType) ? handoverCommunications(context, event)
        : ["waybill", "booking"].includes(event.object.objectType) ? waybillCommunications(context, event)
        : ["plan", "reverse-plan", "commission"].includes(event.object.objectType) ? planCommunications(context, event) : orderCommunications.event!(context, event),
      ...communicationSources }, carrierHost, undefined, () => this.communications), clock);
    this.operationsCases = new OperationsCaseService(execution, createGovernanceIntakeSources({ operations: operationsSources, authorities: governance.authorities,
      communication: this.communications, producer: this.communications, clock }), clock);
    this.benefits = new MultimodalBenefitsService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), benefitSources, clock);
    const customerBenefitReads = createBenefitCustomerReadServices({ execution, benefits: this.benefits, communications: this.communications, clock });
    this.customerBenefitPointsLedger = customerBenefitReads.customerBenefitPointsLedger;
    this.customerSuggestionRewards = customerBenefitReads.customerSuggestionRewards;
    this.orders = new MultimodalOrdersService(execution, { billing: this.billing, benefits: this.benefits.transactions, addresses: this.customerProfile,
      serviceContent: { lockIn: async (context, reference) => {
        const store = context.store as MultimodalRepository;
        if (!store.portal.lockServiceContent) throw new MultimodalError("state_conflict", "官网服务目录的原事务锁尚未装配");
        await store.portal.lockServiceContent(reference.id);
      }, readIn: async (context, reference) => {
        const store = context.store as MultimodalRepository;
        const actor = { ...context, store, access: context.access as MultimodalAccess };
        const { content } = await this.portal.publicContent.currentIn({ tenantId: context.access.tenantId, store, actor }, reference.id);
        if (content.revision !== reference.revision || content.data.kind !== "service"
          || content.enterpriseId !== content.data.enterpriseId) throw new MultimodalError("state_conflict", "原服务目录版本或提供企业已变化");
        return { id: content.id, revision: content.revision, enterpriseId: content.data.enterpriseId, title: content.title,
          kind: content.data.serviceType === "transport" ? "transport" : "service" };
      } },
      trunkFailures: createTrunkFailureReleaseParticipant(() => this.waybills, () => this.transportPlans,
        context => ({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }),
        createOriginReturnReleaseParticipant(() => this.exceptions, context => ({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }))),
      payments: { observeIn: (context, order) => this.settlements.payments.observeIn({ store: context.store as MultimodalRepository, access: context.access }, order) },
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, CommunicationEvent.parse(event)) } }, clock);
    this.quoteNegotiation = new QuoteNegotiationService(execution, this.orders);
    this.transportPlans = new MultimodalTransportPlansService(execution, { billing: this.billing, payments: { observeIn: (context, order) => this.settlements.payments.observeIn({ store: context.store as MultimodalRepository, access: context.access }, order) }, executionFacts: createWaybillExecutionFacts(context => context.store as MultimodalRepository),
      trunkFormation: { observeIn: (context, order) => this.orders.trunkFormation.observeIn(context, order) },
      projects: { orders: this.orders.projects, executionFacts: createProjectWaybillExecutionFacts(context => context.store as MultimodalRepository),
        events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, projectCommunicationEvent(event)) } },
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        CommunicationEvent.parse({ ...event, requesterUserId: null })) } }, clock);
    this.projectBatches = createProjectBatchesServices({ transportPlans: this.transportPlans }).projectBatches;
    this.waybills = new MultimodalWaybillsService(execution, {
      railwayRequests: { customer: this.orders.workflow, events: { appendIn: async (context, event) => {
        const current = { store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
        const original = await bookingCommunicationEventIn(current.store, railwayStageCommunicationEvent(event));
        await this.communications.appendIn(current, original);
      } } },
      projects: this.transportPlans.projects, reverseTransport: this.transportPlans,
      trunkFormation: { observeIn: (context, order) => this.orders.trunkFormation.observeIn(context, order) },
      containers: { assertLoadIn: (context, waybill, occurredAt) => this.containers.assertLoadIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, waybill, occurredAt),
        assertDepartIn: (context, trip) => this.containers.assertDepartIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, trip) },
      handovers: { assertLoadIn: (context, waybill, occurredAt) => this.handovers.assertLoadIn({ ...context,
        store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, waybill, occurredAt) },
      payments: { observeIn: (context, order) => this.settlements.payments.observeIn({ store: context.store as MultimodalRepository, access: context.access }, order) },
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        CommunicationEvent.parse({ ...event, requesterUserId: null })) },
      bookingEvents: { appendIn: async (context, event) => {
        const current = { store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
        await this.communications.appendIn(current, await bookingCommunicationEventIn(current.store, CommunicationEvent.parse(event)));
      } }
    }, clock);
    this.enterpriseWorkspace = createWorkspaceServices({ execution }).enterpriseWorkspace;
    const optimization = createOptimizationModuleServices({ execution, clock,
      original: { orders: this.orders, plans: this.transportPlans, waybills: this.waybills },
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, routePlanCommunicationEvent(event)) } });
    this.optimization = optimization.optimization;
    this.carrierPolicies = optimization.carrierPolicies;
    this.routeSearches = optimization.routeSearches;
    this.routePlans = optimization.routePlans;
    this.routePreferences = optimization.routePreferences;
    this.planEtas = optimization.planEtas;
    this.capacityForecasts = optimization.capacityForecasts;
    this.capacityObservations = optimization.capacityObservations;
    this.customerOrderTransport = new CustomerOrderTransportService(execution, this.orders, this.waybills.workflow);
    this.railwayRequests = createRailwayRequestsServices({ waybills: this.waybills }).railwayRequests;
    const transportEvents = createTransportEventDraftServices({ execution, waybills: this.waybills });
    this.transportEventDrafts = transportEvents.transportEventDrafts;
    this.transportEventSubmissions = transportEvents.transportEventSubmissions;
    this.handovers = new MultimodalHandoversService(execution, {
      waybills: this.waybills.workflow, projects: this.transportPlans.projects, reverseTransport: this.transportPlans,
      directLoad: this.waybills.lifecycle,
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        CommunicationEvent.parse({ ...event, requesterUserId: null })) }
    }, clock);
    this.handoverWeighing = createHandoverWeighingServices({ handovers: this.handovers }).handoverWeighing;
    this.pickupHandovers = createPickupHandoverServices({ handovers: () => this.handovers }).pickupHandovers;
    this.projectQualitySources = createProjectQualityServices({ handovers: this.handovers }).projectQualitySources;
    this.containers = new MultimodalContainersService(execution, { orders: this.orders,
      events: { appendIn: async (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        await containerCommunicationEvent(context.store as MultimodalRepository, event)) } }, clock);
    // 箱货继续复用原交接权威；项目散货也须通过实际预留和场站装载门槛。
    this.containers.workflow.authority.dependencies.waybills = this.waybills.workflow;
    this.containers.workflow.authority.dependencies.projects = this.transportPlans.projects;
    this.containerUsage = createContainerUsageServices({ containerUsageExecution: execution, clock }).containerUsage;
    this.deliveredUnpacking = createDeliveredUnpackingServices({ deliveredUnpackingExecution: execution, clock,
      orders: this.orders, containerEvents: this.containers.workflow.dependencies.events! }).deliveredUnpacking;
    this.exceptions = createExceptionsServices({ execution, clock, dependencies: {
      orders: this.orders, waybills: this.waybills.workflow, transportPlans: this.transportPlans,
      reductionBenefits,
      originReturnCargo: createOriginReturnCargoParticipant(context => ({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess })),
      reverseTransport: createReverseTransportArrangementsSource(() => this.exceptions.reverseArrangements),
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, exceptionCommunicationEvent(event)) }
    } }).exceptions;
    this.customerContainerUsage = new CustomerContainerUsageService(execution, this.orders, this.exceptions);
    this.customerProjectTransport = new CustomerProjectTransportService(execution, this.orders, this.customerOrderTransport,
      this.containers.tracking, createCustomerProjectUsageSource(this.customerContainerUsage));
    if (businessHost) {
      this.evaluationService = createCustomerEvaluationServices({ execution, orders: this.orders, exceptions: this.exceptions,
        host: businessHost.evaluations, clock }).customerEvaluations;
      if (businessHost.accounts) this.accountServices = createEnterpriseAccountServices({ ...businessHost.accounts,
        execution, communications: this.communications, directory: this.directory, handovers: () => this.handovers });
    }
    this.exceptions.workflow.dependencies.claimFinance = claimParticipants.claimFinance;
    this.orders.workflow.dependencies.contractChanges = createTransportContractChangesSource(() => this.exceptions.changes);
    this.transportPlans.workflow.dependencies.reverseTransport = createReverseTransportPlanSource(() => this.exceptions.reversePlanSources,
      context => ({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }));
    this.supportReplyDrafts = new MultimodalSupportReplyDraftService(execution, this.communications,
      createSupportReplyDraftSender(execution, this.communications, () => this.supportReplyDrafts), clock);
    this.customerCommunications = new MultimodalCustomerCommunicationService(this.communications, execution, {
      ...createCustomerCommunicationSources(this.orders, context => customerSupportOrganizationsIn((context.store as MultimodalRepository).customerProfile, context),
        this.settlements.customer),
      suggestionRewardsIn: (context, target) => this.customerSuggestionRewards.getIn(context.principal,
        context.store as MultimodalRepository, context.access as MultimodalAccess, target)
    });
    this.smsDeliveryService = createSmsDeliveryServices({ execution, authority: this.communications, host: smsHost, clock }).smsDelivery;
    this.knowledgeBindingParticipants = createKnowledgeBindingAssembly({ execution, portal: this.portal, host: knowledgeHost, clock });
    this.eventConsumers = createPostgresEventConsumerServices({ execution, core: this, clock }).eventConsumers;
  }
  /** 人工范围沿本服务的原execution装配一次；真实服务租约的范围来源由同一参加者提供。 */
  connectCarrierConnectionScopes<Native extends CarrierSourceNative>(host: CarrierConnectionScopeAssemblyHost<Native>) {
    if (this.carrierConnectionScopeParticipants) throw new MultimodalError("state_conflict", "原人工企业范围参加者不可重复登记");
    const participants = createCarrierConnectionScopeAssembly({ ...host, execution: this.execution });
    this.carrierConnectionScopeParticipants = participants;
    return participants;
  }
  /** 普通结果及历史复用原公共连接器与服务身份；同一根服务只装配一次。 */
  connectCarrierWebhookReads<Native extends CarrierSourceNative>(host: CarrierWebhookReadAssemblyHost<Native>) {
    if (this.carrierWebhookReadParticipants) throw new MultimodalError("state_conflict", "原Webhook读取参加者不可重复登记");
    this.carrierWebhookReadParticipants = createCarrierWebhookReadAssembly({ ...host, execution: this.execution });
    this.carrierWebhookSupportParticipants = createCarrierWebhookSupportAssembly({ execution: this.execution,
      communication: this.communications, reads: this.carrierWebhookReadParticipants, nativeForStore: host.nativeForStore });
    return this.carrierWebhookReadParticipants;
  }
  /** 由唯一宿主装配一次；领域服务继续引用原来源对象，不另建账务或官网服务。 */
  connectAttachments(input: {
    contexts: AttachmentContexts<MultimodalSqlTransaction>; files: AttachmentFiles<MultimodalSqlTransaction>;
    financeContextIn: FinanceAttachmentDependencies<MultimodalSqlTransaction>["contextIn"];
    portalContextIn: PortalAttachmentDependencies<MultimodalSqlTransaction>["contextIn"];
    portalReadContextIn: PortalAttachmentDependencies<MultimodalSqlTransaction>["readContextIn"];
    delivery: Omit<DeliveryAttachmentDependencies<MultimodalSqlTransaction>, "workflow">;
    weighing: Omit<WeighingAttachmentDependencies<MultimodalSqlTransaction>, "workflow">;
    support?: Omit<SupportAttachmentDependencies<MultimodalSqlTransaction>, "communications">;
    portalDelivery?: PortalAttachmentDependencies<MultimodalSqlTransaction>["delivery"];
    readPortalMedia?: (principal: CorePrincipal, input: unknown) => Promise<FileContentReadResult>;
    application(authorities: readonly FileStorageAuthority<AttachmentOwner, MultimodalSqlTransaction>[]): AttachmentFileApplication;
  }) {
    if (this.attachmentConnected) throw new MultimodalError("state_conflict", "原附件参加者不可重复登记");
    const visible = async (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => this.visible(store, await store.find(id), access);
    const participants = createMultimodalAttachmentParticipants({ contexts: input.contexts, files: input.files,
      customerVerification: this.accountServices?.customerVerification.connectFiles(input.files),
      finance: { invoices: new InvoiceContextRunner(this.execution, visible, this.financeSources.invoices, this.clock),
        settlements: new SettlementContextRunner(this.execution, visible, this.financeSources.settlements, this.clock),
        business: this.financeSources.settlements.business!, customerBusiness: this.financeSources.settlements.customerBusiness!, contextIn: input.financeContextIn },
      portal: { runtime: this.portal.runtime, publicContent: this.portal.publicContent, contextIn: input.portalContextIn, readContextIn: input.portalReadContextIn, delivery: input.portalDelivery },
      delivery: { ...input.delivery, workflow: this.exceptions.workflow }, weighing: { ...input.weighing, workflow: this.handovers.workflow },
      ...(input.support ? { support: { ...input.support, communications: this.communications } } : {}) });
    const original = input.application(participants.authorities);
    Object.assign(this.financeSources.invoices, participants.invoiceSources);
    Object.assign(this.financeSources.settlements, participants.settlementSources);
    this.portal.runtime.sources.files = participants.portalFiles;
    this.exceptions.workflow.dependencies.deliveryDocuments = participants.deliveryDocuments;
    this.handovers.workflow.dependencies.weighingDocuments = participants.weighingDocuments;
    if (participants.supportAttachments) this.communications.sources.attachments = participants.supportAttachments;
    if (this.paymentManagement && participants.merchantFiles)
      this.paymentManagement.connectFiles(participants.merchantFiles, participants.merchantDownloads(original));
    this.attachmentConnected = true;
    this.attachmentApplication = participants.application(original);
    this.portalMediaReader = input.readPortalMedia;
    return { ...participants, ordinary: this.attachmentApplication };
  }
  page(principal: CorePrincipal, input: unknown) {
    const query = EnterpriseQuery.parse(input);
    return this.execution.run({ principal, permission: "enterprise:read", purpose: "business" }, async (store, access) => {
      if (!access.supervisionRead || access.admissionRead || access.operationsRead) return store.page(query, access);
      // 监管选择统计对象仅需运营中的主体，先限制状态再分页，不能从总数推断未审核的申请。
      if (!access.reportingPermissions.includes("reporting:read") || !access.enterpriseRead || access.dataScope !== "all"
        || (query.state !== "active" && query.state !== "suspended"))
        throw new MultimodalError("denied", "监管仅可查询已开通或暂停新增业务的统计对象");
      const page = await store.page(query, access);
      const rows = page.rows.map(row => {
        if (row.tenantId !== access.tenantId || row.state !== query.state) throw new MultimodalError("denied", "监管范围已变化");
        // 历史合同要求联系信息为非空文本。只在响应中标明已隐藏，原企业资料不变。
        return { ...row, contactName: "按权限隐藏", contactPhone: "按权限隐藏", evidence: "按权限隐藏",
          createdBy: "按权限隐藏", organizationId: null, administratorId: null, reviewedBy: null, reviewNote: null, reviewedAt: null };
      });
      await access.revalidate?.();
      return { rows, total: page.total };
    });
  }
  async assertEnterpriseReadIn(store: EnterpriseRepository, access: EnterpriseAccess, id: string) {
    if (!access.enterpriseRead) throw new MultimodalError("denied", "缺少当前企业资料读取权限");
    await this.visible(store, await store.find(id), access);
  }
  get(principal: CorePrincipal, id: string) {
    Id.parse(id);
    return this.execution.run({ principal, permission: "enterprise:read", purpose: "business" },
      async (store, access) => {
        if (access.supervisionRead && !access.admissionRead && !access.operationsRead)
          throw new MultimodalError("denied", "统计监察不能读取原企业登记材料");
        return this.visible(store, await store.find(id), access);
      });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.execution.run({ principal, permission: "operations:read", purpose: "original_receipt" }, async (store, access) => {
      const previous = await store.operationReceipt(operationId);
      if (!previous) return { status: "unavailable" } as const;
      if ("actor" in previous) {
        if (previous.actor.kind !== "operator" || previous.actor.id !== access.userId) return { status: "unavailable" } as const;
        if (!this.carrierManagement) throw new MultimodalError("state_conflict", "原承运商结果来源未装配");
        return { status: "recorded", receipt: await this.carrierManagement.receiptIn({ store, access, principal }, previous) } as const;
      }
      if (previous.actorId !== access.userId) return { status: "unavailable" } as const;
      if ("domain" in previous && previous.domain === "quote_negotiation") return { status: "recorded", receipt: await this.quoteNegotiation.receiptIn(principal, store, access, previous) } as const;
      if (isPlanEtaOperationReceipt(previous)) {
        await this.planEtas.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isOptimizationOperationReceipt(previous)) {
        await this.optimization.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isPolicyOperationReceipt(previous)) {
        await this.carrierPolicies.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isPolicyInterventionOperationReceipt(previous)) {
        await this.carrierPolicies.interventions.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isCapacityForecastOperationReceipt(previous)) {
        await this.capacityForecasts.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isRouteSearchOperationReceipt(previous)) {
        await this.routeSearches.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isRoutePlanOperationReceipt(previous)) {
        await this.routePlans.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isRoutePreferenceOperationReceipt(previous)) {
        await this.routePreferences.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isProcurementReceivableOperationReceipt(previous)) return { status: "recorded", receipt: await this.procurementReceivable.receiptIn(principal, store, access, previous) } as const;
      if (isAdditionalChargeOperationReceipt(previous)) return { status: "recorded", receipt: await this.additionalChargeBases.receiptIn(principal, store, access, previous) } as const;
      if (isRefundChangeApprovalOperationReceipt(previous)) return { status: "recorded", receipt: await this.refundChangeApprovals.receiptIn(principal, store, access, previous) } as const;
      if (isRevenueStageApprovalOperationReceipt(previous)) return { status: "recorded", receipt: await this.revenueStageApprovals.receiptIn(principal, store, access, previous) } as const;
      if (isRefundFollowupOperationReceipt(previous)) return { status: "recorded", receipt: await this.refundFollowups.receiptIn(principal, store, access, previous) } as const;
      if (isDirectCostBasisOperationReceipt(previous)) return { status: "recorded", receipt: await this.directCostBasis.receiptIn(principal, store, access, previous) } as const;
      if (isInvoiceRequestSplitOperationReceipt(previous)) return { status: "recorded", receipt: await this.invoiceRequestSplits.receiptIn(principal, store, access, previous) } as const;
      if (isCarrierConnectionScopeOperationReceipt(previous)) {
        if (!this.carrierConnectionScopeParticipants) throw new MultimodalError("state_conflict", "原人工企业范围收据参加者尚未装配");
        const original = await this.carrierConnectionScopeParticipants.receiptIn({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = original;
        return { status: "recorded", receipt } as const;
      }
      if (isTransportEventDraftOperationReceipt(previous)) {
        await this.transportEventDrafts.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isClaimAccountingOperationReceipt(previous)) return { status: "recorded", receipt: await this.claimAccounting.receiptIn(principal, store, access, previous) } as const;
      if (isStatementDisputeOperationReceipt(previous)) return { status: "recorded", receipt: await this.statementDisputes.receiptIn(principal, store, access, previous) } as const;
      if (isKnowledgeBindingOperationReceipt(previous)) return { status: "recorded", receipt: await this.knowledgeBindingParticipants.receiptIn(principal, store, access, previous) } as const;
      if (isRefundApplicationOperationReceipt(previous)) return { status: "recorded", receipt: await this.refundApplications.receiptIn(principal, store, access, previous) } as const;
      if (isPrepaidOperationReceipt(previous)) return { status: "recorded", receipt: await this.prepaidBalances.receiptIn(principal, store, access, previous) } as const;
      if ("bindingId" in previous || "verificationReference" in previous) {
        if (!this.paymentManagement) throw new MultimodalError("state_conflict", "原商户结果读取参加者尚未装配");
        return { status: "recorded", receipt: await this.paymentManagement.receiptIn({ store, access, principal }, previous) } as const;
      }
      if (isExceptionOperationReceipt(previous)) {
        await this.exceptions.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isProjectPlansOperationReceipt(previous)) {
        await this.transportPlans.projects.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isOperationsCaseReceipt(previous)) return { status: "recorded", receipt: await this.operationsCases.assertReceiptIn({ store, access, principal }, previous) } as const;
      if (isPortalOperationReceipt(previous)) {
        await this.portal.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("profile" in previous) {
        const permission = previous.profile.kind === "address" ? "addresses:read" : "profile:read";
        if (!access.profilePermissions.includes(permission)) throw new MultimodalError("denied", "缺少当前原资料读取权限");
        await this.customerProfile.assertReceiptIn({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isContainerOperationReceipt(previous)) {
        await this.containers.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isHandoverOperationReceipt(previous)) {
        await this.handovers.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isWaybillOperationReceipt(previous)) {
        if (isRailwayRequestAction(previous.action)) {
          const context = { store, access, principal };
          await this.waybills.workflow.assertReceipt(context, previous);
          await assertRailwayReceiptIn(context, previous);
          const booking = await this.waybills.workflow.get(context, "booking", previous.records[0].id);
          await railwayBookingOriginalIn(this.waybills.workflow, context, booking);
        }
        else if (previous.records.every(record => record.kind === "booking")) await this.waybills.bookings.assertReceipt({ store, access, principal }, previous);
        else await this.waybills.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("records" in previous) {
        if ("orderId" in previous) await this.transportPlans.assertReceipt({ store, access, principal }, previous);
        else await this.orders.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isSupportDraftOperationReceipt(previous)) {
        return { status: "recorded", receipt: await this.supportReplyDrafts.receiptIn({ store, access, principal }, previous) } as const;
      }
      if (isSmsOperationReceipt(previous)) {
        return { status: "recorded", receipt: await this.smsDelivery.receiptIn({ store, access, principal }, previous) } as const;
      }
      if (isPublishingOperationReceipt(previous)) {
        await this.publishing.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous; return { status: "recorded", receipt } as const;
      }
      if ("communications" in previous) {
        await this.communications.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("safety" in previous) {
        await this.resourceSafety.assertReceipt({ store, access }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("record" in previous) {
        await this.transportResources.assertReceipt({ store, access }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (!previous.billing && !previous.benefits && !previous.settlement && !previous.invoice && !previous.reporting && !access.enterpriseRead) throw new MultimodalError("denied", "缺少当前企业资料读取权限");
      await this.visible(store, await store.find(previous.enterprise.id), access);
      if (previous.enterprise.tenantId !== access.tenantId) throw new MultimodalError("denied", "原收据范围不符");
      if (previous.member) await this.requireMemberRead(store, previous.enterprise, access);
      await this.directory.assertReceipt(store, access, previous);
      await this.settlements.assertReceipt(store, access, previous);
      await this.invoices.assertReceipt(store, access, previous);
      await this.reporting.assertReceipt(store, access, previous);
      await this.billing.assertReceipt(store, access, previous);
      await this.benefits.assertReceipt(store, access, previous, principal.audience);
      const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
      return { status: "recorded", receipt } as const;
    });
  }
  customerOrderReceipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    if (principal.audience !== "client") throw new MultimodalError("denied", "客户原操作入口仅供原货主身份使用");
    return this.execution.run({ principal, permission: "orders:self", purpose: "original_receipt" }, async (store, access) => {
      const previous = await store.orders.operation(operationId);
      if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId) return { status: "unavailable" } as const;
      await this.orders.assertReceipt({ store, access, principal }, previous.receipt);
      const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous.receipt;
      return { status: "recorded", receipt } as const;
    });
  }
  submit(principal: CorePrincipal, input: unknown): Promise<Receipt> {
    const parsed = SubmitEnterprise.parse(input);
    return this.change(principal, "enterprise:submit", parsed, undefined, async (store, access) => {
      if (await store.findByCreditCode(parsed.creditCode)) throw new MultimodalError("state_conflict", "该主体已登记，请联系开通人员核对原申请");
      const now = this.clock().toISOString(), { operationId: _operationId, ...fields } = parsed;
      const enterprise: Enterprise = { ...fields, id: randomUUID(), tenantId: access.tenantId, createdBy: access.userId,
        organizationId: access.organizationId, state: "submitted", revision: 1, reviewNote: null, reviewedBy: null,
        reviewedAt: null, administratorId: null, createdAt: now, updatedAt: now };
      await store.insert(enterprise); return enterprise;
    });
  }
  review(principal: CorePrincipal, id: string, input: unknown): Promise<Receipt> {
    Id.parse(id); const parsed = ReviewEnterprise.parse(input);
    return this.change(principal, "onboarding:review", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.state !== "submitted") throw new MultimodalError("state_conflict", "只有待审核申请可以审核");
      const updated = this.next(enterprise, { state: parsed.decision === "approve" ? "approved" : "rejected",
        reviewNote: parsed.note, reviewedBy: access.userId, reviewedAt: this.clock().toISOString() });
      await store.update(updated, parsed.expectedRevision); return updated;
    });
  }
  resubmit(principal: CorePrincipal, id: string, input: unknown): Promise<Receipt> {
    Id.parse(id); const parsed = ResubmitEnterprise.parse(input);
    return this.change(principal, "enterprise:submit", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.createdBy !== access.userId) throw new MultimodalError("denied", "只有原申请办理人可以补充并重提申请");
      if (enterprise.state !== "rejected") throw new MultimodalError("state_conflict", "只有审核未通过的申请可以补充并重提");
      const duplicate = await store.findByCreditCode(parsed.creditCode);
      if (duplicate && duplicate.id !== id) throw new MultimodalError("state_conflict", "该主体已有其他申请，请核对原记录");
      const { operationId: _operationId, expectedRevision: _revision, ...fields } = parsed;
      // 上次审核意见保留在不可变原收据；当前申请重新进入审核，不能继承旧批准。
      const updated = this.next(enterprise, { ...fields, state: "submitted", reviewNote: null, reviewedBy: null, reviewedAt: null });
      await store.update(updated, parsed.expectedRevision); return updated;
    });
  }
  activate(principal: CorePrincipal, id: string, input: unknown): Promise<Receipt> {
    Id.parse(id); const parsed = ActivateEnterprise.parse(input);
    return this.change(principal, "onboarding:activate", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.state !== "approved") throw new MultimodalError("state_conflict", "企业须先通过资料审核");
      if (access.authorizedAdministratorId !== parsed.administratorId) throw new MultimodalError("denied", "尚未核定原账号及Core成员授权");
      const target = access.administratorScope;
      if (!target || !(target.dataScope === "all" || target.dataScope === "own" && enterprise.createdBy === parsed.administratorId
        || target.dataScope === "organization" && target.organizationId !== null && enterprise.organizationId === target.organizationId))
        throw new MultimodalError("denied", "原账号的数据范围不能读取本企业，请由原账号管理人员核对授权");
      await store.activateAdministrator(id, parsed.administratorId, parsed.evidence);
      const updated = this.next(enterprise, { state: "active", administratorId: parsed.administratorId });
      await store.update(updated, parsed.expectedRevision); return updated;
    }, parsed.administratorId);
  }
  setAvailability(principal: CorePrincipal, id: string, input: unknown): Promise<Receipt> {
    Id.parse(id); const parsed = SetEnterpriseAvailability.parse(input);
    return this.change(principal, "onboarding:suspend", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.state !== (parsed.enabled ? "suspended" : "active")) throw new MultimodalError("state_conflict", "企业当前状态不能执行此操作");
      const updated = this.next(enterprise, { state: parsed.enabled ? "active" : "suspended", reviewNote: parsed.reason });
      await store.update(updated, parsed.expectedRevision); return updated;
    });
  }
  members(principal: CorePrincipal, id: string) {
    Id.parse(id);
    return this.execution.run({ principal, permission: "members:read", purpose: "business" }, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      await this.requireMemberRead(store, enterprise, access);
      return store.members(id);
    });
  }
  setMember(principal: CorePrincipal, id: string, input: unknown): Promise<Receipt> {
    Id.parse(id); const parsed = SetEnterpriseMember.parse(input);
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, "members:manage", id, parsed])).digest("hex");
    return this.execution.run({ principal, permission: "members:manage", purpose: "business", write: true,
      startsNewBusiness: parsed.active, administratorId: parsed.userId, enablingMember: parsed.active }, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access), members = await store.members(id);
      // 政府全局读取及公共租户管理员都不自动取得企业成员管理权。
      if (access.supervisionRead || !members.some(member => member.userId === access.userId && member.active && member.role === "administrator"))
        throw new MultimodalError("denied", "只有本企业当前管理员可以办理企业成员关系");
      const prior = await store.receipt(parsed.operationId);
      if (prior) {
        if (prior.actorId !== access.userId || prior.fingerprint !== fingerprint || !prior.member)
          throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        return { operationId: parsed.operationId, enterprise: prior.enterprise, member: prior.member };
      }
      const previous = members.find(member => member.userId === parsed.userId);
      if ((previous?.revision ?? 0) !== parsed.expectedRevision)
        throw new MultimodalError("revision_conflict", "成员关系已变化，请重新读取");
      if (parsed.expectedRevision === Number.MAX_SAFE_INTEGER) throw new MultimodalError("state_conflict", "成员修订已达上限");
      if (parsed.active) {
        if (enterprise.state !== "active") throw new MultimodalError("state_conflict", "企业未启用新增业务，不能启用成员关系");
        const scope = access.administratorScope;
        if (access.authorizedAdministratorId !== parsed.userId || !scope || !(scope.dataScope === "all"
          || scope.dataScope === "own" && enterprise.createdBy === parsed.userId
          || scope.dataScope === "organization" && scope.organizationId !== null && scope.organizationId === enterprise.organizationId))
          throw new MultimodalError("denied", "目标账号尚未具备本企业所需的原账号、Core分配及数据范围");
      } else if (!previous) throw new MultimodalError("not_found", "该成员关系不存在");
      if (previous?.active && previous.role === "administrator" && (!parsed.active || parsed.role !== "administrator")
        && !members.some(member => member.userId !== parsed.userId && member.active && member.role === "administrator"))
        throw new MultimodalError("state_conflict", "须保留至少一名企业管理员处理原业务责任");
      const member: EnterpriseMember = { enterpriseId: id, userId: parsed.userId, role: parsed.role, active: parsed.active,
        evidence: parsed.evidence, revision: parsed.expectedRevision + 1, updatedAt: this.clock().toISOString() };
      await store.setMember(member, parsed.expectedRevision);
      await store.saveReceipt({ operationId: parsed.operationId, enterprise, member, actorId: access.userId, fingerprint });
      return { operationId: parsed.operationId, enterprise, member };
    });
  }
  private async requireMemberRead(store: EnterpriseRepository, enterprise: Enterprise, access: EnterpriseAccess) {
    if (!access.membersRead) throw new MultimodalError("denied", "缺少当前成员读取权限");
    if (!access.globalRead && !await store.hasMembership(enterprise.id, access.userId))
      throw new MultimodalError("denied", "成员资料只向当前企业成员或获权政府人员开放");
  }
  private change<T extends { operationId: string }>(principal: CorePrincipal, permission: Permission, input: T,
    id: string | undefined, work: (store: EnterpriseRepository, access: EnterpriseAccess) => Promise<Enterprise>, administratorId?: string): Promise<Receipt> {
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, permission, id ?? null, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true,
      startsNewBusiness: permission === "enterprise:submit" || permission === "onboarding:activate", administratorId }, async (store, access) => {
      const previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        await this.visible(store, await store.find(previous.enterprise.id), access);
        return { operationId: input.operationId, enterprise: previous.enterprise };
      }
      const enterprise = await work(store, access);
      await store.saveReceipt({ operationId: input.operationId, actorId: access.userId, fingerprint, enterprise });
      return { operationId: input.operationId, enterprise };
    });
  }
  private async visible(store: EnterpriseRepository, value: Enterprise | undefined, access: EnterpriseAccess): Promise<Enterprise> {
    if (!value || value.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    const withinScope = access.dataScope === "all" || access.dataScope === "own" && value.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && value.organizationId === access.organizationId;
    if (!access.globalRead && (!withinScope || value.createdBy !== access.userId && !await store.hasMembership(value.id, access.userId)))
      throw new MultimodalError("not_found", "企业不存在或不可见");
    return value;
  }
  private expected(value: Enterprise, expectedRevision: number) {
    if (value.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "资料已变化，请重新读取后处理");
    if (value.revision === Number.MAX_SAFE_INTEGER) throw new MultimodalError("state_conflict", "资料修订已达上限");
  }
  private next(value: Enterprise, patch: Partial<Enterprise>): Enterprise {
    return { ...value, ...patch, revision: value.revision + 1, updatedAt: this.clock().toISOString() };
  }
}

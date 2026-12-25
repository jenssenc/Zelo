/** 浏览器与普通HTTP登记共用的静态路由贡献；不加载服务工厂、Nest或原仓储。 */
import { MULTIMODAL_PROJECT_BATCHES_HTTP } from "../transport-plans/project-batches-http";
const projectBatchesHttp: { readonly id: "project-batches"; readonly http: typeof MULTIMODAL_PROJECT_BATCHES_HTTP } = { id: "project-batches", http: MULTIMODAL_PROJECT_BATCHES_HTTP };
import { PROCUREMENT_RECEIVABLE_HTTP } from "../settlements/procurement-receivables/http";
import { ADDITIONAL_CHARGE_HTTP } from "../settlements/additional-charge-bases/http";
const procurementReceivableHttp: { readonly id: "finance-procurement-receivables"; readonly http: typeof PROCUREMENT_RECEIVABLE_HTTP } = { id: "finance-procurement-receivables", http: PROCUREMENT_RECEIVABLE_HTTP };
const additionalChargeHttp: { readonly id: "finance-additional-charge-bases"; readonly http: typeof ADDITIONAL_CHARGE_HTTP } = { id: "finance-additional-charge-bases", http: ADDITIONAL_CHARGE_HTTP };
import { MULTIMODAL_CARRIER_LOGISTICS_HTTP } from "../integrations/carrier-logistics/http";
import { MULTIMODAL_REFUND_APPLICATION_HTTP } from "../settlements/refund-applications/module-http";
import { INVOICE_RED_CORRECTION_TASK_HTTP } from "../invoices/red-correction-tasks/http";
import { MULTIMODAL_PREPAID_BALANCE_HTTP } from "../settlements/prepaid-balances/module-http";
import { MULTIMODAL_PUBLISHING_READ_HTTP } from "../communications/publishing/module-http";
import { MULTIMODAL_NOTIFICATION_REVIEW_HTTP } from "../communications/publishing/review-http";
import { MULTIMODAL_SMS_DELIVERY_HTTP } from "../communications/delivery/module-http";
import { MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP } from "../communications/support-drafts/module-http";
import { MULTIMODAL_KNOWLEDGE_BINDING_HTTP } from "../knowledge-bindings/module-http";
import { MULTIMODAL_EVENT_WORK_ITEMS_HTTP } from "../communications/work-items/http";
import { STATEMENT_DISPUTE_HTTP } from "../settlements/statement-disputes/http";
import { INVOICE_MAINTENANCE_HTTP } from "../invoices/customer-maintenance-module-http";
import { MULTIMODAL_TRUNK_FAILURE_HTTP } from "../orders/trunk-failure-http";

import { CUSTOMER_BENEFIT_RETURN_HTTP } from "../benefits/customer-returns/http";

import { PORTAL_SCHEDULING_HTTP } from "../portal-scheduling-http";
// 显式引用各模块原HTTP类型，避免声明重复展开Zod契约而耗尽宿主编译内存。
const portalSchedulingHttp: { readonly id: "portal-scheduled-publishing"; readonly http: typeof PORTAL_SCHEDULING_HTTP } = { id: "portal-scheduled-publishing", http: PORTAL_SCHEDULING_HTTP };
import { MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP } from "../benefits/customer-reads/module-http";
const benefitCustomerReadHttp: { readonly id: "benefits-customer-reads"; readonly http: typeof MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP } = { id: "benefits-customer-reads", http: MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP };

import { EXCEPTIONS_MODULE_HTTP } from "../exceptions/module-http";
import { DELIVERY_ATTACHMENT_HTTP } from "../attachments/delivery-http";
const deliveryAttachmentHttp: { readonly id: "attachments-delivery-receipts"; readonly http: typeof DELIVERY_ATTACHMENT_HTTP } = { id: "attachments-delivery-receipts", http: DELIVERY_ATTACHMENT_HTTP };
import { CLAIM_ACCOUNTING_HTTP } from "../settlements/claim-accounting/http";
const claimAccountingHttp: { readonly id: "finance-claim-accounting"; readonly http: typeof CLAIM_ACCOUNTING_HTTP } = { id: "finance-claim-accounting", http: CLAIM_ACCOUNTING_HTTP };
import { MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP } from "../waybills/event-drafts/http-contracts";
import { SETTLEMENT_MOVEMENT_FUNDING_HTTP } from "../settlements/movement-funding/http";
import { SETTLEMENT_MOVEMENT_IMPORT_HTTP } from "./movement-import-http";
import { SETTLEMENT_CHARGE_IMPORT_HTTP } from "../settlements/charge-import/module-http";
import { CARRIER_CONNECTION_SCOPE_HTTP } from "../integrations/carrier-webhook-management/connection-scopes/http";
import { INVOICE_REQUEST_SPLIT_HTTP } from "../invoices/request-splits/http";
import { CARRIER_WEBHOOK_READ_HTTP, CARRIER_WEBHOOK_SUPPORT_HTTP } from "./carrier-webhook-reads-http";
import { MULTIMODAL_RAILWAY_REQUESTS_HTTP } from "../waybills/rail-requests/http-contracts";
const railwayRequestsHttp: { readonly id: "railway-requests"; readonly http: typeof MULTIMODAL_RAILWAY_REQUESTS_HTTP } = { id: "railway-requests", http: MULTIMODAL_RAILWAY_REQUESTS_HTTP };
const carrierWebhookReadHttp = { id: "carrier-webhook-reads", http: { ...CARRIER_WEBHOOK_READ_HTTP, ...CARRIER_WEBHOOK_SUPPORT_HTTP } } as const;
const invoiceRequestSplitHttp: { readonly id: "finance-invoice-request-splits"; readonly http: typeof INVOICE_REQUEST_SPLIT_HTTP } = { id: "finance-invoice-request-splits", http: INVOICE_REQUEST_SPLIT_HTTP };
const carrierConnectionScopeHttp: { readonly id: "carrier-connection-scopes"; readonly http: typeof CARRIER_CONNECTION_SCOPE_HTTP } = { id: "carrier-connection-scopes", http: CARRIER_CONNECTION_SCOPE_HTTP };
const settlementMovementFundingHttp: { readonly id: "finance-movement-funding"; readonly http: typeof SETTLEMENT_MOVEMENT_FUNDING_HTTP } = { id: "finance-movement-funding", http: SETTLEMENT_MOVEMENT_FUNDING_HTTP };
const settlementMovementImportHttp: { readonly id: "finance-bank-voucher-import"; readonly http: typeof SETTLEMENT_MOVEMENT_IMPORT_HTTP } = { id: "finance-bank-voucher-import", http: SETTLEMENT_MOVEMENT_IMPORT_HTTP };
const settlementChargeImportHttp: { readonly id: "finance-charge-source-import"; readonly http: typeof SETTLEMENT_CHARGE_IMPORT_HTTP } = { id: "finance-charge-source-import", http: SETTLEMENT_CHARGE_IMPORT_HTTP };
const transportEventDraftHttp: { readonly id: "transport-event-drafts"; readonly http: typeof MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP } = { id: "transport-event-drafts", http: MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP };

const exceptionsHttp: { readonly id: "waybills-handovers-exceptions"; readonly http: typeof EXCEPTIONS_MODULE_HTTP } = { id: "waybills-handovers-exceptions", http: EXCEPTIONS_MODULE_HTTP } as const;

const carrierLogisticsHttp: { readonly id: "carrier-logistics"; readonly http: typeof MULTIMODAL_CARRIER_LOGISTICS_HTTP } = {
  id: "carrier-logistics", http: MULTIMODAL_CARRIER_LOGISTICS_HTTP
};
const refundApplicationHttp: { readonly id: "finance-refund-applications"; readonly http: typeof MULTIMODAL_REFUND_APPLICATION_HTTP } = { id: "finance-refund-applications", http: MULTIMODAL_REFUND_APPLICATION_HTTP };
const invoiceRedCorrectionHttp: { readonly id: "finance-invoice-red-correction-tasks"; readonly http: typeof INVOICE_RED_CORRECTION_TASK_HTTP } = { id: "finance-invoice-red-correction-tasks", http: INVOICE_RED_CORRECTION_TASK_HTTP };
const prepaidBalanceHttp: { readonly id: "finance-prepaid-balances"; readonly http: typeof MULTIMODAL_PREPAID_BALANCE_HTTP } = { id: "finance-prepaid-balances", http: MULTIMODAL_PREPAID_BALANCE_HTTP };
const publishingReadHttp: { readonly id: "communications-publishing-reads"; readonly http: typeof MULTIMODAL_PUBLISHING_READ_HTTP } = { id: "communications-publishing-reads", http: MULTIMODAL_PUBLISHING_READ_HTTP };
const notificationReviewHttp: { readonly id: "communications-notification-review"; readonly http: typeof MULTIMODAL_NOTIFICATION_REVIEW_HTTP } = { id: "communications-notification-review", http: MULTIMODAL_NOTIFICATION_REVIEW_HTTP };
const smsDeliveryHttp: { readonly id: "communications-sms-delivery"; readonly http: typeof MULTIMODAL_SMS_DELIVERY_HTTP } = { id: "communications-sms-delivery", http: MULTIMODAL_SMS_DELIVERY_HTTP };
const supportReplyDraftHttp: { readonly id: "communications-support-reply-drafts"; readonly http: typeof MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP } = { id: "communications-support-reply-drafts", http: MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP };
const knowledgeBindingHttp: { readonly id: "knowledge-bindings"; readonly http: typeof MULTIMODAL_KNOWLEDGE_BINDING_HTTP } = { id: "knowledge-bindings", http: MULTIMODAL_KNOWLEDGE_BINDING_HTTP };
const eventWorkItemsHttp: { readonly id: "communications-work-items"; readonly http: typeof MULTIMODAL_EVENT_WORK_ITEMS_HTTP } = { id: "communications-work-items", http: MULTIMODAL_EVENT_WORK_ITEMS_HTTP };
const statementDisputeHttp: { readonly id: "finance-statement-disputes"; readonly http: typeof STATEMENT_DISPUTE_HTTP } = { id: "finance-statement-disputes", http: STATEMENT_DISPUTE_HTTP };
const invoiceMaintenanceHttp: { readonly id: "invoices-customer-maintenance"; readonly http: typeof INVOICE_MAINTENANCE_HTTP } = { id: "invoices-customer-maintenance", http: INVOICE_MAINTENANCE_HTTP };
const trunkFailureHttp: { readonly id: "orders-trunk-failure"; readonly http: typeof MULTIMODAL_TRUNK_FAILURE_HTTP } = { id: "orders-trunk-failure", http: MULTIMODAL_TRUNK_FAILURE_HTTP };
const customerBenefitReturnHttp: { readonly id: "benefits-customer-returns"; readonly http: typeof CUSTOMER_BENEFIT_RETURN_HTTP } = { id: "benefits-customer-returns", http: CUSTOMER_BENEFIT_RETURN_HTTP };
import { MULTIMODAL_HANDOVER_WEIGHING_HTTP } from "../handovers/weighing/http-contracts";
import { MULTIMODAL_PROJECT_QUALITY_HTTP } from "../handovers/project-quality/http-contracts";
const handoverWeighingHttp: { readonly id: "handover-weighing"; readonly http: typeof MULTIMODAL_HANDOVER_WEIGHING_HTTP } = { id: "handover-weighing", http: MULTIMODAL_HANDOVER_WEIGHING_HTTP };
const projectQualityHttp: { readonly id: "project-quality"; readonly http: typeof MULTIMODAL_PROJECT_QUALITY_HTTP } = { id: "project-quality", http: MULTIMODAL_PROJECT_QUALITY_HTTP };

import { WEIGHING_ATTACHMENT_HTTP } from "../attachments/weighing-http";
const weighingAttachmentHttp: { readonly id: "attachments-handover-weighing"; readonly http: typeof WEIGHING_ATTACHMENT_HTTP } = { id: "attachments-handover-weighing", http: WEIGHING_ATTACHMENT_HTTP };
import { SUPPORT_ATTACHMENT_HTTP } from "../attachments/support-http";
const supportAttachmentHttp: { readonly id: "attachments-support-cases"; readonly http: typeof SUPPORT_ATTACHMENT_HTTP } = { id: "attachments-support-cases", http: SUPPORT_ATTACHMENT_HTTP };

import { DIRECT_COST_BASIS_HTTP } from "../settlements/direct-cost-basis/http";
import { COST_REVERSAL_HTTP } from "../settlements/cost-reversals/http";
import { REFUND_FOLLOWUP_HTTP } from "../settlements/refund-followups/http";
import { MULTIMODAL_PICKUP_HANDOVERS_HTTP } from "../handovers/pickup-http";
import { MULTIMODAL_DIRECT_TRANSFER_HTTP } from "../handovers/direct-transfer-http-contracts";
const pickupHandoversHttp: { readonly id: "pickup-handovers"; readonly http: typeof MULTIMODAL_PICKUP_HANDOVERS_HTTP } = { id: "pickup-handovers", http: MULTIMODAL_PICKUP_HANDOVERS_HTTP };
import { REFUND_CHANGE_APPROVAL_HTTP } from "../settlements/refund-change-approvals/http";
import { REVENUE_PERFORMANCE_HTTP } from "../settlements/revenue-performance/http";
import { REVENUE_STAGE_APPROVAL_HTTP } from "../settlements/revenue-stage-approvals/http";
import { QUOTE_NEGOTIATION_HTTP } from "../quote-negotiation/http";
import { ORDER_ACCEPTANCE_HTTP } from "../orders/acceptance-http";
const orderAcceptanceHttp: { readonly id: "order-acceptance"; readonly http: typeof ORDER_ACCEPTANCE_HTTP } = { id: "order-acceptance", http: ORDER_ACCEPTANCE_HTTP };
const revenuePerformanceHttp: { readonly id: "finance-revenue-performance"; readonly http: typeof REVENUE_PERFORMANCE_HTTP } = { id: "finance-revenue-performance", http: REVENUE_PERFORMANCE_HTTP };
const revenueStageApprovalHttp: { readonly id: "finance-revenue-stage-approvals"; readonly http: typeof REVENUE_STAGE_APPROVAL_HTTP } = { id: "finance-revenue-stage-approvals", http: REVENUE_STAGE_APPROVAL_HTTP };
const quoteNegotiationHttp: { readonly id: "quote-negotiation"; readonly http: typeof QUOTE_NEGOTIATION_HTTP } = { id: "quote-negotiation", http: QUOTE_NEGOTIATION_HTTP };
const directTransferHttp: { readonly id: "direct-transfer"; readonly http: typeof MULTIMODAL_DIRECT_TRANSFER_HTTP } = { id: "direct-transfer", http: MULTIMODAL_DIRECT_TRANSFER_HTTP };
import { MULTIMODAL_OPTIMIZATION_MODULE_HTTP } from "../optimization/http-contracts";
import { SUPERVISION_SUBMISSION_HTTP } from "../reporting/supervision-submissions/http";
import { COST_PERIOD_HTTP } from "../settlements/cost-periods/http";
import { CUSTOMER_EVALUATION_HTTP } from "../communications/customer/evaluation-http";
import { CONTAINER_USAGE_HTTP } from "../handovers/container-usage/http";
import { CUSTOMER_CONTAINER_USAGE_HTTP } from "../handovers/container-usage/customer-http";
import { DELIVERED_UNPACKING_HTTP } from "../handovers/delivered-unpacking/http";
import { enterpriseAccountRoutes, type EnterpriseAccountHttp } from "../employee-applications/routes";
import { WORKSPACE_HTTP } from "../enterprise-workspace/http";
const workspaceHttp = { id: "enterprise-workspace", http: WORKSPACE_HTTP } as const;
const optimizationHttp: { readonly id: "optimization"; readonly http: typeof MULTIMODAL_OPTIMIZATION_MODULE_HTTP } = { id: "optimization", http: MULTIMODAL_OPTIMIZATION_MODULE_HTTP };
const supervisionSubmissionHttp: { readonly id: "reporting-supervision-submissions"; readonly http: typeof SUPERVISION_SUBMISSION_HTTP } = { id: "reporting-supervision-submissions", http: SUPERVISION_SUBMISSION_HTTP };
const costPeriodHttp: { readonly id: "finance-cost-periods"; readonly http: typeof COST_PERIOD_HTTP } = { id: "finance-cost-periods", http: COST_PERIOD_HTTP };
const customerEvaluationHttp: { readonly id: "communications-customer-evaluations"; readonly http: typeof CUSTOMER_EVALUATION_HTTP } = { id: "communications-customer-evaluations", http: CUSTOMER_EVALUATION_HTTP };
const containerUsageHttp: { readonly id: "container-usage"; readonly http: typeof CONTAINER_USAGE_HTTP } = { id: "container-usage", http: CONTAINER_USAGE_HTTP };
const customerContainerUsageHttp: { readonly id: "customer-container-usage"; readonly http: typeof CUSTOMER_CONTAINER_USAGE_HTTP } = { id: "customer-container-usage", http: CUSTOMER_CONTAINER_USAGE_HTTP };
const deliveredUnpackingHttp: { readonly id: "delivered-unpacking"; readonly http: typeof DELIVERED_UNPACKING_HTTP } = { id: "delivered-unpacking", http: DELIVERED_UNPACKING_HTTP };
const refundChangeApprovalHttp: { readonly id: "finance-refund-change-approvals"; readonly http: typeof REFUND_CHANGE_APPROVAL_HTTP } = { id: "finance-refund-change-approvals", http: REFUND_CHANGE_APPROVAL_HTTP };
const refundFollowupHttp: { readonly id: "finance-refund-followups"; readonly http: typeof REFUND_FOLLOWUP_HTTP } = { id: "finance-refund-followups", http: REFUND_FOLLOWUP_HTTP };
const directCostBasisHttp: { readonly id: "finance-direct-cost-basis"; readonly http: typeof DIRECT_COST_BASIS_HTTP } = { id: "finance-direct-cost-basis", http: DIRECT_COST_BASIS_HTTP };
const costReversalHttp: { readonly id: "finance-cost-reversals"; readonly http: typeof COST_REVERSAL_HTTP } = { id: "finance-cost-reversals", http: COST_REVERSAL_HTTP };

export const MULTIMODAL_SUBDOMAIN_HTTP_MODULES: readonly [
  typeof workspaceHttp, typeof optimizationHttp, typeof supervisionSubmissionHttp, typeof costPeriodHttp, typeof customerEvaluationHttp, typeof containerUsageHttp, typeof customerContainerUsageHttp, typeof deliveredUnpackingHttp, ...typeof enterpriseAccountRoutes,
  typeof orderAcceptanceHttp, typeof revenuePerformanceHttp, typeof revenueStageApprovalHttp, typeof quoteNegotiationHttp, typeof refundChangeApprovalHttp, typeof projectBatchesHttp, typeof procurementReceivableHttp, typeof additionalChargeHttp, typeof notificationReviewHttp, typeof pickupHandoversHttp, typeof directTransferHttp,
  typeof refundFollowupHttp, typeof directCostBasisHttp, typeof costReversalHttp, typeof weighingAttachmentHttp, typeof supportAttachmentHttp, typeof handoverWeighingHttp, typeof projectQualityHttp, typeof railwayRequestsHttp, typeof carrierWebhookReadHttp, typeof invoiceRequestSplitHttp, typeof carrierConnectionScopeHttp, typeof settlementMovementImportHttp, typeof settlementChargeImportHttp, typeof settlementMovementFundingHttp, typeof transportEventDraftHttp, typeof claimAccountingHttp, typeof deliveryAttachmentHttp, typeof exceptionsHttp, typeof carrierLogisticsHttp, typeof refundApplicationHttp, typeof invoiceRedCorrectionHttp,
  typeof prepaidBalanceHttp, typeof publishingReadHttp, typeof smsDeliveryHttp, typeof supportReplyDraftHttp, typeof knowledgeBindingHttp, typeof eventWorkItemsHttp, typeof statementDisputeHttp, typeof invoiceMaintenanceHttp, typeof trunkFailureHttp, typeof customerBenefitReturnHttp, typeof portalSchedulingHttp, typeof benefitCustomerReadHttp
] = [workspaceHttp, optimizationHttp, supervisionSubmissionHttp, costPeriodHttp, customerEvaluationHttp, containerUsageHttp, customerContainerUsageHttp, deliveredUnpackingHttp, ...enterpriseAccountRoutes,
  orderAcceptanceHttp, revenuePerformanceHttp, revenueStageApprovalHttp, quoteNegotiationHttp, refundChangeApprovalHttp, projectBatchesHttp, procurementReceivableHttp, additionalChargeHttp, notificationReviewHttp, pickupHandoversHttp, directTransferHttp, refundFollowupHttp, directCostBasisHttp, costReversalHttp, weighingAttachmentHttp, supportAttachmentHttp, handoverWeighingHttp, projectQualityHttp, railwayRequestsHttp, carrierWebhookReadHttp, invoiceRequestSplitHttp, carrierConnectionScopeHttp, settlementMovementImportHttp, settlementChargeImportHttp, settlementMovementFundingHttp, transportEventDraftHttp, claimAccountingHttp, deliveryAttachmentHttp, exceptionsHttp, carrierLogisticsHttp, refundApplicationHttp, invoiceRedCorrectionHttp, prepaidBalanceHttp, publishingReadHttp, smsDeliveryHttp, supportReplyDraftHttp, knowledgeBindingHttp, eventWorkItemsHttp, statementDisputeHttp, invoiceMaintenanceHttp, trunkFailureHttp, customerBenefitReturnHttp, portalSchedulingHttp, benefitCustomerReadHttp];
export const MULTIMODAL_SUBDOMAIN_HTTP: typeof WORKSPACE_HTTP & typeof MULTIMODAL_OPTIMIZATION_MODULE_HTTP & typeof SUPERVISION_SUBMISSION_HTTP & typeof COST_PERIOD_HTTP & typeof CUSTOMER_EVALUATION_HTTP & typeof CONTAINER_USAGE_HTTP & typeof CUSTOMER_CONTAINER_USAGE_HTTP & typeof DELIVERED_UNPACKING_HTTP & EnterpriseAccountHttp &
  typeof ORDER_ACCEPTANCE_HTTP & typeof REVENUE_PERFORMANCE_HTTP & typeof REVENUE_STAGE_APPROVAL_HTTP & typeof QUOTE_NEGOTIATION_HTTP & typeof MULTIMODAL_DIRECT_TRANSFER_HTTP & typeof REFUND_CHANGE_APPROVAL_HTTP & typeof MULTIMODAL_PROJECT_BATCHES_HTTP & typeof PROCUREMENT_RECEIVABLE_HTTP & typeof ADDITIONAL_CHARGE_HTTP & typeof MULTIMODAL_PICKUP_HANDOVERS_HTTP & typeof REFUND_FOLLOWUP_HTTP & typeof MULTIMODAL_NOTIFICATION_REVIEW_HTTP & typeof DIRECT_COST_BASIS_HTTP & typeof COST_REVERSAL_HTTP & typeof WEIGHING_ATTACHMENT_HTTP & typeof SUPPORT_ATTACHMENT_HTTP & typeof MULTIMODAL_HANDOVER_WEIGHING_HTTP & typeof MULTIMODAL_PROJECT_QUALITY_HTTP & typeof MULTIMODAL_RAILWAY_REQUESTS_HTTP & typeof CARRIER_WEBHOOK_READ_HTTP & typeof CARRIER_WEBHOOK_SUPPORT_HTTP & typeof INVOICE_REQUEST_SPLIT_HTTP & typeof CARRIER_CONNECTION_SCOPE_HTTP & typeof SETTLEMENT_MOVEMENT_IMPORT_HTTP & typeof SETTLEMENT_CHARGE_IMPORT_HTTP & typeof SETTLEMENT_MOVEMENT_FUNDING_HTTP & typeof MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP & typeof CLAIM_ACCOUNTING_HTTP & typeof DELIVERY_ATTACHMENT_HTTP & typeof EXCEPTIONS_MODULE_HTTP & typeof MULTIMODAL_CARRIER_LOGISTICS_HTTP & typeof MULTIMODAL_REFUND_APPLICATION_HTTP & typeof INVOICE_RED_CORRECTION_TASK_HTTP & typeof MULTIMODAL_PREPAID_BALANCE_HTTP & typeof MULTIMODAL_PUBLISHING_READ_HTTP & typeof MULTIMODAL_SMS_DELIVERY_HTTP & typeof MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP & typeof MULTIMODAL_KNOWLEDGE_BINDING_HTTP & typeof MULTIMODAL_EVENT_WORK_ITEMS_HTTP & typeof STATEMENT_DISPUTE_HTTP & typeof INVOICE_MAINTENANCE_HTTP & typeof MULTIMODAL_TRUNK_FAILURE_HTTP & typeof CUSTOMER_BENEFIT_RETURN_HTTP & typeof PORTAL_SCHEDULING_HTTP & typeof MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP = Object.assign({},
  ...MULTIMODAL_SUBDOMAIN_HTTP_MODULES.map(module => module.http));

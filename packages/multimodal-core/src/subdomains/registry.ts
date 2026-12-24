/** 已登记子域的静态装配；不扫描文件、不动态加载厂商或替换原领域实例。 */
import { orderAcceptanceModule } from "../orders/acceptance-module";
import { projectBatchesModule } from "../transport-plans/project-batches-module";
import { procurementReceivableModule } from "../settlements/procurement-receivables/module";
import { additionalChargeModule } from "../settlements/additional-charge-bases/module";
import type { Provider, Type } from "@nestjs/common";
import type { z } from "zod";
import { carrierLogisticsModule } from "../integrations/carrier-logistics/module";
import { refundApplicationModule } from "../settlements/refund-applications/module";
import { invoiceRedCorrectionModule } from "../invoices/red-correction-tasks/module";
import { prepaidBalanceModule } from "../settlements/prepaid-balances/module";
import { publishingReadModule } from "../communications/publishing/module";
import { notificationReviewModule } from "../communications/publishing/review-module";
import { smsDeliveryModule } from "../communications/delivery/module";
import { supportReplyDraftModule } from "../communications/support-drafts/module";
import { knowledgeBindingsModule } from "../knowledge-bindings/module";
import { reportJobsModule } from "../communications/report-jobs/module";
import { eventWorkItemsModule } from "../communications/work-items/module";
import { statementDisputeModule } from "../settlements/statement-disputes/module";
import { invoiceCustomerMaintenanceModule } from "../invoices/customer-maintenance-module";
import { trunkFailureModule } from "../orders/trunk-failure-module";
import { carrierWebhooksModule } from "../integrations/carrier-webhooks-module";

import { customerBenefitReturnModule } from "../benefits/customer-returns/module";

import { portalSchedulingModule } from "../portal-scheduling-module";
import { benefitCustomerReadModule } from "../benefits/customer-reads/module";

import { exceptionsModule } from "../exceptions/module";

import { deliveryAttachmentModule } from "../attachments/delivery-module";
import { claimAccountingModule } from "../settlements/claim-accounting/module";
import { transportEventDraftModule } from "../waybills/event-drafts/module";
import { settlementMovementFundingModule } from "../settlements/movement-funding/module";
import { settlementMovementImportModule } from "./movement-import-module";
import { settlementChargeImportModule } from "../settlements/charge-import/module";
import { carrierConnectionScopesModule } from "./carrier-connection-scopes-module";
import { invoiceRequestSplitModule } from "../invoices/request-splits/module";
import { carrierWebhookReadsModule } from "./carrier-webhook-reads-module";
import { railwayRequestsModule } from "../waybills/rail-requests/module";

import { handoverWeighingModule } from "../handovers/weighing/module";
import { projectQualityModule } from "../handovers/project-quality/module";

import { weighingAttachmentModule } from "../attachments/weighing-module";
import { supportAttachmentModule } from "../attachments/support-module";

import { directCostBasisModule } from "../settlements/direct-cost-basis/module";
import { costReversalModule } from "../settlements/cost-reversals/module";
import { refundFollowupModule } from "../settlements/refund-followups/module";
import { pickupHandoversModule } from "../handovers/pickup-module";
import { directTransferModule } from "../handovers/direct-transfer-module";

import { enterpriseWorkspaceModule } from "../enterprise-workspace/module";
import { optimizationModule } from "../optimization/module";
import { supervisionSubmissionModule } from "../reporting/supervision-submissions/module";
import { costPeriodModule } from "../settlements/cost-periods/module";
import { customerEvaluationModule } from "../communications/customer/evaluation-module";
import { containerUsageModule } from "../handovers/container-usage/module";
import { customerContainerUsageModule } from "../handovers/container-usage/customer-module";
import { deliveredUnpackingModule } from "../handovers/delivered-unpacking/module";
import { enterpriseAccountModules } from "../employee-applications/registry";
import { refundChangeApprovalModule } from "../settlements/refund-change-approvals/module";
import { revenuePerformanceModule } from "../settlements/revenue-performance/module";
import { revenueStageApprovalModule } from "../settlements/revenue-stage-approvals/module";
import { quoteNegotiationModule } from "../quote-negotiation/module";

export const MULTIMODAL_SUBDOMAIN_MODULES: readonly [
  typeof enterpriseWorkspaceModule, typeof optimizationModule, typeof supervisionSubmissionModule, typeof costPeriodModule, typeof customerEvaluationModule, typeof containerUsageModule, typeof customerContainerUsageModule, typeof deliveredUnpackingModule, ...typeof enterpriseAccountModules,
  typeof orderAcceptanceModule, typeof revenuePerformanceModule, typeof revenueStageApprovalModule, typeof quoteNegotiationModule, typeof refundChangeApprovalModule, typeof projectBatchesModule, typeof procurementReceivableModule, typeof additionalChargeModule, typeof notificationReviewModule, typeof pickupHandoversModule, typeof directTransferModule,
  typeof refundFollowupModule, typeof directCostBasisModule, typeof costReversalModule, typeof weighingAttachmentModule, typeof supportAttachmentModule, typeof handoverWeighingModule, typeof projectQualityModule, typeof railwayRequestsModule, typeof carrierWebhookReadsModule, typeof invoiceRequestSplitModule, typeof carrierConnectionScopesModule, typeof settlementMovementImportModule, typeof settlementChargeImportModule, typeof settlementMovementFundingModule, typeof transportEventDraftModule, typeof claimAccountingModule, typeof deliveryAttachmentModule, typeof exceptionsModule, typeof carrierLogisticsModule, typeof refundApplicationModule, typeof invoiceRedCorrectionModule,
  typeof prepaidBalanceModule, typeof publishingReadModule, typeof smsDeliveryModule, typeof supportReplyDraftModule, typeof knowledgeBindingsModule, typeof reportJobsModule, typeof eventWorkItemsModule, typeof statementDisputeModule, typeof invoiceCustomerMaintenanceModule, typeof trunkFailureModule, typeof carrierWebhooksModule, typeof customerBenefitReturnModule, typeof portalSchedulingModule, typeof benefitCustomerReadModule
] = [enterpriseWorkspaceModule, optimizationModule, supervisionSubmissionModule, costPeriodModule, customerEvaluationModule, containerUsageModule, customerContainerUsageModule, deliveredUnpackingModule, ...enterpriseAccountModules,
  orderAcceptanceModule, revenuePerformanceModule, revenueStageApprovalModule, quoteNegotiationModule, refundChangeApprovalModule, projectBatchesModule, procurementReceivableModule, additionalChargeModule, notificationReviewModule, pickupHandoversModule, directTransferModule, refundFollowupModule, directCostBasisModule, costReversalModule, weighingAttachmentModule, supportAttachmentModule, handoverWeighingModule, projectQualityModule, railwayRequestsModule, carrierWebhookReadsModule, invoiceRequestSplitModule, carrierConnectionScopesModule, settlementMovementImportModule, settlementChargeImportModule, settlementMovementFundingModule, transportEventDraftModule, claimAccountingModule, deliveryAttachmentModule, exceptionsModule, carrierLogisticsModule, refundApplicationModule, invoiceRedCorrectionModule, prepaidBalanceModule, publishingReadModule, smsDeliveryModule, supportReplyDraftModule, knowledgeBindingsModule, reportJobsModule, eventWorkItemsModule, statementDisputeModule, invoiceCustomerMaintenanceModule, trunkFailureModule, carrierWebhooksModule, customerBenefitReturnModule, portalSchedulingModule, benefitCustomerReadModule];
export { MULTIMODAL_SUBDOMAIN_HTTP } from "./http";
export const MULTIMODAL_SUBDOMAIN_PERMISSIONS = MULTIMODAL_SUBDOMAIN_MODULES.flatMap(module => module.permissions);
export const MULTIMODAL_SUBDOMAIN_CONTROLLERS = MULTIMODAL_SUBDOMAIN_MODULES.flatMap<Type<unknown>>(module => module.controllers);
export const MULTIMODAL_SUBDOMAIN_PROVIDERS = MULTIMODAL_SUBDOMAIN_MODULES.flatMap<Provider>(module => module.providers);
export const MULTIMODAL_SUBDOMAIN_ASSETS = MULTIMODAL_SUBDOMAIN_MODULES.flatMap(module => module.assets);
export function multimodalSubdomainOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  for (const module of MULTIMODAL_SUBDOMAIN_MODULES) {
    const result = module.openApiSchema(schema);
    if (result) return result;
  }
  return undefined;
}

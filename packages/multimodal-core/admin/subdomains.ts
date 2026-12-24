/** 子域页面只静态聚合公开浏览器贡献；不加载服务端模块或建立第二套Shell与会话。 */
import { enterpriseWorkspacePages } from "./enterprise-workspace";
import { optimizationModulePages } from "./optimization/module";
import { supervisionSubmissionPages } from "./reporting/supervision-submissions";
import { costPeriodPages } from "./settlements/cost-periods";
import { containerUsagePages } from "./handovers/container-usage";
import { deliveredUnpackingPages } from "./handovers/delivered-unpacking";
import { enterpriseAccountPages } from "./enterprise-accounts";
import { procurementReceivablePages } from "./settlements/procurement-receivables";
import { additionalChargePages } from "./settlements/additional-charge-bases";
import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { carrierLogisticsPages } from "./integrations/carriers/logistics";
import { refundApplicationPages, refundApplicationEnterpriseActions } from "./settlements/refund-applications";
import { invoiceRedCorrectionTaskPages, invoiceRedCorrectionTaskAction } from "./invoices/red-correction-tasks";
import { prepaidBalancePages } from "./settlements/prepaid-balances";
import { smsDeliveryPages } from "./communications/delivery";
import { knowledgeBindingPages } from "./knowledge-bindings";
import { statementDisputePages } from "./settlements/statement-disputes";
import { claimAccountingPages } from "./settlements/claim-accounting";
import { invoiceRequestSplitPages } from "./invoices/request-splits";

import { projectQualityPages } from "./handovers/project-quality";
import { exceptionsPages } from "./exceptions";

import { directCostBasisPages, newDirectCostBasisAction } from "./settlements/direct-cost-basis";
import { costReversalPages } from "./settlements/cost-reversals";
import { refundChangeApprovalPages } from "./settlements/refund-change-approvals";
import { revenueStageApprovalPages } from "./settlements/revenue-stage-approvals";
import { refundFollowupPages } from "./settlements/refund-followups";
import { quoteNegotiationEnterpriseAction, quoteNegotiationPages } from "./quote-negotiation";

export const MULTIMODAL_SUBDOMAIN_ADMIN = [
  { id: "enterprise-workspace", createPages: enterpriseWorkspacePages },
  { id: "optimization", createPages: optimizationModulePages },
  { id: "reporting-supervision-submissions", createPages: supervisionSubmissionPages },
  { id: "finance-cost-periods", createPages: costPeriodPages },
  { id: "container-usage", createPages: containerUsagePages },
  { id: "delivered-unpacking", createPages: deliveredUnpackingPages },
  { id: "employee-applications", createPages: enterpriseAccountPages },
  { id: "finance-revenue-stage-approvals", createPages: revenueStageApprovalPages },
  { id: "quote-negotiation", createPages: quoteNegotiationPages, enterpriseActions: (enterpriseId: string) => [quoteNegotiationEnterpriseAction(enterpriseId)] },
  { id: "finance-refund-change-approvals", createPages: refundChangeApprovalPages },
  { id: "finance-procurement-receivables", createPages: procurementReceivablePages },
  { id: "finance-additional-charge-bases", createPages: additionalChargePages },
  { id: "finance-direct-cost-basis", createPages: directCostBasisPages, enterpriseActions: (enterpriseId: string) => [newDirectCostBasisAction(enterpriseId)] },
  { id: "finance-refund-followups", createPages: refundFollowupPages },
  { id: "finance-cost-reversals", createPages: costReversalPages }, { id: "project-quality", createPages: projectQualityPages }, { id: "finance-invoice-request-splits", createPages: invoiceRequestSplitPages }, { id: "waybills-handovers-exceptions", createPages: exceptionsPages }, { id: "carrier-logistics", createPages: carrierLogisticsPages },
  { id: "finance-refund-applications", createPages: refundApplicationPages, enterpriseActions: refundApplicationEnterpriseActions },
  { id: "finance-invoice-red-correction-tasks", createPages: invoiceRedCorrectionTaskPages,
    enterpriseActions: (enterpriseId: string) => [invoiceRedCorrectionTaskAction(enterpriseId)] },
  { id: "finance-prepaid-balances", createPages: prepaidBalancePages },
  { id: "communications-sms-delivery", createPages: smsDeliveryPages },
  { id: "knowledge-bindings", createPages: knowledgeBindingPages },
  { id: "finance-statement-disputes", createPages: statementDisputePages },
  { id: "finance-claim-accounting", createPages: claimAccountingPages }] as const;
export function createMultimodalSubdomainPages(): CoreAdminContribution<ComponentType>["pages"] {
  return MULTIMODAL_SUBDOMAIN_ADMIN.flatMap(module => module.createPages());
}
export function createMultimodalSubdomainEnterpriseActions(enterpriseId: string): CoreAdminPageAction<unknown>[] {
  return MULTIMODAL_SUBDOMAIN_ADMIN.flatMap(module => "enterpriseActions" in module ? module.enterpriseActions(enterpriseId) : []);
}

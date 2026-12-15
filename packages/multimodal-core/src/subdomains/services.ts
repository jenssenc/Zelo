/** 服务工厂静态聚合独立于HTTP/控制器声明，避免原仓储回读服务时提前求值模块。 */
import { createOrderAcceptanceServices, type OrderAcceptanceModuleContext, type OrderAcceptanceModuleServices } from "../orders/acceptance-services";
import { createProcurementReceivableServices, type ProcurementReceivableModuleContext, type ProcurementReceivableModuleServices } from "../settlements/procurement-receivables/services";
import { createAdditionalChargeServices, type AdditionalChargeModuleContext, type AdditionalChargeModuleServices } from "../settlements/additional-charge-bases/services";
import { createCarrierLogisticsServices, type CarrierLogisticsModuleContext,
  type CarrierLogisticsModuleServices } from "../integrations/carrier-logistics/services";
import { createRefundApplicationServices, type RefundApplicationModuleContext,
  type RefundApplicationModuleServices } from "../settlements/refund-applications/services";
import { createInvoiceRedCorrectionServices, type InvoiceRedCorrectionModuleContext,
  type InvoiceRedCorrectionModuleServices } from "../invoices/red-correction-tasks/services";
import { createPrepaidBalanceServices, type PrepaidBalanceModuleContext,
  type PrepaidBalanceModuleServices } from "../settlements/prepaid-balances/services";
import { createStatementDisputeServices, type StatementDisputeModuleContext,
  type StatementDisputeModuleServices } from "../settlements/statement-disputes/services";
import { createClaimAccountingServices, type ClaimAccountingModuleContext,
  type ClaimAccountingModuleServices } from "../settlements/claim-accounting/services";
import { createSettlementMovementFundingServices, type SettlementMovementFundingContext,
  type SettlementMovementFundingServices } from "../settlements/movement-funding/services";
import { createSettlementMovementImportServices, type SettlementMovementImportContext,
  type SettlementMovementImportServices } from "./movement-import-services";
import { createSettlementChargeImportServices, type SettlementChargeImportContext,
  type SettlementChargeImportServices } from "../settlements/charge-import/services";

import { createCustomerBenefitReturnServices, type CustomerBenefitReturnContext, type CustomerBenefitReturnServices } from "../benefits/customer-returns/services";

export { createExceptionsServices, type ExceptionsModuleServices } from "../exceptions/services";
export { createTransportEventDraftServices, type TransportEventDraftModuleServices } from "../waybills/event-drafts/services";
export { createRailwayRequestsServices, type RailwayRequestsModuleServices } from "../waybills/rail-requests/services";

export { createBenefitCustomerReadServices, type BenefitCustomerReadServices } from "../benefits/customer-reads/services";

import { createInvoiceRequestSplitServices, type InvoiceRequestSplitModuleContext, type InvoiceRequestSplitModuleServices } from "../invoices/request-splits/services";
type InvoiceRequestSplitRootContext = Omit<InvoiceRequestSplitModuleContext, "visibleEnterprise" | "quotaSources" | "afterSplitIn"> & {
  visible: InvoiceRequestSplitModuleContext["visibleEnterprise"];
  invoiceSplitQuotaSources: InvoiceRequestSplitModuleContext["quotaSources"];
  invoiceSplitAfterIn: InvoiceRequestSplitModuleContext["afterSplitIn"];
};
/** 只映射根的原票据来源和逐行争议参加者，不另建审批或业务执行器。 */
function createInvoiceRequestSplitRootServices(context: InvoiceRequestSplitRootContext): InvoiceRequestSplitModuleServices {
  return createInvoiceRequestSplitServices({ execution: context.execution, visibleEnterprise: context.visible,
    invoiceSources: context.invoiceSources, quotaSources: context.invoiceSplitQuotaSources, clock: context.clock,
    afterSplitIn: context.invoiceSplitAfterIn });
}
import { createDirectCostBasisServices, type DirectCostBasisModuleContext, type DirectCostBasisModuleServices } from "../settlements/direct-cost-basis/services";
import { createCostReversalServices, type CostReversalModuleContext, type CostReversalModuleServices } from "../settlements/cost-reversals/services";

import { createRefundFollowupServices, type RefundFollowupModuleContext, type RefundFollowupModuleServices } from "../settlements/refund-followups/services";

import { createRefundChangeApprovalServices, type RefundChangeApprovalModuleContext, type RefundChangeApprovalModuleServices } from "../settlements/refund-change-approvals/services";

export const MULTIMODAL_SUBDOMAIN_SERVICE_FACTORIES = [createOrderAcceptanceServices, createRefundChangeApprovalServices, createProcurementReceivableServices, createAdditionalChargeServices, createRefundFollowupServices, createDirectCostBasisServices, createCostReversalServices, createInvoiceRequestSplitRootServices, createCarrierLogisticsServices, createRefundApplicationServices, createInvoiceRedCorrectionServices, createPrepaidBalanceServices, createStatementDisputeServices, createCustomerBenefitReturnServices, createClaimAccountingServices, createSettlementMovementFundingServices, createSettlementMovementImportServices, createSettlementChargeImportServices] as const;
export type MultimodalSubdomainContext = OrderAcceptanceModuleContext & RefundChangeApprovalModuleContext & ProcurementReceivableModuleContext & AdditionalChargeModuleContext & CarrierLogisticsModuleContext & RefundApplicationModuleContext & InvoiceRedCorrectionModuleContext & PrepaidBalanceModuleContext & StatementDisputeModuleContext & CustomerBenefitReturnContext & ClaimAccountingModuleContext & SettlementMovementFundingContext & SettlementMovementImportContext & SettlementChargeImportContext & InvoiceRequestSplitRootContext & DirectCostBasisModuleContext & CostReversalModuleContext & RefundFollowupModuleContext;
export type MultimodalSubdomainServices = OrderAcceptanceModuleServices & RefundChangeApprovalModuleServices & ProcurementReceivableModuleServices & AdditionalChargeModuleServices & CarrierLogisticsModuleServices & RefundApplicationModuleServices & InvoiceRedCorrectionModuleServices & PrepaidBalanceModuleServices & StatementDisputeModuleServices & CustomerBenefitReturnServices & ClaimAccountingModuleServices & SettlementMovementFundingServices & SettlementMovementImportServices & SettlementChargeImportServices & InvoiceRequestSplitModuleServices & DirectCostBasisModuleServices & CostReversalModuleServices & RefundFollowupModuleServices;
export function createMultimodalSubdomainServices(context: MultimodalSubdomainContext): MultimodalSubdomainServices {
  return Object.assign({}, ...MULTIMODAL_SUBDOMAIN_SERVICE_FACTORIES.map(create => create(context)));
}

export { createHandoverWeighingServices, type HandoverWeighingModuleServices } from "../handovers/weighing/services";
export { createProjectQualityServices, type ProjectQualityModuleServices } from "../handovers/project-quality/services";
export { createPickupHandoverServices, type PickupHandoverModuleServices } from "../handovers/pickup-services";
export { createProjectBatchesServices, type ProjectBatchesServices } from "../transport-plans/project-batches-services";

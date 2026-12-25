/** 仅返回本Core已登记人工页定位；宿主仍须核页面准入，不执行模型生成的路径或动作。 */
import type { CorePageLocation, CorePrincipal } from "@rental-os/core-contracts";
import type { ClientDestination } from "@rental-os/platform-client-contracts";
import { z } from "zod";
import { InvoiceId } from "../../src/invoices/contracts";
import { MultimodalError } from "../../src/contracts";
import { ContentDraftInput, FinanceExplainInput, InvoiceCheckInput, InvoiceDraftInput, NotificationDraftInput, NotificationSendInput,
  OnboardingCheckInput, OperationsAnalyzeInput, OperationsCaseDraftInput, OperationsCaseSubmitInput, InvoiceSubmitInput, RefundSubmitInput, ReconciliationInput, RefundDraftInput, SupervisionInput, SupervisionRequestInput, SupervisionReviewInput, type FinanceToolCode } from "./contracts";
export type FinanceManualEntry = { audience: "operator"; location: CorePageLocation } | { audience: "client"; coreId: "multimodal"; destination: ClientDestination };
const admin = (pageId: string, params: Record<string, string>): FinanceManualEntry => ({ audience: "operator", location: { coreId: "multimodal", pageId, params } });
const client = (routeId: string, params: Record<string, string>): FinanceManualEntry => ({ audience: "client", coreId: "multimodal", destination: { routeId, params } });
const saved = (result: unknown) => z.object({ recordId: InvoiceId }).passthrough().parse(result).recordId;
function location(code: FinanceToolCode, principal: CorePrincipal, input: unknown, result: unknown): FinanceManualEntry {
  switch (code) {
    case "multimodal.finance.explain": {
      const value = FinanceExplainInput.parse(input), params = { enterpriseId: value.enterpriseId };
      if (principal.audience === "client" && value.customerId && value.business) return client("finance-business", { ...params, customerId: value.customerId,
        businessKind: value.business.kind, businessId: value.business.id });
      if (value.target === "report" && value.recordId) return admin("reporting-report", { ...params, recordId: value.recordId });
      if (value.target === "business") return admin("settlement-closeout", params);
      const kind = { charge: "charges", statement: "statements", movement: "movements", refund: "refunds" }[value.target as "charge" | "statement" | "movement" | "refund"];
      return kind && value.recordId ? admin("settlement-detail", { ...params, kind, recordId: value.recordId }) : admin("settlements-enterprise", params);
    }
    case "multimodal.reconciliation.propose": {
      const value = ReconciliationInput.parse(input); return admin("settlement-detail", { enterpriseId: value.enterpriseId, kind: "reconciliations", recordId: saved(result) });
    }
    case "multimodal.invoice.check": {
      const value = InvoiceCheckInput.parse(input), params = { enterpriseId: value.enterpriseId };
      if (principal.audience === "client" && value.customerId) return client(value.target === "customer_book" ? "finance-invoice" : "finance-invoice-request", { ...params, customerId: value.customerId, id: value.recordId });
      return value.target === "book" || value.target === "request" ? admin("invoice-detail", { ...params, kind: value.target === "book" ? "books" : "requests", recordId: value.recordId }) : admin("invoices-enterprise", params);
    }
    case "multimodal.invoice.request.draft.save": {
      const value = InvoiceDraftInput.parse(input), recordId = saved(result);
      return value.kind === "customer" ? client("finance-invoice-draft-submit", { enterpriseId: value.enterpriseId, customerId: value.customerId, id: recordId })
        : admin("invoice-detail", { enterpriseId: value.enterpriseId, kind: "requests", recordId });
    }
    case "multimodal.invoice.request.submit": {
      const value = InvoiceSubmitInput.parse(input);
      return value.customerId ? client("finance-invoice-request", { enterpriseId: value.enterpriseId, customerId: value.customerId, id: value.requestId })
        : admin("invoice-detail", { enterpriseId: value.enterpriseId, kind: "requests", recordId: value.requestId });
    }
    case "multimodal.refund.request.draft.save": {
      const value = RefundDraftInput.parse(input);
      return value.kind === "customer" ? client("finance-refund-applications", { enterpriseId: value.enterpriseId, customerId: value.customerId, refundId: saved(result) })
        : admin("settlement-detail", { enterpriseId: value.enterpriseId, kind: "refunds", recordId: saved(result) });
    }
    case "multimodal.refund.request.submit": {
      const value = RefundSubmitInput.parse(input);
      return value.customerId ? client("finance-refund-applications", { enterpriseId: value.enterpriseId, customerId: value.customerId, refundId: value.refundId })
        : admin("settlement-refund-applications", { enterpriseId: value.enterpriseId });
    }
    case "multimodal.enterprise.onboarding.check": return admin("detail", { enterpriseId: OnboardingCheckInput.parse(input).enterpriseId });
    case "multimodal.supervision.analyze": return admin("reporting-workspace", { enterpriseId: SupervisionInput.parse(input).enterpriseId });
    case "multimodal.supervision.request.submit": {
      const { enterpriseId, reference } = SupervisionRequestInput.parse(input);
      if (reference.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "原监管依据与责任企业不一致");
      return admin("reporting-supervision-source", { enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version });
    }
    case "multimodal.supervision.review.submit": { const value = SupervisionReviewInput.parse(input); return admin("reporting-supervision-submission", { enterpriseId: value.enterpriseId, mode: "review", recordId: value.caseId }); }
    case "multimodal.operations.analyze": {
      const value = OperationsAnalyzeInput.parse(input); return admin("reporting-operations", { ...(value.kind === "statistics" ? { mode: "statistics", metric: value.metric } : { dataset: value.dataset }),
        ...(value.enterpriseId ? { enterpriseId: value.enterpriseId } : {}) });
    }
    case "multimodal.operations.case.draft.save": { const value = OperationsCaseDraftInput.parse(input); return admin("reporting-operations-case", { enterpriseId: value.responsibleEnterpriseId, recordId: saved(result) }); }
    case "multimodal.operations.case.submit": { const value = OperationsCaseSubmitInput.parse(input); return admin("reporting-operations-case", { enterpriseId: value.enterpriseId, recordId: value.draftId }); }
    case "multimodal.content.draft.save": {
      const value = ContentDraftInput.parse(input);
      return value.category === "support_reply" ? admin("support-detail", { recordId: value.source.id }) : admin("portal-detail", { kind: "content", id: saved(result) });
    }
    case "multimodal.notification.draft.save": NotificationDraftInput.parse(input); return admin("notification-detail", { recordId: saved(result) });
    case "multimodal.notification.send": return admin("notification-detail", { recordId: NotificationSendInput.parse(input).draftId });
  }
}
export function financeManualEntry(code: FinanceToolCode, principal: CorePrincipal, input: unknown, result: unknown): FinanceManualEntry {
  const entry = location(code, principal, input, result);
  if (!entry || entry.audience !== principal.audience) throw new MultimodalError("denied", "人工入口与原受众不一致");
  return entry;
}

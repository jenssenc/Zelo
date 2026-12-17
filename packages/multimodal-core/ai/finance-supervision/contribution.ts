/** 闭合业务工具贡献；MM21负责正式发布、原任务计量和外发投影。此处不注册Runner或执行金融动作。 */
import { FINANCE_SUPERVISION_TOOLS, type FinanceToolCode } from "./contracts";
import type { FinanceSupervisionIntegration } from "./ports";
import { FinanceSupervisionTools } from "./service";

export function createFinanceSupervisionContribution(integration: FinanceSupervisionIntegration) {
  const service = new FinanceSupervisionTools(integration);
  const calls = {
    "multimodal.finance.explain": service.financeExplain.bind(service),
    "multimodal.reconciliation.propose": service.reconciliationPropose.bind(service),
    "multimodal.invoice.check": service.invoiceCheck.bind(service),
    "multimodal.invoice.request.draft.save": service.saveInvoiceDraft.bind(service),
    "multimodal.refund.request.draft.save": service.saveRefundDraft.bind(service),
    "multimodal.enterprise.onboarding.check": service.onboardingCheck.bind(service),
    "multimodal.supervision.analyze": service.supervisionAnalyze.bind(service),
    "multimodal.content.draft.save": service.saveContentDraft.bind(service),
    "multimodal.notification.draft.save": service.saveNotificationDraft.bind(service),
    "multimodal.operations.analyze": service.operationsAnalyze.bind(service),
    "multimodal.operations.case.draft.save": service.saveOperationsCaseDraft.bind(service)
  } satisfies Record<Exclude<FinanceToolCode, "multimodal.notification.send" | "multimodal.invoice.request.submit" | "multimodal.refund.request.submit" | "multimodal.supervision.request.submit" | "multimodal.supervision.review.submit" | "multimodal.operations.case.submit">, (input: unknown) => Promise<unknown>>;
  return {
    /** 返回合同不代表已发布；每项调用仍由原withCall核当前场景、工具版本、资源及业务权限。 */
    tools: FINANCE_SUPERVISION_TOOLS.filter(tool => tool.risk !== "R2").map(tool => ({
      ...tool, limits: integration.limits, invoke: calls[tool.code]
    })),
    confirmation: { definition: FINANCE_SUPERVISION_TOOLS.find(tool => tool.code === "multimodal.notification.send")!,
      executor: service.notificationExecutor() },
    confirmations: [
      { definition: FINANCE_SUPERVISION_TOOLS.find(tool => tool.code === "multimodal.notification.send")!, executor: service.notificationExecutor() },
      { definition: FINANCE_SUPERVISION_TOOLS.find(tool => tool.code === "multimodal.invoice.request.submit")!, executor: service.invoiceSubmissionExecutor() },
      { definition: FINANCE_SUPERVISION_TOOLS.find(tool => tool.code === "multimodal.refund.request.submit")!, executor: service.refundSubmissionExecutor() },
      { definition: FINANCE_SUPERVISION_TOOLS.find(tool => tool.code === "multimodal.supervision.request.submit")!, executor: service.supervisionSubmissionExecutor() },
      { definition: FINANCE_SUPERVISION_TOOLS.find(tool => tool.code === "multimodal.supervision.review.submit")!, executor: service.supervisionSubmissionExecutor() },
      { definition: FINANCE_SUPERVISION_TOOLS.find(tool => tool.code === "multimodal.operations.case.submit")!, executor: service.operationsCaseSubmissionExecutor() }
    ],
    catalogue: () => service.catalogue()
  };
}

/** 复用MM23原工具和T37/T38不可变材料；只做client消费者，不登记工具或提供R3执行器。 */
import type { AiProposalActionDraft } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { createFinanceSupervisionContribution } from "../finance-supervision/contribution";
import type { FinanceSupervisionIntegration } from "../finance-supervision/ports";
import { OriginalInvoiceSubmission } from "../finance-supervision/invoice-submission";
import { OriginalRefundSubmission } from "../finance-supervision/refund-submission";
import { CustomerBusinessObservation } from "./contracts";
import { customerCard, customerReviewFields } from "./business";
import { customerDenied } from "./authority";
import type { CustomerActionReviewSource, CustomerBusinessServices, CustomerOriginalSnapshots } from "./ports";

const clientTools = ["multimodal.finance.explain", "multimodal.invoice.check", "multimodal.invoice.request.draft.save", "multimodal.refund.request.draft.save"] as const;
export function createCustomerFinanceToolConsumer(integration: FinanceSupervisionIntegration) {
  const original = createFinanceSupervisionContribution({ ...integration, authority: { withCall(request, work) {
    if (!clientTools.some(code => code === request.tool)) return customerDenied();
    return integration.authority.withCall(request, async call => {
      if (call.principal.audience !== "client" || call.context.audience !== "client" || call.context.actor.kind !== "user"
        || call.context.actor.userId !== call.principal.subjectId || call.context.scope.kind !== "tenant" || call.context.scope.tenantId !== call.principal.tenantId) return customerDenied();
      return work(call);
    });
  } } });
  return Object.freeze({
    // 这里只交已有原调用函数给MM21；不绕开withCall/计量，也不复制发布条目。
    invoke(code: typeof clientTools[number], value: unknown) {
      if (!clientTools.includes(code)) return customerDenied();
      const tool = original.tools.find(item => item.code === code);
      if (!tool) return customerDenied();
      return tool.invoke(value);
    }
  });
}
function originalAction(action: AiProposalActionDraft<string, string>, material: unknown, target: { type: string; id: string; revision: number }) {
  if (action.input.contentHash !== requestFingerprint(material) || requestFingerprint(action.input) !== requestFingerprint(action.preview)
    || action.target.resourceType !== target.type || action.target.resourceId !== target.id || action.target.version !== String(target.revision)) return customerDenied();
}
function sameMaterial(expected: unknown, current: unknown) {
  if (requestFingerprint(expected) !== requestFingerprint(current)) throw new MultimodalError("revision_conflict", "原申请草稿或费用依据已变化，请重新准备确认卡");
}
export function createCustomerFinanceReviews(snapshots: CustomerOriginalSnapshots, services: Pick<CustomerBusinessServices, "invoiceSubmissions" | "refunds">): readonly CustomerActionReviewSource[] {
  const invoiceOriginal = async (...[context, principal, taskId, action]: Parameters<CustomerActionReviewSource["review"]>) => {
    const original = OriginalInvoiceSubmission.parse(await snapshots.read(context, taskId, action.input)), command = original.command;
    if (principal.audience !== "client" || !command.customerId || original.preview.counterpartyId !== command.customerId || action.toolCode !== "multimodal.invoice.request.submit" || action.toolVersion !== "1") return customerDenied();
    originalAction(action, original, { type: "multimodal-invoice-request", id: command.requestId, revision: command.expectedRevision });
    return original;
  };
  const refundOriginal = async (...[context, principal, taskId, action]: Parameters<CustomerActionReviewSource["review"]>) => {
    const original = OriginalRefundSubmission.parse(await snapshots.read(context, taskId, action.input)), command = original.command;
    if (principal.audience !== "client" || !command.customerId || original.preview.application.customerId !== command.customerId || action.toolCode !== "multimodal.refund.request.submit" || action.toolVersion !== "1") return customerDenied();
    originalAction(action, original, { type: "multimodal-refund-draft", id: command.refundId, revision: command.expectedRevision });
    return original;
  };
  return [{ kind: "invoice_submit", toolCode: "multimodal.invoice.request.submit", toolVersion: "1",
    async review(context, principal, taskId, action) {
      const original = await invoiceOriginal(context, principal, taskId, action), { command, preview } = original, { draftHash: _hash, ...selection } = command;
      const current = await services.invoiceSubmissions.prepare(principal, selection);
      sameMaterial({ command, preview }, current);
      return { operationId: command.operationId, card: customerCard({ source: { kind: "invoice_request", enterpriseId: command.enterpriseId, customerId: command.customerId!, id: command.requestId },
        title: "确认提交原开票申请", state: preview.state, revision: preview.revision, fields: customerReviewFields({ header: preview.header, lines: preview.lines, amounts: preview.amounts, evidence: command.evidence }),
        destination: { routeId: "finance-invoice-request", params: { enterpriseId: command.enterpriseId, customerId: command.customerId!, id: command.requestId } },
        meaning: "批准后由原Runner提交企业审核；申请不是税务发票，也不执行资金。" }, original) };
    },
    async observe(context, principal, taskId, action) {
      const original = await invoiceOriginal(context, principal, taskId, action), result = await services.invoiceSubmissions.observe(principal, original.command);
      return CustomerBusinessObservation.parse({ operationId: original.command.operationId, status: result.status === "recorded" ? "recorded" : "unknown",
        receiptReference: result.status === "recorded" ? result.receipt.receiptReference : null, state: result.status === "recorded" ? result.receipt.state : null,
        meaning: result.status === "recorded" ? "原申请已提交企业审核；尚未开票。" : "尚未观察到原申请提交结果，只核对原操作。", financialExecution: false });
    }
  }, { kind: "refund_submit", toolCode: "multimodal.refund.request.submit", toolVersion: "1",
    async review(context, principal, taskId, action) {
      const original = await refundOriginal(context, principal, taskId, action), { command, preview } = original, { draftHash: _hash, ...selection } = command;
      sameMaterial(preview, await services.refunds.prepare(principal, selection));
      return { operationId: command.operationId, card: customerCard({ source: { kind: "refund_draft", enterpriseId: command.enterpriseId, customerId: command.customerId!, id: command.refundId },
        title: "确认提交原退款申请", state: "draft", revision: command.expectedRevision,
        fields: customerReviewFields({ requestedAmount: preview.application.requestedAmount, reason: preview.application.reason, movementId: preview.application.movementId,
          movementState: preview.movementState, evidence: command.evidence, sourceUpdatedAt: preview.sourceUpdatedAt }),
        destination: { routeId: "finance-refund-applications", params: { enterpriseId: command.enterpriseId, customerId: command.customerId!, refundId: command.refundId } },
        meaning: preview.application.meaning }, original) };
    },
    async observe(context, principal, taskId, action) {
      const original = await refundOriginal(context, principal, taskId, action), result = await services.refunds.observe(principal, original.command);
      return CustomerBusinessObservation.parse({ operationId: original.command.operationId, status: result.status === "recorded" ? "recorded" : "unknown",
        receiptReference: result.status === "recorded" ? result.receipt.receiptReference : null, state: result.status === "recorded" ? result.receipt.application.state : null,
        meaning: result.status === "recorded" ? "原退款申请已提交企业审核；尚未执行退款。" : "尚未观察到原申请提交结果，只核对原操作。", financialExecution: false });
    }
  }];
}

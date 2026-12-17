/** 财务助手只解释原金额或保存未审核草稿；通知执行仅接受MM20原C05/计量Runner参加者，不提供资金或税票执行器。 */
import type { z } from "zod";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { MultimodalError } from "../../src/contracts";
import { ContentDraftInput, FinanceDraftReference, FinanceNotificationDraft, FinanceExplainInput, FINANCE_SUPERVISION_TOOLS, InvoiceCheckInput, InvoiceDraftInput, NotificationDraftInput,
  OnboardingCheckInput, OperationsAnalyzeInput, OperationsCaseDraftInput, ReconciliationInput, ReconciliationProposal, RefundDraftInput, SupervisionInput, type FinanceToolCode } from "./contracts";
import type { FinanceSupervisionIntegration, FinanceToolCall } from "./ports";
import { publishingReceiptReference } from "../../src/communications/publishing/service";
import { financeSourcePage, requestLine, requestSummary } from "./projection";
import { financeManualEntry } from "./navigation";
const unavailable = (message: string): never => { throw new MultimodalError("denied", message); };
export class FinanceSupervisionTools {
  constructor(private readonly integration: FinanceSupervisionIntegration) {
    if (!integration.authority || typeof integration.authority.withCall !== "function" || !Number.isSafeInteger(integration.limits.maxSourceRows)
      || integration.limits.maxSourceRows < 1 || integration.limits.maxSourceRows > 50 || !Number.isSafeInteger(integration.limits.timeoutMs) || integration.limits.timeoutMs < 1)
      throw new Error("财务工具缺少原任务权威或已发布限额");
  }
  catalogue() {
    return FINANCE_SUPERVISION_TOOLS.map(({ input: _input, ...tool }) => ({ ...tool, limits: this.integration.limits, publication: "requires_current_owner_publication" as const,
      executor: tool.task === "MM-T30" ? this.integration.notificationExecutor ? "owner_participant" : "dependency_missing"
        : tool.task === "MM-T37" ? this.integration.invoiceSubmissionExecutor ? "owner_participant" : "dependency_missing"
          : tool.task === "MM-T38" ? this.integration.refundSubmissionExecutor ? "owner_participant" : "dependency_missing"
            : tool.task === "MM-T39" || tool.task === "MM-T40" ? this.integration.supervisionSubmissionExecutor ? "owner_participant" : "dependency_missing"
              : tool.task === "MM-T43" ? this.integration.operationsCaseSubmissionExecutor ? "owner_participant" : "dependency_missing" : "core_adapter" }));
  }
  private assertContext(call: FinanceToolCall) {
    const context = call.context;
    if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
      || context.audience !== call.principal.audience || context.scope.kind !== "tenant" || context.scope.tenantId !== call.principal.tenantId
      || !["operator", "client"].includes(context.audience) || context.actor.kind !== "user" || context.actor.userId !== call.principal.subjectId)
      return unavailable("原任务与Core当前用户、租户或受众不一致");
    if (context.audience === "operator" && "access" in context && (context.access.locationScope.mode !== "all"
      || context.access.dataScope === "store" || context.access.dataScope === "organization" && !context.access.organizationId))
      return unavailable("原任务的空间、地点或组织限制不能提升为市级多式联运范围");
  }
  private call<Input>(code: FinanceToolCode, schema: z.ZodType<Input, z.ZodTypeDef, unknown>, raw: unknown, work: (input: Input, call: FinanceToolCall) => Promise<unknown>) {
    const input = schema.parse(raw);
    return this.integration.authority.withCall({ tool: code, version: "1", input, limits: this.integration.limits }, async call => {
      call.signal.throwIfAborted(); this.assertContext(call);
      await call.revalidate(); this.assertContext(call); const result = await work(input, call); call.signal.throwIfAborted(); await call.revalidate(); this.assertContext(call);
      if (!result || typeof result !== "object" || Array.isArray(result)) return unavailable("原业务结果格式不一致");
      const released = await call.release({ ...result, manualEntry: financeManualEntry(code, call.principal, input, result) });
      call.signal.throwIfAborted(); await call.revalidate(); this.assertContext(call); return released;
    });
  }
  financeExplain(input: unknown) {
    return this.call("multimodal.finance.explain", FinanceExplainInput, input, async (value, { services, principal }) => {
      const limit = Math.min(value.limit, this.integration.limits.maxSourceRows);
      if (principal.audience === "client") {
        if (value.target !== "customer_business" || !value.customerId || !value.business) unavailable("客户财务解释仅限本人获权业务投影");
        const result = await services.settlements.customer.businessFinance(principal, value.enterpriseId, value.customerId!, value.business);
        const summary = { enterpriseId: value.enterpriseId, business: value.business, chargeCount: result.charges.length, statementCount: result.statements.length,
          movementCount: result.movements.length, refundCount: result.refunds.length,
          meaning: "Core原金额；未清余额不等于资金已经发生" };
        if (value.section === "summary") return summary;
        if (value.section === "charges") return { ...summary, page: financeSourcePage(result.charges, value.offset, limit) };
        if (value.section === "statements") return { ...summary, page: financeSourcePage(result.statements.map(({ lines, ...statement }) => ({ ...statement, lineCount: lines.length })), value.offset, limit) };
        if (value.section === "movements") return { ...summary, page: financeSourcePage(result.movements.map(movement => ({ id: movement.id, revision: movement.revision,
          business: movement.business, amount: movement.amount, state: movement.state, occurredAt: movement.occurredAt, availableAmount: movement.availableAmount,
          refundedAmount: movement.refundedAmount, reservedRefundAmount: movement.reservedRefundAmount, allocationCount: movement.allocations.length,
          sourceUpdatedAt: movement.sourceUpdatedAt, balanceSource: movement.balanceSource, funding: movement.funding,
          refundableUnallocatedAmount: movement.refundableUnallocatedAmount })), value.offset, limit) };
        if (value.section === "refunds") return { ...summary, page: financeSourcePage(result.refunds, value.offset, limit) };
        return unavailable("客户业务解释仅支持本人费用、账单、收款或退款分页");
      }
      if (value.target === "business") {
        if (!value.business) return unavailable("请定位原运输订单或独立服务委托");
        const result = await services.settlements.closeout.get(principal, value.enterpriseId, value.business), current = result.current;
        const summary = { business: current.business, financialState: current.financialState, fulfillmentComplete: current.fulfillmentComplete,
          documentsComplete: current.documentsComplete, invoicesComplete: current.invoicesComplete, originalReportChanged: result.originalReportChanged,
          sourceFingerprint: current.sourceFingerprint, sourceVersion: current.details?.sourceVersion ?? null, observedAt: current.updatedAt,
          issueCount: current.reasons.length, chargeCount: current.balances.length, movementCount: current.movements.length,
          quantityCount: current.details?.quantities.length ?? null, detailsAvailable: current.details !== null, savedReportCount: result.history.length,
          meaning: "当前Core结单检查；未保存，不代表财务结清或新增结单版本" };
        if (value.section === "summary") return summary;
        if (value.section === "issues") return { ...summary, page: financeSourcePage(current.reasons, value.offset, limit) };
        if (value.section === "charges") return { ...summary, page: financeSourcePage(current.balances, value.offset, limit) };
        if (value.section === "movements") return { ...summary, page: financeSourcePage(current.movements.map(movement => ({ movementId: movement.movementId,
          meaning: "结单引用；请按原款项读取当前核实状态与金额" })), value.offset, limit) };
        if (!current.details) return unavailable("原业务明细未齐，不能以空集合代替");
        const rows = value.section === "quantities" ? current.details.quantities : value.section === "documents" ? current.details.documents
          : value.section === "exceptions" ? current.details.exceptions : value.section === "invoice_obligations" ? current.details.invoiceObligations : null;
        if (!rows) return unavailable("请选择原结单检查的数量、单证、异常或票据义务分页");
        return { ...summary, page: financeSourcePage<unknown>(rows, value.offset, limit) };
      }
      if (!value.recordId) unavailable("请定位原费用、账单或已保存报告");
      if (value.target === "charge") {
        const detail = await services.settlements.charges.get(principal, value.enterpriseId, value.recordId!), charge = detail.charge;
        const summary = { id: charge.id, revision: charge.revision, business: charge.business, source: charge.source, state: charge.state, direction: charge.direction,
          chargeName: charge.chargeName, currency: charge.currency, amounts: charge.amounts, balance: detail.balance, deductibleTax: charge.deductibleTax,
          amountAuthority: charge.amountAuthority, sourceFingerprint: charge.sourceFingerprint, sourceUpdatedAt: charge.updatedAt,
          adjustmentCount: detail.adjustments.length, revenueCount: detail.revenues.length, allocationCount: detail.allocations.length };
        if (value.section === "summary") return summary;
        if (value.section === "adjustments") return { ...summary, page: financeSourcePage(detail.adjustments, value.offset, limit) };
        if (value.section === "revenues") return { ...summary, page: financeSourcePage(detail.revenues, value.offset, limit) };
        if (value.section === "allocations") return { ...summary, page: financeSourcePage(detail.allocations, value.offset, limit) };
        return unavailable("费用解释仅支持调整、收入确认或分配流水分页");
      }
      if (value.target === "statement") {
        const { lines, chargeSnapshots, ...summary } = await services.settlements.statements.get(principal, value.enterpriseId, value.recordId!);
        const counts = { lineCount: lines.length, chargeSnapshotCount: chargeSnapshots.length };
        if (value.section === "summary") return { ...summary, ...counts };
        if (value.section === "lines") return { ...summary, ...counts, page: financeSourcePage(lines.map(line => ({ ...line,
          snapshot: chargeSnapshots.find(snapshot => snapshot.chargeId === line.chargeId) ?? null })), value.offset, limit) };
        return unavailable("账单解释仅支持原费用行分页");
      }
      if (value.target === "movement") {
        const result = await services.settlements.money.get(principal, value.enterpriseId, value.recordId!), movement = result.movement;
        const summary = { id: movement.id, revision: movement.revision, business: movement.business, kind: movement.kind, currency: movement.currency,
          amount: movement.amount, state: movement.state, occurredAt: movement.occurredAt, sourceUpdatedAt: movement.updatedAt,
          balance: movement.state === "confirmed" ? result.balance : null, allocationCount: result.allocations.length, refundCount: result.refunds.length,
          meaning: movement.state === "confirmed" ? "原Core已核实资金及分配余额" : "原资金尚未核实，不能把待核金额当作零到账" };
        if (value.section === "summary") return summary;
        if (value.section === "allocations") return { ...summary, page: financeSourcePage(result.allocations, value.offset, limit) };
        if (value.section === "refunds") return { ...summary, page: financeSourcePage(result.refunds.map(({ allocations, ...refund }) => ({ ...refund, allocationCount: allocations.length })), value.offset, limit) };
        return unavailable("收付款解释仅支持原核销或退款分页");
      }
      if (value.target === "refund") {
        const { allocations, ...summary } = await services.settlements.money.getRefund(principal, value.enterpriseId, value.recordId!);
        if (value.section === "summary") return { ...summary, allocationCount: allocations.length };
        if (value.section === "allocations") return { ...summary, page: financeSourcePage(allocations, value.offset, limit) };
        return unavailable("退款解释仅支持原分配依据分页");
      }
      if (value.target !== "report") unavailable("当前企业解释目标无效");
      const report = await services.reporting.report(principal, value.enterpriseId, value.recordId!);
      const summary = { id: report.id, revision: report.revision, sourceUpdatedAt: report.updatedAt, query: report.query, financial: report.output.financial,
        missing: report.output.missing, metricCount: report.output.metrics.length };
      if (value.section === "summary") return summary;
      if (value.section === "metrics") return { ...summary, page: financeSourcePage(report.output.metrics.map(({ rows, ...metric }) => ({ ...metric, totalRows: rows.length })), value.offset, limit) };
      const metric = report.output.metrics.find(item => item.id === value.metric);
      if (value.section !== "metric_rows" || !metric) return unavailable("请指定原报告指标及明细分页");
      return { ...summary, metric: metric.id, page: financeSourcePage(metric.rows, value.offset, limit) };
    });
  }
  reconciliationPropose(input: unknown) {
    return this.call("multimodal.reconciliation.propose", ReconciliationInput, input, async (value, { services, principal }) => {
      if (principal.audience !== "operator") unavailable("对账匹配建议须由企业财务读取");
      if (value.chargeIds.length > this.integration.limits.maxSourceRows || new Set(value.chargeIds).size !== value.chargeIds.length) unavailable("候选费用超过原发布限额或重复");
      const { enterpriseId, ...command } = value, receipt = await services.settlements.reconciliation.save(principal, enterpriseId, command);
      if (receipt.operationId !== value.operationId || receipt.enterprise.id !== enterpriseId || receipt.settlement.kind !== "reconciliation") return unavailable("原准备稿收据范围或类型不一致");
      const draft = receipt.settlement.value;
      return ReconciliationProposal.parse({ operationId: receipt.operationId, recordId: draft.id, revision: draft.revision, state: draft.state,
        movementId: draft.movementId, movementRevision: draft.movementRevision, movementState: draft.movementState, currency: draft.currency,
        availableAmount: draft.movementState === "confirmed" ? draft.availableAmount : null, candidates: draft.candidates,
        unmatchedAmount: draft.movementState === "confirmed" ? draft.unmatchedAmount : null, sourceFingerprint: draft.sourceFingerprint, persisted: true,
        sourceUpdatedAt: draft.updatedAt, receiptReference: publishingReceiptReference(receipt.operationId),
        humanAction: "核对到账及费用依据后到原财务页面办理" });
    });
  }
  invoiceCheck(input: unknown) {
    return this.call("multimodal.invoice.check", InvoiceCheckInput, input, async (value, { services, principal }) => {
      const invoices = services.invoices, limit = Math.min(value.limit, this.integration.limits.maxSourceRows);
      if (principal.audience === "client") {
        if (!value.customerId) unavailable("缺少原客户关系定位");
        if (value.target === "customer_book" || value.target === "customer_request") {
          const result = value.target === "customer_book" ? await invoices.customer.getBook(principal, value.enterpriseId, value.customerId!, value.recordId)
            : await invoices.customer.getRequest(principal, value.enterpriseId, value.customerId!, value.recordId);
          const summary = { id: result.id, revision: result.revision, colour: result.colour, state: result.state, amounts: result.amounts,
            sellerName: result.header.seller.legalName, buyerName: result.header.buyer.legalName, documentId: result.documentId, lineCount: result.lines.length,
            sourceTime: "issuedAt" in result ? result.issuedAt : result.createdAt, sourceUpdatedAt: result.sourceUpdatedAt,
            documentSource: "documentSource" in result ? result.documentSource : null };
          if (value.section === "summary") return summary;
          if (value.section === "lines") return { ...summary, page: financeSourcePage<unknown>(result.lines, value.offset, limit) };
          return unavailable("客户票据解释仅支持原票行分页");
        }
        return unavailable("客户仅能读取本人获权原票据投影");
      }
      if (value.target === "quota" || value.target === "red_quota") {
        if (value.section !== "summary") return unavailable("额度只返回原Core汇总");
        return value.target === "quota" ? invoices.requests.quota(principal, value.enterpriseId, value.recordId) : invoices.requests.redQuota(principal, value.enterpriseId, value.recordId);
      }
      if (value.target === "request") {
        const result = await invoices.requests.get(principal, value.enterpriseId, value.recordId), summary = requestSummary(result);
        if (value.section === "summary") return summary;
        if (value.section === "lines") return { ...summary, page: financeSourcePage(result.lines.map(requestLine), value.offset, limit) };
        return unavailable("申请检查仅支持原申请费用行分页");
      }
      if (value.target === "book") {
        const result = await invoices.registry.get(principal, value.enterpriseId, value.recordId), document = result.document;
        const summary = { id: result.book.id, revision: result.book.revision, state: result.book.state, documentId: document.id, identityNumber: document.identityNumber,
          colour: document.colour, amounts: document.amounts, issuedAt: document.issuedAt, sellerName: document.header.seller.legalName, buyerName: document.header.buyer.legalName,
          sourceUpdatedAt: result.book.updatedAt, documentRegisteredAt: document.registeredAt, differenceCount: result.book.differences.length,
          legallyVoided: result.legallyVoided, automaticVerification: result.automaticVerification, lineCount: document.lines.length, matchCount: result.matches.length,
          eventCount: result.events.length, correctionCount: result.corrections.length, observationCount: result.observations.length,
          transcriptionCount: result.transcriptions.length, activeTranscriptionId: result.book.activeTranscriptionId };
        if (value.section === "summary") return summary;
        if (value.section === "differences") return { ...summary, page: financeSourcePage(result.book.differences, value.offset, limit) };
        if (value.section === "lines") return { ...summary, page: financeSourcePage(document.lines, value.offset, limit) };
        if (value.section === "matches") return { ...summary, page: financeSourcePage(result.matches.map(({ allocations, ...match }) => ({ ...match, allocationCount: allocations.length })), value.offset, limit) };
        if (value.section === "allocations") {
          const match = result.matches.find(item => item.id === value.matchId); if (!match) return unavailable("请指定该原票匹配版本");
          return { ...summary, matchId: match.id, page: financeSourcePage(match.allocations.map(({ basis, ...allocation }) => ({ ...allocation, basisVersion: basis.sourceVersion, tax: basis.tax })), value.offset, limit) };
        }
        if (value.section === "events") return { ...summary, page: financeSourcePage(result.events, value.offset, limit) };
        if (value.section === "corrections") return { ...summary, page: financeSourcePage(result.corrections.map(({ lines, ...correction }) => ({ ...correction, lineCount: lines.length })), value.offset, limit) };
        if (value.section === "observations") return { ...summary, page: financeSourcePage(result.observations.map(item => ({ id: item.id, revision: item.revision,
          state: item.state, fingerprint: item.fingerprint, originalFingerprint: item.originalFingerprint, resolution: item.resolution, sourceUpdatedAt: item.updatedAt })), value.offset, limit) };
        if (value.section === "transcriptions") return { ...summary, page: financeSourcePage(result.transcriptions.map(item => ({ id: item.id, revision: item.revision,
          previousId: item.previousId, documentId: item.documentId, amounts: item.document.amounts, evidence: item.evidence, sourceUpdatedAt: item.updatedAt })), value.offset, limit) };
      }
      return unavailable("当前票据检查目标无效");
    });
  }
  saveInvoiceDraft(input: unknown) {
    return this.call("multimodal.invoice.request.draft.save", InvoiceDraftInput, input, async (value, { services, principal }) => {
      if (value.command.lines.length > this.integration.limits.maxSourceRows) unavailable("草稿来源行超过已发布限额");
      if (value.kind === "customer") {
        if (principal.audience !== "client") unavailable("货主草稿须经原client身份");
        const result = await services.invoices.customer.saveDraft(principal, value.enterpriseId, value.customerId, value.command);
        if (result.operationId !== value.command.operationId || result.enterpriseId !== value.enterpriseId || result.customerId !== value.customerId
          || result.kind !== "request" || result.state !== "draft") return unavailable("原客户开票草稿收据范围或状态不一致");
        return { ...result, receiptReference: publishingReceiptReference(result.operationId), humanAction: "原申请尚未审核，不占正式开票额度" };
      }
      if (principal.audience !== "operator") unavailable("企业草稿须经当前财务身份");
      const receipt = value.kind === "business" ? await services.invoices.requests.save(principal, value.enterpriseId, value.command)
        : await services.invoices.corrections.save(principal, value.enterpriseId, value.command);
      if (receipt.operationId !== value.command.operationId || receipt.enterprise.id !== value.enterpriseId
        || receipt.invoice.kind !== "request" || receipt.invoice.value.state !== "draft") return unavailable("原申请草稿收据范围、类型或状态不一致");
      return { operationId: receipt.operationId, enterpriseId: value.enterpriseId, kind: receipt.invoice.kind, recordId: receipt.invoice.value.id,
        revision: receipt.invoice.value.revision, state: "draft", amounts: receipt.invoice.value.amounts, sourceUpdatedAt: receipt.invoice.value.updatedAt,
        receiptReference: publishingReceiptReference(receipt.operationId), humanAction: "原申请尚未审核，不占正式开票额度" };
    });
  }
  saveRefundDraft(input: unknown) {
    return this.call("multimodal.refund.request.draft.save", RefundDraftInput, input, async (value, { services, principal }) => {
      if (value.command.allocations.length > this.integration.limits.maxSourceRows) unavailable("退款草稿来源行超过已发布限额");
      if (value.kind === "customer") {
        if (principal.audience !== "client") unavailable("货主退款草稿须经原client身份");
        const result = await services.settlements.customer.createRefundDraft(principal, value.enterpriseId, value.customerId, value.command);
        if (result.operationId !== value.command.operationId || result.enterpriseId !== value.enterpriseId || result.customerId !== value.customerId
          || result.kind !== "refund" || result.state !== "draft" || result.movementId !== value.command.movementId) return unavailable("原客户退款草稿收据范围或状态不一致");
        return { ...result, receiptReference: publishingReceiptReference(result.operationId), humanAction: "原退款草稿未占可退额度，未执行资金动作" };
      }
      if (principal.audience !== "operator") unavailable("企业退款草稿须经当前财务身份");
      const receipt = await services.settlements.money.saveRefund(principal, value.enterpriseId, value.command);
      if (receipt.operationId !== value.command.operationId || receipt.enterprise.id !== value.enterpriseId
        || receipt.settlement.kind !== "refund" || receipt.settlement.value.state !== "draft") return unavailable("原退款草稿收据范围、类型或状态不一致");
      return { operationId: receipt.operationId, enterpriseId: value.enterpriseId, kind: receipt.settlement.kind, recordId: receipt.settlement.value.id,
        revision: receipt.settlement.value.revision, state: "draft", movementId: receipt.settlement.value.movementId, amount: receipt.settlement.value.amount,
        sourceUpdatedAt: receipt.settlement.value.updatedAt, receiptReference: publishingReceiptReference(receipt.operationId),
        humanAction: "原退款草稿未占可退额度，未执行资金动作" };
    });
  }
  onboardingCheck(input: unknown) {
    return this.call("multimodal.enterprise.onboarding.check", OnboardingCheckInput, input, async (value, { services, principal }) => {
      if (principal.audience !== "operator") unavailable("企业开通材料须经原企业或政府岗位范围读取");
      const enterprise = await services.enterprise.get(principal, value.enterpriseId), qualifications = await services.enterprise.directory.qualifications(principal, value.enterpriseId, null);
      return { enterpriseId: enterprise.id, revision: enterprise.revision, state: enterprise.state, sourceUpdatedAt: enterprise.updatedAt,
        page: financeSourcePage(qualifications.map(item => ({ id: item.id, revision: item.revision, state: item.state, validity: item.validity,
          sourceUpdatedAt: item.updatedAt })), value.offset, Math.min(value.limit, this.integration.limits.maxSourceRows)),
        review: "仅列原材料与有效性；原审核和开通须人工办理" };
    });
  }
  supervisionAnalyze(input: unknown) {
    return this.call("multimodal.supervision.analyze", SupervisionInput, input, async (value, { services, principal }) => {
      if (principal.audience !== "operator") unavailable("监管分析仅限原政府身份");
      const result = await services.reporting.supervision(principal, value.enterpriseId, value.query), metric = result.metrics.find(item => item.id === value.metric);
      if (!metric) unavailable("未登记的监管指标不可读取");
      const { rows, ...summary } = metric!;
      return { query: result.query, scope: { tenantId: result.scope.tenantId, supervision: true, enterpriseCount: result.scope.enterpriseIds.length }, metric: summary,
        page: financeSourcePage(rows, value.offset, Math.min(value.limit, this.integration.limits.maxSourceRows)), missing: result.missing,
        conclusionBoundary: "异常是待核业务事实，不能据此推断违法责任" };
    });
  }
  saveContentDraft(input: unknown) {
    return this.call("multimodal.content.draft.save", ContentDraftInput, input, async (value, { services, principal }) => {
      if (principal.audience !== "operator") unavailable("内容及客服答复草稿须经原运营或企业客服权限");
      if (!services.content) unavailable("MM04/MM20原内容草稿入口尚未接入");
      const result = FinanceDraftReference.parse(await services.content!.saveDraft(principal, value));
      if (result.operationId !== value.operationId) unavailable("原内容草稿收据与本次操作号不一致"); return result;
    });
  }
  operationsAnalyze(input: unknown) {
    return this.call("multimodal.operations.analyze", OperationsAnalyzeInput, input, async (value, { services, principal }) => {
      if (principal.audience !== "operator" || !services.operations) return unavailable("当前独立运营数据投影尚未接入");
      if (value.kind === "statistics") return services.operations.statistics(principal, { ...value, limit: Math.min(value.limit, this.integration.limits.maxSourceRows) });
      const { kind: _kind, ...query } = value;
      return services.operations.analyze(principal, { ...query, limit: Math.min(value.limit, this.integration.limits.maxSourceRows) });
    });
  }
  saveOperationsCaseDraft(input: unknown) {
    return this.call("multimodal.operations.case.draft.save", OperationsCaseDraftInput, input, async (value, { services, principal }) => {
      if (principal.audience !== "operator" || !services.operationsCases) return unavailable("当前运营治理原草稿入口尚未接入");
      if (value.sources.length > this.integration.limits.maxSourceRows) unavailable("治理来源超过当前工具限额");
      const receipt = await services.operationsCases.save(principal, value), draft = receipt.reporting.value;
      if (receipt.operationId !== value.operationId || draft.state !== "draft" || draft.enterpriseId !== value.responsibleEnterpriseId) return unavailable("原运营草稿收据不一致");
      return { operationId: receipt.operationId, recordId: draft.id, enterpriseId: draft.enterpriseId, revision: draft.revision, state: draft.state,
        sourceVersion: draft.contentHash, sourceUpdatedAt: draft.updatedAt, sourceReferences: draft.sources, receiptReference: `multimodal:operation:${receipt.operationId}`,
        humanAction: "材料尚未分派；确认责任范围与期限后沿原事项提交" };
    });
  }
  saveNotificationDraft(input: unknown) {
    return this.call("multimodal.notification.draft.save", NotificationDraftInput, input, async (value, { services, principal }) => {
      if (principal.audience !== "operator") unavailable("通知草稿须经原企业服务或公共运营权限");
      if (!services.notifications) unavailable("MM20原通知预览草稿入口尚未接入");
      if (value.recipientIds.length > this.integration.limits.maxSourceRows || new Set(value.recipientIds).size !== value.recipientIds.length) unavailable("接收对象重复或超过已发布限额");
      const result = FinanceNotificationDraft.parse(await services.notifications!.saveDraft(principal, value));
      if (result.operationId !== value.operationId) unavailable("原通知草稿收据与本次操作号不一致"); return result;
    });
  }
  notificationExecutor() {
    const owner = this.integration.notificationExecutor;
    if (!owner) return;
    return { async resolve(code: string, version: string) {
      if (code !== "multimodal.notification.send" || version !== "1") return null;
      const executor = await owner.resolve(code, version);
      if (executor && executor.phase !== "confirmation") unavailable("T30须由原逐项确认参加者投递");
      return executor;
    } };
  }
  invoiceSubmissionExecutor() {
    const owner = this.integration.invoiceSubmissionExecutor; if (!owner) return;
    return { async resolve(code: string, version: string) {
      if (code !== "multimodal.invoice.request.submit" || version !== "1") return null;
      const executor = await owner.resolve(code, version);
      if (executor && executor.phase !== "confirmation") unavailable("T37须由原逐项批准参加者提交申请");
      return executor;
    } };
  }
  refundSubmissionExecutor() {
    const owner = this.integration.refundSubmissionExecutor; if (!owner) return;
    return { async resolve(code: string, version: string) {
      if (code !== "multimodal.refund.request.submit" || version !== "1") return null;
      const executor = await owner.resolve(code, version);
      if (executor && executor.phase !== "confirmation") unavailable("T38须由原逐项批准参加者提交申请");
      return executor;
    } };
  }
  supervisionSubmissionExecutor() {
    const owner = this.integration.supervisionSubmissionExecutor; if (!owner) return;
    return { async resolve(code: string, version: string) {
      if (!["multimodal.supervision.request.submit", "multimodal.supervision.review.submit"].includes(code) || version !== "1") return null;
      const executor = await owner.resolve(code, version);
      if (executor && executor.phase !== "confirmation") unavailable("T39/40须经原逐项确认参加者"); return executor;
    } };
  }
  operationsCaseSubmissionExecutor() {
    const owner = this.integration.operationsCaseSubmissionExecutor; if (!owner) return;
    return { async resolve(code: string, version: string) {
      if (code !== "multimodal.operations.case.submit" || version !== "1") return null;
      const executor = await owner.resolve(code, version);
      if (executor && executor.phase !== "confirmation") unavailable("T43须经原逐项批准参加者分派事项"); return executor;
    } };
  }
}

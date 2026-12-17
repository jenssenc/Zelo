/** 本方客户逐行反馈与原收据消费者；捕获所见版本，失应答只查原号，不把页面序号当作业务授权。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientOperationReference, type ClientOperationResult, type ClientRoute, type ClientScope, type ClientLifetime } from "@rental-os/platform-client-contracts";
import { ClientRecordId, customerPath, financeScope, financeTarget, observedFinance, prepareFinance, readFinance, type FinanceClientRequest } from "../client-shared";
import { DecideStatementLines, StatementDisputePublicReceipt, StatementDisputeReceiptLookup, StatementDisputeView, type StatementDisputeProjection,
  type StatementPaymentBalance } from "./contracts";
import { parseStatementLineDecisions } from "./line-decisions";

export const STATEMENT_DISPUTE_CLIENT_ROUTE = "finance-statement-line-review";
export const STATEMENT_DISPUTE_DECISION_ROUTE = "finance-statement-line-decision";
const actionId = "decide-statement-lines", states = { disputed: "有逐行异议", answered: "财务已答复，待本方核对", agreed: "本方已认可，待关联原账结果", applied: "已关联原账处理结果" };
const path = (target: { enterpriseId: string; customerId: string }) => `${customerPath(target)}/finance/statements`;
function assertView(value: StatementDisputeView, target: { enterpriseId: string; customerId: string }, id: string, scope: ClientScope) {
  if (value.statement.id !== id || value.statement.enterpriseId !== target.enterpriseId || value.statement.tenantId !== scope.principal.tenantId
    || value.statement.counterpartyId !== target.customerId || value.statement.direction !== "receivable"
    || value.record && (value.record.id !== id || value.record.enterpriseId !== target.enterpriseId || value.record.tenantId !== value.statement.tenantId
      || value.record.counterpartyId !== target.customerId || value.record.direction !== "receivable")) throw new ClientError("unavailable");
  return value;
}
export async function readCustomerStatementDisputeView(http: FinanceClientRequest, target: { enterpriseId: string; customerId: string }, id: string,
  scope: ClientScope, lifetime: ClientLifetime, offset = 0, limit = 20) {
  const value = StatementDisputeView.parse(await readFinance(http, `${path(target)}/${id}/line-review`, scope, lifetime, { offset, limit, payment: "current" }));
  return assertView(value, target, id, scope);
}
export const statementPaymentStates: Record<StatementPaymentBalance["status"], string> = {
  unpaid: "尚未核销", partial: "部分核销", settled: "已结清", needs_review: "未清金额待核"
};
export function statementPaymentText(value: Omit<StatementPaymentBalance, "status" | "lines">) {
  return [`已归属净核销 ${value.assignedGross} 元`, `未清 ${value.remainingGross === null ? "待核" : `${value.remainingGross} 元`}`,
    `当前可安排 ${value.availableGross} 元`,
    ...(value.heldGross !== "0.00" ? [`计入上限的待付占用 ${value.heldGross} 元`] : []),
    ...(value.unattributedGross !== "0.00" ? [`该费用有 ${value.unattributedGross} 元核销待核账单归属`] : []),
    ...(value.reservedRefundGross !== "0.00" ? [`本单已归属在途退款 ${value.reservedRefundGross} 元`] : [])].join("；");
}
const lineText = (line: StatementDisputeProjection["lines"][number]) =>
  `原额 ${line.originalAmount} 元；当前 ${line.currentAmount} 元；认可 ${line.acceptedAmount} 元；争议 ${line.disputedAmount} 元。${line.evidence}`
    + (line.response ? ` 财务${line.response.actor.name}：${line.response.actor.evidence}；处理时间 ${line.response.actor.at}。` : "")
    + (line.credits.length ? ` 已关联真实冲减：${line.credits.map(credit => `${credit.amount} 元（${credit.recordedAt}）`).join("；")}。` : "");

export function createStatementDisputeClientPort(http: FinanceClientRequest) {
  const targetFor = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    if (reference.routeId !== STATEMENT_DISPUTE_DECISION_ROUTE || reference.actionId !== actionId || target.kind !== "statement") throw new ClientError("denied");
    return target;
  };
  const project = (raw: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const target = targetFor(reference), receipt = StatementDisputePublicReceipt.parse(raw), record = receipt.record;
    if (receipt.operationId !== reference.operationKey || receipt.action !== "decide" || receipt.tenantId !== scope.principal.tenantId
      || receipt.enterpriseId !== target.enterpriseId || record.id !== target.id || record.enterpriseId !== target.enterpriseId
      || record.counterpartyId !== target.customerId || record.direction !== "receivable" || record.updatedBy !== scope.principal.subjectId) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "本次逐行认可及异议已保存，请在原账单查看财务处理结果；付款继续在原资金流程办理。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = targetFor(reference), result = StatementDisputeReceiptLookup.parse(await readFinance(http,
      `${customerPath(target)}/finance/statement-reviews/operations/${reference.operationKey}`, scope, lifetime));
    return result.status === "recorded" ? project(result.receipt, reference, scope) : { status: "unknown", reference };
  };
  const loadView = async (request: Parameters<ClientRoute["load"]>[0], scope: ClientScope, lifetime: ClientLifetime) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id), offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0));
    const value = await readCustomerStatementDisputeView(http, target, id, scope, lifetime, offset);
    return { target, id, offset, value };
  };
  const canDecide = (value: StatementDisputeView) => ["pending", "disputed", "confirmed"].includes(value.statement.state) && value.record?.state !== "applied";
  const page = ({ target, id, offset, value }: Awaited<ReturnType<typeof loadView>>, deciding: boolean) => ({
    title: deciding ? "逐行反馈账单" : "账单认可与异议", emptyText: "",
    description: deciding ? "每笔费用填写一行：费用序号 | 认可金额 | 本行说明。例如：1 | 60.00 | 另40元存在计量异议。认可金额保留两位小数，完全异议填写0.00。"
      : "核对本方逐行金额、真实冲减及财务答复。部分认可可以单独付款；真实收款和退款仍按原资金流程记录。",
    ...(deciding ? { actionBasis: JSON.stringify(value) } : {}),
    items: [{ id: "statement", title: `原账单 ${value.statement.amount} 元`, status: value.record ? states[value.record.state] : "尚未逐行反馈",
      detail: `账单版本 ${value.statement.revision}；来源更新 ${value.sourceUpdatedAt}`,
      destination: { routeId: "finance-statement", params: { ...target, id } } },
      ...(!deciding ? [{ id: "statement-payment", title: "本账单当前付款余额",
        ...(value.payment ? { status: statementPaymentStates[value.payment.status], detail: statementPaymentText(value.payment) }
          : { detail: "暂无可核定的当前付款余额，请核对原账单及资金记录。" }) }] : []),
      ...value.statement.lines.map((line, index) => {
        const original = value.statement.chargeSnapshots.find(item => item.chargeId === line.chargeId), current = value.record?.lines.find(item => item.chargeId === line.chargeId);
        const payment = !deciding ? value.payment?.lines.find(item => item.chargeId === line.chargeId) : undefined;
        return { id: line.chargeId, title: `${index + 1}. ${current?.name ?? original?.name ?? "费用"}`,
          detail: (current ? lineText(current) : `原额 ${line.amount} 元；尚未逐行登记认可金额及异议。`)
            + (payment ? ` ${statementPaymentText(payment)}。` : "") };
      }),
      ...(!deciding && value.payment ? value.payment.lines.flatMap(line => {
        const source = value.statement.chargeSnapshots.find(item => item.chargeId === line.chargeId);
        return source && line.availableGross !== "0.00" ? [{ id: `pay-${line.chargeId}`, title: `准备本账单余款 · ${source.name}`,
          detail: `当前可安排 ${line.availableGross} 元。`, destination: { routeId: "finance-payment-prepare",
            params: { ...target, businessKind: source.business.kind, businessId: source.business.id, chargeId: line.chargeId, statementId: id } } }] : [];
      }) : []),
      ...(!deciding && canDecide(value) ? [{ id: "decide", title: "逐行认可或再次提出异议", destination: { routeId: STATEMENT_DISPUTE_DECISION_ROUTE, params: { ...target, id } } }] : []),
      ...(value.record?.handledBy ? [{ id: "handler", title: "原账处理结果关联人", detail: `${value.record.handledBy.name} · ${value.record.handledBy.at}；${value.record.handledBy.evidence}` }] : []),
      ...(deciding ? [{ id: "review", title: "返回原答复与往返历史", destination: { routeId: STATEMENT_DISPUTE_CLIENT_ROUTE, params: { ...target, id } } }] : []),
      ...value.history.rows.map(event => ({ id: `history-${event.revision}`, title: `第 ${event.revision} 次${{ decide: "本方反馈", respond: "财务答复", apply: "关联原账结果" }[event.action]}`,
        detail: `${event.record.updatedAt}；${event.evidence}` + (event.record.handledBy ? `；结果关联人${event.record.handledBy.name}，${event.record.handledBy.evidence}` : "")
          + `\n${event.record.lines.map((line, index) => `${index + 1}. ${line.name ?? "费用"}：${lineText(line)}`).join("\n")}` })),
      ...(offset && !deciding ? [{ id: "previous", title: "上一页往返记录", destination: { routeId: STATEMENT_DISPUTE_CLIENT_ROUTE,
        params: { ...target, id, offset: String(Math.max(0, offset - 20)) } } }] : []),
      ...(offset + value.history.rows.length < value.history.total && !deciding ? [{ id: "next", title: "下一页往返记录", destination: { routeId: STATEMENT_DISPUTE_CLIENT_ROUTE,
        params: { ...target, id, offset: String(offset + 20) } } }] : [])]
  });
  const load: ClientRoute["load"] = async (request, scope, lifetime) => page(await loadView(request, scope, lifetime), false);
  const loadDecision: ClientRoute["load"] = async (request, scope, lifetime) => {
    const observed = await loadView(request, scope, lifetime); if (!canDecide(observed.value)) throw new ClientError("unavailable"); return page(observed, true);
  };
  return { load, loadDecision, readReceipt,
    prepare: prepareFinance(http, STATEMENT_DISPUTE_DECISION_ROUTE, actionId, (request, values, operationId) => {
      const target = financeScope(request), id = ClientRecordId.parse(request.params.id), value = observedFinance(request, StatementDisputeView);
      if (value.statement.id !== id || value.statement.enterpriseId !== target.enterpriseId || value.statement.counterpartyId !== target.customerId
        || value.statement.direction !== "receivable" || !canDecide(value)) throw new ClientError("unavailable");
      return { target: { ...target, kind: "statement", id }, path: `${path(target)}/${id}/line-review/decisions`, body: DecideStatementLines.parse({ operationId,
        expectedRevision: value.record?.revision ?? 0, expectedStatementRevision: value.statement.revision, sourceFingerprint: value.sourceFingerprint,
        evidence: values.evidence, lines: parseStatementLineDecisions(values.lines ?? "", value.statement.lines) }) };
    }, project, readReceipt) };
}

/** T15只读投影复用原款项用途和逐行对账；宿主须绑定同Native原服务，工具不另算金额、不写账或批准退款。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import type { SettlementMoneyService } from "../../src/settlements/money";
import type { SettlementStatementService } from "../../src/settlements/statements";
import { SettlementMovementFundingSchema } from "../../src/settlements/movement-funding/contracts";
import type { SettlementMovementFundingService } from "../../src/settlements/movement-funding/service";
import { StatementDisputeView, type StatementDisputeProjection } from "../../src/settlements/statement-disputes/contracts";
import type { StatementDisputeService } from "../../src/settlements/statement-disputes/service";
import { FinanceExplainInput } from "./contracts";
import { financeSourcePage } from "./projection";

export interface FinanceCurrentReadSources {
  money: Pick<SettlementMoneyService, "get">;
  statements: Pick<SettlementStatementService, "get">;
  movementFunding: Pick<SettlementMovementFundingService, "get">;
  statementDisputes: Pick<StatementDisputeService, "view">;
}
const conflict = (message: string): never => { throw new MultimodalError("revision_conflict", message); };
const denied = (message: string): never => { throw new MultimodalError("denied", message); };

function lineReview(line: StatementDisputeProjection["lines"][number]) {
  const actor = ({ name, method, at, evidence }: typeof line.decisionBy) => ({ name, method, at, evidence });
  return { originalAmount: line.originalAmount, currentAmount: line.currentAmount, acceptedAmount: line.acceptedAmount,
    disputedAmount: line.disputedAmount, evidence: line.evidence, decisionBy: actor(line.decisionBy), creditCount: line.credits.length,
    // 一页只释放选中费用行；答复关联的完整调整集合仍从原账单入口读取。
    response: line.response ? { kind: line.response.kind, actor: actor(line.response.actor), adjustmentCount: line.response.adjustmentIds.length } : null };
}

export function createFinanceCurrentReads(sources: FinanceCurrentReadSources) {
  return {
    async explain(principal: CorePrincipal, input: unknown, maxSourceRows: number) {
      const value = FinanceExplainInput.parse(input);
      if (principal.audience !== "operator" || !value.recordId || !["statement", "movement"].includes(value.target))
        return denied("当前财务投影仅供获权企业、监管或运营读取原账单与款项");
      if (!Number.isSafeInteger(maxSourceRows) || maxSourceRows < 1 || maxSourceRows > 50)
        return denied("缺少原工具已发布的明细限额");
      const limit = Math.min(value.limit, maxSourceRows), { enterpriseId, recordId } = value;
      if (value.target === "statement") {
        if (value.section !== "summary" && value.section !== "lines") return denied("账单解释仅支持原费用行分页");
        const statement = await sources.statements.get(principal, enterpriseId, recordId);
        const view = StatementDisputeView.parse(await sources.statementDisputes.view(principal, enterpriseId, recordId, null, { offset: 0, limit: 1 }));
        const { id, tenantId, counterpartyId, direction, currency, amount, revision, state, lines, chargeSnapshots, ...rest } = statement;
        const basis = { id, tenantId, enterpriseId: statement.enterpriseId, counterpartyId, direction, currency, amount, revision, state, lines, chargeSnapshots };
        if (id !== recordId || tenantId !== principal.tenantId || statement.enterpriseId !== enterpriseId
          || requestFingerprint(basis) !== requestFingerprint(view.statement))
          return conflict("原账单与逐行反馈来源版本不一致，请重新读取");
        const record = view.record, reviews = new Map(record?.lines.map(line => [line.chargeId, line]) ?? []);
        if (record && (record.id !== id || record.tenantId !== tenantId || record.enterpriseId !== enterpriseId
          || record.counterpartyId !== counterpartyId || record.direction !== direction || record.currency !== currency
          || reviews.size !== lines.length || record.lines.length !== lines.length || lines.some(line => !reviews.has(line.chargeId))))
          return conflict("原逐行反馈不属于当前账单费用行");
        const summary = { id, tenantId, counterpartyId, direction, currency, amount, revision, state, ...rest,
          lineCount: lines.length, chargeSnapshotCount: chargeSnapshots.length, sourceFingerprint: view.sourceFingerprint,
          sourceUpdatedAt: view.sourceUpdatedAt, reviewHistoryCount: view.history.total,
          review: record ? { revision: record.revision, state: record.state, originalRevision: record.originalRevision,
            replacementId: record.replacementId, lineCount: record.lines.length, sourceUpdatedAt: record.updatedAt } : null,
          meaning: "金额保留原账单口径；逐行认可、争议及答复单列，未登记逐行反馈不表示已获认可" };
        if (value.section === "summary") return summary;
        // 先分页后投影，避免在摘要或每行中夹带整组历史、调整和其他费用反馈。
        const page = financeSourcePage(lines, value.offset, limit);
        return { ...summary, page: { ...page, rows: page.rows.map(line => ({ ...line,
          snapshot: chargeSnapshots.find(snapshot => snapshot.chargeId === line.chargeId) ?? null,
          review: reviews.has(line.chargeId) ? lineReview(reviews.get(line.chargeId)!) : null })) } };
      }
      if (!["summary", "allocations", "refunds"].includes(value.section)) return denied("收付款解释仅支持原核销或退款分页");
      const detail = await sources.money.get(principal, enterpriseId, recordId), movement = detail.movement;
      const funding = SettlementMovementFundingSchema.parse(await sources.movementFunding.get(principal, enterpriseId, recordId));
      const confirmed = movement.state === "confirmed";
      if (movement.id !== recordId || movement.tenantId !== principal.tenantId || movement.enterpriseId !== enterpriseId
        || funding.enterpriseId !== enterpriseId || funding.movementId !== movement.id || funding.movementRevision !== movement.revision
        || funding.kind !== movement.kind || funding.state !== movement.state || funding.currency !== movement.currency
        || funding.bankFundingFingerprint !== detail.funding.fingerprint || funding.bankSourceUpdatedAt !== detail.funding.sourceUpdatedAt
        || funding.bankAvailableUnallocatedAmount !== (confirmed ? detail.balance.availableAmount : null)
        || funding.bankRefundableAmount !== (confirmed ? detail.balance.refundableAmount : null)
        || funding.distributionHeldAmount !== (confirmed ? detail.funding.distributionHeldAmount : null))
        return conflict("原款项与当前资金用途来源版本不一致，请重新读取");
      const summary = { id: movement.id, revision: movement.revision, business: movement.business, kind: movement.kind, currency: movement.currency,
        amount: movement.amount, state: movement.state, occurredAt: movement.occurredAt, sourceUpdatedAt: movement.updatedAt,
        balance: confirmed ? detail.balance : null, funding, allocationCount: detail.allocations.length, refundCount: detail.refunds.length,
        meaning: confirmed ? "银行账余额与当前用途上限分别列示；实际核销或退款须原财务办理核准" : "原资金尚未核实，当前资金上限保持未知" };
      if (value.section === "summary") return summary;
      if (value.section === "allocations") return { ...summary, page: financeSourcePage(detail.allocations, value.offset, limit) };
      return { ...summary, page: financeSourcePage(detail.refunds.map(({ allocations, ...refund }) => ({ ...refund,
        allocationCount: allocations.length })), value.offset, limit) };
    }
  };
}
export type FinanceCurrentReads = ReturnType<typeof createFinanceCurrentReads>;

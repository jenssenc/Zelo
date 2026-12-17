/** T15客户账单解释只消费本人业务和原逐行对账；输入ID只定位，不取得其他客户或企业读权，不办理确认。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { CustomerBusinessFinanceSchema, type CustomerStatement } from "../../src/settlements/customer-contracts";
import type { SettlementCustomerService } from "../../src/settlements/customer";
import { StatementDisputeView, type StatementDisputeProjection } from "../../src/settlements/statement-disputes/contracts";
import type { StatementDisputeService } from "../../src/settlements/statement-disputes/service";
import { FinanceExplainInput } from "./contracts";
import { financeSourcePage } from "./projection";

export interface FinanceCustomerStatementSources {
  customer: Pick<SettlementCustomerService, "businessFinance">;
  statementDisputes: Pick<StatementDisputeService, "view">;
}
const denied = (): never => { throw new MultimodalError("denied", "当前客户不能读取该业务账单及逐行反馈"); };
const conflict = (): never => { throw new MultimodalError("revision_conflict", "原客户账单与逐行反馈来源已变化，请重新读取"); };

function customerLineReview(line: StatementDisputeProjection["lines"][number]) {
  const actor = ({ name, at, evidence }: typeof line.decisionBy) => ({ name, at, evidence });
  return { originalAmount: line.originalAmount, currentAmount: line.currentAmount, acceptedAmount: line.acceptedAmount,
    disputedAmount: line.disputedAmount, evidence: line.evidence, decisionBy: actor(line.decisionBy), creditCount: line.credits.length,
    response: line.response ? { kind: line.response.kind, actor: actor(line.response.actor), adjustmentCount: line.response.adjustmentIds.length } : null };
}

export function createFinanceCustomerStatementReads(sources: FinanceCustomerStatementSources) {
  return {
    async explain(principal: CorePrincipal, input: unknown, maxSourceRows: number) {
      const value = FinanceExplainInput.parse(input);
      if (principal.audience !== "client" || value.target !== "customer_business" || !value.customerId || !value.business
        || !["statements", "lines"].includes(value.section)) return denied();
      if (!Number.isSafeInteger(maxSourceRows) || maxSourceRows < 1 || maxSourceRows > 50) return denied();
      const { enterpriseId, customerId, business } = value, limit = Math.min(value.limit, maxSourceRows);
      const result = CustomerBusinessFinanceSchema.parse(await sources.customer.businessFinance(principal, enterpriseId, customerId, business));
      if (result.enterpriseId !== enterpriseId || result.customerId !== customerId || requestFingerprint(result.business) !== requestFingerprint(business)
        || new Set(result.statements.map(statement => statement.id)).size !== result.statements.length) return denied();
      const summary = { enterpriseId, customerId, business, chargeCount: result.charges.length, statementCount: result.statements.length,
        movementCount: result.movements.length, refundCount: result.refunds.length,
        meaning: "原客户账单与逐行反馈分别列示；认可或答复不表示付款、退款或财务结清已经完成" };
      async function finish<Result>(output: Result): Promise<Result> {
        // 空页也必须重核原成员／业务；不能依赖“至少读到一张账单”才触发最后一次复权。
        const current = CustomerBusinessFinanceSchema.parse(await sources.customer.businessFinance(principal, enterpriseId, customerId, business));
        if (current.enterpriseId !== enterpriseId || current.customerId !== customerId || requestFingerprint(current.business) !== requestFingerprint(business))
          return denied();
        if (requestFingerprint(current.statements) !== requestFingerprint(result.statements) || current.charges.length !== result.charges.length
          || current.movements.length !== result.movements.length || current.refunds.length !== result.refunds.length) return conflict();
        return output;
      }
      async function review(statement: CustomerStatement) {
        if (statement.enterpriseId !== enterpriseId || statement.customerId !== customerId) return denied();
        const view = StatementDisputeView.parse(await sources.statementDisputes.view(principal, enterpriseId, statement.id, customerId, { offset: 0, limit: 1 }));
        const original = view.statement;
        if (original.id !== statement.id || original.tenantId !== principal.tenantId || original.enterpriseId !== enterpriseId
          || original.counterpartyId !== customerId || original.direction !== "receivable" || original.revision !== statement.revision
          || original.currency !== statement.currency || original.state !== statement.state || original.amount !== statement.amount)
          return conflict();
        const lines = original.lines.map(line => {
          const snapshot = original.chargeSnapshots.find(item => item.chargeId === line.chargeId);
          return { chargeId: line.chargeId, chargeRevision: snapshot?.revision ?? null, chargeSourceUpdatedAt: snapshot?.sourceUpdatedAt ?? null,
            business: snapshot?.business ?? null, chargeName: snapshot?.name ?? null, amount: line.amount };
        });
        if (requestFingerprint(lines) !== requestFingerprint(statement.lines)) return conflict();
        const record = view.record, byCharge = new Map(record?.lines.map(line => [line.chargeId, line]) ?? []);
        if (record && (record.id !== statement.id || record.tenantId !== principal.tenantId || record.enterpriseId !== enterpriseId
          || record.counterpartyId !== customerId || record.direction !== "receivable" || record.currency !== statement.currency
          || record.lines.length !== lines.length || byCharge.size !== lines.length || lines.some(line => !byCharge.has(line.chargeId)))) return conflict();
        return { byCharge, source: { sourceFingerprint: view.sourceFingerprint, sourceUpdatedAt: view.sourceUpdatedAt,
          historyCount: view.history.total, review: record ? { revision: record.revision, state: record.state, originalRevision: record.originalRevision,
            replacementId: record.replacementId, lineCount: record.lines.length, sourceUpdatedAt: record.updatedAt } : null } };
      }
      if (value.section === "statements") {
        const page = financeSourcePage(result.statements, value.offset, limit), rows = [];
        for (const statement of page.rows) {
          const current = await review(statement), { lines, ...fields } = statement;
          rows.push({ ...fields, lineCount: lines.length, lineReview: current.source });
        }
        return finish({ ...summary, page: { ...page, rows } });
      }
      // 原业务投影先证明账单归属；不能拿请求的recordId直接读取另一份可见范围。
      const statement = result.statements.find(item => item.id === value.recordId); if (!statement) return denied();
      const current = await review(statement), { lines, ...fields } = statement, page = financeSourcePage(lines, value.offset, limit);
      return finish({ ...summary, statement: { ...fields, lineCount: lines.length, lineReview: current.source },
        page: { ...page, rows: page.rows.map(line => ({ ...line,
          review: current.byCharge.has(line.chargeId) ? customerLineReview(current.byCharge.get(line.chargeId)!) : null })) } });
    }
  };
}
export type FinanceCustomerStatementReads = ReturnType<typeof createFinanceCustomerStatementReads>;

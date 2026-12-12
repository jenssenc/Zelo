/** 新蓝票准备、审批及外发前核逐行异议差额；原红冲、真实票登记、失败核对及原收据不被重做。 */
import { DecideInvoiceRequest, SaveInvoiceRequest, type InvoiceRequest } from "../../invoices/contracts";
import type { InvoiceContext } from "../../invoices/context";
import type { InvoiceChangeParticipant } from "../../invoices/ports";
import { moneyCents } from "../ledger";
import { disputeConflict } from "./integrity";
import type { StatementDisputeInvoiceLimit } from "./exposure";

export type StatementDisputeInvoiceReader = (context: InvoiceContext, chargeId: string,
  excludingRequestId?: string, excludingBookId?: string) => Promise<StatementDisputeInvoiceLimit>;
export function createStatementDisputeInvoiceChanges(read: StatementDisputeInvoiceReader, original?: InvoiceChangeParticipant): InvoiceChangeParticipant {
  return {
    async beforeIn(context, change) {
      const previous = await original?.beforeIn?.(context, change) ?? [];
      let selections: readonly Pick<InvoiceRequest["lines"][number], "chargeId" | "amounts">[] | undefined, excluding: string | undefined;
      if (change.action === "invoice-request-save") {
        const command = SaveInvoiceRequest.parse(change.input);
        if (command.colour === "blue") { selections = command.lines; excluding = command.id; }
      } else {
        const match = /^invoice-request-(submit|approve|start_external):([0-9a-f-]{36})$/iu.exec(change.action);
        if (match) {
          const command = DecideInvoiceRequest.parse(change.input);
          if (command.decision !== match[1]) disputeConflict("原开票动作及决定不一致");
          const request = await context.store.invoices.request(context.enterprise.id, match[2]);
          if (!request || request.id !== match[2] || request.tenantId !== context.access.tenantId || request.enterpriseId !== context.enterprise.id) disputeConflict("原开票申请不存在于当前范围");
          if (request.colour === "blue" && request.purpose === "business") { selections = request.lines; excluding = request.id; }
        }
      }
      if (selections) for (const chargeId of [...new Set(selections.map(line => line.chargeId))]) {
        const limit = await read(context, chargeId, excluding), requested = selections.filter(line => line.chargeId === chargeId)
          .reduce((sum, line) => sum + moneyCents(line.amounts.gross), 0n);
        if (limit.availableGross.startsWith("-") || requested > moneyCents(limit.availableGross))
          disputeConflict("本次新增蓝票超过该费用无争议金额；请核原逐行异议、已开票和在途占用");
      }
      return previous;
    },
    async afterIn(context, change) { await original?.afterIn(context, change); }
  };
}

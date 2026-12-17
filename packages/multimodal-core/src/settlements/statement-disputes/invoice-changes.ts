/** 新蓝票准备、审批及外发前核逐行异议差额；原红冲、真实票登记、失败核对及原收据不被重做。 */
import { DecideInvoiceRequest, SaveInvoiceRequest, type InvoiceRequest } from "../../invoices/contracts";
import type { InvoiceContext } from "../../invoices/context";
import type { InvoiceChangeParticipant } from "../../invoices/ports";
import { moneyCents } from "../ledger";
import { disputeConflict } from "./integrity";
import type { StatementDisputeInvoiceLimit } from "./exposure";

export type StatementDisputeInvoiceReader = (context: InvoiceContext, chargeId: string,
  excludingRequestId?: string, excludingBookId?: string) => Promise<StatementDisputeInvoiceLimit>;

/** 新开具准备与原提交共用逐费用认可额度，排除本申请已有占用。 */
export async function assertStatementDisputeInvoiceCapacityIn(context: InvoiceContext, read: StatementDisputeInvoiceReader,
  selections: readonly Pick<InvoiceRequest["lines"][number], "chargeId" | "amounts">[], excluding?: string) {
  const requested = new Map<string, bigint>();
  for (const line of selections) requested.set(line.chargeId, (requested.get(line.chargeId) ?? 0n) + moneyCents(line.amounts.gross));
  for (const [chargeId, amount] of requested) {
    const limit = await read(context, chargeId, excluding);
    if (limit.chargeId !== chargeId || limit.availableGross.startsWith("-") || amount > moneyCents(limit.availableGross))
      disputeConflict("本次新增蓝票超过该费用无争议金额；请核原逐行异议、已开票和在途占用");
  }
}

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
      if (selections) await assertStatementDisputeInvoiceCapacityIn(context, read, selections, excluding);
      return previous;
    },
    async afterIn(context, change) { await original?.afterIn(context, change); }
  };
}

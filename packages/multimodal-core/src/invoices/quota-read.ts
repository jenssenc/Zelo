/** 已获权原票据额度的只读组合；复用逐行对账参加者，不计算税额、写红冲或重算旧收据。 */
import type { z } from "zod";
import { MultimodalError } from "../contracts";
import { moneyCents } from "../settlements/ledger";
import { statementDisputeInvoiceLimit } from "../settlements/statement-disputes/exposure";
import type { StatementDisputeInvoiceReader } from "../settlements/statement-disputes/invoice-changes";
import type { InvoiceContext } from "./context";
import type { InvoiceQuotaSchema } from "./contracts";
import { InvoiceDisputeQuotaSchema, InvoiceQuotaReadSchema, type InvoiceQuotaRead } from "./quota-read-contracts";

export interface InvoiceQuotaReadSources {
  /** 由中心绑定原statementDisputeParticipants.invoiceExposureIn；须保持调用方同Native及当前业务权威。 */
  disputeExposureIn?: StatementDisputeInvoiceReader;
}
export async function readInvoiceDisputeQuotaIn(context: InvoiceContext, quota: z.infer<typeof InvoiceQuotaSchema>,
  sources: InvoiceQuotaReadSources): Promise<InvoiceQuotaRead> {
  if (!sources.disputeExposureIn) return InvoiceQuotaReadSchema.parse({ ...quota, dispute: null });
  const dispute = InvoiceDisputeQuotaSchema.parse(await sources.disputeExposureIn(context, quota.chargeId));
  const used = moneyCents(quota.blue.gross) - moneyCents(quota.red.gross) + moneyCents(quota.reserved.gross);
  const expected = statementDisputeInvoiceLimit(dispute, quota.eligible.gross, used);
  if (dispute.chargeId !== quota.chargeId || dispute.eligibleGross !== quota.eligible.gross
    || dispute.maximumInvoiceGross !== expected.maximumInvoiceGross || dispute.availableGross !== expected.availableGross)
    throw new MultimodalError("revision_conflict", "原价税余额与逐行争议额度来源不一致，请重新读取");
  return InvoiceQuotaReadSchema.parse({ ...quota, dispute });
}

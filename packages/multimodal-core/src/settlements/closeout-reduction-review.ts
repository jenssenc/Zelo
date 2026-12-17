/** 仅在原减量核价和零应收收据均已接入时供合同结单读取。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { contractFeeReductions, fixedTotalQuantityChange } from "../billing/contract-line-pricing";
import type { OrderContractAdjustment } from "../orders/contract-adjustment-contracts";
import type { financeContext } from "../finance-sources";
import type { Order } from "../orders/contracts";
import { MultimodalError } from "../contracts";
import { assertAppliedChargeQuantityChangeIn, hasCurrentFixedTotalReviewIn } from "./charge-quantity-changes";
import type { Charge } from "./contracts";
import { isNoReceivableCharge } from "./ledger";

async function readNoReceivableIn(context: ReturnType<typeof financeContext>, order: Order, change: OrderContractAdjustment | undefined, charge: Charge) {
  const approval = charge.contractPricing?.kind === "fixed_total" ? charge.contractPricing.revisedTotal : undefined;
  const decision = charge.noReceivable;
  if (!decision || !isNoReceivableCharge(charge) || !change || !approval
    || requestFingerprint(fixedTotalQuantityChange(change)) !== requestFingerprint(approval.quantityChange)) return false;
  const stored = await context.store.receipt(decision.operationId), result = stored?.settlement;
  if (!stored || stored.operationId !== decision.operationId || stored.actorId !== charge.updatedBy || stored.enterprise.id !== charge.enterpriseId
    || stored.enterprise.tenantId !== charge.tenantId || result?.kind !== "charge" || result.adjustment !== null
    || result.evidence !== decision.evidence || requestFingerprint(result.value) !== requestFingerprint(charge)) return false;
  try {
    await assertAppliedChargeQuantityChangeIn(context, order, change, approval.quantityChange);
    return true;
  } catch (error) {
    if (error instanceof MultimodalError && ["state_conflict", "not_found", "revision_conflict"].includes(error.code)) return false;
    throw error;
  }
}

export async function reviewCloseoutReductionIn(context: ReturnType<typeof financeContext>, order: Order,
  lineIds: string[], charge: Charge, expectedReview: boolean) {
  const change = expectedReview ? contractFeeReductions(order.contractAdjustments ?? [], lineIds).at(-1) : undefined;
  if (charge.noReceivable) return await readNoReceivableIn(context, order, change, charge) ? "no_receivable" : "review";
  if (charge.state === "confirmed" && change && !await hasCurrentFixedTotalReviewIn(context, order, change, charge)) return "review";
  return "unchanged";
}

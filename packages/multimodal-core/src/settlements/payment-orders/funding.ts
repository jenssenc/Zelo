/** 分配和原退款共读同一款项资金池；调用者必须处于原租户写锁内才可据此新增占用。 */
import type { SettlementContext } from "../context";
import type { MoneyMovement, Refund, SettlementAllocation } from "../contracts";
import { moneyCents, movementBalance, positiveMoney, settlementConflict } from "../ledger";
import { PaymentFundingSchema } from "./contracts";
import { allocationHeld } from "./rules";
import { customerFinanceSource } from "../customer-source";
export async function paymentFunding(context: SettlementContext, movement: MoneyMovement, allocations: SettlementAllocation[], refunds: Refund[]) {
  const repository = context.store.settlements.paymentOrders, plans = await repository.movementPlans(context.enterprise.id, movement.id), reversals = [];
  for (const plan of plans) reversals.push(...await repository.planReversals(context.enterprise.id, plan.id));
  const held = allocationHeld(plans, reversals), balance = movementBalance(movement, allocations, refunds), available = moneyCents(balance.refundableAmount) - held;
  if (available < 0n) settlementConflict("原款项分配与退款共同占用超过实际资金");
  return PaymentFundingSchema.parse({ movementId: movement.id, distributionHeldAmount: positiveMoney(held), availableForRefund: positiveMoney(available),
    ...customerFinanceSource({ movement: [movement], allocations, refunds, plans, reversals }) });
}

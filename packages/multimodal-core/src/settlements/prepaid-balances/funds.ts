/** 用途余额只取原正反核销和真实退款；冲销恢复预收，成功退款不会同时恢复可用预收。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { allocationRemaining, moneyCents, movementBalance, positiveMoney } from "../ledger";
import { paymentFunding } from "../payment-orders/funding";
import type { MoneyMovement, Refund, SettlementAllocation } from "../contracts";
import { PrepaidBalance, type PrepaidCarryover } from "./contracts";
import type { PrepaidContext, PrepaidRepositories } from "./ports";
import { assertPrepaidIntegrity, prepaidConflict } from "./integrity";
import { samePrepaidBusiness } from "./authority";

export function prepaidBalanceFromLedger(record: PrepaidCarryover, allocations: SettlementAllocation[], refunds: Refund[]): PrepaidBalance {
  assertPrepaidIntegrity(record);
  if (record.state !== "carried") prepaidConflict("尚未执行的双方方案不是可用预收余额");
  let allocated = 0n, refunded = 0n;
  for (const use of record.uses) {
    const original = allocations.find(value => value.id === use.allocationId);
    if (!original || original.kind !== "allocate" || original.tenantId !== record.tenantId || original.enterpriseId !== record.enterpriseId
      || original.movementId !== record.plan.movementId || original.chargeId !== use.chargeId || original.amount !== use.amount)
      prepaidConflict("预收用途缺少金额一致的原正向核销");
    allocated += allocationRemaining(original, allocations);
    refunded += refunds.filter(value => value.state === "succeeded").flatMap(value => value.allocations)
      .filter(line => line.allocationId === original.id).reduce((sum, line) => sum + moneyCents(line.amount), 0n);
  }
  for (let index = 0; index < record.correctionIds.length; index++) {
    const actual = allocations.find(value => value.id === record.correctionIds[index]), expected = record.plan.corrections[index];
    if (!actual || actual.kind !== "correction" || actual.tenantId !== record.tenantId || actual.enterpriseId !== record.enterpriseId
      || actual.movementId !== record.plan.movementId || actual.chargeId !== expected.chargeId || actual.originalId !== expected.allocationId
      || actual.amount !== expected.amount || actual.refundId !== null) prepaidConflict("结转超付冲销缺少准确原核销及一次反向流水");
  }
  const available = moneyCents(record.plan.amount) - allocated - refunded;
  if (available < 0n) prepaidConflict("原预收用途核销与实际退款超过结转金额");
  const related = [...allocations.filter(value => record.uses.some(use => use.allocationId === value.id || use.allocationId === value.originalId)
    || record.correctionIds.includes(value.id)), ...refunds.filter(value => value.allocations.some(line => record.uses.some(use => use.allocationId === line.allocationId)))];
  const sourceUpdatedAt = [record.updatedAt, ...related.map(value => value.updatedAt)].sort().at(-1) ?? null;
  return PrepaidBalance.parse({ carryoverId: record.id, movementId: record.plan.movementId, amount: record.plan.amount,
    allocatedAmount: positiveMoney(allocated), refundedAmount: positiveMoney(refunded), availableAmount: positiveMoney(available),
    sourceFingerprint: requestFingerprint({ record, related: related.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) }), sourceUpdatedAt });
}
export async function prepaidFundsIn<Native extends object>(context: PrepaidContext, joined: PrepaidRepositories<Native>, movementId: string,
  excludingRefundId?: string, trustedRefundSourceId?: string) {
  const repository = context.store.settlements, movement = await repository.movement(context.enterprise.id, movementId);
  if (!movement || movement.id !== movementId || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id
    || movement.kind !== "receipt" || movement.currency !== "CNY") prepaidConflict("原预收款项不存在或越出当前企业");
  const allocations = await repository.allocations(context.enterprise.id, { movementId }), refunds = await repository.movementRefunds(context.enterprise.id, movementId);
  const excluded = excludingRefundId ? refunds.find(value => value.id === excludingRefundId) : undefined;
  if (excludingRefundId && excluded && !["draft", "reserved", "unknown"].includes(excluded.state)) prepaidConflict("原退款终态不能从预收资金观察中排除");
  const effectiveRefunds = refunds.filter(value => value.id !== excludingRefundId
    && !(trustedRefundSourceId && value.changeSourceId === trustedRefundSourceId && ["reserved", "unknown"].includes(value.state)));
  const bankBalance = movementBalance(movement, allocations, effectiveRefunds), funding = await paymentFunding(context, movement, allocations, effectiveRefunds);
  const records = (await joined.prepaid.movementRecords(context.enterprise.id, movementId)).map(assertPrepaidIntegrity)
    .filter(value => value.state === "carried").sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const useIds = new Set<string>(), correctionIds = new Set<string>();
  for (const record of records) {
    if (record.tenantId !== movement.tenantId || record.enterpriseId !== movement.enterpriseId || record.customerId !== movement.counterpartyId
      || record.plan.movementId !== movement.id || !samePrepaidBusiness(movement.business, record.plan.business)) prepaidConflict("已结转用途与原收款主体不符");
    for (const use of record.uses) { if (useIds.has(use.allocationId)) prepaidConflict("原预收核销不能归入两笔结转用途"); useIds.add(use.allocationId); }
    for (const id of record.correctionIds) { if (correctionIds.has(id)) prepaidConflict("同一超付冲销不能归入两笔结转"); correctionIds.add(id); }
  }
  const balances = records.map(value => prepaidBalanceFromLedger(value, allocations, refunds));
  const held = balances.reduce((sum, value) => sum + moneyCents(value.availableAmount), 0n);
  const freeAmount = moneyCents(bankBalance.availableAmount) - held, freeRefundable = moneyCents(funding.availableForRefund) - held;
  if (freeAmount < 0n || freeRefundable < 0n) prepaidConflict("原款项核销、分配或退款已侵占通用预收用途，须核原账，不能重复结转或支付");
  return { movement, allocations, refunds, effectiveRefunds, bankBalance, funding, records, balances, held,
    freeAmount: positiveMoney(freeAmount), freeRefundable: positiveMoney(freeRefundable) };
}
export function prepaidOriginalReceiptDeduction(records: PrepaidCarryover[], balances: PrepaidBalance[]) {
  return positiveMoney(records.reduce((sum, record) => sum + moneyCents(record.plan.amount), 0n)
    - balances.reduce((sum, balance) => sum + moneyCents(balance.refundedAmount), 0n));
}
export function assertPrepaidBankEvidence(movement: MoneyMovement) {
  if (movement.state !== "confirmed" || !movement.bankReference || !movement.verificationEvidence || !movement.verifiedAt || !movement.verifiedBy
    || movement.accountId !== movement.accountSnapshot.id) prepaidConflict("原预付款须有已确认银行收款及准确原账户依据");
}

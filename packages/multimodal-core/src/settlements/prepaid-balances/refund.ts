/** 余款退款只准备原money草稿；执行占额与结果仍在原退款链，成功时原流水只冲减一次。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { activeRefund, moneyCents, positiveMoney, requirePositiveAmount } from "../ledger";
import { SettlementReceiptSchema } from "../receipt-contracts";
import type { SettlementRefundFact } from "../ports";
import type { Refund } from "../contracts";
import { FinalPrepaidBasis, PreparePrepaidRefund, PrepaidSelection } from "./contracts";
import type { PrepaidContext, PrepaidOptions, PrepaidRepositories } from "./ports";
import { assertPrepaidActor, assertPrepaidBusiness, prepaidDenied, samePrepaidBusiness } from "./authority";
import { prepaidConflict } from "./integrity";
import { assessPrepaidIn } from "./assessment";

async function assertRefundAuthority<Native extends object>(context: PrepaidContext, options: PrepaidOptions<Native>, selection: PrepaidSelection, refund: Refund) {
  await assertPrepaidBusiness(context, options.runner, selection.customerId, selection.business);
  const repository = context.store.settlements, movement = await repository.movement(selection.enterpriseId, selection.movementId);
  if (!movement || movement.id !== refund.movementId || movement.id !== selection.movementId || movement.enterpriseId !== context.enterprise.id
    || movement.tenantId !== context.access.tenantId || movement.kind !== "receipt" || movement.counterpartyId !== selection.customerId
    || !samePrepaidBusiness(movement.business, selection.business) || refund.tenantId !== movement.tenantId || refund.enterpriseId !== movement.enterpriseId) return prepaidDenied();
  for (const line of refund.allocations) {
    const allocation = await repository.allocation(context.enterprise.id, line.allocationId), charge = allocation ? await repository.charge(context.enterprise.id, allocation.chargeId) : undefined;
    if (!allocation || allocation.kind !== "allocate" || allocation.id !== line.allocationId || allocation.movementId !== movement.id
      || allocation.tenantId !== movement.tenantId || allocation.enterpriseId !== movement.enterpriseId || !charge
      || charge.tenantId !== movement.tenantId || charge.enterpriseId !== movement.enterpriseId || charge.counterpartyId !== selection.customerId
      || charge.direction !== "receivable" || !samePrepaidBusiness(charge.business, selection.business)) return prepaidDenied();
  }
}
export async function preparePrepaidRefundIn<Native extends object>(context: PrepaidContext, joined: PrepaidRepositories<Native>, options: PrepaidOptions<Native>, input: unknown) {
  const command = PreparePrepaidRefund.parse(input), selection = PrepaidSelection.parse({ enterpriseId: command.enterpriseId,
    customerId: command.customerId, business: command.business, movementId: command.movementId });
  if (selection.enterpriseId !== context.enterprise.id) return prepaidDenied();
  await assertPrepaidActor(context, options.runner);
  const fingerprint = requestFingerprint({ actorId: context.access.userId, audience: context.principal.audience,
    enterpriseId: context.enterprise.id, action: "prepaid-surplus-refund-draft", command });
  const original = await context.store.receipt(command.operationId), operation = await joined.prepaid.operation(command.operationId);
  if (original) {
    if (original.actorId !== context.access.userId || original.fingerprint !== fingerprint || original.settlement?.kind !== "refund")
      throw new MultimodalError("operation_conflict", "该原操作号已用于其他办理，请核原收据");
    const receipt = SettlementReceiptSchema.parse({ operationId: original.operationId, enterprise: original.enterprise, settlement: original.settlement });
    if (receipt.settlement.kind !== "refund") return prepaidDenied();
    await assertRefundAuthority(context, options, selection, receipt.settlement.value); return receipt;
  }
  if (operation.status !== "absent") throw new MultimodalError("operation_conflict", "该原操作号已用于其他办理，请核原收据");
  await assertPrepaidActor(context, options.runner, true); await assertPrepaidBusiness(context, options.runner, selection.customerId, selection.business, true);
  await options.assertWriteIn(context, joined.native, { operationId: command.operationId, action: "refund-draft" });
  const assessment = await assessPrepaidIn(context, joined, options, selection); requirePositiveAmount(command.amount);
  if (assessment.status !== "ready" || assessment.sourceFingerprint !== command.sourceFingerprint || assessment.maximumAmount === null
    || moneyCents(command.amount) > moneyCents(assessment.maximumAmount) || !assessment.finalBasis?.refundSourceId)
    prepaidConflict("原余款、退款依据或占用已变化，请核最终结算后重新准备");
  const movement = await context.store.settlements.movement(context.enterprise.id, command.movementId);
  if (!movement || command.accountId !== movement.accountId) prepaidConflict("余款须沿原收款账户和支付路径准备退还");
  let remaining = moneyCents(command.amount);
  const unallocated = remaining < moneyCents(assessment.unallocatedAmount!) ? remaining : moneyCents(assessment.unallocatedAmount!); remaining -= unallocated;
  const allocations: Array<{ allocationId: string; amount: string }> = [];
  for (const line of assessment.corrections) {
    if (remaining === 0n) break; const amount = moneyCents(line.amount) < remaining ? moneyCents(line.amount) : remaining;
    allocations.push({ allocationId: line.allocationId, amount: positiveMoney(amount) }); remaining -= amount;
  }
  if (remaining !== 0n) prepaidConflict("原超付核销行不足以完整准备本次余款退还");
  const result = await options.money.saveRefundIn(context, { operationId: command.operationId, expectedRevision: 0,
    movementId: command.movementId, accountId: command.accountId, allocations, unallocatedAmount: positiveMoney(unallocated),
    changeSourceId: assessment.finalBasis!.refundSourceId, reason: command.reason, evidence: command.evidence });
  await assertRefundAuthority(context, options, selection, result.value);
  const receipt = SettlementReceiptSchema.parse({ operationId: command.operationId, enterprise: context.enterprise, settlement: result });
  await context.store.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint }); return receipt;
}

/** 只为原最终结算供给当前可退明细；总额上界包含原退款提交会另计的同来源已有金额。 */
export async function prepaidRefundSourceIn<Native extends object>(context: PrepaidContext, joined: PrepaidRepositories<Native>, options: PrepaidOptions<Native>, movementId: string, sourceId: string): Promise<SettlementRefundFact | undefined> {
  await assertPrepaidActor(context, options.runner);
  const movement = await context.store.settlements.movement(context.enterprise.id, movementId);
  if (!movement || movement.id !== movementId || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id
    || movement.kind !== "receipt" || !movement.business) return;
  const selection = { enterpriseId: context.enterprise.id, customerId: movement.counterpartyId, business: movement.business, movementId };
  const raw = await options.finalBasisIn(context, selection, joined), basis = raw ? FinalPrepaidBasis.parse(raw) : null;
  if (!basis || basis.refundSourceId !== sourceId) return;
  const assessment = await assessPrepaidIn(context, joined, options, selection, sourceId);
  if (assessment.maximumAmount === null || assessment.unallocatedAmount === null || assessment.status === "incomplete"
    || assessment.reasons.some(reason => reason !== "该原预付款没有尚可处置的正向余款")) return;
  const refunds = (await context.store.settlements.refundsBySource(context.enterprise.id, sourceId)).filter(value => value.movementId === movementId);
  for (const refund of refunds) {
    await assertRefundAuthority(context, options, selection, refund);
    if (refund.changeSourceId !== sourceId) return prepaidDenied();
    // 通用草稿修订入口可以换账户；正式占额时须再次核原账户，不能只信余款准备时的检查。
    if (["draft", "reserved", "unknown", "succeeded"].includes(refund.state) && refund.accountId !== movement.accountId)
      prepaidConflict("余款退款账户已偏离原收款账户，须在原草稿更正后再办理");
  }
  const account = await context.store.directory.account(context.enterprise.id, movement.accountId);
  if (!account || account.id !== movement.accountId || account.partyId !== null || account.state !== "verified" || account.currency !== "CNY"
    || movement.accountSnapshot.id !== movement.accountId || account.accountName !== movement.accountSnapshot.accountName
    || account.accountNumber !== movement.accountSnapshot.accountNumber || account.bankName !== movement.accountSnapshot.bankName)
    prepaidConflict("原收款账户身份已变化，须核实原支付路径后办理余款退还");
  const used = refunds.filter(value => activeRefund(value) || value.state === "succeeded")
    .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
  const maximum = moneyCents(assessment.maximumAmount) + used;
  await assertPrepaidActor(context, options.runner); await assertPrepaidBusiness(context, options.runner, selection.customerId, selection.business);
  return { tenantId: context.access.tenantId, enterpriseId: context.enterprise.id, movementId, sourceId,
    maximumRefundAmountForMovement: positiveMoney(maximum), evidence: basis.evidence, state: "confirmed",
    surplusScope: { accountId: movement.accountId, unallocatedAmount: assessment.unallocatedAmount,
      corrections: assessment.corrections.map(({ allocationId, amount }) => ({ allocationId, amount })) } };
}

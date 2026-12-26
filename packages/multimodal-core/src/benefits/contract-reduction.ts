/** 原合同减量的权益参加者：根收据保存后同Native返还；不新增操作号、事务、退款或整券恢复规则。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../contracts";
import { ExceptionsReceiptSchema, type ExceptionsReceipt } from "../exceptions/contracts";
import type { ExceptionsContext } from "../exceptions/ports";
import type { MultimodalExceptionsService } from "../exceptions/service";
import type { MultimodalOrdersService } from "../orders/service";
import type { BenefitsSources } from "./ports";
import type { BenefitsTransactions } from "./transactions";
import { contractReductionBenefitLines, previewReductionBenefits, readConsumedOrderBenefitsIn } from "./order-snapshot";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function createContractReductionBenefitParticipant(options: {
  orders: () => Pick<MultimodalOrdersService, "assertReadIn">;
  exceptions: () => Pick<MultimodalExceptionsService, "assertReceipt">;
  transactions: () => Pick<BenefitsTransactions, "returnForCancellation">;
}) {
  const cancellation: BenefitsSources["cancellation"] = async (store, access, enterpriseId, sourceId) => {
    Id.parse(enterpriseId); Id.parse(sourceId);
    const principal = access.principal;
    if (!principal || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || !["operator", "client"].includes(principal.audience) || !("orders" in store) || !("exceptions" in store)
      || !("exceptionPermissions" in access)) throw new MultimodalError("denied", "减量权益来源须使用同一原合同Native和当前身份");
    const context = { principal, store, access } as ExceptionsContext, observed = await context.store.exceptions.operation(sourceId);
    if (observed.status !== "recorded" || observed.receipt.action !== "apply_change_contract" || observed.receipt.contractAdjustment?.returnedDelivery) return undefined;
    const { actorId, fingerprint: _fingerprint, ...body } = observed.receipt, receipt = ExceptionsReceiptSchema.parse(body), ref = receipt.contractAdjustment;
    if (receipt.operationId !== sourceId || receipt.tenantId !== access.tenantId || receipt.enterpriseId !== enterpriseId
      || receipt.actorEnterpriseId !== enterpriseId || !ref || ref.orderId !== receipt.orderId)
      return conflict("原减量实施收据不属于本企业合同");
    await options.exceptions().assertReceipt(context, observed.receipt);
    const after = await context.store.orders.version("order", ref.orderId, ref.orderRevision),
      adjustment = after?.contractAdjustments?.find(value => value.id === ref.adjustmentId);
    if (!after || !adjustment || adjustment.operationId !== sourceId || adjustment.appliedBy !== actorId
      || adjustment.requestId !== ref.requestId || adjustment.requestRevision !== ref.requestRevision
      || adjustment.agreementHash !== ref.agreementHash) return conflict("原合同减量版本与办理结果不一致");
    if (!after.benefitReservation) return undefined;
    const before = await context.store.orders.version("order", after.id, adjustment.previousOrderRevision);
    if (!before) return conflict("原减量前合同版本缺失");
    await readConsumedOrderBenefitsIn(context.store, after);
    const lines = contractReductionBenefitLines(before, after, adjustment), current = await context.store.orders.get("order", after.id);
    if (!current || current.tenantId !== after.tenantId || current.enterpriseId !== enterpriseId || current.customerId !== after.customerId)
      return conflict("原合同当前主体不一致");
    await options.orders().assertReadIn(context, { kind: "order", value: current }, principal.audience === "client" ? "customer" : "enterprise", enterpriseId);
    if (!lines.length) return undefined;
    return { tenantId: after.tenantId, enterpriseId, sourceId, orderId: after.id, customerId: after.customerId,
      state: "confirmed", fullyUnconsumed: false, lines, evidence: adjustment.evidence };
  };
  return { cancellation, preview: previewReductionBenefits, async afterReceiptIn(context: ExceptionsContext, input: ExceptionsReceipt) {
    const receipt = ExceptionsReceiptSchema.parse(input);
    if (receipt.action !== "apply_change_contract" || receipt.contractAdjustment?.returnedDelivery) return undefined;
    const observed = await context.store.exceptions.operation(receipt.operationId);
    if (context.principal.audience !== "operator" || context.access.supervisionRead || observed.status !== "recorded"
      || observed.receipt.actorId !== context.access.userId) throw new MultimodalError("denied", "权益返还只能参加原办理人的减量写事务");
    const { actorId: _actor, fingerprint: _fingerprint, ...stored } = observed.receipt;
    if (requestFingerprint(stored) !== requestFingerprint(receipt)) return conflict("须先保存同次准确减量收据再处理权益");
    const facts = await cancellation(context.store, context.access, receipt.enterpriseId, receipt.operationId);
    if (!facts) return undefined;
    const order = await context.store.orders.get("order", facts.orderId);
    if (!order?.benefitReservation) return conflict("原合同权益占用缺失");
    return options.transactions().returnForCancellation(context.store, context.access, facts.enterpriseId, order.benefitReservation.id, facts.sourceId);
  } };
}

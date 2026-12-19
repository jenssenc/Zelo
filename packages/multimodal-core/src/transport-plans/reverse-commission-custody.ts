/** 后继委托沿原双方方案、保管答复与实收位置确定同方承接或跨企待交；不取消旧委托或转移保管。 */
import type { Commission } from "./contracts";
import type { PlansContext } from "./ports";
import type { PlansWorkflow } from "./context";
import { reversePositionCustody } from "./contract-reverse-custody";
import { acceptedReverseCommissionIn } from "./reverse-commissions";
import { confirmedReversePlanIn, reversePlanAncestryIn } from "./reverse-plan-basis";
import { ReverseCommissionCustody, ReverseCommissionHandover } from "./reverse-commission-custody-contracts";
import { planConflict, quantity, sumQuantity } from "./rules";
import { compare, decimal } from "../billing/decimal";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export async function prepareReverseCommissionCustodyIn(workflow: PlansWorkflow, context: PlansContext, commission: Commission, current: boolean) {
  if (!commission.reverseExecution) return undefined;
  const { plan, confirmedPlan, flow, segment } = await confirmedReversePlanIn(context, commission.reverseExecution, current), continuation = plan.continuation,
    root = !flow.sources.length ? continuation?.roots.find(value => value.flowId === flow.id) : undefined;
  if (!root || !continuation) return undefined;
  const history = await reversePlanAncestryIn(context, confirmedPlan), rows = [];
  for (const binding of root.positions) {
    const raw = plan.source.projectId ? await context.store.transportPlans.projects.version("position", binding.positionId, binding.expectedRevision)
      : await context.store.transportPlans.version("position", binding.positionId, binding.expectedRevision);
    if (!raw || raw.tenantId !== plan.tenantId || ("projectId" in raw ? raw.projectId !== plan.source.projectId || raw.contractId !== plan.orderId
      : plan.source.projectId !== null || raw.enterpriseId !== plan.enterpriseId || raw.orderId !== plan.orderId)
      || raw.location.kind !== "node" || !same(raw.location.node, segment.from)) planConflict("后继委托缺少原确认位置历史或准确节点");
    rows.push({ binding, position: raw, custody: reversePositionCustody(raw) });
  }
  if (rows.every(row => row.custody.enterpriseId === plan.enterpriseId && row.custody.receivingCommissionId === null)) return undefined;
  // 新承运方可以接受运输，但须保留实际保管方及其原答复，待双方实际交接后才能领用。
  const custodianEnterpriseId = rows[0]?.custody.enterpriseId;
  if (!custodianEnterpriseId || !commission.supplierEnterpriseId || commission.supplierEnterpriseId === commission.enterpriseId || commission.arrangement !== "delegated"
    || rows.some(row => row.custody.enterpriseId !== custodianEnterpriseId || !row.custody.receivingCommissionId))
    planConflict("本后继委托须对应同一原实际保管企业的完整批次，混合保管须先拆清准确范围");
  const cargo = rows.map(row => ({ lineId: row.position.lineId, unit: row.position.unit, quantity: row.binding.quantity }));
  if (new Set(commission.cargo.map(line => line.lineId)).size !== commission.cargo.length
    || commission.cargo.length !== new Set(cargo.map(line => line.lineId)).size
    || commission.cargo.some(line => cargo.some(value => value.lineId === line.lineId && value.unit !== line.unit)
      || compare(decimal(line.quantity), sumQuantity(cargo.filter(value => value.lineId === line.lineId), value => value.quantity)) !== 0))
    planConflict("原保管承接委托须与本后继批次逐位置完整分配量一致");
  const decision = continuation.custodyDecisions?.find(value => value.enterpriseId === custodianEnterpriseId), checker = workflow.dependencies.reverseTransport?.assertContinuationIn;
  if (!decision || !checker) planConflict("原双方后继与本保管企业明确接受尚未接通");
  await checker(context, confirmedPlan);
  const positions = [];
  for (const { binding, position, custody } of rows) {
    const original = await context.store.transportPlans.get("commission", custody.receivingCommissionId!);
    if (!original || original.id === commission.id || original.tenantId !== plan.tenantId || original.orderId !== plan.orderId
      || original.enterpriseId !== plan.enterpriseId || original.supplierEnterpriseId !== custodianEnterpriseId || !original.reverseExecution
      || !history.has(original.planId) || original.planId === plan.id || original.reverseExecution.pickupId !== plan.source.pickupId
      || original.reverseExecution.sourceHash !== plan.source.sourceHash || original.reverseExecution.flowId !== custody.receivingFlowId)
      planConflict("后继保管必须回链同次接回的原受托实收关系");
    await acceptedReverseCommissionIn(context, original, false);
    if (current) {
      const latest = plan.source.projectId ? await context.store.transportPlans.projects.get("position", position.id) : await context.store.transportPlans.get("position", position.id);
      if (!latest || latest.location.kind !== "node" || !same(latest.location.node, segment.from) || !same(reversePositionCustody(latest), custody)
        || compare(decimal(latest.quantity), decimal(binding.quantity)) < 0) planConflict("原保管量已变化，不能继续发出或接受该运输承接");
    }
    positions.push({ positionId: position.id, revision: binding.expectedRevision, lineId: position.lineId, unit: position.unit,
      quantity: quantity(decimal(binding.quantity)), node: segment.from, originalCommission: { id: original.id, version: original.version,
        acceptedRevision: original.reverseAcceptance!.revision, acceptanceOperationId: original.reverseAcceptance!.operationId } });
  }
  const facts = { requestId: continuation.requestId, requestRevision: continuation.requestRevision,
    agreementHash: continuation.agreementHash, enterpriseId: custodianEnterpriseId,
    decision: { operationId: decision.operationId, requestRevision: decision.requestRevision, preparationHash: decision.preparationHash }, positions };
  return custodianEnterpriseId === commission.supplierEnterpriseId
    ? ReverseCommissionCustody.parse({ ...facts, effect: "carry_original_custody_under_new_commission" })
    : ReverseCommissionHandover.parse({ ...facts, receiverEnterpriseId: commission.supplierEnterpriseId, effect: "await_bilateral_handover" });
}
export async function assertReverseCommissionCustodyIn(workflow: PlansWorkflow, context: PlansContext, commission: Commission, current: boolean) {
  const expected = await prepareReverseCommissionCustodyIn(workflow, context, commission, current);
  const continuation = expected?.effect === "carry_original_custody_under_new_commission" ? expected : undefined,
    handover = expected?.effect === "await_bilateral_handover" ? expected : undefined;
  if (!same(commission.reverseCustodyContinuation, continuation) || !same(commission.reverseCustodyHandover, handover))
    planConflict("原委托承接位置、保管决定、待交接企业或原接受引用已变化，须重新准备明确版本");
  // 运输范围只取得同方保管承接；跨企待交接不能伪装成领用依据。
  return continuation;
}

/** 双方确认只从原版本及原收据核对；自身已核实施可用准确前序重建确认来源，其他事实变化仍拒绝。 */
import { OrderSchema, type Order } from "../orders/contracts";
import { effectiveOrderAllocations, remainingDeliveryObligations } from "../orders/contract-obligations";
import { planConflict } from "../transport-plans/rules";
import type { TransportPlansRepository } from "../transport-plans/ports";
import type { Commission } from "../transport-plans/contracts";
import { TransportChangeAgreementSchema } from "./change-contracts";
import type { TransportChangeRequests } from "./changes";
import type { ExceptionsContext } from "./ports";
import { exceptionDenied } from "./context";
import { assertChangeCommissionCancellationIn } from "./change-commission-results";

const terms = TransportChangeAgreementSchema.omit({ customerDecision: true, executionStatus: true, contractExecution: true, commissionExecutions: true }).strip();
const orderBody = (order: Order) => {
  const { revision: _revision, updatedBy: _by, updatedAt: _at, gateProjection: _gate,
    contractAdjustments: _adjustments, returnedDeliveryTerminations: _terminations, ...body } = order; return body;
};
export async function confirmedTransportChangeIn(requests: TransportChangeRequests, context: ExceptionsContext, enterpriseId: string, id: string, write = false) {
  const workflow = requests.workflow, request = await workflow.get(context, "change_request", id), order = await workflow.order(context, request.orderId);
  await workflow.owner(context, order, enterpriseId, write ? "exceptions:confirm" : "exceptions:read", write);
  if (request.tenantId !== order.tenantId || request.enterpriseId !== order.enterpriseId || request.customerUserId !== order.customerUserId
    || (request.projectId ?? null) !== (order.projectScope?.projectId ?? null) || request.operatorEnterpriseId !== order.enterpriseId
    || request.requesterEnterpriseId !== null && request.requesterEnterpriseId !== order.enterpriseId
    || request.state !== "agreement_accepted" || !request.agreement || request.agreement.customerDecision?.decision !== "accept")
    planConflict("只有本合同责任企业与货主已确认的准确方案可进入实施");
  return confirmedTransportChangeFactsIn(requests, context, id);
}
/** 仅核已持有原申请的历史事实；公开入口须先核本企业或准确保管参加关系，不返回整单读取权。 */
export async function confirmedTransportChangeFactsIn(requests: TransportChangeRequests, context: ExceptionsContext, id: string) {
  const workflow = requests.workflow, request = await workflow.get(context, "change_request", id), order = await workflow.order(context, request.orderId);
  if (request.tenantId !== order.tenantId || request.enterpriseId !== order.enterpriseId || request.customerUserId !== order.customerUserId
    || (request.projectId ?? null) !== (order.projectScope?.projectId ?? null) || request.operatorEnterpriseId !== order.enterpriseId
    || request.requesterEnterpriseId !== null && request.requesterEnterpriseId !== order.enterpriseId
    || request.state !== "agreement_accepted" || request.agreement?.customerDecision?.decision !== "accept")
    planConflict("须有本合同责任企业与货主已确认的同一方案");
  const agreement = request.agreement!, acceptedRevision = agreement.sourceRevision + 2,
    currentHistory = await context.store.exceptions.version("change_request", id, request.revision),
    accepted = await context.store.exceptions.version("change_request", id, acceptedRevision),
    offered = await context.store.exceptions.version("change_request", id, agreement.sourceRevision + 1);
  if (!currentHistory || JSON.stringify(currentHistory) !== JSON.stringify(request) || !accepted || !offered
    || accepted.state !== "agreement_accepted" || offered.state !== "agreement_offered" || acceptedRevision > request.revision
    || accepted.updatedBy !== agreement.customerDecision!.by || offered.updatedBy !== agreement.offeredBy
    || accepted.customerUserId !== order.customerUserId || offered.customerUserId !== order.customerUserId
    || accepted.enterpriseId !== order.enterpriseId || offered.enterpriseId !== order.enterpriseId
    || accepted.tenantId !== order.tenantId || offered.tenantId !== order.tenantId
    || accepted.orderId !== order.id || offered.orderId !== order.id || accepted.projectId !== request.projectId || offered.projectId !== request.projectId
    || JSON.stringify(accepted.proposal) !== JSON.stringify(request.proposal) || JSON.stringify(offered.proposal) !== JSON.stringify(request.proposal)
    || JSON.stringify(accepted.agreement?.customerDecision) !== JSON.stringify(agreement.customerDecision)
    || JSON.stringify(terms.parse(accepted.agreement)) !== JSON.stringify(terms.parse(agreement))
    || JSON.stringify(terms.parse(offered.agreement)) !== JSON.stringify(terms.parse(agreement)) || agreement.customerDecision!.by !== order.customerUserId)
    planConflict("原双方确认缺少准确不可变版本，不能用当前文字代替签署依据");
  const offer = await context.store.exceptions.operation(agreement.offeredOperationId);
  if (offer.status !== "recorded" || offer.receipt.operationId !== agreement.offeredOperationId || offer.receipt.action !== "offer_change_agreement"
    || offer.receipt.tenantId !== order.tenantId || offer.receipt.enterpriseId !== order.enterpriseId || offer.receipt.actorEnterpriseId !== order.enterpriseId
    || offer.receipt.orderId !== order.id || offer.receipt.requesterUserId !== order.customerUserId || offer.receipt.actorId !== agreement.offeredBy
    || offer.receipt.records.length !== 1 || offer.receipt.records[0].kind !== "change_request" || offer.receipt.records[0].id !== id
    || offer.receipt.records[0].revision !== offered.revision || offer.receipt.records[0].state !== "agreement_offered")
    planConflict("原企业方案缺少相符的原操作收据");
  if (agreement.customerDecision!.operationId) {
    const decision = await context.store.exceptions.operation(agreement.customerDecision!.operationId);
    if (decision.status !== "recorded" || decision.receipt.operationId !== agreement.customerDecision!.operationId || decision.receipt.action !== "decide_change_agreement"
      || decision.receipt.tenantId !== order.tenantId || decision.receipt.enterpriseId !== order.enterpriseId || decision.receipt.actorEnterpriseId !== null
      || decision.receipt.orderId !== order.id || decision.receipt.requesterUserId !== order.customerUserId || decision.receipt.actorId !== order.customerUserId
      || decision.receipt.records.length !== 1 || decision.receipt.records[0].kind !== "change_request" || decision.receipt.records[0].id !== id
      || decision.receipt.records[0].revision !== accepted.revision || decision.receipt.records[0].state !== "agreement_accepted")
      planConflict("原货主确认缺少准确本人操作收据");
  }
  const original = await context.store.orders.version("order", order.id, agreement.impact.orderRevision);
  if (!original) exceptionDenied("原双方确认所引合同历史缺失");
  const baselineOrder = OrderSchema.parse(original);
  if (JSON.stringify(orderBody(order)) !== JSON.stringify(orderBody(baselineOrder))) planConflict("原合同条款或主体已变化，须重新核定方案");
  const sameTerminations = JSON.stringify(order.returnedDeliveryTerminations ?? []) === JSON.stringify(baselineOrder.returnedDeliveryTerminations ?? []),
    sameAdjustments = JSON.stringify(order.contractAdjustments ?? []) === JSON.stringify(baselineOrder.contractAdjustments ?? []);
  if (order.revision !== baselineOrder.revision) {
    const reference = agreement.contractExecution;
    if (reference?.returnedDelivery) {
      remainingDeliveryObligations(order);
      const terminations = order.returnedDeliveryTerminations ?? [], term = terminations.at(-1);
      if (!sameAdjustments || request.proposal.kind !== "terminate_returned_delivery" || reference.orderId !== order.id || reference.orderRevision !== order.revision
        || !term || term.id !== reference.adjustmentId || term.operationId !== reference.operationId || term.requestId !== id
        || term.requestRevision !== reference.requestRevision || term.agreementHash !== agreement.previewHash || term.previousOrderRevision !== baselineOrder.revision
        || term.resultOrderRevision !== order.revision || JSON.stringify(term.returnedDelivery) !== JSON.stringify(reference.returnedDelivery)
        || JSON.stringify(terminations.slice(0, -1)) !== JSON.stringify(baselineOrder.returnedDeliveryTerminations ?? []))
        planConflict("合同后继版本不是本方案已核的原交付终止结果");
      return { request, order, agreement, baselineOrder };
    }
    const adjustments = order.contractAdjustments ?? [], adjustment = adjustments[adjustments.length - 1];
    effectiveOrderAllocations(order);
    if (!sameTerminations || !reference || reference.orderId !== order.id || reference.orderRevision !== order.revision || !adjustment
      || adjustment.id !== reference.adjustmentId || adjustment.operationId !== reference.operationId || adjustment.requestId !== id
      || adjustment.requestRevision !== reference.requestRevision || adjustment.agreementHash !== agreement.previewHash
      || adjustment.previousOrderRevision !== baselineOrder.revision || adjustment.resultOrderRevision !== order.revision
      || JSON.stringify(adjustments.slice(0, -1)) !== JSON.stringify(baselineOrder.contractAdjustments ?? []))
      planConflict("合同后继版本不是本方案已核的原数量调整，不能借旧确认新增实施");
  } else if (!sameAdjustments || !sameTerminations)
    planConflict("原合同同修订的调整历史不符");
  return { request, order, agreement, baselineOrder };
}
export async function confirmedTransportChangeBasisIn(requests: TransportChangeRequests, context: ExceptionsContext,
  confirmation: Awaited<ReturnType<typeof confirmedTransportChangeIn>>) {
  const { request, order, agreement, baselineOrder } = confirmation, originals = new Map<string, Commission>(), operations = new Set<string>();
  for (const reference of agreement.commissionExecutions ?? []) {
    if (originals.has(reference.commissionId) || operations.has(reference.operationId)) exceptionDenied("原方案包含重复的委托取消来源");
    await assertChangeCommissionCancellationIn(context, order, request, reference);
    const source = await context.store.transportPlans.version("commission", reference.commissionId, reference.sourceRevision);
    if (!source) exceptionDenied("原委托取消前版本缺失");
    originals.set(reference.commissionId, source); operations.add(reference.operationId);
  }
  // 只替换本方案有原收据证明的取消前版本；当前货物/预留/冻结和其他委托仍按真实仓储读取。
  const repository = context.store.transportPlans, records: TransportPlansRepository["records"] = async (orderId, kind) => {
    const values = await repository.records(orderId, kind);
    return values.map(value => kind === "commission" && orderId === order.id && originals.has(value.id) ? originals.get(value.id)! : value) as typeof values;
  }, plans = new Proxy(repository, { get(target, property) { const value = property === "records" ? records : Reflect.get(target, property, target); return typeof value === "function" ? value.bind(target) : value; } }),
    store = new Proxy(context.store, { get(target, property) { const value = property === "transportPlans" ? plans : Reflect.get(target, property, target); return typeof value === "function" ? value.bind(target) : value; } });
  const baseline = await requests.previewIn({ ...context, store }, baselineOrder, request.proposal);
  if (baseline.basisHash !== agreement.impact.basisHash) planConflict("原合同、计划、运输或货物事实已变化，不能沿旧确认继续实施");
  return requests.previewIn(context, order, request.proposal);
}

/** 原合同的有效数量从不可变签约量和追加调整重建；实施只参加调用者原事务，并回链同一原操作。 */
import { randomUUID } from "node:crypto";
import { DemandSchema, DemandShareSchema, OrderSchema, type Order } from "./contracts";
import { ConfirmedContractQuantityChange, ConfirmedReturnedDeliveryTermination, ContractAdjustmentResultReference, ContractQuantityChangeReference,
  OrderContractAdjustment, OrderReturnedDeliveryTermination } from "./contract-adjustment-contracts";
import { expectedOrderRevision, orderConflict, orderDenied, type OrdersWorkflow } from "./context";
import type { OrdersContext } from "./ports";
import { effectiveOrderAllocations, reduceOrderAllocationLines, remainingDeliveryObligations } from "./contract-obligations";
import { TransportProjectSchema } from "./project-contracts";
import { projectPartialReleaseIssue, releasedProjectAllocations } from "./project-contract-release";
import { validateProjectShareTree } from "./project-rules";

export class OrdersContractAdjustments {
  constructor(readonly workflow: OrdersWorkflow) {}
  get connected() { return Boolean(this.workflow.dependencies.contractChanges); }
  get projectReleaseConnected() { return Boolean(this.workflow.dependencies.contractChanges?.assertReleaseIn); }
  async applyIn(context: OrdersContext, enterpriseId: string, input: ContractQuantityChangeReference, operationId: string, evidence: string) {
    const reference = ContractQuantityChangeReference.parse(input);
    this.workflow.context(context.principal, context); await this.workflow.enterprise(context, enterpriseId, "orders:manage", true);
    if (!this.workflow.dependencies.contractChanges) orderConflict("原已确认变更来源尚未接通，不能实施合同调整");
    const observed = await this.workflow.get(context, "order", reference.orderId);
    if (observed.enterpriseId !== enterpriseId || observed.kind !== "transport" || observed.state !== "customer_confirmed" || !observed.acceptedQuote)
      orderDenied("合同数量调整须由本运输合同的真实责任企业办理");
    // 与原成交/项目货物动作采用相同锁序，读源和订单CAS留在原Native，不嵌套执行器。
    if (observed.projectScope) await context.store.orders.lockProject(observed.projectScope.projectId);
    await context.store.orders.lockShare(observed.shareId);
    const order = await this.workflow.get(context, "order", reference.orderId); expectedOrderRevision(order, reference.orderRevision);
    if ([...(order.contractAdjustments ?? []), ...(order.returnedDeliveryTerminations ?? [])].some(value => value.requestId === reference.requestId))
      orderConflict("本申请已经形成原合同调整，请核对原操作结果");
    const originalSource = await this.workflow.dependencies.contractChanges!.readIn(context, reference),
      source = originalSource.kind === "terminate_returned_delivery" ? ConfirmedReturnedDeliveryTermination.parse(originalSource) : ConfirmedContractQuantityChange.parse(originalSource);
    if (source.tenantId !== order.tenantId || source.enterpriseId !== order.enterpriseId || source.orderId !== order.id || source.customerUserId !== order.customerUserId
      || source.orderRevision !== order.revision || source.requestId !== reference.requestId || source.requestRevision !== reference.requestRevision
      || source.agreementHash !== reference.agreementHash || source.customerConfirmation.by !== order.customerUserId)
      orderConflict("原双方确认不对应本次准确合同、申请与方案版本");
    if (source.kind === "terminate_returned_delivery") return this.terminateReturnedDeliveryIn(context, order, source, operationId, evidence);
    const releaseSource = source.projectRelease, project = releaseSource ? await context.store.orders.project(releaseSource.projectId) : undefined,
      share = releaseSource ? await this.workflow.get(context, "share", releaseSource.sourceShareId) : undefined;
    if (Boolean(order.projectScope) !== Boolean(releaseSource)) orderConflict("项目合同解除须同时核原成交份额和共同货物范围");
    if (releaseSource && !this.projectReleaseConnected) orderConflict("原项目解除收据参加者未接，不能形成不可核的重订份额");
    if (releaseSource && (!project || !share || project.id !== order.projectScope?.projectId || project.tenantId !== order.tenantId
      || project.revision !== releaseSource.projectRevision || share.id !== order.shareId || share.revision !== releaseSource.sourceShareRevision
      || share.state !== "accepted" || share.orderId !== order.id || share.acceptedQuoteId !== order.quoteId || !share.projectScope))
      orderConflict("原项目或成交份额已变化，不能沿旧确认释放重订量");
    const releasedShare = releaseSource ? { projectId: project!.id, projectRevision: project!.revision + 1, shareId: randomUUID(), shareRevision: 1 } : undefined;
    const adjustment = OrderContractAdjustment.parse({ ...OrderContractAdjustment.omit({ id: true, operationId: true, previousOrderRevision: true,
      resultOrderRevision: true, status: true, appliedBy: true, appliedAt: true, evidence: true }).strip().parse(source),
      id: randomUUID(), operationId, previousOrderRevision: order.revision, resultOrderRevision: order.revision + 1, status: "effective",
      appliedBy: context.access.userId, appliedAt: this.workflow.clock().toISOString(), evidence, ...(releasedShare ? { releasedShare } : {}) });
    const remaining = reduceOrderAllocationLines(effectiveOrderAllocations(order), adjustment.lines);
    const issue = releaseSource && projectPartialReleaseIssue(order, remaining);
    if (issue) orderConflict(issue);
    if (Date.parse(adjustment.customerConfirmation.at) > Date.parse(adjustment.appliedAt)
      || Date.parse(adjustment.enterpriseConfirmation.at) > Date.parse(adjustment.customerConfirmation.at)) orderConflict("原双方确认与合同实施时间不符");
    const value = OrderSchema.parse({ ...order, ...this.workflow.stamp(context, order), gateProjection: null,
      contractAdjustments: [...(order.contractAdjustments ?? []), adjustment] });
    effectiveOrderAllocations(value);
    const result = ContractAdjustmentResultReference.parse({ orderId: value.id, orderRevision: value.revision, adjustmentId: adjustment.id,
      requestId: source.requestId, requestRevision: source.requestRevision, agreementHash: source.agreementHash, ...(releasedShare ? { releasedShare } : {}) });
    await context.store.orders.save({ kind: "order", value }, order.revision);
    if (releasedShare) {
      const shares = await context.store.orders.projectShares(project!.id), orders = await context.store.orders.projectOrders(project!.id);
      const child = DemandShareSchema.parse({ ...this.workflow.stamp(context), id: releasedShare.shareId, demandId: order.demandId,
        parentShareId: share!.id, projectScope: share!.projectScope, allocations: releasedProjectAllocations(adjustment.lines), state: "open", acceptedQuoteId: null, orderId: null,
        confirmedBy: context.access.userId, confirmationEvidence: evidence, releasedContract: { ...result, operationId } }),
        nextProject = TransportProjectSchema.parse({ ...project!, ...this.workflow.stamp(context, project), state: "partially_contracted", evidence });
      // 原成交父节点、合同和项目货物保持；只追加有据的重订子份额，外层原收据失败会一起回滚。
      validateProjectShareTree(nextProject, [...shares, child], orders.map(current => current.id === value.id ? value : current));
      await context.store.orders.save({ kind: "share", value: child }, 0);
      await context.store.orders.saveProject(nextProject, project!.revision);
      const demand = await this.workflow.get(context, "demand", order.demandId);
      if (demand.requesterUserId !== order.customerUserId || demand.id !== project!.demandId || demand.state === "withdrawn") orderConflict("原货源及客户关系已变化");
      await context.store.orders.save({ kind: "demand", value: DemandSchema.parse({ ...demand, ...this.workflow.stamp(context, demand), state: "partially_accepted" }) }, demand.revision);
    }
    return result;
  }

  private async terminateReturnedDeliveryIn(context: OrdersContext, order: Order, source: ConfirmedReturnedDeliveryTermination, operationId: string, evidence: string) {
    const { orderRevision: _sourceRevision, ...basis } = source, stamp = this.workflow.stamp(context, order),
      term = OrderReturnedDeliveryTermination.parse({ ...basis, id: randomUUID(), operationId, previousOrderRevision: order.revision,
        resultOrderRevision: stamp.revision, status: "effective", appliedBy: context.access.userId, appliedAt: stamp.updatedAt, evidence }),
      changed = OrderSchema.parse({ ...order, ...stamp, returnedDeliveryTerminations: [...(order.returnedDeliveryTerminations ?? []), term] });
    remainingDeliveryObligations(changed);
    await context.store.orders.save({ kind: "order", value: changed }, order.revision);
    return ContractAdjustmentResultReference.parse({ orderId: changed.id, orderRevision: changed.revision, adjustmentId: term.id,
      requestId: term.requestId, requestRevision: term.requestRevision, agreementHash: term.agreementHash, returnedDelivery: term.returnedDelivery });
  }
}

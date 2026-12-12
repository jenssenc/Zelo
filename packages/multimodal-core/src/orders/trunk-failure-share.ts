/** 原成团条件解除后的唯一重订份额；签约父份额和项目货源保留，不混用事后双签减量来源。 */
import { compare, decimal, exact } from "../billing/decimal";
import { MultimodalError } from "../contracts";
import type { DemandShare, Order } from "./contracts";
import type { TransportProject } from "./project-contracts";
import { effectiveOrderAllocations } from "./contract-obligations";
import { ReleasedTrunkConditionReference } from "./trunk-failure-contracts";

export function assertTrunkReleasedShare(project: TransportProject, parent: DemandShare, child: DemandShare, orders: readonly Order[]) {
  const reference = ReleasedTrunkConditionReference.parse(child.releasedTrunkCondition), order = orders.find(value => value.id === reference.orderId), release = order?.trunkFailureRelease;
  if ("releasedContract" in child && Boolean(child.releasedContract) || !order || !release || order.state !== "cancelled" || parent.state !== "accepted" || parent.orderId !== order.id
    || child.parentShareId !== parent.id || parent.id !== release.sourceShareId || parent.revision !== release.sourceShareRevision
    || order.tenantId !== project.tenantId || order.shareId !== parent.id || order.projectScope?.projectId !== project.id
    || order.quoteId !== parent.acceptedQuoteId || reference.operationId !== release.operationId || reference.orderRevision !== release.resultOrderRevision
    || reference.projectId !== project.id || project.revision < reference.projectRevision || reference.projectRevision !== release.source.projectRevision + 1
    || reference.shareId !== child.id || child.revision < reference.shareRevision || child.createdBy !== release.appliedBy || child.createdAt !== release.appliedAt
    || JSON.stringify(release.releasedShare) !== JSON.stringify(reference) || effectiveOrderAllocations(order).some(line => compare(decimal(line.quantity), exact(0n)) !== 0)
    || release.source.cargo.length !== parent.allocations.length || release.source.cargo.some(line => !parent.allocations.some(value => value.lineId === line.lineId
      && value.unit === line.unit && compare(decimal(value.quantity), decimal(line.quantity)) === 0)))
    throw new MultimodalError("state_conflict", "重订份额缺少同一原成团条件解除、完整货物范围或准确历史结果");
}

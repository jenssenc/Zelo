/** 重订份额保留原成交父节点；只接受整份未开始合同的真实解除结果，不重开原合同或新增货源。 */
import { compare, decimal, exact } from "../billing/decimal";
import { MultimodalError } from "../contracts";
import type { DemandShare, Order } from "./contracts";
import type { TransportProject } from "./project-contracts";
import { ProjectReleasedContractReference } from "./contract-adjustment-contracts";
import { effectiveOrderAllocations } from "./contract-obligations";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function assertReleasedProjectShare(project: TransportProject, parent: DemandShare, child: DemandShare, orders: readonly Order[]) {
  const reference = ProjectReleasedContractReference.parse(child.releasedContract), order = orders.find(value => value.id === reference.orderId),
    adjustment = order?.contractAdjustments?.find(value => value.id === reference.adjustmentId), source = adjustment?.projectRelease, result = adjustment?.releasedShare;
  if (parent.state !== "accepted" || parent.orderId !== reference.orderId || child.parentShareId !== parent.id || !order || !adjustment || !source || !result
    || order.tenantId !== project.tenantId || order.shareId !== parent.id || order.projectScope?.projectId !== project.id
    || order.quoteId !== parent.acceptedQuoteId || order.revision < reference.orderRevision || adjustment.operationId !== reference.operationId
    || adjustment.requestId !== reference.requestId || adjustment.requestRevision !== reference.requestRevision || adjustment.agreementHash !== reference.agreementHash
    || adjustment.resultOrderRevision !== reference.orderRevision || source.projectId !== project.id || source.sourceShareId !== parent.id
    || source.sourceShareRevision !== parent.revision || source.projectRevision + 1 !== result.projectRevision || result.projectId !== project.id
    || result.shareId !== child.id || result.shareRevision !== 1 || child.revision < result.shareRevision || project.revision < result.projectRevision
    || !reference.releasedShare || JSON.stringify(reference.releasedShare) !== JSON.stringify(result) || !adjustment.noExternalCommitmentsEvidence
    || child.createdBy !== adjustment.appliedBy || Date.parse(child.createdAt) < Date.parse(adjustment.appliedAt))
    conflict("重订份额缺少对应原合同、真实解除及准确结果版本");
  if (adjustment!.lines.length !== parent.allocations.length || adjustment!.lines.some(line => {
    const original = parent.allocations.find(value => value.lineId === line.lineId && value.unit === line.unit);
    return !original || compare(decimal(line.previousQuantity), decimal(original.quantity)) !== 0
      || compare(decimal(line.quantity), exact(0n)) !== 0 || compare(decimal(line.receivedQuantity), exact(0n)) !== 0;
  }) || effectiveOrderAllocations(order!).some(line => compare(decimal(line.quantity), exact(0n)) !== 0))
    conflict("本重订份额只支持已核整份未开始合同解除，不能释放已履行或仍有效的合同量");
}

/** 项目重订仅接受整份未开始合同解除；逐项核原单据、占用及上下段承诺，不把缺来源解释为未执行。 */
import { compare, decimal, exact } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import { ProjectContractReleaseSource } from "../orders/contract-adjustment-contracts";
import { planConflict } from "../transport-plans/rules";
import type { ProjectTransferSnapshot } from "../transport-plans/project-execution-contracts";
import type { TransportChangeAgreement, TransportChangeImpact } from "./change-contracts";
import type { ExceptionsContext } from "./ports";
import type { TransportChangeRequests } from "./changes";

export async function projectContractReleaseSourceIn(requests: TransportChangeRequests, context: ExceptionsContext, order: Order,
  agreement: TransportChangeAgreement, current: TransportChangeImpact) {
  const project = await requests.workflow.project(context, order), allocations = effectiveOrderAllocations(order);
  if (!agreement.noExternalCommitmentsEvidence) planConflict("项目解除重订须在双方原方案中明确本合同无外部已订资源的核查依据，未接观察不能视为没有占用");
  if (!project || current.projectId !== project.id || current.projectRevision !== project.revision || agreement.impact.projectId !== project.id
    || agreement.impact.projectRevision !== project.revision || agreement.obligations.length !== allocations.length
    || agreement.obligations.some(line => !allocations.some(value => value.lineId === line.lineId && value.unit === line.unit)
      || compare(decimal(line.remainingContracted), exact(0n)) !== 0 || compare(decimal(line.alreadyReceived), exact(0n)) !== 0)
    || current.cargo.some(line => compare(decimal(line.received), exact(0n)) !== 0) || current.activeCommitments || current.frozenPositions)
    planConflict("项目重订须整份未开始合同解除；已实收、部分减量或未决委托须先沿原处置办理");
  const share = await context.store.orders.get("share", order.shareId);
  if (!share || share.tenantId !== order.tenantId || share.state !== "accepted" || share.orderId !== order.id || share.acceptedQuoteId !== order.quoteId
    || share.projectScope?.projectId !== project.id) planConflict("原成交份额和项目合同关系不完整");
  const bills = await context.store.waybills.waybills({ orderId: order.id });
  if (bills.some(value => value.tenantId !== order.tenantId || value.orderId !== order.id || value.occurrences.length
    || !["cancelled", "deleted"].includes(value.state))) planConflict("本合同仍有原运单或执行事实，须先核原号及实际处置");
  const capacities = (await Promise.all(bills.map(value => context.store.waybills.capacities({ waybillId: value.id })))).flat();
  if (capacities.some(value => value.tenantId !== order.tenantId || value.state !== "released")) planConflict("本合同原运输占用尚未实际释放");
  const repository = context.store.transportPlans.projects, positions = await repository.records(project.id, "position"),
    movements = await repository.records(project.id, "movement"), reservations = await repository.records(project.id, "reservation"),
    holds = await repository.records(project.id, "hold"), promises = (transfer: ProjectTransferSnapshot | undefined) => Boolean(transfer
      && [transfer.source.orderId, transfer.receiver.orderId].includes(order.id));
  if ([...positions, ...movements, ...reservations, ...holds].some(value => value.tenantId !== order.tenantId || value.projectId !== project.id))
    planConflict("原项目数量及承诺来源范围不符");
  if (positions.some(value => value.contractId === order.id) || movements.some(value => value.contractId === order.id || promises(value.projectTransfer))
    || reservations.some(value => value.contractId === order.id && value.state !== "released")
    || holds.some(value => value.state === "frozen" && (value.contractId === order.id || promises(value.projectTransfer))))
    planConflict("原合同已有实物或上下段交接承诺，不能以未开始解除释放重订份额");
  return ProjectContractReleaseSource.parse({ projectId: project.id, projectRevision: project.revision,
    sourceShareId: share!.id, sourceShareRevision: share!.revision });
}

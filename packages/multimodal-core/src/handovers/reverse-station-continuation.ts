/** 只匹配原已核执行范围与原实收存储的位置；调用者仍须核企业权限、库存、作业和唯一收据。 */
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";
import type { ReverseCargoContext, ReverseCargoLedger } from "../transport-plans/reverse-cargo";
import type { ReverseExecutionScope } from "../transport-plans/reverse-execution-scope";
import type { StationStay } from "./station-contracts";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function reverseStationLoadPositions(stay: StationStay, scope: ReverseExecutionScope): ReadonlySet<string> {
  const transfer = stay.reverseTransfer;
  if (!transfer || stay.projectTransfer || stay.tenantId !== scope.order.tenantId || stay.orderId !== scope.order.id
    || stay.operatorEnterpriseId !== scope.executorEnterpriseId || transfer.receiverEnterpriseId !== scope.executorEnterpriseId
    || transfer.receiver.orderId !== scope.order.id || transfer.receiver.projectId !== (scope.project?.id ?? null)
    || transfer.receiver.pickupId !== scope.reference.pickupId || transfer.receiver.sourceHash !== scope.reference.sourceHash
    || stay.node.id !== scope.segment.from.id || stay.node.version !== scope.segment.from.version) return new Set();
  if (same(transfer.receiver, scope.reference)) return new Set(stay.positionIds);
  const continuation = scope.custodyContinuation;
  if (!continuation || continuation.enterpriseId !== stay.operatorEnterpriseId || !transfer.receiver.commission
    || transfer.receiver.commission.id !== stay.receiverCommissionId) return new Set();
  // 新委托已经由原执行参加者核过双方方案、保管接受和原委托历史；这里只消费准确旧位置交集。
  return new Set(continuation.positions.filter(binding => stay.positionIds.includes(binding.positionId)
    && binding.node.id === stay.node.id && binding.node.version === stay.node.version
    && same(binding.originalCommission, transfer.receiver.commission)).map(binding => binding.positionId));
}

/** 原场站仍实际保管存储；新企业双签接管后，可由该场站沿准确原位置完成其已预留运单的装车。 */
export async function reverseStationLoadPositionsIn(context: ReverseCargoContext, cargo: ReverseCargoLedger, stay: StationStay,
  scope: ReverseExecutionScope): Promise<ReadonlySet<string>> {
  const direct = reverseStationLoadPositions(stay, scope);
  if (direct.size) return direct;
  const transfer = stay.reverseTransfer, pending = scope.commission?.reverseCustodyHandover;
  if (!transfer || stay.projectTransfer || !pending || stay.state !== "received"
    || stay.tenantId !== scope.order.tenantId || stay.orderId !== scope.order.id
    || transfer.receiverEnterpriseId !== stay.operatorEnterpriseId
    || pending.receiverEnterpriseId !== scope.executorEnterpriseId || !transfer.receiver.commission
    || stay.receiverCommissionId !== transfer.receiver.commission.id
    || transfer.receiver.orderId !== scope.order.id || transfer.receiver.projectId !== (scope.project?.id ?? null)
    || transfer.receiver.pickupId !== scope.reference.pickupId || transfer.receiver.sourceHash !== scope.reference.sourceHash
    || stay.node.id !== scope.segment.from.id || stay.node.version !== scope.segment.from.version) return new Set();
  const facts = await cargo.factsIn(context, scope), lineage = await cargo.lineageIn(context, scope, facts), allowed = new Set<string>();
  for (const position of facts.positions) {
    const rootId = cargo.rootPositionId(scope, position.id, lineage), binding = pending.positions.find(row => row.positionId === rootId);
    const stationSource = stay.positionIds.some(id => {
      const source = lineage.get(position.id)?.nodeHandoverSources?.get(id);
      return source?.enterpriseId === stay.operatorEnterpriseId && same(source.commission, transfer.receiver.commission)
        && source.node.id === stay.node.id && source.node.version === stay.node.version;
    });
    if (!rootId || position.id === rootId || !binding || !stationSource
      || position.location.kind !== "node" || position.location.node.id !== stay.node.id || position.location.node.version !== stay.node.version
      || position.lineId !== binding.lineId || position.unit !== binding.unit) continue;
    const custody = reversePositionCustody(position);
    if (custody.enterpriseId !== scope.executorEnterpriseId || custody.receivingCommissionId !== scope.commission!.id
      || custody.receivingFlowId !== scope.flow.id) continue;
    cargo.owns(scope, position); allowed.add(position.id);
  }
  return allowed;
}

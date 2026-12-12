/** 普通表单只绑定已读取的原修订及用户明确填写的未来安排；数量保持原字符串，不补量、合并或释放。 */
import { PreviewTransportChange, type TransportChangeProposal } from "../../src/exceptions/change-contracts";
import type { ReversePlanChangePreparation } from "../../src/exceptions/reverse-plan-preparation-contracts";
import type { ReversePlanChangeProposal } from "../../src/exceptions/reverse-plan-change-contracts";

export type ReversePlanProposalInput = ReturnType<typeof PreviewTransportChange.parse>;
export interface ReversePlanProposalValues {
  kind: "reroute" | "rebatch" | "delay";
  requestedArrivalAt?: string;
  description: string;
  evidence: string;
  segments: ReversePlanChangeProposal["segments"];
  flows: ReversePlanChangeProposal["flows"];
  roots: { flowId: string; positions: { positionId: string; quantity: string }[] }[];
  pending: { positionId: string; destination: "future_flow" | "original_terminal" }[];
  receiver: ReversePlanChangeProposal["receiver"];
}

export function reversePlanProposalInput(source: ReversePlanChangePreparation, values: ReversePlanProposalValues): ReversePlanProposalInput {
  const proposal: TransportChangeProposal = { kind: values.kind, lineIds: source.cargo.map(line => line.lineId), waybillId: null,
    targetNode: values.kind === "reroute" ? values.receiver.node : null, requestedArrivalAt: values.kind === "delay" ? values.requestedArrivalAt ?? null : null,
    proposedCarrierEnterpriseId: null, requestedCargo: [], description: values.description, evidence: values.evidence,
    reversePlan: { sourcePlan: source.sourcePlan, segments: values.segments, flows: values.flows, receiver: values.receiver,
      roots: (values.roots ?? []).map(root => ({ flowId: root.flowId, positions: (root.positions ?? []).map(position => {
        const original = source.positions.find(value => value.id === position.positionId);
        if (!original) throw new Error("后继节点分配须选择本次读取的真实原位置");
        return { positionId: original.id, expectedRevision: original.revision, quantity: position.quantity };
      }) })),
      pending: source.pending.map(original => {
        const selections = (values.pending ?? []).filter(value => value.positionId === original.id);
        if (selections.length !== 1 || !selections[0].destination) throw new Error("须逐位置明确保留原运单的实际去向");
        return { positionId: original.id, expectedRevision: original.revision, waybillId: original.waybillId,
          expectedWaybillRevision: original.waybillRevision, quantity: original.quantity, destination: selections[0].destination };
      }) } };
  return PreviewTransportChange.parse({ orderId: source.orderId, expectedOrderRevision: source.orderRevision, proposal });
}

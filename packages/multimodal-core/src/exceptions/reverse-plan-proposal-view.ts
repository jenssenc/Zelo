/** 客户与企业共用已获权原方案的完整展示；只格式化本版本字段，不读取新事实、复算货量或把待办当作已完成。 */
import type { ReversePlanChangeImpact, ReversePlanChangeProposal } from "./reverse-plan-change-contracts";

export interface ReversePlanProposalViewItem { id: string; title: string; detail: string }
const node = (value: { id: string; version: number }) => `${value.id} v${value.version}`;
const cargo = (values: readonly { lineId: string; quantity: string; unit: string }[]) => values.map(value => `${value.lineId}：${value.quantity} ${value.unit}`).join("；");
const modes = { road: "公路", rail: "铁路", water: "水路", air: "航空" } as const;
const states = { loaded: "已装待发", departed: "在途", arrived: "已到待交接" } as const;

export function reversePlanProposalViewItems(proposal: ReversePlanChangeProposal, impact?: ReversePlanChangeImpact): ReversePlanProposalViewItem[] {
  const items: ReversePlanProposalViewItem[] = [{ id: "reverse-source", title: "本版本完整逆向后继方案",
    detail: `原计划 ${proposal.sourcePlan.planId} v${proposal.sourcePlan.planVersion}，确认修订 ${proposal.sourcePlan.confirmedRevision}；原实际接回 ${proposal.sourcePlan.pickupId}。方案确认不代替占用解除、保管接续或新计划实施。` },
  { id: "reverse-receiver", title: "拟最终接收地点与接收人", detail: `${node(proposal.receiver.node)}；${proposal.receiver.name}；${proposal.receiver.authorityEvidence}` }];
  for (const segment of proposal.segments) items.push({ id: `reverse-segment-${segment.id}`, title: `新运输段：${segment.title}`,
    detail: `${modes[segment.mode]}；${node(segment.from)} → ${node(segment.to)}；最早 ${segment.departureFrom}，最晚 ${segment.departureUntil}，到达截止 ${segment.arrivalUntil}；${segment.handlingEvidence}` });
  for (const flow of proposal.flows) items.push({ id: `reverse-flow-${flow.id}`, title: `新计划批次：${flow.title}`,
    detail: `运输段 ${proposal.segments.find(value => value.id === flow.segmentId)?.title ?? flow.segmentId}；${cargo(flow.cargo)}；${flow.sources.length
      ? flow.sources.map(source => `前序 ${proposal.flows.find(value => value.id === source.flowId)?.title ?? source.flowId}：${cargo(source.cargo)}`).join("；")
      : "按下列原节点位置分配，不再次首接"}` });
  for (const root of proposal.roots) for (const position of root.positions) {
    const original = impact?.positions.find(value => value.id === position.positionId);
    items.push({ id: `reverse-root-${root.flowId}-${position.positionId}`, title: `节点分配：${proposal.flows.find(value => value.id === root.flowId)?.title ?? root.flowId}`,
      detail: `原位置 ${position.positionId}，修订 ${position.expectedRevision}；分配 ${position.quantity}${original ? ` ${original.unit}；${node(original.node)}；保管企业 ${original.custodianEnterpriseId}；原位置量 ${original.quantity}，可用 ${original.available}，预留 ${original.reserved}，冻结 ${original.frozen}` : "；原位置影响快照未提供"}。` });
  }
  for (const position of proposal.pending) {
    const original = impact?.pending.find(value => value.id === position.positionId);
    items.push({ id: `reverse-pending-${position.positionId}`, title: "保留原运单及在途去向",
      detail: `原运单 ${position.waybillId}，修订 ${position.expectedWaybillRevision}；原位置 ${position.positionId}，修订 ${position.expectedRevision}；${position.quantity}${original
        ? ` ${original.unit}；${states[original.state]}；保管企业 ${original.custodianEnterpriseId}；原到达节点 ${node(original.to)}；冻结 ${original.frozen}` : "；原实物影响快照未提供"}；${position.destination === "future_flow"
        ? "先沿原运单实到并完成原交接，再供新段领用，当前不算节点库存"
        : "沿原末段及原已确认接收人办理最终退回，实际接收前不算退回完成"}。` });
  }
  if (impact) {
    for (const release of impact.requiredReleases) items.push({ id: `reverse-release-${release.kind}-${release.id}`, title: "本版本待分别解除的原占用",
      detail: `${({ cargo_reservation: "货物预留", capacity: "运单容量", commission: "原委托" } as const)[release.kind]} ${release.id}，修订 ${release.revision}；本方案未记录解除结果。` });
    for (const positionId of impact.requiredCustodyContinuations) items.push({ id: `reverse-custody-${positionId}`, title: "原保管接续待核",
      detail: `原位置 ${positionId} 须核真实保管企业及原接受委托的后继依据；方案确认不转移保管权。` });
  }
  return items;
}

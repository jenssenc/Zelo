/** 草稿只保留同一作者的整趟材料；校验来源摘要和状态关系，不决定运输事实或当前授权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { TransportEventDraft, TransportEventSource } from "./contracts";
import { planConflict } from "../../transport-plans/rules";

export function assertTransportEventSource(input: unknown) {
  const source = TransportEventSource.parse(input), { sourceHash: _hash, ...facts } = source;
  if (requestFingerprint(facts) !== source.sourceHash || !source.affected.some(value => value.id === source.selectedWaybillId)
    || new Set(source.affected.map(value => value.id)).size !== source.affected.length
    || source.affected.some((value, index) => index > 0 && source.affected[index - 1].id.localeCompare(value.id) >= 0))
    planConflict("物流材料缺少准确完整的原趟次来源摘要");
  for (const value of source.affected) {
    if ((value.projectId === null) !== (value.projectRevision === null) || new Set(value.cargo.map(line => line.lineId)).size !== value.cargo.length
      || value.reverseExecution && (value.reverseExecution.orderId !== value.orderId || value.reverseExecution.projectId !== value.projectId
        || value.reverseExecution.planId !== value.planId || value.reverseExecution.planVersion !== value.planVersion))
      planConflict("物流材料的原合同、项目或实际货物分配不完整");
  }
  return source;
}
export function assertTransportEventDraft(input: unknown) {
  const value = TransportEventDraft.parse(input), source = assertTransportEventSource(value.source), submission = value.submission;
  if (value.tenantId !== source.tenantId || value.enterpriseId !== source.enterpriseId || Date.parse(value.createdAt) > Date.parse(value.updatedAt)
    || value.state === "draft" && (value.verification !== "pending" || submission || value.withdrawnAt || value.withdrawalEvidence)
    || value.state === "withdrawn" && (value.verification !== "pending" || submission || !value.withdrawnAt || !value.withdrawalEvidence)
    || value.state === "submitted" && (value.verification !== "confirmed" || !submission || value.withdrawnAt || value.withdrawalEvidence
      || submission.draftRevision !== value.revision - 1 || Date.parse(submission.submittedAt) < Date.parse(value.createdAt)))
    planConflict("原物流材料的作者范围、修订或提交状态不一致");
  return value;
}
export function assertTransportEventDraftTransition(previous: TransportEventDraft | undefined, value: TransportEventDraft, expectedRevision: number) {
  assertTransportEventDraft(value);
  if ((previous?.revision ?? 0) !== expectedRevision || value.revision !== expectedRevision + 1
    || !previous && value.state !== "draft") planConflict("物流材料的原修订或首次状态不符");
  if (!previous) return;
  assertTransportEventDraft(previous);
  if (previous.state !== "draft" || previous.id !== value.id || previous.tenantId !== value.tenantId || previous.enterpriseId !== value.enterpriseId
    || previous.createdBy !== value.createdBy || previous.createdAt !== value.createdAt || value.updatedBy !== value.createdBy
    || previous.kind !== value.kind || previous.source.selectedWaybillId !== value.source.selectedWaybillId || previous.source.trip.id !== value.source.trip.id
    || Date.parse(value.updatedAt) < Date.parse(previous.updatedAt)) planConflict("只能沿原作者、运单和事件类型连续办理未提交材料");
  if (value.state !== "draft" && requestFingerprint([previous.source, previous.occurrence, previous.location, previous.locationDescription, previous.note])
    !== requestFingerprint([value.source, value.occurrence, value.location, value.locationDescription, value.note]))
    planConflict("撤回或提交不能替换原物流材料和整趟来源");
}

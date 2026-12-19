/** 铁路原趟次轨迹的更正来源；只读原事件和当前趟次，保留历史目标版本，写入仍走原箱货服务及操作收据。 */
import type { useCoreRequest } from "@rental-os/platform-admin/core";
import { ContainerRecordSchema, RecordTrackingPoint, type StoredTrackingPoint } from "../../src/handovers/containers/contracts";
import { WaybillRecordSchema } from "../../src/waybills/contracts";

type Scope = { tenantId: string; enterpriseId: string; recordId: string };

export async function readRailwayTrackingCorrection(request: ReturnType<typeof useCoreRequest>["request"], scope: Scope,
  isCurrent: () => boolean, signal?: AbortSignal) {
  const { tenantId, enterpriseId, recordId } = scope;
  const assertCurrent = () => { if (!isCurrent()) throw new Error("原轨迹页面、身份或读取权限已变化"); };
  assertCurrent();
  const input = await request(`/enterprises/${enterpriseId}/containers/records/tracking/${encodeURIComponent(recordId)}`, { signal });
  assertCurrent();
  const record = ContainerRecordSchema.parse(input);
  if (record.kind !== "tracking" || record.value.id !== recordId || record.value.tenantId !== tenantId
    || record.value.enterpriseId !== enterpriseId || record.value.operatorEnterpriseId !== enterpriseId
    || record.value.target.kind !== "trip" || record.value.state !== "recorded")
    throw new Error("只能沿本企业尚未更正的原趟次事件办理");
  const point = record.value;
  const tripInput = await request(`/enterprises/${enterpriseId}/transport-execution/trip/${encodeURIComponent(point.target.id)}`, { signal });
  assertCurrent();
  const target = WaybillRecordSchema.parse(tripInput);
  if (target.kind !== "trip" || target.value.id !== point.target.id || target.value.tenantId !== tenantId
    || target.value.enterpriseId !== enterpriseId || target.value.assignment.mode !== "rail" || target.value.revision < point.targetRevision)
    throw new Error("原事件缺少本企业当前可读的铁路趟次依据");
  return { point, trip: target.value };
}
export type RailwayTrackingCorrection = Awaited<ReturnType<typeof readRailwayTrackingCorrection>>;

/** 更正前再次读同一原号；变更后的原记录不能接收基于旧版本填写的凭据。 */
export function assertRailwayTrackingCorrectionUnchanged(source: RailwayTrackingCorrection, current: RailwayTrackingCorrection) {
  if (source.point.id !== current.point.id || source.point.revision !== current.point.revision
    || source.point.target.kind !== current.point.target.kind || source.point.target.id !== current.point.target.id
    || source.point.targetRevision !== current.point.targetRevision || source.trip.id !== current.trip.id || source.trip.revision !== current.trip.revision)
    throw new Error("原轨迹或趟次版本已变化，请重读来源后核对更正内容");
}

export function railwayTrackingCorrectionValues(source: RailwayTrackingCorrection) {
  const { point } = source;
  return { targetKind: "trip", tripId: point.target.id, kind: point.kind, provider: point.provider, originalEventId: undefined,
    occurredAt: point.occurredAt, coordinates: point.coordinates, node: point.node, quality: point.quality,
    sourceMethod: point.sourceMethod, qualityEvidence: undefined, evidence: undefined };
}

export function railwayTrackingCorrectionCommand(source: RailwayTrackingCorrection, values: Record<string, unknown>, operationId: string) {
  const { point } = source;
  const command = RecordTrackingPoint.parse({ operationId, target: point.target, expectedTargetRevision: point.targetRevision,
    kind: values.kind, provider: values.provider, originalEventId: values.originalEventId, occurredAt: values.occurredAt,
    coordinates: values.kind === "position" ? values.coordinates : null, node: values.kind === "station_event" ? values.node : null,
    sourceMethod: values.sourceMethod, quality: values.quality, qualityEvidence: values.qualityEvidence, evidence: values.evidence,
    conversion: null, correctionOfId: point.id, expectedCorrectedRevision: point.revision });
  if (command.provider === point.provider && command.originalEventId === point.originalEventId)
    throw new Error("请填写本次更正的真实来源事件号，不能重新登记原事件号");
  return command;
}

/** 更正结果回原对象只跟随已存引用；重新读取当前轨迹，不能把原号或旧页面当作读权。 */
export async function readRailwayTrackingResultOrigin(request: ReturnType<typeof useCoreRequest>["request"], scope: Scope,
  selected: StoredTrackingPoint, destination: "trip" | "previous", isCurrent: () => boolean) {
  const assertCurrent = () => { if (!isCurrent()) throw new Error("原轨迹结果、身份或读取权限已变化"); };
  assertCurrent();
  const input = await request(`/enterprises/${scope.enterpriseId}/containers/records/tracking/${encodeURIComponent(scope.recordId)}`);
  assertCurrent();
  const source = ContainerRecordSchema.parse(input);
  if (source.kind !== "tracking" || source.value.id !== scope.recordId || source.value.id !== selected.id
    || source.value.tenantId !== scope.tenantId || source.value.enterpriseId !== scope.enterpriseId || source.value.operatorEnterpriseId !== scope.enterpriseId
    || source.value.target.kind !== "trip" || source.value.target.id !== selected.target.id || source.value.revision !== selected.revision
    || source.value.state !== selected.state || source.value.correctionOfId !== selected.correctionOfId)
    throw new Error("原轨迹结果或引用已变化，请重读后打开来源");
  const point = source.value;
  if (destination === "previous") {
    if (!point.correctionOfId || point.correctionOfId === point.id) throw new Error("此原轨迹没有有效的更正前事件引用");
    const previousInput = await request(`/enterprises/${scope.enterpriseId}/containers/records/tracking/${encodeURIComponent(point.correctionOfId)}`);
    assertCurrent();
    const previous = ContainerRecordSchema.parse(previousInput);
    if (previous.kind !== "tracking" || previous.value.id !== point.correctionOfId || previous.value.tenantId !== scope.tenantId
      || previous.value.enterpriseId !== point.enterpriseId || previous.value.operatorEnterpriseId !== scope.enterpriseId
      || previous.value.target.kind !== "trip" || previous.value.target.id !== point.target.id || previous.value.state !== "corrected")
      throw new Error("更正前原事件缺少准确关系或本企业读取依据");
    return { kind: "tracking" as const, id: previous.value.id };
  }
  const tripInput = await request(`/enterprises/${scope.enterpriseId}/transport-execution/trip/${encodeURIComponent(point.target.id)}`);
  assertCurrent();
  const trip = WaybillRecordSchema.parse(tripInput);
  if (trip.kind !== "trip" || trip.value.id !== point.target.id || trip.value.tenantId !== scope.tenantId
    || trip.value.enterpriseId !== scope.enterpriseId || trip.value.assignment.mode !== "rail" || trip.value.revision < point.targetRevision)
    throw new Error("原轨迹缺少当前本企业铁路趟次依据");
  return { kind: "trip" as const, id: trip.value.id };
}

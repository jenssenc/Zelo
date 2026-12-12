/** 箱容量按同一真实装载区间核对；获权轨迹按发生时间投影，晚到数据也不能越过拆箱/交付边界。 */
import { add, compare, decimal, exact } from "../billing/decimal";
import { planConflict, positive } from "../transport-plans/rules";
import { CargoTrackingProjection, type CargoTrackingInterval, type Container, type ContainerBinding, type TrackingPoint } from "./container-contracts";

export function validateContainer(value: Container, now: Date) {
  if (Date.parse(value.availableFrom) >= Date.parse(value.availableUntil) || Date.parse(value.source.observedAt) > now.getTime()) planConflict("箱的使用时段或来源时间不符");
  positive(value.maximumWeightTonnes); positive(value.maximumVolumeM3); positive(value.teu);
  if (value.source.confirmation === "confirmed" && (!value.source.confirmedAt || Date.parse(value.source.confirmedAt) > now.getTime())) planConflict("箱来源确认须有真实确认时间");
}
export function checkContainerCapacity(container: Container, bindings: readonly ContainerBinding[], candidate: ContainerBinding, now: Date) {
  validateContainer(container, now);
  if (container.state !== "active" || container.source.confirmation !== "confirmed" || !container.source.confirmedAt || candidate.tenantId !== container.tenantId
    || candidate.containerId !== container.id || candidate.containerRevision !== container.revision || candidate.containerType !== container.containerType
    || candidate.registry !== container.registry || candidate.identifier !== container.identifier) planConflict("装箱须使用已核实的唯一箱准确版本和箱型");
  if (Date.parse(candidate.packedAt) > now.getTime() || Date.parse(candidate.packedAt) < Date.parse(container.availableFrom)
    || candidate.unpackedAt !== null && Date.parse(candidate.unpackedAt) > now.getTime()
    || Date.parse(candidate.unpackedAt ?? candidate.packedAt) > Date.parse(container.availableUntil)
    || candidate.unpackedAt !== null && Date.parse(candidate.unpackedAt) <= Date.parse(candidate.packedAt)) planConflict("装拆箱的实际时间或可用时段不符");
  if (candidate.state === "packed" && candidate.unpackedAt !== null || candidate.state === "unpacked" && (!candidate.unpackedAt || !candidate.unpackingEvidence || !candidate.unpackingNode)) planConflict("原装拆箱状态与实际证据不一致");
  if (new Set(candidate.cargo.map(value => value.positionId)).size !== candidate.cargo.length) planConflict("一份装箱记录不能重复原货物位置");
  for (const line of candidate.cargo) { positive(line.quantity, line.unit); positive(line.weightTonnes); positive(line.volumeM3); }
  const all = [...bindings.filter(value => value.id !== candidate.id && value.containerId === container.id), candidate];
  if (all.some(value => value.tenantId !== container.tenantId)) planConflict("箱装载区间越过原平台租户");
  const from = Date.parse(candidate.packedAt), until = candidate.unpackedAt ? Date.parse(candidate.unpackedAt) : Infinity;
  const checkpoints = new Set([from, ...all.map(value => Date.parse(value.packedAt)).filter(value => value >= from && value < until)]);
  for (const at of checkpoints) {
    const loaded = all.filter(value => Date.parse(value.packedAt) <= at && (!value.unpackedAt || Date.parse(value.unpackedAt) > at));
    if (loaded.some(value => value.containerType !== container.containerType || value.containerRevision !== container.revision)) planConflict("在箱货物仍引用不同箱型或容量版本，不能直接修改箱档案");
    const weight = loaded.flatMap(value => value.cargo).reduce((sum, value) => add(sum, decimal(value.weightTonnes)), exact(0n));
    const volume = loaded.flatMap(value => value.cargo).reduce((sum, value) => add(sum, decimal(value.volumeM3)), exact(0n));
    if (compare(weight, decimal(container.maximumWeightTonnes)) > 0 || compare(volume, decimal(container.maximumVolumeM3)) > 0) planConflict("同一箱装载区间超过真实箱型重量或体积容量");
  }
}
export function containerTrackingIntervals(bindings: readonly ContainerBinding[], tenantId: string, orderId: string): CargoTrackingInterval[] {
  return bindings.filter(value => value.tenantId === tenantId && value.orderId === orderId).map(value => ({ tenantId, orderId, target: { kind: "container", id: value.containerId },
    source: "container_binding", sourceId: value.id, sourceRevision: value.revision, from: value.packedAt, until: value.unpackedAt }));
}
export function validateTrackingPoint(value: TrackingPoint, now: Date) {
  if (Date.parse(value.occurredAt) > now.getTime() || Date.parse(value.receivedAt) > now.getTime() || Date.parse(value.occurredAt) > Date.parse(value.receivedAt)) planConflict("定位采集和接收时间须为真实已发生事实");
  if (value.kind === "position" && !value.coordinates || value.kind === "station_event" && !value.node) planConflict("位置点须有原坐标，站点事件须有原节点");
  if (value.conversion && (!value.coordinates || Date.parse(value.conversion.convertedAt) < Date.parse(value.occurredAt) || Date.parse(value.conversion.convertedAt) > now.getTime())) planConflict("坐标转换须保留原坐标、实际转换时间与依据");
}
/** 这是字段/时间投影，当前订单、客户或企业复权由调用方原业务入口先完成。 */
export function projectCargoTracking(tenantId: string, orderId: string, intervals: readonly CargoTrackingInterval[], points: readonly TrackingPoint[]): CargoTrackingProjection {
  const allowed = intervals.filter(value => value.tenantId === tenantId && value.orderId === orderId);
  if (allowed.some(value => value.until !== null && Date.parse(value.from) >= Date.parse(value.until))) planConflict("原货物承载区间无效");
  const visible = points.filter(value => value.tenantId === tenantId && value.state === "recorded").flatMap(value => {
    const at = Date.parse(value.occurredAt), sources = allowed.filter(interval => interval.target.kind === value.target.kind && interval.target.id === value.target.id
      && Date.parse(interval.from) <= at && (interval.until === null || at < Date.parse(interval.until)));
    if (!sources.length) return [];
    return [{ id: value.id, revision: value.revision, target: value.target, kind: value.kind, provider: value.provider, originalEventId: value.originalEventId,
      occurredAt: value.occurredAt, receivedAt: value.receivedAt, coordinates: value.coordinates, node: value.node, quality: value.quality, sourceMethod: value.sourceMethod,
      authorizedSourceIds: [...new Set(sources.map(source => source.sourceId))], displayCoordinates: value.conversion?.coordinates ?? value.coordinates }];
  });
  return CargoTrackingProjection.parse({ orderId, connectionStatus: "not_connected", points: visible.sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.id.localeCompare(b.id)) });
}

/** 原始定位只登记手工/文档来源；获权订单按服务器重建的真实承载区间投影，定位不推动业务状态。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import { handoverDenied } from "../context";
import { containerTrackingIntervals, projectCargoTracking, validateTrackingPoint } from "../container-rules";
import type { CargoTrackingInterval, TrackingTarget } from "../container-contracts";
import { RecordTrackingPoint, StoredTrackingPoint, TrackingQuery, type ContainerRecord } from "./contracts";
import type { ContainersWorkflow } from "./context";
import type { ContainersContext } from "./ports";
import { custodyIntervals } from "./custody";

const covers = (from: string, until: string | null, at: string) => Date.parse(from) <= Date.parse(at) && (until === null || Date.parse(until) > Date.parse(at));
export class ContainerTracking {
  constructor(readonly workflow: ContainersWorkflow) {}
  private async target(context: ContainersContext, target: TrackingTarget, revision: number, enterpriseId: string, at: string) {
    const { workflow } = this;
    if (target.kind === "container") {
      const current = await workflow.get(context, "container", target.id), version = await context.store.containers.version("container", target.id, revision);
      if (!version || version.enterpriseId !== current.enterpriseId || version.tenantId !== current.tenantId) planConflict("原箱定位缺少准确目标版本");
      if (current.enterpriseId !== enterpriseId) {
        const grant = (await context.store.containers.grants(current.id)).find(value => value.receiverEnterpriseId === enterpriseId && value.state === "accepted" && value.containerRevision === revision
          && covers(value.from, value.until, at) && covers(value.from, value.until, workflow.clock().toISOString()));
        const held = (await context.store.containers.bindings({ containerId: current.id })).some(value => value.operatorEnterpriseId === enterpriseId && value.containerRevision === revision && value.state === "packed" && covers(value.packedAt, value.unpackedAt, at));
        if (!grant && !held) handoverDenied("无原箱使用授权或在途办理关系，不能登记其轨迹");
      }
      return { enterpriseId: current.enterpriseId, revision: version.revision };
    }
    if (target.kind === "resource") {
      const current = await context.store.transportResources.get(target.id), version = await context.store.transportResources.version({ id: target.id, version: revision });
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId || version.data.kind !== "resource"
        || version.enterpriseId !== enterpriseId || current.enterpriseId !== enterpriseId || ["road_driver", "air_quota"].includes(version.data.resourceType)) handoverDenied("仅原受权实体资源企业可登记其定位，人员及航空配额不充作货物位置");
      return { enterpriseId, revision: version.revision };
    }
    const current = await context.store.waybills.get("trip", target.id), version = await context.store.waybills.version("trip", target.id, revision);
    if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId || version.enterpriseId !== enterpriseId || current.enterpriseId !== enterpriseId) handoverDenied("原趟次定位须由其真实执行企业办理");
    return { enterpriseId, revision: version.revision };
  }
  record(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = RecordTrackingPoint.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "record_tracking_point", command.target.id, command, async context => {
      const target = await this.target(context, command.target, command.expectedTargetRevision, enterpriseId, command.occurredAt), now = workflow.clock();
      if (await context.store.containers.pointIdentity(command.target, command.provider, command.originalEventId)) planConflict("原提供方事件已经登记；查原操作或显式更正，不重复导入");
      const previous = command.correctionOfId ? await workflow.get(context, "tracking", command.correctionOfId) : null;
      if ((command.correctionOfId === null) !== (command.expectedCorrectedRevision === null)) planConflict("定位更正须同时引用原事件及版本");
      if (previous) {
        expectPlanRevision(previous, command.expectedCorrectedRevision!);
        if (previous.state !== "recorded" || previous.target.kind !== command.target.kind || previous.target.id !== command.target.id || previous.enterpriseId !== target.enterpriseId) planConflict("只能更正同一真实目标的当前原事件");
        if (previous.operatorEnterpriseId !== enterpriseId && previous.enterpriseId !== enterpriseId) handoverDenied("其他定位登记方不能改写原始事件");
      }
      if (command.node) {
        const node = await context.store.transportResources.version(command.node);
        if (!node || node.tenantId !== context.access.tenantId || node.enterpriseId !== null || node.data.kind !== "node" || node.state !== "published") planConflict("站点定位须引用原公共节点准确发布版本");
      }
      const bindingReferences = command.target.kind === "container" ? (await context.store.containers.bindings({ containerId: command.target.id }))
        .filter(value => value.containerRevision === target.revision && covers(value.packedAt, value.unpackedAt, command.occurredAt)).map(value => ({ id: value.id, version: value.revision })) : [];
      const custodyReferences: Array<{ id: string; version: number }> = [];
      if (command.target.kind !== "container") {
        const capacities = await context.store.waybills.capacities(command.target.kind === "trip" ? { tripId: command.target.id } : { targetIds: [command.target.id] }),
          tripIds = command.target.kind === "trip" ? [command.target.id] : [...new Set(capacities.flatMap(value => value.tripId ? [value.tripId] : []))];
        const orders = new Set<string>();
        for (const id of tripIds) for (const bill of await context.store.waybills.waybills({ tripId: id })) orders.add(bill.orderId);
        for (const id of new Set(capacities.flatMap(value => value.waybillId ? [value.waybillId] : []))) {
          const bill = await context.store.waybills.get("waybill", id); if (bill) orders.add(bill.orderId);
        }
        for (const orderId of orders) for (const interval of await custodyIntervals(context, orderId)) if (interval.target.kind === command.target.kind && interval.target.id === command.target.id
          && (command.target.kind === "trip" || interval.targetRevision === target.revision) && covers(interval.from, interval.until, command.occurredAt)) {
          if (!custodyReferences.some(value => value.id === interval.sourceId && value.version === interval.sourceRevision)) custodyReferences.push({ id: interval.sourceId, version: interval.sourceRevision });
        }
      }
      const { operationId: _op, expectedTargetRevision: _target, expectedCorrectedRevision: _prior, ...fields } = command;
      const value = StoredTrackingPoint.parse({ ...fields, ...workflow.authority.stamp(context), enterpriseId: target.enterpriseId, operatorEnterpriseId: enterpriseId,
        state: "recorded", receivedAt: now.toISOString(), targetRevision: target.revision, bindingReferences, custodyReferences, externalConnection: "not_connected" });
      validateTrackingPoint(value, now); const record: ContainerRecord = { kind: "tracking", value }, changed: ContainerRecord[] = [record];
      if (previous) { const corrected: StoredTrackingPoint = { ...previous, ...workflow.authority.stamp(context, previous), state: "corrected" };
        await context.store.containers.save({ kind: "tracking", value: corrected }, previous.revision); changed.push({ kind: "tracking", value: corrected }); }
      await context.store.containers.save(record, 0); const receipt = workflow.result(context, enterpriseId, command.operationId, "record_tracking_point", changed);
      await workflow.event(context, receipt, "tracking_point_recorded", record, command.evidence); return receipt;
    });
  }
  private async scopeIn(context: ContainersContext, input: TrackingQuery, enterpriseId?: string) {
    const query = TrackingQuery.parse(input), { workflow } = this;
    if (query.from && query.until && Date.parse(query.from) >= Date.parse(query.until)) planConflict("轨迹查询起止时间不符");
    if (!workflow.dependencies.orders) planConflict("原订单读取权威尚未接通");
    const order = await context.store.orders.get("order", query.orderId);
    if (!order || order.tenantId !== context.access.tenantId || order.kind !== "transport") handoverDenied("原运输订单不存在或不可见");
    if (enterpriseId) {
      await workflow.authority.enterprise(context, enterpriseId, "handovers:read");
      if (enterpriseId === order.enterpriseId) await workflow.dependencies.orders!.assertReadIn(context, { kind: "order", value: order }, "enterprise", enterpriseId);
      else {
        if (!query.waybillId) handoverDenied("分段承运企业须沿本段原运单查询，不开放整单轨迹");
        const bill = await workflow.authority.waybill(context, query.waybillId!);
        if (bill.order.id !== order.id || bill.waybill.operatorEnterpriseId !== enterpriseId) handoverDenied("该运单不属于本段承运企业");
      }
    } else await workflow.dependencies.orders!.assertReadIn(context, { kind: "order", value: order }, "customer");
    let intervals: CargoTrackingInterval[] = await custodyIntervals(context, order.id, query.waybillId);
    const bindings = await context.store.containers.bindings({ orderId: order.id }), containers = containerTrackingIntervals(bindings, order.tenantId, order.id);
    if (enterpriseId && enterpriseId !== order.enterpriseId || query.waybillId) {
      const windows = intervals.filter(value => value.target.kind === "trip");
      // 承运商只见本段保管期间；客户指定分段时也只能进一步收窄。
      for (const binding of containers) for (const window of windows) {
        const source = await context.store.transportPlans.version("movement", window.sourceId, window.sourceRevision);
        if (!source || source.source.kind !== "waybill") planConflict("原段轨迹缺少准确装载依据");
        const original = await context.store.waybills.version("waybill", source.source.id, source.source.revision), relation = bindings.find(value => value.id === binding.sourceId);
        if (!original || !relation || !original.cargo.some(line => line.containerIds.includes(relation.containerId) && relation.cargo.some(cargo => cargo.lineId === line.lineId))) continue;
        const from = new Date(Math.max(Date.parse(binding.from), Date.parse(window.from))).toISOString(), untilAt = Math.min(binding.until ? Date.parse(binding.until) : Infinity, window.until ? Date.parse(window.until) : Infinity);
        if (Date.parse(from) < untilAt) intervals.push({ ...binding, from, until: Number.isFinite(untilAt) ? new Date(untilAt).toISOString() : null });
      }
    } else intervals.push(...containers);
    if (query.target) intervals = intervals.filter(value => value.target.kind === query.target!.kind && value.target.id === query.target!.id);
    return { order, query, intervals };
  }
  /** 原成果只重新核其原事件当前仍属于本合同；更正记录和新增事件不改写历史快照。 */
  async authorizeOriginalPointsIn(context: ContainersContext, orderId: string, pointIds: readonly string[]) {
    if (pointIds.length > 50 || new Set(pointIds).size !== pointIds.length) handoverDenied("原运踪成果范围不符");
    const { order, intervals } = await this.scopeIn(context, { orderId, offset: 0, limit: 1 });
    for (const id of pointIds) {
      const point = await context.store.containers.get("tracking", id);
      if (!point || point.id !== id || point.tenantId !== order.tenantId || !intervals.some(interval =>
        interval.target.kind === point.target.kind && interval.target.id === point.target.id
        && covers(interval.from, interval.until, point.occurredAt)
        && (interval.source === "container_binding" ? point.bindingReferences : point.custodyReferences)
          .some(reference => reference.id === interval.sourceId && reference.version <= interval.sourceRevision)))
        handoverDenied("原运踪事件的本合同承载关系已不可核对");
    }
  }
  async in(context: ContainersContext, input: TrackingQuery, enterpriseId?: string, pointOrder: "chronological" | "latest" = "chronological") {
    const { order, query, intervals } = await this.scopeIn(context, input, enterpriseId);
    const targets = [...new Map(intervals.map(value => [`${value.target.kind}:${value.target.id}`, value.target])).values()], points: StoredTrackingPoint[] = [];
    for (const target of targets) points.push(...await context.store.containers.points(target));
    const backed = points.filter(value => intervals.some(interval => interval.target.kind === value.target.kind && interval.target.id === value.target.id
      && (interval.source === "container_binding" ? value.bindingReferences : value.custodyReferences).some(reference => reference.id === interval.sourceId && reference.version <= interval.sourceRevision)));
    const result = projectCargoTracking(order.tenantId, order.id, intervals, backed), filtered = result.points.filter(value => (!query.from || Date.parse(value.occurredAt) >= Date.parse(query.from)) && (!query.until || Date.parse(value.occurredAt) < Date.parse(query.until)));
    if (pointOrder === "latest") filtered.reverse();
    return { ...result, points: filtered.slice(query.offset, query.offset + query.limit), total: filtered.length };
  }
}

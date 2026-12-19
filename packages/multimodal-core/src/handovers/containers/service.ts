/** 箱货普通接口与同事务参加者；借用只给最小可用视图，客户轨迹仍由原订单权威复权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { planConflict, positionAvailability } from "../../transport-plans/rules";
import { compare, decimal, exact } from "../../billing/decimal";
import { ContainerAvailableQuery, ContainerAvailability, ContainerQuery, ContainerRecordKind, ContainerReceiptLookup, PackingOptions, PackingOptionsQuery, TrackingQuery, type ContainerRecord } from "./contracts";
import type { ContainersContext, ContainersDependencies, ContainersExecution } from "./ports";
import { ContainersWorkflow } from "./context";
import { ContainerRegistry } from "./registry";
import { ContainerPacking } from "./packing";
import { ContainerLoading } from "./loading";
import { ContainerTracking } from "./tracking";
import { bindingCargo, currentSeal } from "./facts";
import type { Trip, Waybill } from "../../waybills/contracts";

export class MultimodalContainersService {
  readonly workflow: ContainersWorkflow; readonly registry: ContainerRegistry; readonly packing: ContainerPacking;
  readonly tracking: ContainerTracking; readonly loading: ContainerLoading;
  constructor(execution: ContainersExecution, dependencies: ContainersDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new ContainersWorkflow(execution, dependencies, clock); this.registry = new ContainerRegistry(this.workflow);
    this.packing = new ContainerPacking(this.workflow); this.tracking = new ContainerTracking(this.workflow); this.loading = new ContainerLoading(this.workflow);
  }
  assertReadIn(context: ContainersContext, record: ContainerRecord, enterpriseId: string) { return this.workflow.assertReadIn(context, record, enterpriseId); }
  assertReceipt(context: ContainersContext, receipt: Parameters<ContainersWorkflow["assertReceipt"]>[1]) { return this.workflow.assertReceipt(context, receipt); }
  assertLoadIn(context: ContainersContext, waybill: Waybill, occurredAt: string) { return this.loading.assertLoadIn(context, waybill, occurredAt); }
  assertDepartIn(context: ContainersContext, trip: Trip) { return this.loading.assertDepartIn(context, trip); }
  packingOptions(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PackingOptionsQuery.parse(input), { workflow } = this;
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = workflow.context(principal, store, access), node = { id: query.nodeId, version: query.nodeVersion };
      await workflow.authority.enterprise(context, enterpriseId, "handovers:read");
      await workflow.authority.receiver(context, query.orderId, node, enterpriseId, query.commissionId ?? null);
      const order = await workflow.authority.order(context, query.orderId), positions = await store.transportPlans.records(order.id, "position"),
        reservations = await store.transportPlans.records(order.id, "reservation"), holds = await store.transportPlans.records(order.id, "hold"), batches = await store.transportPlans.records(order.id, "batch");
      const bound = new Set<string>();
      for (const binding of (await store.containers.bindings({ orderId: order.id })).filter(value => value.state === "packed")) for (const fact of await bindingCargo(context, binding)) for (const position of fact.present) bound.add(position.id);
      return PackingOptions.parse({ orderId: order.id, node, rows: positions.filter(value => value.location.kind === "node" && value.location.node.id === node.id && value.location.node.version === node.version
        && !bound.has(value.id) && compare(decimal(value.quantity), exact(0n)) > 0 && compare(positionAvailability(value, reservations, holds).free, decimal(value.quantity)) === 0).map(value => ({
        positionId: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId, quantity: value.quantity, unit: value.unit,
        title: order.payload.kind === "transport" ? order.payload.cargo.find(line => line.lineId === value.lineId)?.title ?? "原货物" : "原货物", batchTitle: batches.find(batch => batch.id === value.batchId)?.title ?? "原批次" })) });
    });
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ContainerQuery.parse(input), { workflow } = this;
    if ((query.targetKind || query.targetId || query.quality || query.occurredFrom || query.occurredUntil) && query.kind !== "tracking"
      || query.occurredFrom && query.occurredUntil && query.occurredFrom >= query.occurredUntil)
      planConflict("请核对定位对象和轨迹发生期间");
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = workflow.context(principal, store, access); await workflow.authority.enterprise(context, enterpriseId, "handovers:read");
      const page = await store.containers.page(enterpriseId, query); for (const record of page.rows) await this.assertReadIn(context, record, enterpriseId); return page;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, kind: ContainerRecordKind, id: string) {
    ContainerRecordKind.parse(kind); const { workflow } = this;
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = workflow.context(principal, store, access), value = await workflow.get(context, kind, id), record = { kind, value } as ContainerRecord;
      await this.assertReadIn(context, record, enterpriseId); return record;
    });
  }
  available(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ContainerAvailableQuery.parse(input), { workflow } = this;
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = workflow.context(principal, store, access), at = workflow.clock().toISOString(); await workflow.authority.enterprise(context, enterpriseId, "handovers:read");
      const page = await store.containers.available(enterpriseId, at, query.offset, query.limit), rows = [];
      for (const value of page.rows) {
        const { grantId } = await workflow.control(context, enterpriseId, value.id, at), seal = await currentSeal(context, value.id), bindings = await store.containers.bindings({ containerId: value.id });
        rows.push(ContainerAvailability.parse({ id: value.id, revision: value.revision, enterpriseId: value.enterpriseId, state: value.state, registry: value.registry, identifier: value.identifier,
          containerType: value.containerType, ownerLegalName: value.ownerLegalName, maximumWeightTonnes: value.maximumWeightTonnes, maximumVolumeM3: value.maximumVolumeM3,
          teu: value.teu, availableFrom: value.availableFrom, availableUntil: value.availableUntil, externalConnection: value.externalConnection,
          grantId, empty: !bindings.some(binding => binding.state === "packed"), currentSeal: seal?.seal ?? null, sourceObservedAt: value.source.observedAt }));
      }
      return { rows, total: page.total };
    });
  }
  track(principal: CorePrincipal, input: unknown, enterpriseId?: string) {
    const query = TrackingQuery.parse(input), { workflow } = this;
    return workflow.execution.run({ principal, permission: enterpriseId ? "handovers:read" : "orders:self", purpose: "business" }, async (store, access) => {
      // client上下文由原orders.assertReadIn核tenant/user/audience，不进入operator专用workflow.context。
      const context = enterpriseId ? workflow.context(principal, store, access) : { principal, store, access };
      return this.tracking.in(context, query, enterpriseId);
    });
  }
  receipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    const { workflow } = this; Id.parse(operationId);
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "original_receipt" }, async (store, access) => {
      const context = workflow.context(principal, store, access); await workflow.authority.enterprise(context, enterpriseId, "handovers:read");
      const original = await store.containers.operation(operationId);
      if (original.status !== "recorded") return ContainerReceiptLookup.parse({ status: "unavailable" });
      if (original.receipt.enterpriseId !== enterpriseId || original.receipt.actorId !== access.userId) planConflict("原箱货收据不属于当前办理方");
      await this.assertReceipt(context, original.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt;
      return ContainerReceiptLookup.parse({ status: "recorded", receipt });
    });
  }
}

/** 装箱绑定原完整货物位置，拆箱仅结束箱货关系；全程不凭装拆动作制造、搬移或核销货物。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal, exact, multiply } from "../../billing/decimal";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict, positionAvailability, validateMeasurement } from "../../transport-plans/rules";
import { checkContainerCapacity } from "../container-rules";
import { handoverDenied } from "../context";
import { ChangeContainerSeal, ContainerSealRecord, PackContainer, StoredContainerBinding, UnpackContainer, type ContainerRecord } from "./contracts";
import type { ContainersWorkflow } from "./context";
import type { ContainersContext } from "./ports";
import { atNode, bindingCargo, bindingCustodians, cargoDescendants, currentSeal } from "./facts";

export class ContainerPacking {
  constructor(readonly workflow: ContainersWorkflow) {}
  private async node(context: ContainersContext, reference: { id: string; version: number }) {
    const node = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
    if (!node || !current || node.tenantId !== context.access.tenantId || node.enterpriseId !== null || node.data.kind !== "node"
      || current.publishedVersion !== reference.version || ["withdrawn", "deleted"].includes(current.state)) planConflict("装拆箱须关联原已发布公共节点准确版本");
  }
  pack(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = PackContainer.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "pack_container", command.containerId, command, async context => {
      if ((await context.store.find(enterpriseId))?.state !== "active") planConflict("停用企业不能新增装箱承诺");
      const { container, grantId } = await workflow.control(context, enterpriseId, command.containerId, command.packedAt); expectPlanRevision(container, command.expectedContainerRevision);
      if (Date.parse(container.availableUntil) < workflow.clock().getTime()) planConflict("原箱当前使用期限已经结束，不能新增未拆箱占用");
      const order = await workflow.authority.order(context, command.orderId);
      if (order.state !== "customer_confirmed") planConflict("新增装箱须沿原有效运输合同");
      await workflow.authority.receiver(context, order.id, command.node, enterpriseId, command.commissionId); await this.node(context, command.node);
      await context.store.transportPlans.lockPositions(command.cargo.map(value => value.positionId));
      const positions = await context.store.transportPlans.records(order.id, "position"), movements = await context.store.transportPlans.records(order.id, "movement"),
        reservations = await context.store.transportPlans.records(order.id, "reservation"), holds = await context.store.transportPlans.records(order.id, "hold"), existing = await context.store.containers.bindings({ orderId: order.id });
      for (const line of command.cargo) {
        const position = positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedPositionRevision);
        if (!position || position.tenantId !== order.tenantId || position.enterpriseId !== order.enterpriseId || position.lineId !== line.lineId || position.batchId !== line.batchId
          || position.unit !== line.unit || !atNode([position], command.node)) handoverDenied("装箱货物须来自本订单本节点原货物位置");
        if (compare(decimal(position.quantity), decimal(line.quantity)) !== 0 || compare(positionAvailability(position, reservations, holds).free, decimal(line.quantity)) !== 0) planConflict("装箱须绑定完整且未预留/冻结的位置；部分装箱先沿原数量账拆分");
        for (const prior of existing.filter(value => value.state === "packed")) for (const source of prior.cargo) {
          if (cargoDescendants(source.positionId, source.lineId, movements, prior.packedAt).has(position.id)) planConflict("原货物或其拆合后位置仍在另一装箱区间，不能重复绑定");
        }
        const incoming = movements.filter(value => value.to.some(row => row.positionId === position.id));
        if (!incoming.length || incoming.some(value => Date.parse(value.occurredAt) > Date.parse(command.packedAt))) planConflict("装箱不能早于该份货物实际到位");
        validateMeasurement(line.measurement, command.packedAt, workflow.clock());
        if (line.measurement.net === null || line.measurement.volumeM3 === null || Date.parse(line.measurement.measuredAt) > Date.parse(command.packedAt)
          || compare(multiply(decimal(line.weightTonnes), exact(1000n)), multiply(decimal(line.measurement.net), exact(line.measurement.weightUnit === "tonne" ? 1000n : 1n))) !== 0
          || compare(decimal(line.volumeM3), decimal(line.measurement.volumeM3)) !== 0) planConflict("箱容量须沿真实净重与体积计量，不能拿缺失值当零");
        if (line.unit === "tonne" && compare(decimal(line.quantity), decimal(line.weightTonnes)) !== 0
          || line.unit === "kg" && compare(decimal(line.quantity), multiply(decimal(line.weightTonnes), exact(1000n))) !== 0
          || line.unit === "m3" && compare(decimal(line.quantity), decimal(line.volumeM3)) !== 0) planConflict("箱内实际计量与原货物单位数量不一致");
      }
      const all = await context.store.containers.bindings({ containerId: container.id });
      for (const other of all.filter(value => value.state === "packed")) {
        const cargo = await bindingCargo(context, other);
        if (cargo.some(value => !atNode(value.present, command.node))) planConflict("箱内其他货物不在本装箱节点，不能在途中继续装箱");
      }
      if (all.some(value => Date.parse(value.packedAt) > Date.parse(command.packedAt) || value.unpackedAt && Date.parse(value.unpackedAt) > Date.parse(command.packedAt))) planConflict("补录装箱会重排已存后续装拆事实，须先按原更正核清");
      const seal = await currentSeal(context, container.id, command.packedAt);
      if ((seal?.seal ?? null) !== command.seal) planConflict("装箱封志与原封志历史不一致，先据实登记换封");
      const value = StoredContainerBinding.parse({ ...workflow.authority.stamp(context), enterpriseId: order.enterpriseId, orderId: order.id, operatorEnterpriseId: enterpriseId,
        commissionId: command.commissionId, containerId: container.id, containerRevision: container.revision, registry: container.registry, identifier: container.identifier, containerType: container.containerType,
        state: "packed", node: command.node, cargo: command.cargo.map(({ expectedPositionRevision: _revision, measurement: _measurement, ...line }) => line),
        measurements: command.cargo.map(line => ({ positionId: line.positionId, measurement: line.measurement })), packedAt: command.packedAt, packingEvidence: command.evidence,
        unpackedAt: null, unpackingEvidence: null, unpackingNode: null, unpackingEnterpriseId: null, sealAtPacking: command.seal, sealAtUnpacking: null, grantId, externalConnection: "not_connected" });
      checkContainerCapacity(container, all, value, workflow.clock()); await context.store.containers.save({ kind: "binding", value }, 0);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "pack_container", [{ kind: "binding", value }]);
      await workflow.event(context, receipt, "container_packed", { kind: "binding", value }, command.evidence); return receipt;
    });
  }
  unpack(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = UnpackContainer.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "unpack_container", id, command, async context => {
      const previous = await workflow.get(context, "binding", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "packed" || Date.parse(command.unpackedAt) <= Date.parse(previous.packedAt) || Date.parse(command.unpackedAt) > workflow.clock().getTime()) planConflict("原装箱关系或实际拆箱时间不符");
      await this.node(context, command.node); const cargo = await bindingCargo(context, previous);
      if (cargo.some(value => !atNode(value.present, command.node))) planConflict("原箱内货物尚未完整到达该节点，不能在途中虚拟拆箱");
      const presentIds = new Set(cargo.flatMap(value => value.present.map(position => position.id))), movements = await context.store.transportPlans.records(previous.orderId, "movement");
      if ([...await bindingCustodians(context, previous)].some(value => value !== enterpriseId)) handoverDenied("拆箱须由该份货物当前真实接收作业方办理，箱主不自动取得处置权");
      if (movements.some(value => value.to.some(line => presentIds.has(line.positionId)) && Date.parse(value.occurredAt) > Date.parse(command.unpackedAt))) planConflict("拆箱不能早于原货物实际到达当前节点");
      if ((await context.store.transportPlans.records(previous.orderId, "reservation")).some(value => value.state === "reserved" && presentIds.has(value.positionId))) planConflict("原箱货已预留发运，须先沿原动作解除预留后拆箱");
      const seal = await currentSeal(context, previous.containerId, command.unpackedAt);
      if ((seal?.seal ?? null) !== command.seal) planConflict("拆箱所见封志与原历史不符，须先登记差异换封凭证");
      const value: StoredContainerBinding = { ...previous, ...workflow.authority.stamp(context, previous), state: "unpacked", unpackedAt: command.unpackedAt,
        unpackingEvidence: command.evidence, unpackingNode: command.node, unpackingEnterpriseId: enterpriseId, sealAtUnpacking: command.seal };
      await context.store.containers.save({ kind: "binding", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "unpack_container", [{ kind: "binding", value }]);
      await workflow.event(context, receipt, "container_unpacked", { kind: "binding", value }, command.evidence); return receipt;
    });
  }
  seal(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ChangeContainerSeal.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "change_container_seal", command.containerId, command, async context => {
      const container = await workflow.get(context, "container", command.containerId); expectPlanRevision(container, command.expectedContainerRevision);
      const bindings = await context.store.containers.bindings({ containerId: container.id }), active = bindings.filter(value => value.state === "packed");
      if (!active.length) await workflow.control(context, enterpriseId, container.id, command.occurredAt);
      for (const binding of active) if ([...await bindingCustodians(context, binding)].some(value => value !== enterpriseId)) handoverDenied("在箱货物须由当前实际保管作业方换封，原箱主或装箱方不能越过交接处置");
      const previous = await currentSeal(context, container.id);
      if (Date.parse(command.occurredAt) > workflow.clock().getTime() || active.some(value => Date.parse(value.packedAt) > Date.parse(command.occurredAt))
        || previous && Date.parse(previous.occurredAt) >= Date.parse(command.occurredAt)
        || (previous?.seal ?? null) !== command.previousSeal || command.previousSeal === command.seal) planConflict("换封须沿当前真实封志、后续实际时间及变化原因，不能覆盖历史");
      const value = ContainerSealRecord.parse({ ...workflow.authority.stamp(context), enterpriseId: container.enterpriseId, operatorEnterpriseId: enterpriseId,
        containerId: container.id, previousSeal: command.previousSeal, seal: command.seal, occurredAt: command.occurredAt,
        reason: command.reason, evidence: command.evidence, bindingIds: active.filter(value => Date.parse(value.packedAt) <= Date.parse(command.occurredAt)).map(value => value.id) });
      const record: ContainerRecord = { kind: "seal", value }; await context.store.containers.save(record, 0);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "change_container_seal", [record]); await workflow.event(context, receipt, "container_seal_changed", record, command.evidence); return receipt;
    });
  }
}

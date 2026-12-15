/** 同节点整理项目批次；不转移保管、不改合同或计划流，预留及冻结仍留在原位置。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import { expectPlanRevision } from "./context";
import type { ProjectPlansCargo } from "./project-cargo";
import { RestructureProjectCargo, type ProjectBatch, type ProjectMovement, type ProjectPlanRecord, type ProjectPosition } from "./project-contracts";
import { planConflict, positionAvailability, positive, quantity, sumQuantity } from "./rules";

export function restructureProjectCargo(cargo: ProjectPlansCargo, principal: CorePrincipal, enterpriseId: string, input: unknown) {
  const command = RestructureProjectCargo.parse(input), { workflow } = cargo;
  return workflow.change(principal, enterpriseId, "plans:manage", "restructure_project_cargo", command.projectId, command, false, async context => {
    await context.store.orders.lockProject(command.projectId);
    const { project, orders } = await workflow.authority(context, enterpriseId, command.projectId), order = orders.find(value => value.id === command.orderId);
    if (!order) planConflict("原项目合同缺失");
    await workflow.effective(context, order, enterpriseId);
    if (new Set(command.sources.map(value => value.positionId)).size !== command.sources.length) planConflict("同一来源位置不能重复领用");
    const repository = context.store.transportPlans.projects;
    await repository.lockPositions(command.sources.map(value => value.positionId));
    const ledger = await cargo.ledgerIn(context, project.id), sources = command.sources.map(value => {
      const position = ledger.positions.find(item => item.id === value.positionId);
      expectPlanRevision(position, value.expectedRevision);
      if (!position || position.contractId !== order.id || position.custodianEnterpriseId !== enterpriseId || position.location.kind !== "node"
        || compare(positive(value.quantity, position.unit), positionAvailability(position, ledger.reservations, ledger.holds).free) > 0)
        planConflict("只能整理本合同、本企业实际保管的节点可用量，不能动用预留或冻结部分");
      return { position, quantity: value.quantity };
    }), first = sources[0].position;
    if (first.location.kind !== "node") planConflict("批次来源须为真实节点在库");
    const plans = await repository.records(project.id, "plan"), movements = await repository.records(project.id, "movement"),
      forwardFlows = new Set(plans.filter(value => value.state !== "draft").flatMap(value => value.flows.map(flow => flow.id)));
    for (const { position } of sources) {
      const batch = await workflow.get(context, "batch", position.batchId);
      if (batch.projectId !== project.id || batch.lineId !== position.lineId || batch.unit !== position.unit
        || position.sourceFlowId !== null && !forwardFlows.has(position.sourceFlowId)
        || position.receivingFlowId && !forwardFlows.has(position.receivingFlowId)
        || ledger.reservations.some(value => value.positionId === position.id && value.reverseExecution)
        || position.uncollectedReturnId || movements.some(value => ["reverse_delivery", "return"].includes(value.movementType) && value.to.some(line => line.positionId === position.id)))
        planConflict("只整理原正向项目批次；逆向接回及其分配必须保留原批次关系");
    }
    // 来源流和指定后继是交接事实的一部分；混合它们会抹去下一段的原配额及受托范围。
    for (const { position } of sources) if (position.lineId !== first.lineId || position.unit !== first.unit || position.location.kind !== "node"
      || position.location.node.id !== first.location.node.id || position.location.node.version !== first.location.node.version
      || position.sourceFlowId !== first.sourceFlowId || position.receivingFlowId !== first.receivingFlowId || position.receivingCommissionId !== first.receivingCommissionId)
      planConflict("拆合须同货物行、单位、节点版本及原交接来源/后继；不同来源沿原运单逐项分配");
    for (const target of command.targets) positive(target.quantity, first.unit);
    if (compare(sumQuantity(sources, value => value.quantity), sumQuantity(command.targets, value => value.quantity)) !== 0)
      planConflict("拆合数量须逐项守恒，不能新增或丢弃项目货物");
    const movementId = randomUUID(), records: ProjectPlanRecord[] = [], to: ProjectMovement["to"] = [],
      remaining = sources.map(source => ({ ...source, left: decimal(source.quantity) }));
    for (const target of command.targets) {
      let required = decimal(target.quantity);
      const provenance = new Map<string, ReturnType<typeof decimal>>();
      for (const source of remaining) {
        if (compare(required, exact(0n)) === 0) break;
        const used = compare(source.left, required) <= 0 ? source.left : required;
        if (compare(used, exact(0n)) > 0) {
          const prior = provenance.get(source.position.batchId) ?? exact(0n);
          provenance.set(source.position.batchId, add(prior, used));
        }
        source.left = subtract(source.left, used); required = subtract(required, used);
      }
      const batch: ProjectBatch = { ...workflow.stamp(context, project.id), state: "recorded", title: target.title, lineId: first.lineId, unit: first.unit,
        sources: [...provenance].map(([batchId, value]) => ({ batchId, quantity: quantity(value) })), originMovementId: movementId };
      const position: ProjectPosition = { ...first, ...workflow.stamp(context, project.id), batchId: batch.id, quantity: target.quantity };
      records.push({ kind: "batch", value: batch }, { kind: "position", value: position });
      to.push({ positionId: position.id, batchId: batch.id, lineId: first.lineId, unit: first.unit, quantity: target.quantity });
    }
    for (const source of sources) records.push({ kind: "position", value: { ...source.position, ...workflow.stamp(context, project.id, source.position),
      quantity: quantity(subtract(decimal(source.position.quantity), decimal(source.quantity))) } });
    const movement: ProjectMovement = { ...workflow.stamp(context, project.id), id: movementId, state: "recorded", actorEnterpriseId: enterpriseId, contractId: order.id,
      operationId: command.operationId, movementType: "restructure", from: sources.map(({ position, quantity }) => ({ positionId: position.id, batchId: position.batchId,
        lineId: position.lineId, unit: position.unit, quantity })), to, reversedMovementId: null, source: { kind: "batch", id: movementId, revision: 1 },
      occurredAt: workflow.clock().toISOString(), evidence: command.evidence, measurement: null };
    records.unshift({ kind: "movement", value: movement });
    for (const record of records) await repository.save(record, record.value.revision - 1);
    await cargo.ledgerIn(context, project.id);
    return workflow.result(context, enterpriseId, command.operationId, "restructure_project_cargo", records);
  });
}

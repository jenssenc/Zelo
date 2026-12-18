/** 项目实物只沿原计划表首接一次，逐合同领取自己的批次；跨合同换手必须经过真实双边交接。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact, multiply, subtract } from "../billing/decimal";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import { ProjectCargoLedger, ReceiveProjectCargo, ReserveProjectCargo, type ProjectBatch, type ProjectMovement, type ProjectPlanRecord, type ProjectPosition, type ProjectReservation } from "./project-contracts";
import type { PlansContext } from "./ports";
import { expectPlanRevision } from "./context";
import { EndCargoReservation } from "./contracts";
import type { ProjectPlansWorkflow } from "./project-context";
import { contractFlowIds, contractSegmentCargo, projectCargoBalances, validateProjectPlan } from "./project-rules";
import { assertCargoAgainst, planConflict, positionAvailability, positive, quantity, sumQuantity, validateMeasurement } from "./rules";
import { restructureProjectCargo } from "./project-batches";
export class ProjectPlansCargo {
  constructor(readonly workflow: ProjectPlansWorkflow) {}
  async ledgerIn(context: PlansContext, projectId: string) {
    const project = await this.workflow.project(context, projectId), repository = context.store.transportPlans.projects;
    const positions = await repository.records(projectId, "position"), movements = await repository.records(projectId, "movement"),
      reservations = await repository.records(projectId, "reservation"), holds = await repository.records(projectId, "hold");
    return ProjectCargoLedger.parse({ projectId, projectRevision: project.revision, balances: projectCargoBalances(project, positions, movements, reservations, holds), positions, reservations, holds });
  }
  private async save(context: PlansContext, records: ProjectPlanRecord[]) {
    for (const record of records) await context.store.transportPlans.projects.save(record, record.value.revision - 1);
    await this.ledgerIn(context, records[0].value.projectId);
  }
  receive(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ReceiveProjectCargo.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "plans:manage", "receive_project_cargo", command.projectId, command, false, async context => {
      await context.store.orders.lockProject(command.projectId);
      const { project, orders } = await workflow.authority(context, enterpriseId, command.projectId), order = orders.find(value => value.id === command.orderId);
      if (!order) planConflict("原项目合同缺失"); expectPlanRevision(order, command.expectedOrderRevision); await workflow.effective(context, order, enterpriseId);
      const plan = await workflow.get(context, "plan", command.planId);
      if (plan.projectId !== project.id || plan.state !== "confirmed") planConflict("首接须沿本项目全部所需合同已确认的共同计划");
      validateProjectPlan(plan, project, orders); assertCargoAgainst(project.cargo, [command.cargo]); assertCargoAgainst(effectiveOrderAllocations(order), [command.cargo]);
      const ownFlows = contractFlowIds(plan, order.id), roots = plan.flows.filter(value => !value.sources.length && ownFlows.includes(value.id)
        && value.cargo.some(line => line.lineId === command.cargo.lineId && line.unit === command.cargo.unit));
      if (!roots.some(value => { const segment = plan.segments.find(segment => segment.id === value.segmentId)!; return segment.from.id === command.node.id && segment.from.version === command.node.version; }))
        planConflict("仅承接项目源头批次的真实合同可首接；中段不能重复建立库存");
      validateMeasurement(command.measurement, command.receivedAt, workflow.clock());
      if (["tonne", "kg"].includes(command.cargo.unit) && (command.measurement.net === null || compare(multiply(decimal(command.cargo.quantity), exact(command.cargo.unit === "tonne" ? 1000n : 1n)),
        multiply(decimal(command.measurement.net), exact(command.measurement.weightUnit === "tonne" ? 1000n : 1n))) !== 0)) planConflict("项目首接重量须与原计量净重相等");
      const ledger = await this.ledgerIn(context, project.id), balance = ledger.balances.find(value => value.lineId === command.cargo.lineId)!;
      const prior = await context.store.transportPlans.projects.records(project.id, "movement"), ownReceived = subtract(
        sumQuantity(prior.filter(value => value.contractId === order.id && value.movementType === "receive").flatMap(value => value.to).filter(value => value.lineId === command.cargo.lineId), value => value.quantity),
        sumQuantity(prior.filter(value => value.contractId === order.id && value.movementType === "receive_reversal").flatMap(value => value.from).filter(value => value.lineId === command.cargo.lineId), value => value.quantity));
      const ownLimit = sumQuantity(roots.flatMap(value => value.cargo).filter(value => value.lineId === command.cargo.lineId), value => value.quantity);
      if (compare(decimal(command.cargo.quantity), decimal(balance.unreceived)) > 0 || compare(add(ownReceived, decimal(command.cargo.quantity)), ownLimit) > 0) planConflict("超过项目唯一未接量或本合同首段分配量");
      const movementId = randomUUID(), batch: ProjectBatch = { ...workflow.stamp(context, project.id), state: "recorded", lineId: command.cargo.lineId, unit: command.cargo.unit,
        title: command.batchTitle, sources: [], originMovementId: movementId };
      const position: ProjectPosition = { ...workflow.stamp(context, project.id), state: "recorded", batchId: batch.id, ...command.cargo,
        custodianEnterpriseId: enterpriseId, contractId: order.id, sourceFlowId: null, location: { kind: "node", node: command.node } };
      const movement: ProjectMovement = { ...workflow.stamp(context, project.id), id: movementId, actorEnterpriseId: enterpriseId, contractId: order.id, state: "recorded",
        operationId: command.operationId, movementType: "receive", from: [], to: [{ positionId: position.id, batchId: batch.id, ...command.cargo }],
        reversedMovementId: null, source: { kind: "receipt", id: movementId, revision: 1 }, occurredAt: command.receivedAt, measurement: command.measurement, evidence: command.evidence };
      const records: ProjectPlanRecord[] = [{ kind: "movement", value: movement }, { kind: "batch", value: batch }, { kind: "position", value: position }];
      await this.save(context, records); return workflow.result(context, enterpriseId, command.operationId, "receive_project_cargo", records);
    });
  }
  restructure(principal: CorePrincipal, enterpriseId: string, input: unknown) { return restructureProjectCargo(this, principal, enterpriseId, input); }
  reserve(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ReserveProjectCargo.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "plans:manage", "reserve_project_cargo", command.positionId, command, true, async context => {
      await context.store.orders.lockProject(command.projectId); const { project, orders } = await workflow.authority(context, enterpriseId, command.projectId);
      const order = orders.find(value => value.id === command.orderId); if (!order) planConflict("本项目合同缺失"); await workflow.effective(context, order, enterpriseId);
      const repository = context.store.transportPlans.projects; await repository.lockPositions([command.positionId]);
      const plan = await workflow.get(context, "plan", command.planId), ledger = await this.ledgerIn(context, project.id), position = ledger.positions.find(value => value.id === command.positionId);
      expectPlanRevision(position, command.expectedRevision); const segment = plan.segments.find(value => value.id === command.segmentId);
      if (plan.projectId !== project.id || plan.state !== "confirmed" || !segment || !position || position.uncollectedReturnId || position.contractId !== order.id || position.custodianEnterpriseId !== enterpriseId
        || position.location.kind !== "node" || position.location.node.id !== segment.from.id || position.location.node.version !== segment.from.version) planConflict("预留只能领用本合同当前已实收的节点货物，不能代上段移交");
      validateProjectPlan(plan, project, orders);
      const line = contractSegmentCargo(plan, order.id, segment.id).find(value => value.lineId === position.lineId && value.unit === position.unit),
        used = sumQuantity(ledger.reservations.filter(value => value.contractId === order.id && value.segmentId === segment.id && value.lineId === position.lineId && value.state !== "released"), value => value.quantity);
      if (!line || compare(add(used, positive(command.quantity, position.unit)), decimal(line.quantity)) > 0
        || compare(decimal(command.quantity), positionAvailability(position, ledger.reservations, ledger.holds).free) > 0) planConflict("超过本合同本段计划量或当前无争议可用货物");
      const reservation: ProjectReservation = { ...workflow.stamp(context, project.id), state: "reserved", executorEnterpriseId: enterpriseId, contractId: order.id,
        positionId: position.id, batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: command.quantity, planId: plan.id, segmentId: segment.id,
        waybillId: null, evidence: command.evidence, endedAt: null };
      const records: ProjectPlanRecord[] = [{ kind: "reservation", value: reservation }, { kind: "position", value: { ...position, ...workflow.stamp(context, project.id, position) } }];
      await this.save(context, records); return workflow.result(context, enterpriseId, command.operationId, "reserve_project_cargo", records);
    });
  }
  release(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = EndCargoReservation.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "plans:manage", "release_project_reservation", id, command, false, async context => {
      const observed = await workflow.get(context, "reservation", id); await context.store.orders.lockProject(observed.projectId);
      const previous = await workflow.get(context, "reservation", id); expectPlanRevision(previous, command.expectedRevision);
      const { orders } = await workflow.authority(context, enterpriseId, previous.projectId);
      if (previous.executorEnterpriseId !== enterpriseId || !orders.some(value => value.id === previous.contractId && value.enterpriseId === enterpriseId)
        || previous.state !== "reserved" || previous.waybillId || previous.bookingId) planConflict("只能释放本合同尚未交给运单或订舱的原预留；运输预留须经原运输办理");
      await context.store.transportPlans.projects.lockPositions([previous.positionId]); const position = await workflow.get(context, "position", previous.positionId);
      if (position.contractId !== previous.contractId || position.custodianEnterpriseId !== enterpriseId || position.projectId !== previous.projectId) planConflict("预留与当前保管关系不符");
      const records: ProjectPlanRecord[] = [{ kind: "reservation", value: { ...previous, ...workflow.stamp(context, previous.projectId, previous), state: "released", evidence: command.evidence, endedAt: workflow.clock().toISOString() } },
        { kind: "position", value: { ...position, ...workflow.stamp(context, position.projectId, position) } }];
      await this.save(context, records); return workflow.result(context, enterpriseId, command.operationId, "release_project_reservation", records);
    });
  }
}

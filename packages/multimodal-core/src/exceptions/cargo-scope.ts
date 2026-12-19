/** 签收在旧合同或项目原货物仓储二选一；同一数量计算、位置锁及CAS，不复制库存或操作收据。 */
import type { Order } from "../orders/contracts";
import type { CargoHold, CargoMovement, CargoPosition } from "../transport-plans/contracts";
import type { ProjectHold, ProjectMovement, ProjectPosition } from "../transport-plans/project-contracts";
import { projectCargoBalances } from "../transport-plans/project-rules";
import { cargoBalances, planConflict, positive } from "../transport-plans/rules";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";

export type ExceptionPosition = CargoPosition | ProjectPosition;
export type ExceptionHold = CargoHold | ProjectHold;
export type ExceptionMovement = CargoMovement | ProjectMovement;
export type ExceptionCargoRecord = { kind: "position"; value: ExceptionPosition }
  | { kind: "hold"; value: ExceptionHold } | { kind: "movement"; value: ExceptionMovement };
type Identity = Pick<CargoPosition, "id" | "revision" | "createdAt" | "createdBy">;
type MovementFacts = Pick<CargoMovement, "operationId" | "movementType" | "from" | "to" | "source" | "occurredAt" | "evidence" | "measurement" | "reversedMovementId">;

export class ExceptionCargoScope {
  constructor(readonly workflow: ExceptionsWorkflow) {}
  protected stamp(context: ExceptionsContext, order: Order, previous?: Identity) {
    const { enterpriseId: _enterprise, operatorEnterpriseId: _operator, orderId: _order, customerUserId: _customer, projectId: _project, ...stamp }
      = this.workflow.stamp(context, order, order.enterpriseId, previous);
    return stamp;
  }
  belongs(order: Order, position: ExceptionPosition) {
    return position.tenantId === order.tenantId && (order.projectScope
      ? "projectId" in position && position.projectId === order.projectScope.projectId && position.contractId === order.id
      : "orderId" in position && position.orderId === order.id && position.enterpriseId === order.enterpriseId);
  }
  async facts(context: ExceptionsContext, order: Order) {
    const authority = await this.workflow.projectAuthority(context, order);
    if (authority) {
      const { project, release: projectRelease, releasedContracts } = authority;
      const repository = context.store.transportPlans.projects, positions = await repository.records(project.id, "position"),
        holds = await repository.records(project.id, "hold"), reservations = await repository.records(project.id, "reservation"), movements = await repository.records(project.id, "movement");
      const balances = projectCargoBalances(project, positions, movements, reservations, holds);
      return { project, projectRelease, releasedContracts, balances, allPositions: positions, positions: positions.filter(value => value.contractId === order.id), holds: holds.filter(value => value.contractId === order.id),
        reservations: reservations.filter(value => value.contractId === order.id), movements };
    }
    const repository = context.store.transportPlans, positions = await repository.records(order.id, "position"), holds = await repository.records(order.id, "hold"),
      reservations = await repository.records(order.id, "reservation"), movements = await repository.records(order.id, "movement");
    return { project: null, projectRelease: null, releasedContracts: [], allPositions: positions, positions, holds, reservations, movements, balances: cargoBalances(order, positions, movements, reservations, holds) };
  }
  protected async lock(context: ExceptionsContext, order: Order, ids: readonly string[]) {
    if (order.projectScope) {
      await context.store.orders.lockProject(order.projectScope.projectId);
      await context.store.transportPlans.projects.lockPositions(ids);
    } else await context.store.transportPlans.lockPositions(ids);
  }
  protected async save(context: ExceptionsContext, order: Order, records: ExceptionCargoRecord[]) {
    for (const record of records) {
      const value = record.value;
      if (value.tenantId !== context.access.tenantId || ("projectId" in value
        ? value.projectId !== order.projectScope?.projectId || value.contractId !== order.id
        : !!order.projectScope || value.orderId !== order.id || value.enterpriseId !== order.enterpriseId)) planConflict("本次签收不能改写其他合同或货物账");
      // 逐kind保留原闭合类型；仓储仍解析正式schema，不能靠类型断言把项目对象塞进旧合同仓储。
      if (record.kind === "position") {
        const item = record.value;
        if ("projectId" in item) await context.store.transportPlans.projects.save({ kind: "position", value: item }, item.revision - 1);
        else await context.store.transportPlans.save({ kind: "position", value: item }, item.revision - 1);
      } else if (record.kind === "hold") {
        const item = record.value;
        if ("projectId" in item) await context.store.transportPlans.projects.save({ kind: "hold", value: item }, item.revision - 1);
        else await context.store.transportPlans.save({ kind: "hold", value: item }, item.revision - 1);
      } else {
        const item = record.value;
        if ("projectId" in item) await context.store.transportPlans.projects.save({ kind: "movement", value: item }, item.revision - 1);
        else await context.store.transportPlans.save({ kind: "movement", value: item }, item.revision - 1);
      }
    }
    await this.facts(context, order);
  }
  protected touch<T extends ExceptionPosition | ExceptionHold>(context: ExceptionsContext, order: Order, value: T): T {
    return { ...value, ...this.stamp(context, order, value) };
  }
  protected freeze(context: ExceptionsContext, order: Order, position: ExceptionPosition, amount: string, sourceId: string, reason: string): ExceptionHold {
    positive(amount, position.unit);
    const value = { ...this.stamp(context, order), positionId: position.id, state: "frozen" as const, lineId: position.lineId,
      unit: position.unit, quantity: amount, sourceId, reason, releaseEvidence: null, releasedAt: null };
    return "projectId" in position ? { ...value, projectId: position.projectId, contractId: position.contractId, responsibleEnterpriseId: position.custodianEnterpriseId }
      : { ...value, enterpriseId: order.enterpriseId, orderId: order.id };
  }
  protected release(context: ExceptionsContext, order: Order, hold: ExceptionHold, evidence: string): ExceptionHold {
    return { ...this.touch(context, order, hold), state: "released", releaseEvidence: evidence, releasedAt: this.workflow.clock().toISOString() };
  }
  protected position(context: ExceptionsContext, order: Order, source: ExceptionPosition, quantity: string, location: CargoPosition["location"]): ExceptionPosition {
    const value = { ...this.stamp(context, order), state: "recorded" as const, batchId: source.batchId, lineId: source.lineId, unit: source.unit, quantity, location };
    return "projectId" in source ? { ...value, projectId: source.projectId, contractId: source.contractId, custodianEnterpriseId: source.custodianEnterpriseId,
      sourceFlowId: source.sourceFlowId, ...(source.receivingFlowId ? { receivingFlowId: source.receivingFlowId } : {}),
      ...(source.receivingCommissionId ? { receivingCommissionId: source.receivingCommissionId } : {}) }
      : { ...value, enterpriseId: order.enterpriseId, orderId: order.id };
  }
  protected movement(context: ExceptionsContext, order: Order, facts: MovementFacts): ExceptionMovement {
    const value = { ...this.stamp(context, order), state: "recorded" as const, ...facts };
    return order.projectScope ? { ...value, projectId: order.projectScope.projectId, contractId: order.id,
      actorEnterpriseId: context.principal.audience === "client" ? null : order.enterpriseId }
      : { ...value, enterpriseId: order.enterpriseId, orderId: order.id };
  }
}

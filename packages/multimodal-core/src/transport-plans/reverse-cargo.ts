/** 逆向货物仅写原合同或项目仓储；同一守恒、位置锁及CAS，不建库存、收据或通用移动接口。 */
import type { CargoHold, CargoMovement, CargoPosition, CargoReservation } from "./contracts";
import type { ReverseCommissionCustody } from "./reverse-commission-custody-contracts";
import type { TransportReference } from "../transport-resources/contracts";
import type { ProjectHold, ProjectMovement, ProjectPosition, ProjectReservation } from "./project-contracts";
import type { WaybillsRepository } from "../waybills/ports";
import { HandoverSchema } from "../handovers/contracts";
import { assertPickupHandoverMovementIn, assertPickupHandoverReversalMovementIn } from "../handovers/pickup-history";
import type { HandoversRepository } from "../handovers/ports";
import type { PlansContext, PlansStore } from "./ports";
import type { ReverseTransportPlans } from "./reverse-plans";
import type { ReverseExecutionReference } from "./reverse-execution-contracts";
import { reverseExecutionScopeIn, type ReverseExecutionScope } from "./reverse-execution-scope";
import type { ProjectExecutionStage } from "./project-execution-scope";
import { cargoBalances, planConflict, positive } from "./rules";
import { projectCargoBalances } from "./project-rules";
import { compare, decimal } from "../billing/decimal";
import { reverseMovementEnterprise, reversePositionCustody, reverseReservationEnterprise } from "./contract-reverse-custody";
import { reversePlanAncestryIn, reversePlanLineageHistoryIn } from "./reverse-plan-basis";
import type { ExceptionsContext, ExceptionsRepository } from "../exceptions/ports";
import { assertReverseReturnReceiptIn } from "../exceptions/reverse-return-receipts";

export type ReverseCargoContext = PlansContext & { store: PlansStore & { waybills: WaybillsRepository;
  handovers?: Pick<HandoversRepository, "version" | "operation">;
  exceptions?: Pick<ExceptionsRepository, "version" | "operation"> } };
export interface ReverseLineage { sources: Set<string | null>; receiverFlowId: string | null;
  handoverRoot?: { planId: string; flowId: string; positionId: string };
  /** 仅由已核双签沿同一节点继承；装载或其他实际移动不继承场站来源。 */
  nodeHandoverSources?: ReadonlyMap<string, { enterpriseId: string; commission: ReverseCommissionCustody["positions"][number]["originalCommission"]; node: TransportReference }> }
export type ReversePosition = CargoPosition | ProjectPosition;
export type ReverseReservation = CargoReservation | ProjectReservation;
export type ReverseHold = CargoHold | ProjectHold;
export type ReverseMovement = CargoMovement | ProjectMovement;
export type ReverseCargoRecord = { kind: "position"; value: ReversePosition } | { kind: "reservation"; value: ReverseReservation }
  | { kind: "hold"; value: ReverseHold } | { kind: "movement"; value: ReverseMovement };
type Identity = { id: string; revision: number; createdBy: string; createdAt: string };
type MovementFacts = Pick<CargoMovement, "operationId" | "movementType" | "from" | "to" | "source" | "occurredAt" | "evidence" | "measurement" | "reversedMovementId">;

type ReverseCargoAccount = Pick<ReverseExecutionScope, "order" | "project" | "executorEnterpriseId">;
/** 原站卸货实际保管只允许节点交出；没有逆向委托方的预留、装运或计划权限。 */
export type RetainedOriginCustody = ReverseCargoAccount & { retainedPickupId: string; rootPositionIds: ReadonlySet<string> };
type PositionCustody = ReverseExecutionScope | RetainedOriginCustody;

export class ReverseCargoLedger {
  constructor(readonly plans: ReverseTransportPlans) {}
  scopeIn(context: PlansContext, enterpriseId: string, reference: ReverseExecutionReference, stage: ProjectExecutionStage, waybillId?: string) {
    return reverseExecutionScopeIn(this.plans, context, enterpriseId, reference, stage, waybillId);
  }
  readIn(context: PlansContext, enterpriseId: string, reference: ReverseExecutionReference) { return this.scopeIn(context, enterpriseId, reference, "read"); }
  stampIn(context: PlansContext, scope: ReverseCargoAccount, previous?: Identity) {
    const { enterpriseId: _enterprise, orderId: _order, ...stamp } = this.plans.workflow.stamp(context, scope.order.enterpriseId, scope.order.id, previous);
    return stamp;
  }
  belongs(scope: ReverseCargoAccount, value: ReversePosition | ReverseReservation | ReverseHold | ReverseMovement) {
    return value.tenantId === scope.order.tenantId && (scope.project
      ? "projectId" in value && value.projectId === scope.project.id && value.contractId === scope.order.id
      : "orderId" in value && value.orderId === scope.order.id && value.enterpriseId === scope.order.enterpriseId);
  }
  private custodyMatches(scope: ReverseExecutionScope, value: ReversePosition) {
    const custody = reversePositionCustody(value);
    if (custody.enterpriseId !== scope.executorEnterpriseId) return false;
    if (!("projectId" in value || value.reverseCustody) || custody.receivingCommissionId === (scope.commission?.id ?? null)) return true;
    const binding = scope.custodyContinuation?.positions.find(row => row.positionId === value.id);
    return !!binding && value.location.kind === "node" && scope.custodyContinuation?.enterpriseId === scope.executorEnterpriseId
      && binding.originalCommission.id === custody.receivingCommissionId && binding.lineId === value.lineId && binding.unit === value.unit
      && binding.node.id === value.location.node.id && binding.node.version === value.location.node.version;
  }
  owns(scope: PositionCustody, value: ReversePosition | ReverseReservation) {
    if (!this.belongs(scope, value)) planConflict("逆向货物不属于本次原合同及唯一数量账");
    if ("retainedPickupId" in scope) {
      if (!("location" in value) || value.location.kind !== "node" || value.uncollectedReturnId !== scope.retainedPickupId
        || !scope.rootPositionIds.has(value.id) || reversePositionCustody(value).enterpriseId !== scope.executorEnterpriseId
        || reversePositionCustody(value).receivingCommissionId !== null)
        return planConflict("原站交出只可使用原实际保管方的同次卸货位置");
      return;
    }
    if ("location" in value) {
      if (!this.custodyMatches(scope, value))
        planConflict("逆向实际保管或原受托接收不属于本次执行企业及原接受依据");
    } else if (reverseReservationEnterprise(value) !== scope.executorEnterpriseId || value.planId !== scope.plan.id || value.segmentId !== scope.segment.id
      || JSON.stringify(value.reverseExecution) !== JSON.stringify(scope.reference)
      || !("projectId" in value) && value.reverseAllocation && (value.reverseAllocation.flowId !== scope.flow.id
        || value.reverseAllocation.commissionId !== (scope.commission?.id ?? null)))
      planConflict("逆向预留与准确原执行企业、计划、批次或确认依据不符");
  }
  async factsIn(context: PlansContext, scope: ReverseCargoAccount) {
    const repository = context.store.transportPlans;
    if (scope.project) {
      const store = repository.projects, id = scope.project.id, [positions, reservations, holds, movements] = await Promise.all([
        store.records(id, "position"), store.records(id, "reservation"), store.records(id, "hold"), store.records(id, "movement")]);
      const balances = projectCargoBalances(scope.project, positions, movements, reservations, holds);
      return { positions: positions.filter(value => value.contractId === scope.order.id), reservations: reservations.filter(value => value.contractId === scope.order.id),
        holds: holds.filter(value => value.contractId === scope.order.id), movements: movements.filter(value => value.contractId === scope.order.id), balances };
    }
    const [positions, reservations, holds, movements] = await Promise.all([repository.records(scope.order.id, "position"), repository.records(scope.order.id, "reservation"),
      repository.records(scope.order.id, "hold"), repository.records(scope.order.id, "movement")]);
    return { positions, reservations, holds, movements, balances: cargoBalances(scope.order, positions, movements, reservations, holds) };
  }
  async lockIn(context: PlansContext, scope: ReverseCargoAccount, ids: readonly string[]) {
    if (scope.project) { await context.store.orders.lockProject(scope.project.id); await context.store.transportPlans.projects.lockPositions(ids); }
    else await context.store.transportPlans.lockPositions(ids);
  }
  async saveIn(context: PlansContext, scope: ReverseCargoAccount, changes: ReverseCargoRecord[]) {
    for (const change of changes) {
      if (!this.belongs(scope, change.value)) planConflict("逆向动作不能写入其他合同或另一货物账");
      if (change.kind === "position") {
        const value = change.value;
        if ("projectId" in value) await context.store.transportPlans.projects.save({ kind: "position", value }, value.revision - 1);
        else await context.store.transportPlans.save({ kind: "position", value }, value.revision - 1);
      } else if (change.kind === "reservation") {
        const value = change.value;
        if ("projectId" in value) await context.store.transportPlans.projects.save({ kind: "reservation", value }, value.revision - 1);
        else await context.store.transportPlans.save({ kind: "reservation", value }, value.revision - 1);
      } else if (change.kind === "hold") {
        const value = change.value;
        if ("projectId" in value) await context.store.transportPlans.projects.save({ kind: "hold", value }, value.revision - 1);
        else await context.store.transportPlans.save({ kind: "hold", value }, value.revision - 1);
      } else {
        const value = change.value;
        if ("projectId" in value) await context.store.transportPlans.projects.save({ kind: "movement", value }, value.revision - 1);
        else await context.store.transportPlans.save({ kind: "movement", value }, value.revision - 1);
      }
    }
    await this.factsIn(context, scope);
  }
  touchIn<T extends ReversePosition | ReverseReservation | ReverseHold>(context: PlansContext, scope: ReverseCargoAccount, value: T): T {
    return { ...value, ...this.stampIn(context, scope, value) };
  }
  positionIn(context: PlansContext, scope: ReverseExecutionScope, source: ReversePosition, quantity: string, location: CargoPosition["location"],
    flowId = reversePositionCustody(source).sourceFlowId, receivingFlowId?: string): ReversePosition {
    const value = { ...this.stampIn(context, scope), state: "recorded" as const, batchId: source.batchId, lineId: source.lineId, unit: source.unit, quantity, location,
      ...(source.uncollectedReturnId ? { uncollectedReturnId: source.uncollectedReturnId } : {}) };
    return scope.project ? { ...value, projectId: scope.project.id, contractId: scope.order.id, custodianEnterpriseId: scope.executorEnterpriseId,
      sourceFlowId: flowId, ...(receivingFlowId ? { receivingFlowId } : {}), ...(scope.commission ? { receivingCommissionId: scope.commission.id } : {}) }
      : { ...value, enterpriseId: scope.order.enterpriseId, orderId: scope.order.id,
        reverseCustody: { enterpriseId: scope.executorEnterpriseId, sourceFlowId: flowId, receivingFlowId: receivingFlowId ?? null,
          receivingCommissionId: scope.commission?.id ?? null } };
  }
  movementIn(context: PlansContext, scope: ReverseCargoAccount, facts: MovementFacts): ReverseMovement {
    const value = { ...this.stampIn(context, scope), state: "recorded" as const, ...facts };
    return scope.project ? { ...value, projectId: scope.project.id, contractId: scope.order.id, actorEnterpriseId: scope.executorEnterpriseId }
      : { ...value, enterpriseId: scope.order.enterpriseId, orderId: scope.order.id, reverseActorEnterpriseId: scope.executorEnterpriseId };
  }
  holdIn(context: PlansContext, scope: PositionCustody, position: ReversePosition, amount: string, sourceId: string, reason: string): ReverseHold {
    positive(amount, position.unit); this.owns(scope, position);
    const value = { ...this.stampIn(context, scope), state: "frozen" as const, positionId: position.id, lineId: position.lineId, unit: position.unit,
      quantity: amount, sourceId, reason, releasedAt: null, releaseEvidence: null };
    return scope.project ? { ...value, projectId: scope.project.id, contractId: scope.order.id, responsibleEnterpriseId: scope.executorEnterpriseId }
      : { ...value, enterpriseId: scope.order.enterpriseId, orderId: scope.order.id, reverseResponsibleEnterpriseId: scope.executorEnterpriseId };
  }
  private async assertDestinationsIn(context: PlansContext, scope: ReverseExecutionScope, facts: Awaited<ReturnType<ReverseCargoLedger["factsIn"]>>,
    lines: ReverseMovement["to"], expected: ReturnType<typeof reversePositionCustody>, exact = true) {
    for (const line of lines) {
      const original = scope.project ? await context.store.transportPlans.projects.version("position", line.positionId, 1)
        : await context.store.transportPlans.version("position", line.positionId, 1), current = facts.positions.find(value => value.id === line.positionId);
      if (!original || !current || !this.belongs(scope, original) || !this.belongs(scope, current) || original.batchId !== line.batchId
        || original.lineId !== line.lineId || original.unit !== line.unit || (exact ? compare(decimal(original.quantity), decimal(line.quantity)) !== 0
          : compare(decimal(original.quantity), decimal(line.quantity)) < 0))
        planConflict("逆向目标位置缺少原创建历史或同次真实分配");
      const custody = reversePositionCustody(original);
      if (custody.enterpriseId !== expected.enterpriseId || JSON.stringify(custody) !== JSON.stringify(reversePositionCustody(current))
        || ("projectId" in original || original.reverseCustody) && (custody.sourceFlowId !== expected.sourceFlowId
          || custody.receivingFlowId !== expected.receivingFlowId || custody.receivingCommissionId !== expected.receivingCommissionId))
        planConflict("逆向目标的原保管企业、批次或接受委托与创建历史不符");
    }
  }
  /** 跨版本只衔接每一代明确保留的原运单及位置；不以同节点或同接回号放宽上下段关系。 */
  async assertTransferIn(context: ReverseCargoContext, source: ReverseExecutionScope, receiver: ReverseExecutionScope, waybillId: string,
    lines?: readonly { positionId: string; quantity: string }[]) {
    if (source.order.id !== receiver.order.id || source.reference.pickupId !== receiver.reference.pickupId
      || source.reference.sourceHash !== receiver.reference.sourceHash || !receiver.flow.sources.some(value => value.flowId === source.flow.id))
      planConflict("逆向交接缺少相符的原合同、接回及上下段分配");
    if (source.plan.id === receiver.plan.id && source.plan.version === receiver.plan.version) return;
    const chain = await reversePlanAncestryIn(context, receiver.confirmedPlan);
    if (!chain.has(source.plan.id)) planConflict("逆向跨版本交接没有原双方已确认的父链");
    let child = receiver.confirmedPlan;
    while (child.id !== source.plan.id) {
      const continuation = child.continuation, bindings = continuation?.pending.filter(value => value.waybillId === waybillId && value.destination === "future_flow");
      if (!continuation || !continuation.retainedWaybillIds.includes(waybillId) || !bindings?.length)
        planConflict("原运单未获逐代后继的实际交接接续确认");
      if (lines) for (const line of lines) {
        const binding = bindings.find(value => value.positionId === line.positionId), original = binding ? source.project
          ? await context.store.transportPlans.projects.version("position", binding.positionId, binding.expectedRevision)
          : await context.store.transportPlans.version("position", binding.positionId, binding.expectedRevision) : null;
        if (!binding || !original || !this.belongs(source, original) || original.location.kind !== "waybill" || original.location.waybillId !== waybillId
          || compare(decimal(original.quantity), decimal(binding.quantity)) !== 0 || compare(decimal(line.quantity), decimal(binding.quantity)) > 0)
          planConflict("跨版本交接位置或数量超出原已确认的在途绑定");
      }
      child = chain.get(continuation.sourcePlan.planId)!;
    }
  }
  /** 只沿本次接回的原移动后继找批次；同节点、同货物行不能替代这次实物来源。 */
  async lineageIn(context: ReverseCargoContext, scope: ReverseExecutionScope, facts: Awaited<ReturnType<ReverseCargoLedger["factsIn"]>>) {
    const related = new Map<string, ReverseLineage>(scope.plan.source.origins.map(line => [line.positionId, { sources: new Set([null]), receiverFlowId: null }])),
      examined = new Set<string>(), history = await reversePlanLineageHistoryIn(context, scope.confirmedPlan);
    let changed = true;
    while (changed) {
      changed = false;
      for (const movement of facts.movements) {
        if (examined.has(movement.id) || !movement.from.some(line => related.has(line.positionId))) continue;
        if (movement.from.some(line => !related.has(line.positionId))) continue;
        if (!this.belongs(scope, movement) || Date.parse(movement.occurredAt) < Date.parse(scope.plan.source.occurredAt)) planConflict("逆向后继移动不属于原合同或早于实际接回");
        examined.add(movement.id);
        const sources = new Set(movement.from.flatMap(line => [...related.get(line.positionId)!.sources])),
          receivers = new Set(movement.from.map(line => related.get(line.positionId)!.receiverFlowId));
        if (receivers.size > 1 && movement.movementType !== "handover") planConflict("逆向后继合并了不同下段接收分配，须保留逐来源准确数量");
        const destinationLineage = new Map<string, ReverseLineage>();
        let receiverFlowId = [...receivers][0] ?? null;
        if (movement.movementType === "load") {
          const waybill = movement.source.kind === "waybill" ? await context.store.waybills.version("waybill", movement.source.id, movement.source.revision) : undefined;
          const original = await context.store.waybills.operation(movement.operationId), plan = waybill?.reverseExecution ? history.get(waybill.reverseExecution.planId) : null;
          if (!waybill || !plan || !waybill.reverseExecution || waybill.reverseExecution.pickupId !== scope.reference.pickupId
            || waybill.reverseExecution.planVersion !== plan.version || waybill.reverseExecution.sourceHash !== scope.reference.sourceHash
            || waybill.orderId !== scope.order.id || waybill.state !== "loaded"
            || reverseMovementEnterprise(movement) !== waybill.operatorEnterpriseId
            || Date.parse(waybill.loadedAt!) !== Date.parse(movement.occurredAt) || !plan.flows.some(flow => flow.id === waybill.flowId)
            || original.status !== "recorded" || original.receipt.action !== "load_waybill" || original.receipt.tenantId !== scope.order.tenantId
            || original.receipt.enterpriseId !== waybill.operatorEnterpriseId || original.receipt.actorId !== waybill.updatedBy
            || !original.receipt.records.some(value => value.kind === "waybill" && value.id === waybill.id && value.revision === movement.source.revision && value.state === "loaded")
            || movement.to.length !== waybill.custodyPositionIds.length || movement.to.some(line => !waybill.custodyPositionIds.includes(line.positionId)))
            planConflict("逆向后继装载缺少本计划原运单、准确保管分配及同次唯一收据");
          const executed = await this.readIn(context, waybill.operatorEnterpriseId, waybill.reverseExecution!);
          if (executed.plan.id !== plan.id || executed.flow.id !== waybill.flowId
            || (executed.commission?.id ?? null) !== waybill.commissionId || (executed.commission?.version ?? null) !== waybill.commissionVersion)
            planConflict("逆向历史装载的实际执行企业与原接受依据不符");
          await this.assertDestinationsIn(context, scope, facts, movement.to, { enterpriseId: waybill.operatorEnterpriseId,
            sourceFlowId: waybill.flowId, receivingFlowId: null, receivingCommissionId: executed.commission?.id ?? null });
          sources.clear(); sources.add(waybill.flowId); receiverFlowId = null;
        } else if (movement.movementType === "handover") {
          const repository = context.store.handovers;
          if (!repository || movement.source.kind !== "handover") planConflict("逆向后继交接缺少原双签仓储参加者");
          const saved = await repository.version("handover", movement.source.id, movement.source.revision), original = await repository.operation(movement.operationId),
            handover = saved ? HandoverSchema.parse(saved) : undefined, transfer = handover?.reverseTransfer, reversed = movement.reversedMovementId !== null;
          if (!saved) {
            const pickup = reversed ? await assertPickupHandoverReversalMovementIn(context, movement, facts.movements.find(row => row.id === movement.reversedMovementId))
              : await assertPickupHandoverMovementIn(context, movement), reference = pickup.receiverExecution, plan = history.get(reference.planId);
            if (!plan || reference.planVersion !== plan.version || reference.pickupId !== scope.reference.pickupId || reference.sourceHash !== scope.reference.sourceHash
              || pickup.orderId !== scope.order.id || pickup.enterpriseId !== scope.order.enterpriseId || reverseMovementEnterprise(movement) !== pickup.operatorEnterpriseId)
              planConflict("节点交接不是本次原接回及准确确认计划的保管");
            const receiver = await this.readIn(context, pickup.receiverEnterpriseId, reference), pending = receiver.commission?.reverseCustodyHandover;
            if (pending) {
              if (pending.enterpriseId !== pickup.operatorEnterpriseId || pending.receiverEnterpriseId !== pickup.receiverEnterpriseId
                || receiver.flow.sources.length || !plan.continuation?.roots.some(root => root.flowId === reference.flowId)
                || pickup.node.id !== receiver.segment.from.id || pickup.node.version !== receiver.segment.from.version)
                planConflict("后继节点交接与原待交企业、根批次或实际地点不符");
              for (let index = 0; index < movement.to.length; index++) {
                const sourceLine = (reversed ? movement.to : movement.from)[index], targetLine = movement.to[index],
                  binding = pending.positions.find(row => row.positionId === sourceLine.positionId),
                  raw = binding ? scope.project
                    ? await context.store.transportPlans.projects.version("position", binding.positionId, binding.revision)
                    : await context.store.transportPlans.version("position", binding.positionId, binding.revision) : undefined,
                  sourceOrigin = related.get(sourceLine.positionId);
                if (!binding || !raw || !sourceOrigin || !this.belongs(scope, raw) || raw.location.kind !== "node"
                  || raw.location.node.id !== pickup.node.id || raw.location.node.version !== pickup.node.version
                  || raw.batchId !== sourceLine.batchId || raw.lineId !== sourceLine.lineId || raw.unit !== sourceLine.unit
                  || compare(decimal(sourceLine.quantity), decimal(binding.quantity)) > 0)
                  planConflict("后继节点交接缺少原逐位置分配及完整实物来源");
                const custody = reversePositionCustody(raw), source = await context.store.transportPlans.get("commission", binding.originalCommission.id);
                if (custody.enterpriseId !== pending.enterpriseId || custody.receivingCommissionId !== binding.originalCommission.id
                  || !source || source.supplierEnterpriseId !== pending.enterpriseId || source.reverseExecution?.flowId !== custody.receivingFlowId)
                  planConflict("后继节点交出不是原保管企业的准确接受关系");
                await this.assertDestinationsIn(context, scope, facts, [targetLine], reversed ? custody : {
                  enterpriseId: pickup.receiverEnterpriseId, sourceFlowId: custody.sourceFlowId,
                  receivingFlowId: reference.flowId, receivingCommissionId: receiver.commission!.id }, !reversed);
                destinationLineage.set(targetLine.positionId, reversed ? sourceOrigin : { sources: new Set(sourceOrigin.sources),
                  receiverFlowId: reference.flowId, handoverRoot: { planId: reference.planId, flowId: reference.flowId, positionId: sourceLine.positionId },
                  nodeHandoverSources: new Map([...(sourceOrigin.nodeHandoverSources ?? new Map()).entries()].filter(([, source]) =>
                    source.node.id === pickup.node.id && source.node.version === pickup.node.version).concat([[sourceLine.positionId, {
                      enterpriseId: pending.enterpriseId, commission: binding.originalCommission, node: pickup.node }]])) });
              }
            } else {
              const retainedRoots = plan.source.origins.filter(row => row.uncollectedOrigin?.custodianEnterpriseId),
                actualSender = retainedRoots[0]?.uncollectedOrigin?.custodianEnterpriseId ?? scope.order.enterpriseId;
              if (pickup.operatorEnterpriseId !== actualSender || receivers.size > 1
                || (retainedRoots.length > 0 && (retainedRoots.length !== plan.source.origins.length
                  || (reversed ? movement.to : movement.from).some(line => !retainedRoots.some(root => root.positionId === line.positionId
                    && root.uncollectedOrigin?.custodianEnterpriseId === actualSender))))
                || [...sources].some(flowId => flowId !== null) || (reversed ? receiverFlowId !== reference.flowId : receiverFlowId !== null)
                || !plan.flows.some(flow => flow.id === reference.flowId && !flow.sources.length) || plan.continuation?.roots.some(root => root.flowId === reference.flowId)
                || pickup.node.id !== plan.source.pickupNode.id || pickup.node.version !== plan.source.pickupNode.version)
                planConflict("节点交接不是本次原接回首段的逐来源保管");
              await this.assertDestinationsIn(context, scope, facts, movement.to, { enterpriseId: reversed ? pickup.operatorEnterpriseId : pickup.receiverEnterpriseId,
                sourceFlowId: null, receivingFlowId: reversed ? null : reference.flowId, receivingCommissionId: reversed ? null : receiver.commission!.id }, !reversed);
              receiverFlowId = reversed ? null : reference.flowId;
            }
          } else {
            if (receivers.size > 1 || !handover || !transfer || handover.projectTransfer || handover.tenantId !== scope.order.tenantId || handover.orderId !== scope.order.id
              || !history.has(transfer.source.planId) || !history.has(transfer.receiver.planId)
              || transfer.source.planVersion !== history.get(transfer.source.planId)!.version || transfer.receiver.planVersion !== history.get(transfer.receiver.planId)!.version
              || transfer.source.pickupId !== scope.reference.pickupId || transfer.receiver.pickupId !== scope.reference.pickupId
              || transfer.source.sourceHash !== scope.reference.sourceHash || transfer.receiver.sourceHash !== scope.reference.sourceHash
              || transfer.source.orderId !== scope.order.id || transfer.receiver.orderId !== scope.order.id
              || transfer.sourceEnterpriseId !== handover.operatorEnterpriseId || transfer.receiverEnterpriseId !== handover.receiverEnterpriseId
              || (transfer.receiver.commission?.id ?? null) !== handover.receiverCommissionId
              || reverseMovementEnterprise(movement) !== transfer.sourceEnterpriseId
              || !history.get(transfer.receiver.planId)!.flows.some(flow => flow.id === transfer.receiver.flowId && flow.sources.some(source => source.flowId === transfer.source.flowId))
              || [...sources].some(flowId => flowId !== transfer.source.flowId) || handover.state !== (reversed ? "reversed" : "confirmed")
              || (reversed ? handover.reversedMovementId : handover.movementId) !== movement.id
              || original.status !== "recorded" || original.receipt.action !== (reversed ? "reverse_handover" : "confirm_handover")
              || original.receipt.tenantId !== scope.order.tenantId || original.receipt.orderId !== scope.order.id || original.receipt.enterpriseId !== handover.receiverEnterpriseId
              || original.receipt.actorId !== handover.updatedBy || !original.receipt.records.some(value => value.kind === "handover" && value.id === handover.id
                && value.revision === movement.source.revision && value.state === handover.state)
              || !reversed && (Date.parse(handover.receivedAt!) !== Date.parse(movement.occurredAt) || movement.to.length !== handover.destinationPositionIds.length
                || movement.to.some(line => !handover.destinationPositionIds.includes(line.positionId)))) planConflict("逆向后继缺少同次原双签、准确上下段分配或唯一交接收据");
            const source = await this.readIn(context, transfer.sourceEnterpriseId, transfer.source), receiver = await this.readIn(context, transfer.receiverEnterpriseId, transfer.receiver);
            await this.assertTransferIn(context, source, receiver, handover.waybillId, handover.lines);
            await this.assertDestinationsIn(context, scope, facts, movement.to, { enterpriseId: reversed ? transfer.sourceEnterpriseId : transfer.receiverEnterpriseId,
              sourceFlowId: transfer.source.flowId, receivingFlowId: reversed ? null : transfer.receiver.flowId,
              receivingCommissionId: (reversed ? source.commission?.id : receiver.commission?.id) ?? null }, !reversed);
            receiverFlowId = reversed ? null : transfer.receiver.flowId;
          }
        } else if (movement.movementType === "return") {
          const repository = context.store.exceptions, saved = repository && movement.source.kind === "exception"
            ? await repository.version("disposition", movement.source.id, movement.source.revision) : null,
            original = repository ? await repository.operation(movement.operationId) : null;
          if (!saved || saved.kind !== "confirmed_return" || saved.state !== "executed" || saved.reversePickupDispositionId !== scope.reference.pickupId
            || !saved.reversePlanId || !history.has(saved.reversePlanId) || saved.movementId !== movement.id || saved.occurredAt !== movement.occurredAt
            || original?.status !== "recorded" || original.receipt.action !== "confirm_reverse_return")
            planConflict("逆向已退回量缺少原最终运单、货主实际接收及唯一收据");
          // 原上下文原样传递；这里只核不可变实收收据，不补权限或代办退回。
          await assertReverseReturnReceiptIn(context as ExceptionsContext, original.receipt);
        } else if (!["unload", "handover", "restructure", "loss"].includes(movement.movementType))
          planConflict("原逆向货物后继不是已核装卸、交接或处置");
        for (const line of movement.to) if (!related.has(line.positionId)) {
          related.set(line.positionId, destinationLineage.get(line.positionId) ?? { sources: new Set(sources), receiverFlowId }); changed = true;
        }
      }
    }
    if (facts.movements.some(movement => !examined.has(movement.id) && movement.from.some(line => related.has(line.positionId))))
      planConflict("本次逆向货物混入其他实物来源，须先核完整分配");
    return related;
  }
  /** 实收后只沿本份双签生成的逐位置映射使用原批准量，不能以新位置号重开额度。 */
  rootPositionId(scope: ReverseExecutionScope, positionId: string, lineage: ReadonlyMap<string, ReverseLineage>) {
    const root = !scope.flow.sources.length ? scope.plan.continuation?.roots.find(row => row.flowId === scope.flow.id) : undefined;
    if (root?.positions.some(row => row.positionId === positionId)) return positionId;
    const source = lineage.get(positionId)?.handoverRoot;
    return source?.planId === scope.plan.id && source.flowId === scope.flow.id && root?.positions.some(row => row.positionId === source.positionId)
      ? source.positionId : undefined;
  }
  async nodeOptionsIn(context: ReverseCargoContext, scope: ReverseExecutionScope) {
    const facts = await this.factsIn(context, scope), lineage = await this.lineageIn(context, scope, facts);
    return { ...facts, positions: facts.positions.filter(position => {
      const custody = reversePositionCustody(position);
      if (!this.belongs(scope, position) || position.location.kind !== "node" || position.location.node.id !== scope.segment.from.id
        || position.location.node.version !== scope.segment.from.version || !this.custodyMatches(scope, position)) return false;
      const origin = lineage.get(position.id), sources = origin?.sources;
      const root = !scope.flow.sources.length ? scope.plan.continuation?.roots.find(value => value.flowId === scope.flow.id) : null;
      if (root) return !!sources?.size && !!this.rootPositionId(scope, position.id, lineage);
      return !!sources?.size && (!origin!.receiverFlowId || origin!.receiverFlowId === scope.flow.id)
        && (scope.flow.sources.length ? [...sources].every(id => id !== null && scope.flow.sources.some(source => source.flowId === id)) : [...sources].every(id => id === null))
        && (!custody.receivingFlowId || custody.receivingFlowId === scope.flow.id);
    }) };
  }
}

/** 不入库过驳的只读准备。原合同、实到保管和下段资源都重读，准备不占量、签署或推进运单。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { assertProjectFlowsPreserved } from "../transport-plans/project-continuation";
import { assertProjectHandoverCapacity, type ProjectHandoverAmount } from "../transport-plans/project-handover";
import { planConflict, positionAvailability, positive, quantity, sumQuantity } from "../transport-plans/rules";
import type { WaybillCargoLine } from "../waybills/contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import { ConfirmProjectDirectTransfer, DirectTransferPending, DirectTransferTargets, DirectTransferTargetsQuery, PrepareProjectDirectTransfer, ProjectDirectTransferPreparation } from "./direct-transfer-contracts";
import type { HandoversLifecycle } from "./handover";
import type { HandoversContext } from "./ports";
import type { WaybillReceipt } from "../waybills/contracts";
import { directBoxChoicesIn, isLegacyBoxWaybill, legacyDirectBoxFlowIn } from "./direct-box-transfer";

const hasContainerCargo = (line: WaybillCargoLine) => line.containerIds.length > 0 || line.containerType !== null || line.unit === "container";

export class ProjectDirectTransfers {
  constructor(readonly workflow: HandoversWorkflow, readonly handovers: HandoversLifecycle) {}

  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown): Promise<ProjectDirectTransferPreparation> {
    const command = PrepareProjectDirectTransfer.parse(input);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access });
      return this.prepareIn(context, enterpriseId, command);
    });
  }

  confirm(principal: CorePrincipal, enterpriseId: string, input: unknown): Promise<WaybillReceipt> {
    const command = ConfirmProjectDirectTransfer.parse(input), { workflow } = this;
    return workflow.execution.run({ principal, permission: "handovers:confirm", purpose: "business", write: true, startsNewBusiness: true }, async (store, access) => {
      const context = workflow.context(principal, { store, access }), load = workflow.dependencies.directLoad;
      await workflow.enterprise(context, enterpriseId, "handovers:confirm", true);
      if (!load) return planConflict("原运单直接装载参加者尚未接入");
      return load.loadDirectIn(context, enterpriseId, command, previous => this.handovers.confirmDirectSourcesIn(context, enterpriseId, previous, command),
        (previous, trip) => this.handovers.prepareDirectBoxesIn(context, enterpriseId, previous, trip, command));
    });
  }

  targets(principal: CorePrincipal, enterpriseId: string, waybillId: string, input: unknown): Promise<DirectTransferTargets> {
    const { workflow } = this, query = DirectTransferTargetsQuery.parse(input);
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "handovers:read");
      const { waybill, project, reverse, segment, commission } = await workflow.waybill(context, waybillId);
      if (reverse || waybill.operatorEnterpriseId !== enterpriseId || waybill.state !== "arrived" || !waybill.arrivedAt)
        return handoverDenied("只可从本企业原已到达正向运单准备交出");
      if (!project) {
        const boxes = commission?.state === "accepted" ? await directBoxChoicesIn(context, workflow, waybill) : [], rows: DirectTransferTargets["rows"] = [];
        if (boxes.length) for (const target of await store.waybills.waybills({ orderId: waybill.orderId })) {
          if (target.state !== "draft" || target.tripId || !target.cargo.some(line => boxes.some(box => line.containerIds.includes(box.container.id)))
            || !await legacyDirectBoxFlowIn(context, waybill, target)) continue;
          const next = await workflow.waybill(context, target.id), receiver = await store.find(target.operatorEnterpriseId);
          if (next.order.state !== "customer_confirmed" || !next.commission || next.commission.state !== "accepted" || !next.commission.issuedAt
            || next.commission.arrangement === "delegated" && !next.commission.supplierEnterpriseId || !receiver || receiver.tenantId !== access.tenantId) continue;
          rows.push({ waybillId: target.id, revision: target.revision, number: target.number, enterpriseId: receiver.id, legalName: receiver.legalName,
            commissionId: target.commissionId, cargo: target.cargo.map(({ lineId, unit, quantity }) => ({ lineId, unit, quantity })) });
        }
        return DirectTransferTargets.parse({ source: { revision: waybill.revision, arrivedAt: waybill.arrivedAt, positions: [], boxes }, total: rows.length,
          rows: rows.slice(query.offset, query.offset + query.limit) });
      }
      const { positions, reservations, holds } = await workflow.cargoFacts(context, waybill.orderId);
      const source = { revision: waybill.revision, arrivedAt: waybill.arrivedAt, positions: positions.flatMap(position => {
        if (!("projectId" in position) || position.contractId !== waybill.orderId || position.custodianEnterpriseId !== enterpriseId
          || position.location.kind !== "waybill" || position.location.waybillId !== waybill.id || position.location.phase !== "arrived") return [];
        const cargo = waybill.cargo.find(row => row.lineId === position.lineId && row.unit === position.unit), available = positionAvailability(position, reservations, holds).free;
        return cargo && !hasContainerCargo(cargo) && compare(available, exact(0n)) > 0 ? [{ positionId: position.id, revision: position.revision,
          lineId: position.lineId, unit: position.unit, quantity: position.quantity, available: quantity(available) }] : [];
      }) };
      const rows: DirectTransferTargets["rows"] = [];
      for (const target of await store.waybills.waybills({ projectId: project.project.id })) {
        if (target.id === waybill.id || target.tenantId !== access.tenantId || target.state !== "draft" || target.tripId || !target.projectExecution
          || target.railwayService === "bulk_request" || target.cargo.some(hasContainerCargo)
          || target.sender.node?.id !== segment.to.id || target.sender.node?.version !== segment.to.version) continue;
        const plan = await store.transportPlans.projects.get("plan", target.planId);
        if (!plan || plan.state !== "confirmed" || plan.projectId !== project.project.id || !plan.flows.find(flow => flow.id === target.flowId)?.sources.some(row => row.flowId === project.flow.id)) continue;
        const scope = (await workflow.waybill(context, target.id)).project;
        if (!scope || scope.order.state !== "customer_confirmed" || scope.commission && (scope.commission.state !== "accepted" || !scope.commission.respondedAt
          || scope.commission.arrangement === "delegated" && !scope.commission.supplierEnterpriseId)) continue;
        const receiver = await store.find(target.operatorEnterpriseId);
        if (!receiver || receiver.tenantId !== access.tenantId) continue;
        rows.push({ waybillId: target.id, revision: target.revision, number: target.number, enterpriseId: receiver.id, legalName: receiver.legalName,
          commissionId: target.commissionId, cargo: target.cargo.map(({ lineId, unit, quantity }) => ({ lineId, unit, quantity })) });
      }
      return DirectTransferTargets.parse({ source, total: rows.length, rows: rows.slice(query.offset, query.offset + query.limit) });
    });
  }

  pending(principal: CorePrincipal, enterpriseId: string, waybillId: string): Promise<DirectTransferPending> {
    const { workflow } = this;
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "handovers:read");
      const { waybill, project, reverse, commission } = await workflow.waybill(context, waybillId);
      if (reverse || waybill.operatorEnterpriseId !== enterpriseId || waybill.state !== "draft" || waybill.railwayService === "bulk_request"
        || (project ? !project.flow.sources.length : !isLegacyBoxWaybill(waybill) || commission?.state !== "accepted"))
        return handoverDenied("只可读取本企业原下段草稿的待收过驳");
      const rows: DirectTransferPending["rows"] = [];
      const handovers = project ? await store.handovers.projectRecords(project.project.id, "handover") : await store.handovers.records(waybill.orderId, "handover");
      for (const value of handovers) {
        if (value.state !== "submitted" || value.directTarget?.waybillId !== waybill.id) continue;
        await workflow.assertReadIn(context, { kind: "handover", value }, enterpriseId);
        const { waybill: original } = await workflow.arrivedHandoverSourceIn(context, value), sender = await store.find(value.operatorEnterpriseId);
        if (!sender || sender.tenantId !== access.tenantId || value.directTarget.revision !== waybill.revision)
          return planConflict("待收过驳的原上下段版本已变化，须先撤回或拒绝旧交出");
        const { id, revision, waybillId, operatorEnterpriseId, node, lines, occurredAt, evidence, photos, wholeBoxTransfer } = value;
        rows.push({ id, revision, waybillId, operatorEnterpriseId, node, lines, occurredAt, evidence, photos,
          ...(wholeBoxTransfer ? { wholeBoxTransfer } : {}), legalName: sender.legalName, waybillNumber: original.number });
      }
      return DirectTransferPending.parse({ waybillId: waybill.id, revision: waybill.revision, rows });
    });
  }

  async prepareIn(context: HandoversContext, enterpriseId: string, command: PrepareProjectDirectTransfer): Promise<ProjectDirectTransferPreparation> {
    const { workflow } = this, load = workflow.dependencies.directLoad;
    await workflow.enterprise(context, enterpriseId, "handovers:read");
    if (!load) planConflict("原运单直接装载参加者尚未接入");
    const ids = command.sources.map(source => source.waybillId), allocations = command.sources.flatMap(source => source.allocations);
    if (new Set(ids).size !== ids.length || ids.includes(command.target.waybillId) || allocations.length > 100
      || new Set(allocations.map(line => line.positionId)).size !== allocations.length) planConflict("过驳来源运单和原保管位置须唯一且不能重复使用");

    const target = await load.inspectDirectLoadTargetIn(context, enterpriseId, command.target), receiver = target.scope.project;
    if (!receiver || target.scope.reverse || receiver.executorEnterpriseId !== enterpriseId || !receiver.flow.sources.length)
      return planConflict("过驳下段须沿同一正向项目的真实接收执行依据");
    // 整箱换装沿原箱货区间；散货过驳不得把在箱实物当作独立可交货量。
    if (target.waybill.cargo.some(hasContainerCargo)) planConflict("整箱货物须沿原箱货区间办理换装");
    if (target.waybill.railwayService === "bulk_request") planConflict("铁路大宗须沿原请车货物预留、转配和实装依据办理");
    const containers = context.store.containers;
    if (!containers) return planConflict("原箱货参加者尚未接入，当前不能核实散货来源");
    for (const orderId of receiver.project.contractIds) if ((await containers.bindings({ orderId })).some(value => value.state === "packed"))
      planConflict("原项目存在未结束的装箱区间，须先核原箱货保管关系");
    const facts = await workflow.cargoFacts(context, receiver.order.id), node = receiver.segment.from;
    const positions = new Map(facts.positions.map(position => [position.id, position]));
    const sources: ProjectDirectTransferPreparation["sources"] = [], amounts: ProjectHandoverAmount[] = [];
    for (const request of command.sources) {
      const source = await workflow.waybill(context, request.waybillId), original = source.project;
      if (!original || source.reverse || original.project.id !== receiver.project.id
        || !receiver.flow.sources.some(value => value.flowId === original.flow.id)
        || source.segment.to.id !== node.id || source.segment.to.version !== node.version)
        return handoverDenied("原交出运单不属于本项目真实前序和过驳节点");
      expectPlanRevision(source.waybill, request.expectedRevision);
      const { waybill } = source;
      if (waybill.state !== "arrived" || !waybill.arrivedAt || Date.parse(waybill.arrivedAt) > Date.parse(target.trip.departureAt))
        return planConflict("上段须实际到达且仍可衔接下段趟次承诺");
      assertProjectFlowsPreserved(original.plan, receiver.plan, [original.flow.id]);

      const selected = request.allocations.map(line => {
        const position = positions.get(line.positionId);
        if (!position || !("projectId" in position) || position.projectId !== receiver.project.id || position.tenantId !== waybill.tenantId
          || position.contractId !== waybill.orderId || position.custodianEnterpriseId !== waybill.operatorEnterpriseId || position.sourceFlowId !== original.flow.id
          || position.location.kind !== "waybill" || position.location.waybillId !== waybill.id || position.location.phase !== "arrived" || position.lineId !== line.lineId)
          return handoverDenied("过驳货物须沿所选上段运单的原实到保管位置");
        const cargo = waybill.cargo.find(row => row.lineId === line.lineId && row.unit === position.unit);
        if (!cargo || hasContainerCargo(cargo)) return planConflict("过驳货物须沿原到达运单的散货计量及保管关系");
        expectPlanRevision(position, line.expectedRevision);
        const available = positionAvailability(position, facts.reservations, facts.holds).free;
        if (compare(positive(line.quantity, position.unit), available) > 0) return planConflict("拟过驳量超过上段当前可交出保管量");
        amounts.push({ sourceFlowId: original.flow.id, lineId: line.lineId, unit: position.unit, quantity: line.quantity });
        return { positionId: position.id, revision: position.revision, lineId: line.lineId, unit: position.unit, quantity: line.quantity, available: quantity(available) };
      });
      sources.push({ waybillId: waybill.id, revision: waybill.revision, enterpriseId: waybill.operatorEnterpriseId, arrivedAt: waybill.arrivedAt,
        execution: original.reference, positions: selected });
    }
    if (amounts.some(line => !target.waybill.cargo.some(cargo => cargo.lineId === line.lineId && cargo.unit === line.unit))
      || target.waybill.cargo.some(cargo => compare(sumQuantity(amounts.filter(line => line.lineId === cargo.lineId && line.unit === cargo.unit), line => line.quantity),
        decimal(cargo.quantity)) !== 0)) planConflict("本次拟过驳量须按原计量覆盖下段运单货物");

    assertProjectHandoverCapacity(facts, receiver, amounts);
    return ProjectDirectTransferPreparation.parse({ node, sources, target: { waybillId: target.waybill.id, revision: target.waybill.revision,
      tripId: target.trip.id, tripRevision: target.trip.revision, execution: receiver.reference,
      window: { from: target.trip.loadFrom, until: target.trip.departureAt } } });
  }
}

/** 交接/检验模块入口；分页与消息复权消费同一当前关系，普通页面不绕过原Core事务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { HandoverRecordSchema, HandoversQuery, ProjectReceivingQuery, ProjectReceivingOptions, ReverseReceivingQuery, ReverseReceivingOptions,
  ReverseStationTaskQuery, ReverseStationTaskPreparation, ReverseSendingQuery, ReverseSendingOptions, type HandoverRecordKind, type HandoversReceipt } from "./contracts";
import { HandoversWorkflow, handoverDenied } from "./context";
import { handoverCommission } from "./execution-contracts";
import { HandoverCargoTransactions } from "./ledger";
import { HandoversLifecycle } from "./handover";
import { PickupHandovers } from "./pickup";
import { HandoverQuality } from "./quality";
import { HandoverStations } from "./stations";
import { HandoverStationTasks } from "./station-tasks";
import { assertHandoverDepartureIn } from "./departure";
import type { HandoversContext, HandoversDependencies, HandoversExecution } from "./ports";
import { Id } from "../enterprise-contracts";
import { planConflict, positionAvailability, quantity, sumQuantity } from "../transport-plans/rules";
import { assertProjectFlowsPreserved } from "../transport-plans/project-continuation";
import type { ProjectExecutionReference } from "../transport-plans/project-execution-contracts";
import { reverseCommissionExecutionReference, reverseExecutionReference } from "../transport-plans/reverse-execution-scope";
import { reversePlanAncestryIn } from "../transport-plans/reverse-plan-basis";
import { compare, decimal, exact } from "../billing/decimal";
import { HandoverWeighings } from "./weighing/service";
import { reverseStationLoadPositionsIn } from "./reverse-station-continuation";
import { ProjectDirectTransfers } from "./direct-transfer";
export class MultimodalHandoversService {
  readonly workflow: HandoversWorkflow;
  readonly cargo: HandoverCargoTransactions;
  readonly handovers: HandoversLifecycle;
  readonly pickup: PickupHandovers;
  readonly quality: HandoverQuality;
  readonly stations: HandoverStations;
  readonly tasks: HandoverStationTasks;
  readonly weighing: HandoverWeighings;
  readonly directTransfers: ProjectDirectTransfers;
  constructor(execution: HandoversExecution, dependencies: HandoversDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new HandoversWorkflow(execution, dependencies, clock); this.cargo = new HandoverCargoTransactions(this.workflow);
    this.stations = new HandoverStations(this.workflow); this.tasks = new HandoverStationTasks(this.workflow, this.stations);
    this.weighing = new HandoverWeighings(this.workflow, this.cargo);
    this.pickup = new PickupHandovers(this.workflow, this.cargo);
    this.handovers = new HandoversLifecycle(this.workflow, this.cargo, this.stations, this.weighing); this.quality = new HandoverQuality(this.workflow, this.cargo);
    this.directTransfers = new ProjectDirectTransfers(this.workflow, this.handovers);
  }
  assertReadIn(...args: Parameters<HandoversWorkflow["assertReadIn"]>) { return this.workflow.assertReadIn(...args); }
  assertLoadIn(context: HandoversContext, waybill: Parameters<typeof assertHandoverDepartureIn>[1], occurredAt: string) { return assertHandoverDepartureIn(context, waybill, occurredAt, this.workflow); }
  assertReceipt(context: HandoversContext, receipt: HandoversReceipt) { return this.workflow.assertReceipt(context, receipt); }
  projectReceiving(principal: CorePrincipal, enterpriseId: string, projectId: string, input: unknown) {
    const query = ProjectReceivingQuery.parse(input); Id.parse(projectId);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      const plan = await store.transportPlans.projects.get("plan", query.planId), commission = query.commissionId ? await store.transportPlans.get("commission", query.commissionId) : null;
      if (!plan || plan.projectId !== projectId || query.commissionId && !commission) planConflict("原共同计划或接收委托不存在");
      const reference: ProjectExecutionReference = { projectId, planId: plan.id, planVersion: plan.version, orderId: query.orderId, flowId: query.flowId,
        basis: commission ? { kind: "commission", id: commission.id, version: commission.version } : { kind: "direct_contract" } },
        receiver = await this.workflow.projects().execution.scopeIn(context, enterpriseId, reference, "read");
      if (receiver.order.state !== "customer_confirmed" || receiver.commission && (receiver.commission.state !== "accepted" || !receiver.commission.respondedAt))
        planConflict("新的接收选择须沿当前已成立合同或已接受委托");
      const candidates = (await store.waybills.waybills({ projectId })).filter(bill => bill.projectExecution && ["planned", "loaded", "departed", "arrived"].includes(bill.state)
        && receiver.flow.sources.some(source => source.flowId === bill.flowId)), rows = [];
      const { positions, reservations, holds } = await this.workflow.cargoFacts(context, query.orderId);
      for (const bill of candidates.slice(query.offset, query.offset + query.limit)) {
        const source = await this.workflow.waybill(context, bill.id);
        if (!source.project || source.project.project.id !== projectId || source.segment.to.id !== receiver.segment.from.id || source.segment.to.version !== receiver.segment.from.version)
          planConflict("上段运单不属于原接收节点与项目");
        assertProjectFlowsPreserved(source.project.plan, receiver.plan, [source.project.flow.id]);
        const sender = await store.find(bill.operatorEnterpriseId);
        if (!sender || sender.tenantId !== access.tenantId) planConflict("原交出企业关系不符");
        rows.push({ waybillId: bill.id, waybillRevision: bill.revision, number: bill.number, state: bill.state, arrivedAt: bill.arrivedAt, sourceExecution: source.project.reference,
          sourceEnterpriseId: bill.operatorEnterpriseId, sourceLegalName: sender.legalName, cargo: bill.cargo.map(({ lineId, title, unit, quantity }) => ({ lineId, title, unit, quantity })),
          positions: positions.filter(value => "projectId" in value && value.contractId === bill.orderId && value.custodianEnterpriseId === bill.operatorEnterpriseId
            && value.location.kind === "waybill" && value.location.waybillId === bill.id && value.location.phase === "arrived")
            .map(value => ({ id: value.id, revision: value.revision, lineId: value.lineId, quantity: value.quantity, available: quantity(positionAvailability(value, reservations, holds).free) })) });
      }
      return ProjectReceivingOptions.parse({ receiverExecution: reference, node: receiver.segment.from, total: candidates.length, rows });
    });
  }
  reverseReceiving(principal: CorePrincipal, enterpriseId: string, planId: string, input: unknown) {
    const query = ReverseReceivingQuery.parse(input); Id.parse(planId);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      const plan = await store.transportPlans.get("reverse_plan", planId);
      if (!plan || plan.tenantId !== access.tenantId || plan.state !== "confirmed") planConflict("须选择原已确认逆向计划");
      const commission = query.receiverCommissionId ? await store.transportPlans.get("commission", query.receiverCommissionId) : undefined;
      if (query.receiverCommissionId && (!commission || commission.state !== "accepted" || !commission.supplierEnterpriseId
        || commission.reverseExecution?.planId !== plan.id || commission.reverseExecution.flowId !== query.flowId)) planConflict("原逆向接收委托未被明确接受或不属于本批次");
      const receiverEnterpriseId = commission?.supplierEnterpriseId ?? plan.enterpriseId,
        reference = commission ? reverseCommissionExecutionReference(commission) : reverseExecutionReference(plan, query.flowId), execution = this.workflow.reverses().reverseExecution,
        receiver = await execution.readIn(context, receiverEnterpriseId, reference), facts = await execution.factsIn(context, receiver);
      if (!receiver.flow.sources.length) planConflict("原逆向首段没有上段待接收，须沿实际接回办理");
      const history = await reversePlanAncestryIn(context, receiver.confirmedPlan), lineage = await execution.lineageIn(context, receiver, facts);
      const candidates = (await store.waybills.waybills({ orderId: receiver.order.id })).filter(bill => bill.reverseExecution && history.has(bill.planId)
        && bill.reverseExecution.planVersion === history.get(bill.planId)!.version && bill.reverseExecution.pickupId === reference.pickupId
        && bill.reverseExecution.sourceHash === reference.sourceHash && (bill.planId === plan.id || plan.continuation?.retainedWaybillIds.includes(bill.id))
        && ["planned", "loaded", "departed", "arrived"].includes(bill.state) && receiver.flow.sources.some(source => source.flowId === bill.flowId)
        && (enterpriseId === receiverEnterpriseId || bill.operatorEnterpriseId === enterpriseId)
        && (!query.waybillId || bill.id === query.waybillId))
        .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0), rows = [];
      if (enterpriseId !== receiverEnterpriseId && !candidates.length) planConflict("本企业没有该逆向批次的原交出或接收关系");
      for (const bill of candidates.slice(query.offset, query.offset + query.limit)) {
        const source = await this.workflow.waybill(context, bill.id), sender = await store.find(bill.operatorEnterpriseId);
        if (!source.reverse || source.order.id !== receiver.order.id || source.reverse.reference.sourceHash !== reference.sourceHash
          || source.segment.to.id !== receiver.segment.from.id || source.segment.to.version !== receiver.segment.from.version
          || !sender || sender.tenantId !== access.tenantId) planConflict("原逆向上段运单、交接节点或责任企业不符");
        await execution.assertTransferIn(context, source.reverse, receiver, bill.id);
        rows.push({ waybillId: bill.id, waybillRevision: bill.revision, number: bill.number, state: bill.state, arrivedAt: bill.arrivedAt,
          sourceExecution: source.reverse.reference, sourceEnterpriseId: bill.operatorEnterpriseId, sourceLegalName: sender.legalName,
          cargo: bill.cargo.map(({ lineId, title, unit, quantity }) => ({ lineId, title, unit, quantity })),
          positions: facts.positions.filter(value => execution.belongs(receiver, value) && lineage.has(value.id) && value.location.kind === "waybill" && value.location.waybillId === bill.id
            && value.location.phase === "arrived" && compare(decimal(value.quantity), exact(0n)) > 0)
            .map(value => ({ id: value.id, revision: value.revision, lineId: value.lineId, quantity: value.quantity, available: quantity(positionAvailability(value, facts.reservations, facts.holds).free) })) });
      }
      return ReverseReceivingOptions.parse({ receiverExecution: reference, receiverEnterpriseId, node: receiver.segment.from, total: candidates.length, rows });
    });
  }
  reverseSending(principal: CorePrincipal, enterpriseId: string, waybillId: string, input: unknown) {
    const query = ReverseSendingQuery.parse(input); Id.parse(waybillId);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      const source = await this.workflow.waybill(context, waybillId), execution = this.workflow.reverses().reverseExecution;
      if (!source.reverse || source.waybill.operatorEnterpriseId !== enterpriseId || source.waybill.state !== "arrived") planConflict("仅本企业已到达原逆向运单可准备交出");
      const candidates = (await store.handovers.records(source.order.id, "stay")).filter(stay => stay.tenantId === access.tenantId
        && stay.state === "reserved" && stay.waybillId === waybillId && !stay.handoverId && stay.reverseTransfer
        && stay.reverseTransfer.sourceEnterpriseId === enterpriseId && JSON.stringify(stay.reverseTransfer.source) === JSON.stringify(source.reverse!.reference))
        .sort((left, right) => left.id.localeCompare(right.id)), rows = [];
      for (const stay of candidates.slice(query.offset, query.offset + query.limit)) {
        const receiver = await this.workflow.receiver(context, source.order.id, stay.node, stay.operatorEnterpriseId, stay.receiverCommissionId, true, stay.reverseTransfer!.receiver);
        if (receiver.receiverEnterpriseId !== stay.reverseTransfer!.receiverEnterpriseId) planConflict("原逆向接收预留与真实受托关系不符");
        rows.push({ id: stay.id, revision: stay.revision, receiverEnterpriseId: receiver.receiverEnterpriseId, receiverLegalName: receiver.receiverLegalName,
          receiverCommissionId: receiver.receiverCommissionId, receiverExecution: stay.reverseTransfer!.receiver, locationCode: stay.locationCode, from: stay.from, until: stay.until });
      }
      const facts = await execution.factsIn(context, source.reverse), lineage = await execution.lineageIn(context, source.reverse, facts);
      const positions = facts.positions.filter(value => execution.belongs(source.reverse!, value) && lineage.has(value.id)
        && (!("custodianEnterpriseId" in value) || value.custodianEnterpriseId === enterpriseId)
        && value.location.kind === "waybill" && value.location.waybillId === waybillId && value.location.phase === "arrived")
        .map(value => ({ id: value.id, revision: value.revision, lineId: value.lineId, available: quantity(positionAvailability(value, facts.reservations, facts.holds).free) }));
      return ReverseSendingOptions.parse({ waybillId, waybillRevision: source.waybill.revision, total: candidates.length, positions, rows });
    });
  }
  reverseStationTaskPreparation(principal: CorePrincipal, enterpriseId: string, stayId: string, input: unknown) {
    const query = ReverseStationTaskQuery.parse(input); Id.parse(stayId);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      const stay = await this.stations.stay(context, stayId, enterpriseId), station = await this.stations.station(context, stay.stationId, enterpriseId), transfer = stay.reverseTransfer;
      if (!transfer || stay.projectTransfer || stay.stationRevision !== station.revision || stay.state !== (query.process === "unload" ? "reserved" : "received")
        || query.process === "unload" && query.outboundWaybillId) planConflict("原逆向作业须沿相符的存储、真实卸货或已实收装车阶段");
      const execution = this.workflow.reverses().reverseExecution, reference = query.process === "unload" ? transfer.source : transfer.receiver,
        scope = await execution.readIn(context, query.process === "unload" ? transfer.sourceEnterpriseId : transfer.receiverEnterpriseId, reference),
        facts = await execution.factsIn(context, scope), lineage = await execution.lineageIn(context, scope, facts);
      const outboundWaybills = [], eligiblePositions = new Map<string, ReadonlySet<string>>();
      if (query.process === "load") for (const bill of await store.waybills.waybills({ orderId: stay.orderId })) {
        if (bill.state !== "planned" || !bill.reverseExecution
          || bill.reverseExecution.pickupId !== transfer.receiver.pickupId || bill.reverseExecution.sourceHash !== transfer.receiver.sourceHash) continue;
        const outbound = await this.workflow.waybill(context, bill.id), allowed = outbound.reverse ? await reverseStationLoadPositionsIn(context, execution, stay, outbound.reverse) : new Set<string>();
        if (allowed.size) { outboundWaybills.push(bill); eligiblePositions.set(bill.id, allowed); }
      }
      const outbound = query.outboundWaybillId ? outboundWaybills.find(bill => bill.id === query.outboundWaybillId) : null;
      if (query.outboundWaybillId && !outbound) planConflict("请选择本次逆向下段已分派的原运单");
      const loadPositions = outbound ? eligiblePositions.get(outbound.id)! : new Set([...eligiblePositions.values()].flatMap(ids => [...ids]));
      const positions = facts.positions.filter(value => execution.belongs(scope, value) && lineage.has(value.id) && compare(decimal(value.quantity), exact(0n)) > 0
        && (query.process === "unload" ? value.location.kind === "waybill" && value.location.waybillId === stay.waybillId && value.location.phase === "arrived"
          : value.location.kind === "node" && value.location.node.id === stay.node.id && value.location.node.version === stay.node.version && loadPositions.has(value.id)));
      if (scope.order.payload.kind !== "transport" || positions.some(value => scope.order.payload.kind !== "transport"
        || !scope.order.payload.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit))) planConflict("原逆向作业货物行与合同不符");
      return ReverseStationTaskPreparation.parse({ stayId: stay.id, stayRevision: stay.revision, stationId: station.id, stationRevision: station.revision,
        orderId: stay.orderId, node: stay.node, sourceExecution: transfer.source, receiverExecution: transfer.receiver, process: query.process,
        outboundWaybillId: outbound?.id ?? null, outboundWaybills: outboundWaybills.map(({ id, revision, number }) => ({ id, revision, number })),
        positions: positions.map(value => ({ id: value.id, revision: value.revision, lineId: value.lineId,
          title: scope.order.payload.kind === "transport" ? scope.order.payload.cargo.find(line => line.lineId === value.lineId && line.unit === value.unit)!.title : "",
          unit: value.unit, quantity: value.quantity, available: query.process === "unload" ? value.quantity : quantity(sumQuantity(facts.reservations
            .filter(reservation => reservation.positionId === value.id && reservation.state === "reserved" && reservation.waybillId === outbound?.id), reservation => reservation.quantity)) })) });
    });
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = HandoversQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      if (query.sharedBoxAnchorId) {
        if (query.kind !== "handover" || query.orderId || query.waybillId || query.receiverCommissionId || query.stationId || query.stayId || query.state)
          return planConflict("共同整箱只按本方原待确认交接读取");
        const anchor = await this.workflow.get(context, "handover", query.sharedBoxAnchorId);
        const rows = await this.handovers.sharedBoxMembersIn(context, enterpriseId, anchor);
        return { total: rows.length, rows: rows.slice(query.offset, query.offset + query.limit).map(value => ({ kind: "handover" as const, value })) };
      }
      const commission = query.receiverCommissionId ? await store.transportPlans.get("commission", query.receiverCommissionId) : undefined;
      if (query.receiverCommissionId && (!["handover", "pickup_handover", "stay"].includes(query.kind) || !commission
        || commission.id !== query.receiverCommissionId || commission.tenantId !== access.tenantId || !commission.issuedAt || !commission.respondedAt
        || (commission.supplierEnterpriseId ?? commission.enterpriseId) !== enterpriseId || query.orderId && query.orderId !== commission.orderId))
        handoverDenied("接收查询须沿本企业实际执行的原接受委托");
      const page = await store.handovers.page(enterpriseId, commission ? { ...query, orderId: commission.orderId } : query);
      for (const record of page.rows) {
        if (commission) {
          const received = record.kind === "pickup_handover" ? { id: handoverCommission(record.value.receiverExecution)?.id,
            enterpriseId: record.value.receiverEnterpriseId, orderId: record.value.receiverExecution.orderId }
            : record.kind === "handover" || record.kind === "stay" ? { id: record.value.receiverCommissionId,
              enterpriseId: record.kind === "handover" ? record.value.receiverEnterpriseId : record.value.operatorEnterpriseId,
              orderId: (record.value.reverseTransfer ?? record.value.projectTransfer)?.receiver.orderId ?? record.value.orderId } : undefined;
          if (!received || received.id !== commission.id || received.enterpriseId !== enterpriseId || received.orderId !== commission.orderId)
            handoverDenied("原交接分页不属于本份接收委托");
        }
        await this.assertReadIn(context, record, enterpriseId);
      }
      if (commission) await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      return page;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, kind: HandoverRecordKind, id: string) {
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), value = await this.workflow.get(context, kind, id), record = HandoverRecordSchema.parse({ kind, value });
      await this.assertReadIn(context, record, enterpriseId); return record;
    });
  }
}

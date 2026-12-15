/** 交接/检验模块入口；分页与消息复权消费同一当前关系，普通页面不绕过原Core事务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { HandoverRecordSchema, HandoversQuery, ProjectReceivingQuery, ProjectReceivingOptions, type HandoverRecordKind, type HandoversReceipt } from "./contracts";
import { HandoversWorkflow } from "./context";
import { HandoverCargoTransactions } from "./ledger";
import { HandoversLifecycle } from "./handover";
import { HandoverQuality } from "./quality";
import { HandoverStations } from "./stations";
import { HandoverStationTasks } from "./station-tasks";
import { assertHandoverDepartureIn } from "./departure";
import type { HandoversContext, HandoversDependencies, HandoversExecution } from "./ports";
import { Id } from "../enterprise-contracts";
import { planConflict, positionAvailability, quantity } from "../transport-plans/rules";
import { assertProjectFlowsPreserved } from "../transport-plans/project-continuation";
import type { ProjectExecutionReference } from "../transport-plans/project-execution-contracts";
export class MultimodalHandoversService {
  readonly workflow: HandoversWorkflow;
  readonly cargo: HandoverCargoTransactions;
  readonly handovers: HandoversLifecycle;
  readonly quality: HandoverQuality;
  readonly stations: HandoverStations;
  readonly tasks: HandoverStationTasks;
  constructor(execution: HandoversExecution, dependencies: HandoversDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new HandoversWorkflow(execution, dependencies, clock); this.cargo = new HandoverCargoTransactions(this.workflow);
    this.stations = new HandoverStations(this.workflow); this.tasks = new HandoverStationTasks(this.workflow, this.stations);
    this.handovers = new HandoversLifecycle(this.workflow, this.cargo, this.stations); this.quality = new HandoverQuality(this.workflow, this.cargo);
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
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = HandoversQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      const page = await store.handovers.page(enterpriseId, query); for (const record of page.rows) await this.assertReadIn(context, record, enterpriseId); return page;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, kind: HandoverRecordKind, id: string) {
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), value = await this.workflow.get(context, kind, id), record = HandoverRecordSchema.parse({ kind, value });
      await this.assertReadIn(context, record, enterpriseId); return record;
    });
  }
}

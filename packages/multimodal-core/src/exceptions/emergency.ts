/** 应急事实仍由原企业范围及真实运输段负责；实际措施只记有据保全，后补确认不代替改约、数量或费用动作。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { Order } from "../orders/contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, quantity } from "../transport-plans/rules";
import { ExceptionAction, type ExceptionPermission, type ExceptionsReceipt } from "./contracts";
import { CloseEmergency, DecideEmergency, EmergencyPlanFields, EmergencyPlanOptionsSchema, EmergencyPlanSchema, EmergencyPreparationSchema,
  RecordEmergency, RegisterEmergencyDecision, SaveEmergencyPlan, TransportEmergencySchema, type EmergencyDecision, type TransportEmergency } from "./emergency-contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";

export class TransportEmergencyResponse {
  constructor(readonly workflow: ExceptionsWorkflow) {}
  private async scope(context: ExceptionsContext, order: Order, enterpriseId: string, waybillId: string | null,
    permission: ExceptionPermission = "exceptions:read", write = false) {
    await this.workflow.enterprise(context, enterpriseId, permission, write);
    const basis = waybillId ? await this.workflow.waybill(context, waybillId) : null;
    if (basis && basis.order.id !== order.id || enterpriseId !== order.enterpriseId && basis?.waybill.operatorEnterpriseId !== enterpriseId)
      exceptionDenied("应急办理须属于本合同或本企业真实受托运输段");
    return basis;
  }
  private async cargoIn(context: ExceptionsContext, order: Order, waybillId: string | null) {
    if (order.payload.kind !== "transport") return planConflict("应急范围须有原运输货物");
    const basis = waybillId ? await this.workflow.waybill(context, waybillId) : null;
    if (basis && basis.order.id !== order.id) planConflict("原运单不属于该合同");
    return order.allocations.flatMap(line => {
      const original = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === line.lineId) : undefined;
      if (!original) return planConflict("原合同分配缺少货物口径");
      const amount = basis ? basis.waybill.cargo.find(value => value.lineId === line.lineId)?.quantity : line.quantity;
      if (!amount || compare(decimal(amount), exact(0n)) <= 0) return [];
      return [{ lineId: line.lineId, quantity: quantity(compare(decimal(amount), decimal(line.quantity)) <= 0 ? decimal(amount) : decimal(line.quantity)), unit: original.unit, title: original.title }];
    });
  }
  options(principal: CorePrincipal, enterpriseId: string, orderId: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), order = await this.workflow.order(context, orderId);
      await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const waybills = (await store.waybills.waybills({ orderId })).filter(value => value.state !== "cancelled"
        && (enterpriseId === order.enterpriseId || value.operatorEnterpriseId === enterpriseId));
      if (enterpriseId !== order.enterpriseId && !waybills.length) exceptionDenied("本企业没有该合同真实运输段");
      for (const waybill of waybills) await this.scope(context, order, enterpriseId, waybill.id);
      const cargo = enterpriseId === order.enterpriseId ? await this.cargoIn(context, order, null)
        : [...new Map(waybills.flatMap(waybill => waybill.cargo).map(line => [line.lineId, line])).values()];
      return EmergencyPlanOptionsSchema.parse({ orderId, orderRevision: order.revision,
        cargo: cargo.map(({ lineId, title, unit }) => ({ lineId, title, unit })),
        waybills: waybills.map(({ id, revision, number, operatorEnterpriseId }) => ({ id, revision, number, operatorEnterpriseId })) });
    });
  }
  savePlan(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveEmergencyPlan.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:manage", "save_emergency_plan", command.id ?? command.orderId, command, async context => {
      const order = await this.workflow.order(context, command.orderId); expectPlanRevision(order, command.expectedOrderRevision);
      await this.scope(context, order, enterpriseId, command.waybillId, "exceptions:manage", true);
      if (order.state !== "customer_confirmed") planConflict("应急预案须基于原已确认运输合同");
      const previous = command.id ? await this.workflow.get(context, "emergency_plan", command.id) : undefined;
      expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.orderId !== order.id || previous.operatorEnterpriseId !== enterpriseId || previous.waybillId !== command.waybillId || previous.state !== "draft"))
        exceptionDenied("只能编辑本企业原范围的预案草稿，已启用版本另建替代预案");
      const cargo = await this.cargoIn(context, order, command.waybillId);
      if (Date.parse(command.validFrom) >= Date.parse(command.validUntil) || Date.parse(command.validUntil) <= this.workflow.clock().getTime()
        || new Set(command.lineIds).size !== command.lineIds.length || new Set(command.scenarios).size !== command.scenarios.length
        || command.lineIds.some(id => !cargo.some(line => line.lineId === id))) planConflict("预案有效期、场景或原货物范围不符");
      const value = EmergencyPlanSchema.parse({ ...EmergencyPlanFields.strip().parse(command), ...this.workflow.stamp(context, order, enterpriseId, previous),
        state: "draft", activatedAt: null, retiredAt: null, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "emergency_plan", value }, command.expectedRevision);
      return this.workflow.result(context, order, enterpriseId, command.operationId, "save_emergency_plan", [{ kind: "emergency_plan", value }]);
    });
  }
  activatePlan(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.planState(principal, enterpriseId, id, input, "active"); }
  retirePlan(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.planState(principal, enterpriseId, id, input, "retired"); }
  private planState(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, state: "active" | "retired") {
    const command = ExceptionAction.parse(input), action = state === "active" ? "activate_emergency_plan" : "retire_emergency_plan";
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", action, id, command, async context => {
      const previous = await this.workflow.get(context, "emergency_plan", id), order = await this.workflow.order(context, previous.orderId);
      expectPlanRevision(previous, command.expectedRevision); await this.scope(context, order, enterpriseId, previous.waybillId, "exceptions:confirm", true);
      if (previous.operatorEnterpriseId !== enterpriseId) exceptionDenied("不能代其他企业启停应急预案");
      if (state === "active" && (previous.state !== "draft" || Date.parse(previous.validUntil) <= this.workflow.clock().getTime())
        || state === "retired" && previous.state === "retired") planConflict("原预案状态或有效期已经变化");
      const cargo = await this.cargoIn(context, order, previous.waybillId);
      if (state === "active" && previous.lineIds.some(id => !cargo.some(value => value.lineId === id))) planConflict("预案货物范围已变化");
      const value = EmergencyPlanSchema.parse({ ...previous, ...this.workflow.stamp(context, order, enterpriseId, previous), state,
        activatedAt: state === "active" ? this.workflow.clock().toISOString() : previous.activatedAt,
        retiredAt: state === "retired" ? this.workflow.clock().toISOString() : null, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "emergency_plan", value }, previous.revision);
      return this.workflow.result(context, order, enterpriseId, command.operationId, action, [{ kind: "emergency_plan", value }]);
    });
  }
  preparation(principal: CorePrincipal, enterpriseId: string, incidentId: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), incident = await this.workflow.get(context, "incident", incidentId), order = await this.workflow.order(context, incident.orderId);
      await this.scope(context, order, enterpriseId, incident.waybillId);
      const cargo = await this.cargoIn(context, order, incident.waybillId), plans = (await store.exceptions.records(order.id, "emergency_plan"))
        .filter(value => value.operatorEnterpriseId === enterpriseId && value.state === "active" && (!value.waybillId || value.waybillId === incident.waybillId));
      return EmergencyPreparationSchema.parse({ orderId: order.id, incidentId, incidentRevision: incident.revision, occurredAt: incident.occurredAt,
        waybillId: incident.waybillId, cargo, plans });
    });
  }
  record(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = RecordEmergency.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:manage", "record_emergency", command.incidentId, command, async context => {
      const incident = await this.workflow.get(context, "incident", command.incidentId), order = await this.workflow.order(context, incident.orderId);
      expectPlanRevision(incident, command.expectedIncidentRevision);
      const scope = await this.scope(context, order, enterpriseId, incident.waybillId, "exceptions:manage", true), now = this.workflow.clock().getTime();
      if (incident.state !== "open" || command.measures.some(value => Date.parse(value.occurredAt) < Date.parse(incident.occurredAt) || Date.parse(value.occurredAt) > now))
        planConflict("只登记未办结异常已经实际发生的保全措施，不能用预案替代执行事实");
      const first = Math.min(...command.measures.map(value => Date.parse(value.occurredAt))), last = Math.max(...command.measures.map(value => Date.parse(value.occurredAt)));
      if (Date.parse(command.confirmationDueAt) < last) planConflict("后补确认期限不能早于所涉实际措施；逾期补录须保留原时限");
      const cargo = await this.cargoIn(context, order, incident.waybillId);
      if (new Set(command.cargo.map(line => line.lineId)).size !== command.cargo.length) planConflict("保全货物行不能重复");
      for (const line of command.cargo) {
        const original = cargo.find(value => value.lineId === line.lineId);
        if (!original || original.unit !== line.unit || compare(positive(line.quantity, line.unit), decimal(original.quantity)) > 0) planConflict("实际保全范围不能超原合同及运输段货物");
      }
      let planSnapshot: TransportEmergency["planSnapshot"] = null;
      if (command.plan) {
        const plan = await context.store.exceptions.version("emergency_plan", command.plan.id, command.plan.revision), current = await this.workflow.get(context, "emergency_plan", command.plan.id);
        // 补录可沿已停用预案的当时有效版本；停用之后的措施不能借旧版本继续使用。
        if (!plan || plan.tenantId !== context.access.tenantId || plan.orderId !== order.id || plan.operatorEnterpriseId !== enterpriseId || plan.state !== "active" || !plan.activatedAt
          || plan.waybillId && plan.waybillId !== incident.waybillId || Date.parse(plan.activatedAt) > first || Date.parse(plan.validFrom) > first || Date.parse(plan.validUntil) < last
          || current.retiredAt && Date.parse(current.retiredAt) <= last || !plan.scenarios.includes(command.scenario) || command.cargo.some(line => !plan.lineIds.includes(line.lineId)))
          planConflict("措施须引用当时有效且相符场景/货物范围的准确预案版本");
        planSnapshot = { title: plan.title, scenarios: plan.scenarios, measures: plan.measures, validFrom: plan.validFrom, validUntil: plan.validUntil };
      }
      const { operationId: _operation, expectedIncidentRevision: _revision, ...fields } = command;
      const value = TransportEmergencySchema.parse({ ...fields, ...this.workflow.stamp(context, order, enterpriseId), state: "pending_confirmation", incidentRevision: incident.revision,
        cargoSnapshot: command.cargo.map(line => ({ ...line, title: cargo.find(value => value.lineId === line.lineId)!.title })),
        waybillId: incident.waybillId, waybillRevision: scope?.waybill.revision ?? null, planSnapshot, decision: null, closedAt: null, closeEvidence: null,
        revisionEvidence: command.evidence, externalDispatch: "not_connected" });
      await context.store.exceptions.save({ kind: "emergency", value }, 0);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "record_emergency", [{ kind: "emergency", value }]);
      await this.workflow.event(context, receipt, "emergency_recorded", command.evidence); return receipt;
    });
  }
  decide(principal: CorePrincipal, id: string, input: unknown) {
    const command = DecideEmergency.parse(input);
    return this.workflow.change(principal, null, "orders:self", "decide_emergency", id, command, async context => {
      const previous = await this.workflow.get(context, "emergency", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      await this.workflow.customer(context, order, true);
      return this.decisionIn(context, order, previous, null, command.operationId, { decision: command.decision, method: "customer_platform", by: context.access.userId,
        signedBy: context.access.userId, signedAt: this.workflow.clock().toISOString(), recordedAt: this.workflow.clock().toISOString(),
        identityEvidence: "原本人客户身份及当前合同授权", evidence: command.evidence });
    });
  }
  registerDecision(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RegisterEmergencyDecision.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "decide_emergency", id, command, async context => {
      const previous = await this.workflow.get(context, "emergency", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true);
      return this.decisionIn(context, order, previous, enterpriseId, command.operationId, { decision: command.decision, method: "external_customer_document", by: context.access.userId,
        signedBy: command.signedBy, signedAt: command.signedAt, recordedAt: this.workflow.clock().toISOString(), identityEvidence: command.identityEvidence, evidence: command.evidence });
    });
  }
  private async decisionIn(context: ExceptionsContext, order: Order, previous: TransportEmergency, actorEnterpriseId: string | null,
    operationId: string, decision: ReturnType<typeof EmergencyDecision.parse>): Promise<ExceptionsReceipt> {
    const last = Math.max(...previous.measures.map(value => Date.parse(value.occurredAt)));
    if (!["pending_confirmation", "disputed"].includes(previous.state) || Date.parse(decision.signedAt) < last || Date.parse(decision.signedAt) > this.workflow.clock().getTime()
      || previous.decision && Date.parse(decision.signedAt) < Date.parse(previous.decision.signedAt)) planConflict("后补确认须针对原未确认措施，时间不能倒退或在未来");
    const incident = await this.workflow.get(context, "incident", previous.incidentId);
    if (incident.state !== "open") planConflict("原异常已经办结");
    const value = TransportEmergencySchema.parse({ ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous),
      state: decision.decision === "confirm" ? "confirmed" : "disputed", decision, revisionEvidence: decision.evidence });
    await context.store.exceptions.save({ kind: "emergency", value }, previous.revision);
    const receipt = this.workflow.result(context, order, actorEnterpriseId, operationId, "decide_emergency", [{ kind: "emergency", value }]);
    await this.workflow.event(context, receipt, "emergency_decided", decision.evidence); return receipt;
  }
  close(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = CloseEmergency.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "close_emergency", id, command, async context => {
      const previous = await this.workflow.get(context, "emergency", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      await this.scope(context, order, enterpriseId, previous.waybillId, "exceptions:confirm", true);
      if (enterpriseId !== previous.operatorEnterpriseId && enterpriseId !== order.enterpriseId) exceptionDenied("只能由原处置企业或合同责任企业核结保全措施");
      if (previous.state !== "confirmed" || previous.decision?.decision !== "confirm" || Date.parse(command.completedAt) > this.workflow.clock().getTime()
        || previous.measures.some(value => Date.parse(value.occurredAt) > Date.parse(command.completedAt))) planConflict("保全措施须后补确认且有真实完成依据；争议不自动消失");
      const value = TransportEmergencySchema.parse({ ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "closed",
        closedAt: command.completedAt, closeEvidence: command.evidence, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "emergency", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "close_emergency", [{ kind: "emergency", value }]);
      await this.workflow.event(context, receipt, "emergency_closed", command.evidence); return receipt;
    });
  }
}

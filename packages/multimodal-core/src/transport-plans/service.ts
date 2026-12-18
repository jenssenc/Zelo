/** 计划模块唯一应用入口；原宿主注入事务和权限，后台与后续运单沿此模块消费同一货物事实。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { PlanRecordSchema, PlansQuery, type PlanRecord, type PlanRecordKind } from "./contracts";
import { PlansWorkflow, planDenied } from "./context";
import { PlansCargo } from "./cargo";
import { PlansVersions } from "./plans";
import { PlansCommissions } from "./commissions";
import { supplierCommission } from "./projections";
import { assertReverseCommissionCustodyIn } from "./reverse-commission-custody";
import type { PlansContext, PlansDependencies, PlansExecution } from "./ports";
import { MultimodalProjectPlansService } from "./project-service";
import { ReverseTransportPlans } from "./reverse-plans";
import { ReverseCargoExecutionTransactions } from "./reverse-execution";
import { reverseCommissionBasisIn } from "./reverse-commissions";

export class MultimodalTransportPlansService {
  readonly workflow: PlansWorkflow;
  readonly cargo: PlansCargo;
  readonly plans: PlansVersions;
  readonly commissions: PlansCommissions;
  readonly projects: MultimodalProjectPlansService;
  readonly reversePlans: ReverseTransportPlans;
  readonly reverseExecution: ReverseCargoExecutionTransactions;
  constructor(execution: PlansExecution, dependencies: PlansDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new PlansWorkflow(execution, dependencies, clock); this.cargo = new PlansCargo(this.workflow);
    this.plans = new PlansVersions(this.workflow, this.cargo); this.commissions = new PlansCommissions(this.workflow);
    this.projects = new MultimodalProjectPlansService(this.workflow);
    this.reversePlans = new ReverseTransportPlans(this.workflow);
    this.reverseExecution = new ReverseCargoExecutionTransactions(this.reversePlans);
  }
  assertReceipt(context: PlansContext, receipt: Parameters<PlansWorkflow["assertReceipt"]>[1]) { return this.workflow.assertReceipt(context, receipt); }
  async assertReadIn(context: PlansContext, record: PlanRecord, enterpriseId: string, side: "owner" | "supplier"): Promise<void> {
    await this.workflow.enterprise(context, enterpriseId, "plans:read");
    if (record.value.tenantId !== context.access.tenantId) planDenied("原计划对象不属于当前租户");
    if (side === "owner") {
      if (record.value.enterpriseId !== enterpriseId) planDenied("该运输对象不属于当前整单企业");
    } else if (record.kind !== "commission" || record.value.supplierEnterpriseId !== enterpriseId || !record.value.issuedAt) planDenied("仅可读取当前企业真实获发的受托任务");
    const order = await context.store.orders.get("order", record.value.orderId);
    if (!order || order.tenantId !== context.access.tenantId || order.enterpriseId !== record.value.enterpriseId || order.kind !== "transport") planDenied("原运输对象与整单合同关系不符");
    if (record.kind === "commission" && record.value.reverseExecution) {
      await reverseCommissionBasisIn(context, record.value, false);
      await assertReverseCommissionCustodyIn(this.workflow, context, record.value, false);
    }
    if (record.kind === "reverse_plan") {
      const source = await this.reversePlans.sourceIn(context, enterpriseId, record.value.source.pickupId);
      if (JSON.stringify(source) !== JSON.stringify(record.value.source)) planDenied("逆向计划的原接回历史或当前读取范围不符");
    }
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PlansQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "plans:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "plans:read");
      const page = await store.transportPlans.page(enterpriseId, query, "owner");
      for (const record of page.rows) await this.assertReadIn(context, record, enterpriseId, "owner"); return page;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, kind: PlanRecordKind, id: string) {
    return this.workflow.execution.run({ principal, permission: "plans:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "plans:read");
      const value = await this.workflow.get(context, kind, id), record = PlanRecordSchema.parse({ kind, value });
      await this.assertReadIn(context, record, enterpriseId, "owner"); return record;
    });
  }
  ledger(principal: CorePrincipal, enterpriseId: string, orderId: string) {
    return this.workflow.execution.run({ principal, permission: "plans:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "plans:read");
      return this.cargo.ledgerIn(context, enterpriseId, orderId);
    });
  }
  receivedCommissions(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PlansQuery.extend({ kind: PlansQuery.shape.kind.extract(["commission"]) }).parse(input);
    return this.workflow.execution.run({ principal, permission: "plans:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "plans:read");
      const page = await store.transportPlans.page(enterpriseId, query, "supplier");
      for (const record of page.rows) await this.assertReadIn(context, record, enterpriseId, "supplier");
      return { total: page.total, rows: page.rows.map(record => { if (record.kind !== "commission" || record.value.supplierEnterpriseId !== enterpriseId || !record.value.issuedAt) planDenied("受托任务投影范围不符");
        return supplierCommission(record.value as Parameters<typeof supplierCommission>[0]); }) };
    });
  }
  receivedCommission(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "plans:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "plans:read");
      const value = await this.workflow.get(context, "commission", id);
      await this.assertReadIn(context, { kind: "commission", value }, enterpriseId, "supplier");
      return supplierCommission(value);
    });
  }
}

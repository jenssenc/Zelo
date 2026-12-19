/** ETA观察保存与原收据同事务；保存不分派、不改计划，读取仍核当前原合同/协调关系。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { planConflict } from "../transport-plans/rules";
import { PlanEtaObservation, PlanEtaQuery, PlanEtaReceipt, PreparePlanEta, PreviewPlanEta, SavePlanEta } from "./eta-contracts";
import { preparePlanEtaIn } from "./eta-prepare";
import type { EtaContext, EtaExecution, EtaServices } from "./eta-ports";
import type { MultimodalOptimizationService } from "./service";
import { assertEtaReadIn } from "./eta-source";
import { observePlanEta } from "./eta-observe";
import { optimizationHash } from "./observe";
import { forecastPages } from "./forecast-source-utils";
export class MultimodalPlanEtaService {
  constructor(readonly execution: EtaExecution, private readonly authorization: Pick<MultimodalOptimizationService, "authorizeIn">,
    readonly original: EtaServices, readonly clock: () => Date = () => new Date()) {}
  async assertReadIn(context: EtaContext, value: PlanEtaObservation) {
    await this.authorization.authorizeIn(context, value.enterpriseId, "optimization:read");
    await assertEtaReadIn(context, value.enterpriseId, value, this.original);
  }
  private read<T>(principal: CorePrincipal, enterpriseId: string, work: (context: EtaContext) => Promise<T>) {
    return this.execution.run({ principal, permission: "optimization:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.authorization.authorizeIn(context, enterpriseId, "optimization:read"); return work(context);
    });
  }
  private async getIn(context: EtaContext, enterpriseId: string, id: string) {
    const value = await context.store.planEtas.get(id);
    if (!value || value.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原ETA观察不存在或不可见");
    await this.assertReadIn(context, value); return value;
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = PreviewPlanEta.parse(input); return this.read(principal, enterpriseId, context => observePlanEta(context, enterpriseId, command, this.original, this.clock()));
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = PreparePlanEta.parse(input);
    return this.read(principal, enterpriseId, context => preparePlanEtaIn(context, enterpriseId, command.orderId, this.original));
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.getIn(context, enterpriseId, id)); }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PlanEtaQuery.parse(input); return this.read(principal, enterpriseId, async context => {
      const page = await forecastPages((offset, limit) => context.store.planEtas.page(enterpriseId, { ...query, offset, limit }), value => value.id);
      if (!page.complete) planConflict("原ETA观察超出完整复权范围，请按合同筛选");
      const rows: PlanEtaObservation[] = [];
      for (const value of page.rows) {
        try { await this.assertReadIn(context, value); rows.push(value); }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      return { rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length };
    });
  }
  async assertReceipt(context: EtaContext, receipt: PlanEtaReceipt) {
    if (receipt.tenantId !== context.access.tenantId) throw new MultimodalError("denied", "ETA收据不属于当前租户");
    const value = await this.getIn(context, receipt.enterpriseId, receipt.etaId);
    if (value.revision !== receipt.revision) planConflict("ETA收据缺少原不可变观察");
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SavePlanEta.parse(input), fingerprint = optimizationHash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, command]);
    return this.execution.run({ principal, permission: "optimization:manage", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.authorization.authorizeIn(context, enterpriseId, "optimization:manage", true);
      const previous = await store.planEtas.operation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.fingerprint !== fingerprint || previous.receipt.actorId !== access.userId) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt); const { actorId: _actor, fingerprint: _hash, ...receipt } = previous.receipt; return PlanEtaReceipt.parse(receipt);
      }
      const preview = await observePlanEta(context, enterpriseId, command.request, this.original, this.clock());
      if (preview.basisHash !== command.observedBasisHash) throw new MultimodalError("revision_conflict", "原计划、班期或执行事实已变化，请重新观察");
      const value = PlanEtaObservation.parse({ id: randomUUID(), tenantId: access.tenantId, enterpriseId, revision: 1, createdBy: access.userId,
        createdAt: this.clock().toISOString(), preview, evidence: command.evidence });
      await store.planEtas.save(value);
      const receipt = PlanEtaReceipt.parse({ operationId: command.operationId, tenantId: access.tenantId, enterpriseId, etaId: value.id, revision: 1, action: "save_plan_eta" });
      await store.planEtas.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
}

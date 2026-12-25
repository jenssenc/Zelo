/** 替代路线观察与不可变保存；身份/合同沿原服务，保存不计采用、不直接改写计划。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { planConflict } from "../transport-plans/rules";
import { PreviewRouteSearch, RouteSearchObservation, RouteSearchQuery, RouteSearchReceipt, SaveRouteSearch } from "./route-contracts";
import type { RouteSearchServices, RouteSearchExecution, RouteSearchContext } from "./route-ports";
import type { MultimodalOptimizationService } from "./service";
import { observeRoutesIn } from "./route-observe";
import { optimizationHash } from "./observe";
import { forecastPages } from "./forecast-source-utils";
export class MultimodalRouteSearchService {
  constructor(readonly execution: RouteSearchExecution, readonly authorization: Pick<MultimodalOptimizationService, "authorizeIn">,
    readonly original: RouteSearchServices, readonly clock: () => Date = () => new Date()) {}
  private read<T>(principal: CorePrincipal, enterpriseId: string, work: (context: RouteSearchContext) => Promise<T>) {
    return this.execution.run({ principal, permission: "optimization:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.authorization.authorizeIn(context, enterpriseId, "optimization:read");
      return work(context);
    });
  }
  async assertReadIn(context: RouteSearchContext, value: RouteSearchObservation) {
    await this.authorization.authorizeIn(context, value.enterpriseId, "optimization:read");
    const order = await context.store.orders.get("order", value.preview.orderId);
    if (!order || value.tenantId !== context.access.tenantId || value.preview.tenantId !== value.tenantId || value.preview.enterpriseId !== value.enterpriseId
      || order.tenantId !== value.tenantId || order.enterpriseId !== value.enterpriseId) throw new MultimodalError("denied", "原线路观察不在当前合同范围");
    await this.original.orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", value.enterpriseId);
    const preference = value.preview.request.preference;
    if (preference) {
      const version = await context.store.routePreferences?.version(value.enterpriseId, preference.revision);
      if (!version || version.id !== preference.id || version.enterpriseId !== value.enterpriseId || version.tenantId !== value.tenantId
        || optimizationHash(version.definition) !== optimizationHash({ sort: value.preview.request.sort, weights: value.preview.request.weights,
          maxLegs: value.preview.request.maxLegs, bufferMinutes: value.preview.request.bufferMinutes })) planConflict("原线路观察缺少准确企业排序配置版本");
    }
    if (value.preview.projectId) {
      const scope = await this.original.orders.projects.contractScopeIn(context, order);
      if (scope.project.id !== value.preview.projectId || scope.source !== "customer_confirmed") throw new MultimodalError("denied", "原项目合同关系已变化");
    }
    for (const ref of value.preview.references) {
      if (ref.kind === "transport") {
        const row = await context.store.transportResources.version({ id: ref.id, version: ref.revision }), current = await context.store.transportResources.get(ref.id);
        if (!row || !current || row.tenantId !== value.tenantId || current.tenantId !== value.tenantId || row.enterpriseId !== current.enterpriseId
          || row.enterpriseId !== null && row.enterpriseId !== value.enterpriseId) throw new MultimodalError("denied", "历史线路来源已不可读");
      } else if (ref.kind === "commission") {
        const current = await context.store.transportPlans.get("commission", ref.id);
        const accepted = await context.store.transportPlans.version("commission", ref.id, ref.revision);
        if (!this.original.plans || !current || !accepted || accepted.state !== "accepted" || accepted.tenantId !== value.tenantId
          || accepted.enterpriseId !== value.enterpriseId || accepted.orderId !== order.id || current.orderId !== order.id
          || current.id !== ref.id || accepted.id !== ref.id || accepted.revision !== ref.revision)
          throw new MultimodalError("denied", "原线路采购委托或接受版本已不可读");
        await this.original.plans.assertReadIn(context, { kind: "commission", value: current }, value.enterpriseId, "owner");
      } else if (ref.kind === "trip") {
        const trip = await context.store.waybills.get("trip", ref.id), version = await context.store.waybills.version("trip", ref.id, ref.revision);
        if (!trip || !version || version.tenantId !== value.tenantId || version.enterpriseId !== value.enterpriseId) throw new MultimodalError("denied", "历史趟次已不可读");
        await this.original.waybills.assertReadIn(context, value.enterpriseId, { kind: "trip", value: trip });
      }
    }
  }
  private async getIn(context: RouteSearchContext, enterpriseId: string, id: string) {
    const value = await context.store.routeSearches.get(id);
    if (!value || value.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原线路观察不存在或不可见");
    await this.assertReadIn(context, value); return value;
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const request = PreviewRouteSearch.parse(input); return this.read(principal, enterpriseId, context => observeRoutesIn(context, enterpriseId, request, this.original, this.clock()));
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.getIn(context, enterpriseId, id)); }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = RouteSearchQuery.parse(input); return this.read(principal, enterpriseId, async context => {
      const page = await forecastPages((offset, limit) => context.store.routeSearches.page(enterpriseId, { ...query, offset, limit }), row => row.id);
      if (!page.complete) planConflict("原线路观察超过完整复权范围，请按合同筛选");
      const rows: RouteSearchObservation[] = [];
      for (const row of page.rows) try { await this.assertReadIn(context, row); rows.push(row); }
      catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      return { rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length };
    });
  }
  async assertReceipt(context: RouteSearchContext, receipt: RouteSearchReceipt) {
    if (receipt.tenantId !== context.access.tenantId) throw new MultimodalError("denied", "原线路收据不属于当前租户");
    const value = await this.getIn(context, receipt.enterpriseId, receipt.routeSearchId);
    if (value.revision !== receipt.revision) planConflict("原线路收据缺少不可变观察");
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveRouteSearch.parse(input), fingerprint = optimizationHash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, command]);
    return this.execution.run({ principal, permission: "optimization:manage", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.authorization.authorizeIn(context, enterpriseId, "optimization:manage", true);
      const previous = await store.routeSearches.operation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt); const { actorId: _actor, fingerprint: _hash, ...receipt } = previous.receipt; return RouteSearchReceipt.parse(receipt);
      }
      const preview = await observeRoutesIn(context, enterpriseId, command.request, this.original, this.clock());
      if (preview.basisHash !== command.observedBasisHash) throw new MultimodalError("revision_conflict", "原合同、线路、时刻、价资或容量已变化，请重新观察");
      const value = RouteSearchObservation.parse({ id: randomUUID(), tenantId: access.tenantId, enterpriseId, revision: 1, createdBy: access.userId, createdAt: this.clock().toISOString(), preview, evidence: command.evidence });
      await store.routeSearches.save(value);
      const receipt = RouteSearchReceipt.parse({ operationId: command.operationId, tenantId: access.tenantId, enterpriseId, routeSearchId: value.id, revision: 1, action: "save_route_search" });
      await store.routeSearches.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
}

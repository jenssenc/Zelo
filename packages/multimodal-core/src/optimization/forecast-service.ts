/** 真实预测、预警处置及依据恢复共用原事务；建议不自动改线、加运力或解除运输责任。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { planConflict } from "../transport-plans/rules";
import { expectPlanRevision } from "../transport-plans/context";
import { optimizationHash } from "./observe";
import { CapacityForecastSchema, CapacityForecastQuery, CapacityForecastReceipt, CloseCapacityForecast, HandleCapacityForecast, PreviewForecastClosure, PreviewCapacityForecast, ResolveCapacityForecast, SaveCapacityForecast,
  type CapacityForecast, type CapacityForecastPreview, type ForecastScope } from "./forecast-contracts";
import type { ForecastContext, ForecastExecution, ForecastSources } from "./forecast-ports";
import type { MultimodalOptimizationService } from "./service";
import { calculateCapacityForecast } from "./forecast-rules";
import { forecastPages } from "./forecast-source-utils";
import { forecastScopeKey } from "./forecast-scope";
export class MultimodalCapacityForecastService {
  constructor(readonly execution: ForecastExecution, private readonly original: Pick<MultimodalOptimizationService, "authorizeIn">,
    private readonly sources: ForecastSources, readonly clock: () => Date = () => new Date()) {}
  async assertReadIn(context: ForecastContext, value: CapacityForecast) {
    if (value.tenantId !== context.access.tenantId || value.preview.tenantId !== value.tenantId || value.preview.enterpriseId !== value.enterpriseId) throw new MultimodalError("denied", "预测不属于当前租户或企业");
    await this.original.authorizeIn(context, value.enterpriseId, "optimization:read");
    await this.sources.assertReadIn(context, value.enterpriseId, value.preview.references);
    if (value.closure) await this.sources.assertReadIn(context, value.enterpriseId, value.closure.outcome.references);
  }
  private async getIn(context: ForecastContext, enterpriseId: string, id: string): Promise<CapacityForecast> {
    const value = await context.store.capacityForecasts.get(id);
    if (!value || value.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原预测不存在或不可见");
    await this.assertReadIn(context, value); return value;
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: ForecastContext) => Promise<Result>) {
    return this.execution.run({ principal, permission: "optimization:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.original.authorizeIn(context, enterpriseId, "optimization:read"); return work(context);
    });
  }
  async previewIn(context: ForecastContext, enterpriseId: string, scope: ForecastScope): Promise<CapacityForecastPreview> {
    await this.original.authorizeIn(context, enterpriseId, "optimization:read");
    const now = this.clock(), source = await this.sources.observeIn(context, enterpriseId, scope, now);
    const result = calculateCapacityForecast(source, { tenantId: context.access.tenantId, enterpriseId, scope }, now);
    await this.sources.assertReadIn(context, enterpriseId, result.references); return result;
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const request = PreviewCapacityForecast.parse(input); return this.read(principal, enterpriseId, context => this.previewIn(context, enterpriseId, request.scope));
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = CapacityForecastQuery.parse(input); return this.read(principal, enterpriseId, async context => {
      const page = await forecastPages((offset, limit) => context.store.capacityForecasts.page(enterpriseId, { ...query, offset, limit }), value => value.id);
      if (!page.complete) planConflict("预测数量超过当前完整复权范围，请由原管理入口缩小范围后读取");
      const visible: CapacityForecast[] = [];
      for (const value of page.rows) {
        try { await this.assertReadIn(context, value); visible.push(value); }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      return { rows: visible.slice(query.offset, query.offset + query.limit), total: visible.length };
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.getIn(context, enterpriseId, id)); }
  async assertReceipt(context: ForecastContext, receipt: CapacityForecastReceipt) {
    const current = await this.getIn(context, receipt.enterpriseId, receipt.forecastId), value = await context.store.capacityForecasts.version(receipt.forecastId, receipt.revision);
    if (!value || value.tenantId !== receipt.tenantId || value.enterpriseId !== current.enterpriseId || value.state !== receipt.state) planConflict("原预测收据缺少准确历史版本");
    await this.assertReadIn(context, value);
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, action: CapacityForecastReceipt["action"], id: string | null,
    input: Input, work: (context: ForecastContext) => Promise<CapacityForecast>) {
    const fingerprint = optimizationHash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, action, id, input]);
    return this.execution.run({ principal, permission: "optimization:manage", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.original.authorizeIn(context, enterpriseId, "optimization:manage", true);
      const previous = await store.capacityForecasts.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt); const { actorId: _actor, fingerprint: _hash, ...receipt } = previous.receipt; return CapacityForecastReceipt.parse(receipt);
      }
      const value = await work(context), receipt = CapacityForecastReceipt.parse({ operationId: input.operationId, tenantId: access.tenantId, enterpriseId,
        forecastId: value.id, revision: value.revision, state: value.state, action });
      await store.capacityForecasts.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveCapacityForecast.parse(input);
    return this.change(principal, enterpriseId, "save_forecast", null, command, async context => {
      const preview = await this.previewIn(context, enterpriseId, command.request.scope);
      if (preview.basisHash !== command.observedBasisHash) throw new MultimodalError("revision_conflict", "原计划、订单、容量或安全依据已变化，须重新观察");
      const now = this.clock().toISOString(), value = CapacityForecastSchema.parse({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId, revision: 1,
        state: "open", preview, createdBy: context.access.userId, createdAt: now, updatedBy: context.access.userId, updatedAt: now, evidence: command.evidence, handling: [], resolution: null, closure: null });
      await context.store.capacityForecasts.save(value, 0); return value;
    });
  }
  handle(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandleCapacityForecast.parse(input);
    return this.change(principal, enterpriseId, "handle_forecast", id, command, async context => {
      const previous = await this.getIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state === "resolved") planConflict("已经解除的预警不能重写处置过程");
      const now = this.clock().toISOString(), value = CapacityForecastSchema.parse({ ...previous, revision: previous.revision + 1, state: "handling", updatedBy: context.access.userId, updatedAt: now,
        handling: [...previous.handling, { by: context.access.userId, at: now, action: command.action, evidence: command.evidence }] });
      await context.store.capacityForecasts.save(value, previous.revision); return value;
    });
  }
  resolve(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ResolveCapacityForecast.parse(input);
    return this.change(principal, enterpriseId, "resolve_forecast", id, command, async context => {
      const previous = await this.getIn(context, enterpriseId, id), replacement = await this.getIn(context, enterpriseId, command.replacementId);
      expectPlanRevision(previous, command.expectedRevision); expectPlanRevision(replacement, command.expectedReplacementRevision);
      if (previous.state === "resolved" || previous.id === replacement.id || Date.parse(replacement.createdAt) <= Date.parse(previous.createdAt)
        || forecastScopeKey(previous.preview.scope, true) !== forecastScopeKey(replacement.preview.scope, true)) planConflict("解除须引用同窗口、同口径、后续保存的新观察");
      const current = await this.previewIn(context, enterpriseId, replacement.preview.scope);
      if (current.basisHash !== replacement.preview.basisHash) throw new MultimodalError("revision_conflict", "后续观察已失效，不能解除原预警");
      if (current.status === "incomplete_source" || current.alert === "needs_review" || previous.preview.status === "estimated" && current.status !== "estimated"
        || previous.preview.alert === current.alert && current.alert !== "balanced") planConflict("原预警条件未解除或数据仍待核");
      const now = this.clock().toISOString(), value = CapacityForecastSchema.parse({ ...previous, revision: previous.revision + 1, state: "resolved", updatedBy: context.access.userId, updatedAt: now,
        resolution: { forecastId: replacement.id, revision: replacement.revision, basisHash: replacement.preview.basisHash, by: context.access.userId, at: now, evidence: command.evidence } });
      await context.store.capacityForecasts.save(value, previous.revision); return value;
    });
  }
  previewClosure(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = PreviewForecastClosure.parse(input);
    return this.read(principal, enterpriseId, async context => {
      const value = await this.getIn(context, enterpriseId, id); expectPlanRevision(value, command.expectedRevision);
      if (value.state === "resolved") planConflict("原预警已经解除，请读取原结案依据");
      return this.sources.outcomeIn(context, value, this.clock());
    });
  }
  close(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = CloseCapacityForecast.parse(input);
    return this.change(principal, enterpriseId, "close_forecast", id, command, async context => {
      const previous = await this.getIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state === "resolved") planConflict("已经解除的预警不能重写原结案结果");
      const outcome = await this.sources.outcomeIn(context, previous, this.clock());
      if (outcome.basisHash !== command.observedBasisHash) throw new MultimodalError("revision_conflict", "原履约或占用结果已变化，请重新核对");
      if (outcome.status !== "ready") planConflict("尚有未完成责任、未决结果或未释放占用，不能结案");
      const at = this.clock().toISOString(), value = CapacityForecastSchema.parse({ ...previous, revision: previous.revision + 1, state: "resolved", updatedBy: context.access.userId, updatedAt: at,
        closure: { outcome, by: context.access.userId, at, evidence: command.evidence } });
      await context.store.capacityForecasts.save(value, previous.revision); return value;
    });
  }
}

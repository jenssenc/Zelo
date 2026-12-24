/** 线路选择关联原计划保存结果，正式采用只取真实已确认版本；不另写计划或货物。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { AdoptRoutePlan, LinkRoutePlan, PrepareRoutePlan, RoutePlanLink, RoutePlanReceipt } from "./route-plan-contracts";
import type { RoutePlanContext, RoutePlanExecution, RoutePlanServices } from "./route-plan-ports";
import type { MultimodalRouteSearchService } from "./route-service";
import { optimizationHash } from "./observe";
import { prepareRoutePlanIn, routePlanContent } from "./route-plan-prepare";
export class MultimodalRoutePlanService {
  constructor(readonly execution: RoutePlanExecution, readonly search: MultimodalRouteSearchService,
    readonly original: RoutePlanServices, readonly clock: () => Date = () => new Date()) {}
  private async observation(context: RoutePlanContext, enterpriseId: string, id: string) {
    const value = await context.store.routeSearches.get(id);
    if (!value || value.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原线路观察不存在或不可见");
    await this.search.assertReadIn(context, value); return value;
  }
  private async readLink(context: RoutePlanContext, enterpriseId: string, id: string) {
    const value = await context.store.routePlans.get(id);
    if (!value || value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原计划关联不存在或不可见");
    const source = await this.observation(context, enterpriseId, value.routeSearchId);
    if (source.preview.orderId !== value.orderId || source.preview.projectId !== value.projectId || !source.preview.candidates.some(item => item.key === value.candidateKey)) planConflict("原候选与计划关联不符");
    await this.original.plans.workflow.enterprise(context, enterpriseId, "plans:read");
    if (value.planKind === "project") await this.original.plans.projects.workflow.authority(context, enterpriseId, value.projectId!);
    return value;
  }
  private read<T>(principal: CorePrincipal, enterpriseId: string, work: (context: RoutePlanContext) => Promise<T>) {
    return this.execution.run({ principal, permission: "optimization:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.search.authorization.authorizeIn(context, enterpriseId, "optimization:read"); return work(context);
    });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = PrepareRoutePlan.parse(input); return this.read(principal, enterpriseId, async context => {
      await this.search.authorization.authorizeIn(context, enterpriseId, "optimization:adopt", true, true);
      return prepareRoutePlanIn(context, enterpriseId, await this.observation(context, enterpriseId, id), command.candidateKey, this.search, this.original, this.clock());
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.readLink(context, enterpriseId, id)); }
  assertReadIn(context: RoutePlanContext, enterpriseId: string, id: string) {
    return this.readLink(context, enterpriseId, id);
  }
  list(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.read(principal, enterpriseId, async context => { await this.observation(context, enterpriseId, id);
      const rows = await context.store.routePlans.forSearch(enterpriseId, id);
      for (const row of rows) await this.readLink(context, enterpriseId, row.id); return rows;
    });
  }
  async assertReceipt(context: RoutePlanContext, receipt: RoutePlanReceipt) {
    const current = await this.readLink(context, receipt.enterpriseId, receipt.routePlanId), version = await context.store.routePlans.version(current.id, receipt.revision);
    if (receipt.tenantId !== context.access.tenantId || !version || version.tenantId !== receipt.tenantId || version.enterpriseId !== receipt.enterpriseId
      || version.routeSearchId !== current.routeSearchId || version.state !== receipt.state) planConflict("原计划采用收据缺少准确历史");
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, target: string, action: RoutePlanReceipt["action"], input: Input,
    work: (context: RoutePlanContext) => Promise<RoutePlanLink>) {
    const fingerprint = optimizationHash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, target, action, input]);
    return this.execution.run({ principal, permission: "optimization:adopt", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.search.authorization.authorizeIn(context, enterpriseId, "optimization:adopt", true);
      const existing = await store.routePlans.operation(input.operationId);
      if (existing.status !== "absent") {
        if (existing.status !== "recorded" || existing.receipt.actorId !== access.userId || existing.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, existing.receipt); const { actorId: _actor, fingerprint: _hash, ...receipt } = existing.receipt; return RoutePlanReceipt.parse(receipt);
      }
      const value = await work(context), receipt = RoutePlanReceipt.parse({ operationId: input.operationId, tenantId: access.tenantId, enterpriseId, routePlanId: value.id, revision: value.revision, state: value.state, action });
      await store.routePlans.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  link(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = LinkRoutePlan.parse(input);
    return this.change(principal, enterpriseId, id, "link_route_plan", command, async context => {
      const observation = await this.observation(context, enterpriseId, id), project = Boolean(observation.preview.projectId);
      const receipt = project ? await context.store.transportPlans.projects.operation(command.draftOperationId) : await context.store.transportPlans.operation(command.draftOperationId);
      if (receipt.status !== "recorded" || receipt.receipt.tenantId !== context.access.tenantId || receipt.receipt.enterpriseId !== enterpriseId
        || receipt.receipt.actorId !== context.access.userId || receipt.receipt.action !== (project ? "save_project_plan" : "save_plan")) planConflict("须关联本人本企业的原计划草稿保存收据");
      const ref = receipt.receipt.records.find(value => value.kind === "plan" && value.state === "draft");
      if (!ref || ref.revision !== 1) planConflict("候选只关联从原计划准备的新草稿，不覆盖其他已编辑草稿");
      const draft = project ? await context.store.transportPlans.projects.version("plan", ref.id, ref.revision) : await context.store.transportPlans.version("plan", ref.id, ref.revision),
        current = project ? await context.store.transportPlans.projects.get("plan", ref.id) : await context.store.transportPlans.get("plan", ref.id);
      if (!draft || !current || current.state !== "draft" || current.revision !== ref.revision || draft.tenantId !== context.access.tenantId
        || ("projectId" in draft ? draft.projectId !== observation.preview.projectId : draft.orderId !== observation.preview.orderId || draft.enterpriseId !== enterpriseId)) planConflict("原草稿已变化或已确认，请核对原计划");
      const prepared = await prepareRoutePlanIn(context, enterpriseId, observation, command.candidateKey, this.search, this.original, this.clock(), draft.id);
      if (prepared.basisHash !== command.observedBasisHash) throw new MultimodalError("revision_conflict", "原计划或线路准备依据已变化");
      const expected = prepared.plan.command;
      if (optimizationHash([draft.basePlanId, draft.segments, draft.flows, "bindings" in draft ? draft.bindings : null])
        !== optimizationHash([expected.basePlanId, expected.segments, expected.flows, "bindings" in expected ? expected.bindings : null])) planConflict("原草稿并非本候选准备的运输安排");
      const value = RoutePlanLink.parse({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId, routeSearchId: id, candidateKey: command.candidateKey,
        revision: 1, state: "prepared", orderId: observation.preview.orderId, projectId: observation.preview.projectId, planKind: project ? "project" : "contract",
        planId: draft.id, draftRevision: draft.revision, draftOperationId: command.draftOperationId, selectedBy: context.access.userId, selectedAt: this.clock().toISOString(), evidence: command.evidence, result: null });
      await context.store.routePlans.save(value, 0); return value;
    });
  }
  adopt(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = AdoptRoutePlan.parse(input);
    return this.change(principal, enterpriseId, id, "adopt_route_plan", command, async context => {
      const previous = await this.readLink(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "prepared" || previous.result) planConflict("原方案已关联实际采用，不能重复计数");
      const project = previous.planKind === "project";
      const draft = project ? await context.store.transportPlans.projects.version("plan", previous.planId, previous.draftRevision) : await context.store.transportPlans.version("plan", previous.planId, previous.draftRevision),
        current = project ? await context.store.transportPlans.projects.get("plan", previous.planId) : await context.store.transportPlans.get("plan", previous.planId);
      if (!draft || !current || current.state !== "confirmed" || !current.confirmedAt || Date.parse(current.confirmedAt) < Date.parse(previous.selectedAt)
        || current.tenantId !== previous.tenantId || ("projectId" in current ? current.projectId !== previous.projectId : current.enterpriseId !== enterpriseId || current.orderId !== previous.orderId)
        || optimizationHash(routePlanContent(draft)) !== optimizationHash(routePlanContent(current))) planConflict("尚无与所选草稿一致的完整原计划确认，不能计为采用");
      const version = project ? await context.store.transportPlans.projects.version("plan", current.id, current.revision) : await context.store.transportPlans.version("plan", current.id, current.revision);
      if (!version || optimizationHash(version) !== optimizationHash(current)) planConflict("原确认缺少准确不可变版本");
      const confirmedBy = "approvals" in current ? [...new Set(current.approvals.map(value => value.by))] : current.confirmedBy ? [current.confirmedBy] : [];
      const value = RoutePlanLink.parse({ ...previous, revision: previous.revision + 1, state: "adopted", result: { revision: current.revision, confirmedAt: current.confirmedAt,
        confirmedBy, recordedBy: context.access.userId, recordedAt: this.clock().toISOString(), evidence: command.evidence } });
      if (!this.original.events) planConflict("原实际采用事件参加者尚未接入");
      await context.store.routePlans.save(value, previous.revision);
      await this.original.events!.appendIn(context, { type: "route_plan_adopted", tenantId: value.tenantId, enterpriseId, operationId: command.operationId, link: value, occurredAt: current.confirmedAt });
      return value;
    });
  }
}

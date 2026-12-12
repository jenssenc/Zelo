/** 沿原运输授权、已发布资源、安全规则和唯一占用账观察；本入口没有写入或锁定副作用。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { compare, decimal, subtract } from "../billing/decimal";
import { assessResourceSafetyIn } from "../resource-safety/readiness";
import { RESOURCE_MODES, type TransportRecord, type TransportReference } from "../transport-resources/contracts";
import { quantity, sumQuantity, planConflict } from "../transport-plans/rules";
import { overlaps } from "../waybills/rules";
import { CapacityObservation, CapacityObservationQuery } from "./capacity-contracts";
import type { OptimizationContext, OptimizationExecution } from "./ports";
import type { MultimodalOptimizationService } from "./service";
import { optimizationHash } from "./observe";

export class MultimodalCapacityObservationService {
  constructor(readonly execution: OptimizationExecution, readonly optimization: Pick<MultimodalOptimizationService, "authorizeIn" | "dependencies">,
    readonly clock: () => Date = () => new Date()) {}
  observe(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    Id.parse(enterpriseId); const request = CapacityObservationQuery.parse(input);
    if (Date.parse(request.from) >= Date.parse(request.until)) planConflict("容量查询须指定有效起止时段");
    return this.execution.run({ principal, permission: "optimization:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.optimization.authorizeIn(context, enterpriseId, "optimization:read");
      const source = await this.original(context, enterpriseId, request.target), data = source.data;
      if (data.kind !== "resource" && data.kind !== "schedule") planConflict("容量观察仅支持原企业实体资源或班期");
      const evaluatedAt = this.clock(), issues: { message: string; severity: "blocked" | "needs_review" }[] = [], safetyReasons: string[] = [], sources: unknown[] = [source];
      let safetyState: CapacityObservation["state"] = "eligible";
      const issue = (message: string, severity: "blocked" | "needs_review" = "needs_review") => {
        issues.push({ message, severity });
      };
      const mode = data.kind === "resource" ? RESOURCE_MODES[data.resourceType] : data.mode;
      if (mode !== request.mode) issue("原资源方式与本次查询不符", "blocked");
      if (Date.parse(request.from) < evaluatedAt.getTime()) issue("当前观察不能承诺过去时段的可用能力");
      const sourceReady = (record: TransportRecord) => {
        if (record.source.confirmation !== "confirmed" || !record.source.confirmedAt || Date.parse(record.source.confirmedAt) > evaluatedAt.getTime()
          || Date.parse(record.source.observedAt) > evaluatedAt.getTime()) issue(`${record.title}的来源尚未取得当前真实确认`);
        if (record.data.kind === "resource" && record.data.controlBasis === "reported" || record.data.kind === "schedule" && record.data.capacityBasis === "reported")
          issue(`${record.title}仅为申报资料，不能作为真实可分配能力`);
      };
      sourceReady(source);
      const partyId = data.kind === "resource" ? data.operatorPartyId : data.carrierPartyId;
      const carrier = partyId ? await store.directory.party(enterpriseId, partyId) : null; sources.push(carrier);
      if (partyId && (!carrier || carrier.kind !== "carrier" || carrier.state !== "active" || !carrier.serviceScopes.includes(mode))) issue("原承运方当前资格或方式范围不符", "blocked");
      try { await this.optimization.dependencies.waybills.workflow.qualification(context, enterpriseId, mode, partyId, false); }
      catch (error) { if (!(error instanceof MultimodalError) || error.code !== "state_conflict") throw error; issue(error.message); }
      const references = data.kind === "resource" ? [request.target] : data.resourceRefs;
      if (new Set(references.map(value => value.id)).size !== references.length) planConflict("原班期重复引用同一实体资源");
      if (data.kind === "schedule") {
        if (data.movementState === "cancelled") issue("原班期已取消", "blocked");
        if (Date.parse(request.from) > Date.parse(data.departureAt) || Date.parse(request.until) < Date.parse(data.arrivalAt)) issue("查询时段不能覆盖原班期运输", "blocked");
        if (data.cutoffAt && (Date.parse(data.cutoffAt) < evaluatedAt.getTime() || Date.parse(request.from) > Date.parse(data.cutoffAt))) issue("原班期截单条件不满足", "blocked");
        if (!references.length) { safetyState = "needs_review"; safetyReasons.push("班期尚无可核安全的实际资源安排"); issue(safetyReasons[0]); }
      }
      const resources: TransportRecord[] = [];
      for (const reference of references) {
        const resource = reference.id === source.id ? source : await this.original(context, enterpriseId, reference);
        if (resource.data.kind !== "resource") planConflict("原班期须引用真实实体资源");
        if (RESOURCE_MODES[resource.data.resourceType] !== mode || resource.data.operatorPartyId !== partyId) issue(`${resource.title}的方式或原承运关系不符`, "blocked");
        if (resource.id !== source.id) sourceReady(resource);
        resources.push(resource); sources.push(resource);
        const gate = await assessResourceSafetyIn(store, { tenantId: access.tenantId, enterpriseId }, reference,
          { from: request.from, until: request.until, ...(resource.data.resourceType === "road_driver" && request.driverPolicy ? { driverPolicy: request.driverPolicy, activity: "driving" } : {}) }, () => evaluatedAt);
        sources.push(gate); safetyReasons.push(...gate.reasons.map(reason => `${resource.title}：${reason}`));
        if (gate.state === "blocked" || gate.state === "needs_review" && safetyState === "eligible") safetyState = gate.state;
        if (gate.state !== "eligible") for (const reason of gate.reasons) issue(`${resource.title}：${reason}`, gate.state);
      }
      const targetIds = [...new Set([source.id, ...references.map(value => value.id)])], reservations = await store.waybills.capacities({ targetIds });
      if (reservations.some(value => value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || !targetIds.includes(value.target.id))
        || new Set(reservations.map(value => value.id)).size !== reservations.length) throw new MultimodalError("denied", "原容量账范围或唯一记录不一致");
      // 与MM07实际提交共用overlaps：实际占用和未释放预订不因时段或TTL过去而消失。
      const active = reservations.filter(value => overlaps(value, request.from, request.until)); sources.push(active);
      const exclusiveIds = resources.filter(value => value.data.kind === "resource" && value.data.resourceType !== "air_quota").map(value => value.id);
      const exclusiveOccupied = active.some(value => value.unit === "exclusive" && exclusiveIds.includes(value.target.id));
      if (exclusiveOccupied) issue("实体已有原趟次占用；如需共载，应从原趟次查询并分配", data.kind === "resource" ? "blocked" : "needs_review");
      const exclusive = request.unit === "exclusive", dimension = data.capacities.find(value => value.unit === request.unit);
      const confirmed = exclusive ? data.kind === "resource" && data.resourceType !== "air_quota" ? "1" : null : dimension?.confirmed ?? null;
      if (confirmed === null) issue("原来源缺少该单位的确认容量，不能以申报量或其他单位代替");
      if (request.unit === "wagon") issue("车皮数量须沿原实体车皮安排核对，不能据汇总数量直接分配");
      if (request.unit === "teu") issue("箱位实际分配须接原真实箱型及装箱占用参加者");
      const occupied = quantity(sumQuantity(active.filter(value => value.target.id === source.id && value.unit === request.unit), value => value.quantity));
      const remaining = confirmed === null ? null : compare(decimal(occupied), decimal(confirmed)) > 0 ? "0" : quantity(subtract(decimal(confirmed), decimal(occupied)));
      if (remaining === "0") issue(compare(decimal(occupied), decimal(confirmed!)) > 0 ? "原有效占用已超过本版本确认容量，须核对原安排" : "该单位当前已无剩余确认容量", "blocked");
      await this.optimization.authorizeIn(context, enterpriseId, "optimization:read");
      const state: CapacityObservation["state"] = issues.some(value => value.severity === "blocked") ? "blocked" : issues.length ? "needs_review" : "eligible";
      const uniqueIssues = [...new Set(issues.map(value => value.message))];
      return CapacityObservation.parse({ tenantId: access.tenantId, enterpriseId, request, target: request.target, title: source.title, kind: data.kind, mode,
        state, confirmed, occupied, remaining, available: state === "blocked" ? "0" : state === "eligible" ? remaining : null, exclusiveOccupied,
        safety: { state: safetyState, resourceCount: resources.length, reasonCount: safetyReasons.length }, limits: data.limits,
        issues: uniqueIssues.slice(0, 50), issueCount: uniqueIssues.length, evaluatedAt: evaluatedAt.toISOString(), sourceObservedAt: source.source.observedAt,
        basisHash: optimizationHash([request, sources, uniqueIssues]), occupancyBasis: "original_waybill_overlap", reservation: "none", scope: "unassigned_resource", externalConnection: "not_connected" });
    });
  }
  private async original(context: OptimizationContext, enterpriseId: string, reference: TransportReference) {
    const current = await context.store.transportResources.get(reference.id), version = await context.store.transportResources.version(reference);
    if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId
      || current.enterpriseId !== enterpriseId || version.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原资源不存在或不属于当前企业");
    if (current.publishedVersion !== reference.version || version.revision !== reference.version || version.state !== "published"
      || ["withdrawn", "deleted"].includes(current.state)) throw new MultimodalError("revision_conflict", "原资源版本已变化、撤回或未发布，请重新选择");
    return version;
  }
}

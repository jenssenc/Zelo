/** 原调度事务内的安全事实评估；调用者先核真实资源／任务关系，本函数只返回安全门槛，不授予经营或资源使用权。 */
import { MultimodalError } from "../contracts";
import type { TransportReference } from "../transport-resources/contracts";
import { SafetyGate, SafetyReadinessQuery } from "./contracts";
import type { ResourceSafetyStore } from "./ports";
import { evaluateDriverWork, evaluateResourceSafety } from "./rules";

export async function assessResourceSafetyIn(store: Pick<ResourceSafetyStore, "transportResources" | "resourceSafety">,
  scope: { tenantId: string; enterpriseId: string | null; driverDutyFrom?: string }, reference: TransportReference, input: unknown, clock: () => Date = () => new Date()) {
  const query = SafetyReadinessQuery.parse(input), current = await store.transportResources.get(reference.id), resource = await store.transportResources.version(reference);
  if (!current || !resource || current.tenantId !== scope.tenantId || resource.tenantId !== scope.tenantId
    || current.enterpriseId !== scope.enterpriseId || resource.enterpriseId !== scope.enterpriseId || !["resource", "node"].includes(current.kind))
    throw new MultimodalError("not_found", "原安全资源不存在或不属于本次受权任务范围");
  const evaluatedAt = clock().toISOString(), facts = await store.resourceSafety.targetRecords(reference.id, scope.enterpriseId);
  const gate = evaluateResourceSafety({ resource, records: facts.rows, from: query.from, until: query.until, evaluatedAt, coverageComplete: facts.coverageComplete });
  if (current.publishedVersion !== reference.version || ["withdrawn", "deleted"].includes(current.state)) {
    gate.state = "blocked"; gate.reasons.push("本次任务引用的资源版本已撤回或已被替换");
  }
  if (resource.source.confirmation !== "confirmed" || !resource.source.confirmedAt || Date.parse(resource.source.confirmedAt) > Date.parse(evaluatedAt)) {
    if (gate.state === "eligible") gate.state = "needs_review";
    gate.reasons.push("原资源来源缺少当前可核实的真实确认");
  }
  for (const plan of facts.rows) if (plan.state === "active" && plan.data.kind === "plan") {
    const standard = await store.resourceSafety.version(plan.data.standard), latest = await store.resourceSafety.get(plan.data.standard.id);
    if (!standard || !latest || standard.enterpriseId !== scope.enterpriseId || standard.tenantId !== scope.tenantId || standard.data.kind !== "standard"
      || latest.tenantId !== scope.tenantId || latest.enterpriseId !== scope.enterpriseId || latest.activeVersion !== plan.data.standard.version || standard.state !== "active"
      || Date.parse(standard.data.validFrom) > Date.parse(query.from) || standard.data.validUntil && Date.parse(standard.data.validUntil) < Date.parse(query.until)) {
      if (gate.state === "eligible") gate.state = "needs_review";
      gate.reasons.push(`检查标准已变化或未覆盖任务：${plan.title}`);
    }
    if (standard) gate.evidence.push({ id: standard.id, version: standard.revision });
  }
  if (resource.data.kind === "resource" && resource.data.resourceType === "road_driver") {
    const policy = query.driverPolicy ? await store.resourceSafety.version(query.driverPolicy) : undefined;
    const latest = query.driverPolicy ? await store.resourceSafety.get(query.driverPolicy.id) : undefined;
    const validPolicy = policy && latest && policy.tenantId === scope.tenantId && policy.enterpriseId === scope.enterpriseId && latest.tenantId === scope.tenantId
      && latest.enterpriseId === scope.enterpriseId && policy.kind === "driver_policy" && policy.state === "active" && latest.activeVersion === query.driverPolicy?.version ? policy : null;
    // 工时从原趟次上岗起算。复核时已过的装车时间仍全额计入，不能把它当成新的班前休息。
    const dutyFrom = scope.driverDutyFrom && Date.parse(scope.driverDutyFrom) < Date.parse(query.from) ? scope.driverDutyFrom : query.from;
    const work = evaluateDriverWork({ policy: validPolicy?.data ?? null, records: facts.rows.filter(value => value.state === "recorded" && value.data.kind === "driver_work").map(value => value.data),
      from: dutyFrom, until: query.until, activity: query.activity ?? "driving", now: evaluatedAt });
    if (work.state === "blocked" || gate.state !== "blocked" && work.state === "needs_review") gate.state = work.state;
    gate.reasons.push(...work.reasons); if (validPolicy) gate.evidence.push({ id: validPolicy.id, version: validPolicy.revision });
  }
  gate.evidence = [...new Map(gate.evidence.map(value => [`${value.id}:${value.version}`, value])).values()]; return SafetyGate.parse(gate);
}

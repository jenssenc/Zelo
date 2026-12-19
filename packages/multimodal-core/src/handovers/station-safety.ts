/** 场站任务只消费MM18原设备、检查和培训版本，不另登记一套人员/设备，不将人工记录称为硬件检测。 */
import { planConflict } from "../transport-plans/rules";
import { evaluateInspection } from "../resource-safety/rules";
import { assessResourceSafetyIn } from "../resource-safety/readiness";
import { qualificationValidity } from "../directory";
import type { HandoversContext } from "./ports";
import type { Station, StationTask } from "./station-contracts";

export async function assertStationQualifications(context: HandoversContext, enterpriseId: string, until: string, now: Date, dangerous = false) {
  const values = (await context.store.directory.qualifications(enterpriseId, null)).filter(value => value.tenantId === context.access.tenantId && value.enterpriseId === enterpriseId
    && qualificationValidity(value, now) === "valid" && qualificationValidity(value, new Date(until)) === "valid");
  if (!values.some(value => value.category === "business-license") || !values.some(value => value.scopes.includes("warehouse")) || !values.some(value => value.scopes.includes("handling"))
    || dangerous && !values.some(value => value.category === "special-cargo" && value.scopes.includes("dangerous-goods"))) planConflict("原场站经营主体缺少覆盖时段的仓储、装卸或专项货物资格");
  return values.map(value => ({ id: value.id, revision: value.revision }));
}

export async function assertStationStaff(context: HandoversContext, station: Station, task: StationTask) {
  const members = await context.store.members(station.operatorEnterpriseId), covered = new Set<string>(), evidence = [...task.training, ...task.equipment];
  for (const reference of task.training) {
    const record = await context.store.resourceSafety.version(reference), current = await context.store.resourceSafety.get(reference.id);
    if (!record || !current || record.tenantId !== station.tenantId || record.enterpriseId !== station.operatorEnterpriseId || record.state !== "recorded"
      || current.revision !== reference.version || record.data.kind !== "training" || record.data.node.id !== station.node.id || record.data.node.version !== station.node.version
      || Date.parse(record.data.heldAt) > Date.parse(task.from) || !record.data.validUntil || Date.parse(record.data.validUntil) < Date.parse(task.until)) planConflict("人员培训须有覆盖本节点、当前版本及完整任务时段的原凭证");
    for (const id of record.data.participants) covered.add(id);
  }
  for (const id of task.assignedUserIds) if (!members.some(value => value.userId === id && value.active && ["administrator", "dispatch", "operations"].includes(value.role)) || !covered.has(id)) planConflict("指派人员须为当前企业作业成员并有有效安全培训");
  for (const reference of task.equipment) {
    const equipment = await context.store.resourceSafety.version(reference), current = await context.store.resourceSafety.get(reference.id);
    if (!equipment || !current || equipment.tenantId !== station.tenantId || equipment.enterpriseId !== station.operatorEnterpriseId || equipment.state !== "active"
      || current.activeVersion !== reference.version || current.state === "retired" || equipment.data.kind !== "equipment"
      || equipment.data.node.id !== station.node.id || equipment.data.node.version !== station.node.version) planConflict("须指派当前企业本节点的有效原设备档案");
    const facts = await context.store.resourceSafety.targetRecords(reference.id, station.operatorEnterpriseId);
    if (!facts.coverageComplete || facts.rows.some(value => value.tenantId !== station.tenantId || value.enterpriseId !== station.operatorEnterpriseId)) planConflict("设备安全事实不完整");
    const records = facts.rows.filter(value => "target" in value.data && value.data.target.kind === "equipment" && value.data.target.reference.id === reference.id);
    evidence.push(...records.map(value => ({ id: value.id, version: value.revision })));
    for (const record of records) {
      const data = record.data;
      if (data.kind === "unavailability" && !["draft", "deleted"].includes(record.state) && Date.parse(data.from) < Date.parse(task.until)
        && (!data.releasedAt || Date.parse(data.releasedAt) > Date.parse(task.from))) planConflict("作业设备处于原不可用窗口");
      if (data.kind === "maintenance" && !["draft", "deleted", "reviewed"].includes(record.state) && Date.parse(data.startedAt ?? data.plannedFrom) < Date.parse(task.until)) planConflict("作业设备维修尚未复核恢复");
      if (data.kind === "inspection" && record.state === "recorded" && data.evaluation?.outcome === "failed" && Date.parse(data.performedAt) <= Date.parse(task.until)
        && !records.some(row => row.data.kind === "maintenance" && row.state === "reviewed" && row.data.failedInspection?.id === record.id
          && row.data.failedInspection.version === record.revision && row.data.reviewedAt && Date.parse(row.data.reviewedAt) <= Date.parse(task.from))) planConflict("设备检查缺陷尚未沿原维修复核闭环恢复");
    }
    const plans = records.filter(value => value.data.kind === "plan" && value.state === "active");
    if (!plans.length) planConflict("作业设备缺少原有效检查计划");
    for (const plan of plans) {
      if (plan.data.kind !== "plan") continue;
      const definition = plan.data;
      const latest = records.filter(value => value.data.kind === "inspection" && value.state === "recorded" && value.data.plan.id === plan.id && Date.parse(value.data.performedAt) <= Date.parse(task.from))
        .sort((a, b) => a.data.kind === "inspection" && b.data.kind === "inspection" ? Date.parse(b.data.performedAt) - Date.parse(a.data.performedAt) : 0)[0];
      const standard = await context.store.resourceSafety.version(definition.standard), currentStandard = await context.store.resourceSafety.get(definition.standard.id);
      if (!standard || !currentStandard || standard.data.kind !== "standard" || standard.data.purpose !== "resource_safety" || standard.state !== "active"
        || standard.tenantId !== station.tenantId || standard.enterpriseId !== station.operatorEnterpriseId || currentStandard.activeVersion !== definition.standard.version
        || Date.parse(standard.data.validFrom) > Date.parse(task.from) || standard.data.validUntil && Date.parse(standard.data.validUntil) < Date.parse(task.until)
        || definition.target.reference.version !== reference.version || !latest || latest.data.kind !== "inspection" || latest.data.plan.version !== plan.revision) planConflict("设备检查、计划或标准的当前版本未覆盖本次作业");
      if (evaluateInspection(standard.data, latest.data.observations).outcome !== "passed") planConflict("设备原检查样本尚未通过");
      evidence.push(definition.standard);
      const due = definition.intervalDays === null ? Date.parse(definition.nextDueAt) : Date.parse(latest.data.performedAt) + definition.intervalDays * 86400000;
      if (due < Date.parse(task.until)) planConflict("设备检查有效期未覆盖本次作业");
    }
  }
  return [...new Map(evidence.map(value => [`${value.id}:${value.version}`, value])).values()];
}
export async function assertStationNode(context: HandoversContext, station: Station, from: string, until: string, now: Date) {
  const gate = await assessResourceSafetyIn(context.store, { tenantId: station.tenantId, enterpriseId: null }, station.node, { from, until }, () => now);
  if (gate.state !== "eligible") planConflict(`场站原公共安全检查未放行：${gate.reasons.join("；")}`);
  return gate;
}

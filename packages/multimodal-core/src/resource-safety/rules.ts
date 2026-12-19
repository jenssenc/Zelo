/** 确定性安全判定只消费已核原版本；检查不合格须隔离的结果供MM08办理，不在这里改货物或重做运输。 */
import { MultimodalError } from "../contracts";
import { DriverPolicy, DriverWorkRecord, InspectionStandard, InspectionObservation, type InspectionEvaluation, type SafetyRecord, type SafetyGate } from "./contracts";
import type { TransportRecord, TransportReference } from "../transport-resources/contracts";
import { z } from "zod";

const invalid = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const millis = (value: string) => Date.parse(value);
const decimal = (value: string) => {
  const negative = value.startsWith("-"), [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  return (BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0"))) * (negative ? -1n : 1n);
};
const ref = (record: SafetyRecord): TransportReference => ({ id: record.id, version: record.revision });
export function validateInspectionStandard(input: unknown) {
  const standard = InspectionStandard.parse(input);
  if (standard.validUntil && millis(standard.validUntil) <= millis(standard.validFrom)) invalid("检验标准有效期无效");
  if (new Set(standard.criteria.map(value => value.code)).size !== standard.criteria.length) invalid("检验项目编码不能重复");
  if (!standard.criteria.some(value => value.required)) invalid("检验标准须至少有一个必检项目");
  if (new Set(standard.modes).size !== standard.modes.length) invalid("标准适用方式不能重复");
  if (standard.purpose === "cargo_quality" && !standard.cargoCategories.length) invalid("货物检验标准须明确适用货类");
  for (const criterion of standard.criteria) {
    if (criterion.valueType === "pass_fail" && (criterion.minimum !== null || criterion.maximum !== null)) invalid("人工通过／不通过项目不能配置数值阈值");
    if (criterion.valueType === "decimal" && criterion.minimum === null && criterion.maximum === null) invalid("数值项目须有阈值，不能凭有输入即判断合格");
    if (criterion.minimum !== null && criterion.maximum !== null && decimal(criterion.minimum) > decimal(criterion.maximum)) invalid("检验阈值上下限颠倒");
  }
  return standard;
}
export function evaluateInspection(standardInput: unknown, observationsInput: unknown): InspectionEvaluation {
  const standard = validateInspectionStandard(standardInput), observations = z.array(InspectionObservation).max(100).parse(observationsInput);
  if (new Set(observations.map(value => value.code)).size !== observations.length) invalid("同一检验项目不能重复提交样本组");
  if (observations.some(value => !standard.criteria.some(criterion => criterion.code === value.code))) invalid("检验值含原标准之外的项目");
  const findings: InspectionEvaluation["findings"] = standard.criteria.map(criterion => {
    const observation = observations.find(value => value.code === criterion.code), reasons: string[] = [];
    if (!observation && !criterion.required) return { code: criterion.code, outcome: "needs_review", reasons: ["非必检项目未采样，不能标为已检查通过"] };
    if (!observation) return { code: criterion.code, outcome: "needs_review", reasons: ["缺少必检项目的真实样本"] };
    if (observation.unit !== criterion.unit) return { code: criterion.code, outcome: "needs_review", reasons: ["采样单位与原标准不同"] };
    if (observation.values.filter(value => value !== null).length < criterion.samplesRequired) reasons.push("有效样本不足");
    if (observation.values.some(value => value === null)) reasons.push("存在尚未取得的检验值");
    let failed = false;
    for (const value of observation.values) {
      if (value === null) continue;
      if (criterion.valueType === "pass_fail") {
        if (value !== "pass" && value !== "fail") { reasons.push("检验值类型与项目不符"); continue; }
        if (value === "fail") failed = true;
      } else {
        if (value === "pass" || value === "fail") { reasons.push("数值项目缺少实际测量值"); continue; }
        const actual = decimal(value);
        if (criterion.minimum !== null && actual < decimal(criterion.minimum) || criterion.maximum !== null && actual > decimal(criterion.maximum)) failed = true;
      }
    }
    if (failed) reasons.push("存在未达到原标准的样本");
    return { code: criterion.code, outcome: failed ? "failed" : reasons.length ? "needs_review" : "passed", reasons };
  });
  const requiredCodes = new Set(standard.criteria.filter(criterion => criterion.required).map(criterion => criterion.code));
  const outcome = findings.some(finding => finding.outcome === "failed") ? "failed"
    : findings.some(finding => requiredCodes.has(finding.code) && finding.outcome === "needs_review") ? "needs_review" : "passed";
  return { outcome, findings, requiresCargoIsolation: standard.purpose === "cargo_quality" && outcome !== "passed", methodVersion: "criterion-v1" };
}

export function evaluateDriverWork(input: { policy: unknown | null; records: unknown[]; from: string; until: string; activity: "driving" | "work"; now: string }) {
  const from = millis(input.from), until = millis(input.until);
  if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until) invalid("司机任务时间窗无效");
  const records = input.records.map(value => DriverWorkRecord.parse(value)), reasons: string[] = [];
  for (const record of records) if (millis(record.from) >= millis(record.until)) invalid("原司机工作记录时段无效");
  const conflicting = records.filter(record => millis(record.from) < until && millis(record.until) > from);
  if (conflicting.some(record => record.activity !== "rest" || record.phase === "actual")) return { state: "blocked" as const, reasons: ["司机已有重叠工作、驾驶或实际休息记录"] };
  if (input.policy === null) return { state: "needs_review" as const, reasons: ["缺少本次适用的工时／休息规则原版本"] };
  const policy = DriverPolicy.parse(input.policy);
  if (policy.maximumDrivingMinutes24h > policy.maximumDutyMinutes24h) invalid("驾驶上限不能高于总工作上限");
  if (millis(policy.validFrom) > from || policy.validUntil && millis(policy.validUntil) < until) reasons.push("工时规则有效期未覆盖任务时段");
  const windowStart = from - 24 * 60 * 60000;
  const actual = records.filter(record => record.phase === "actual" && millis(record.until) > windowStart && millis(record.from) < from);
  if (actual.some(record => !record.verified)) reasons.push("回溯窗口存在未经核实的工作或休息记录");
  const ordered = [...actual].sort((left, right) => millis(left.from) - millis(right.from));
  if (ordered.some((record, index) => index > 0 && millis(record.from) < millis(ordered[index - 1].until))) reasons.push("原实际工作记录存在重叠，须核清后判定");
  let coveredUntil = windowStart;
  for (const record of ordered) {
    if (!record.verified || millis(record.from) > coveredUntil) break;
    coveredUntil = Math.max(coveredUntil, millis(record.until));
  }
  if (coveredUntil < from) reasons.push("回溯24小时工作／休息记录不完整，未知时段不能按零工时计算");
  // 原连续休息可分次登记；只接首尾相同的已核实际记录，不跨工作、缺口或未核时段。
  let restFrom = from;
  for (const record of [...ordered].reverse()) {
    if (record.activity !== "rest" || !record.verified || millis(record.until) !== restFrom) break;
    restFrom = millis(record.from);
  }
  if (from - restFrom < policy.minimumRestMinutesBeforeDuty * 60000) reasons.push("任务前缺少满足规则且已核实的连续休息证明");
  let exceeded = false;
  const working = actual.filter(record => record.activity !== "rest");
  const boundaries = [...new Set([from, until, ...working.flatMap(record => [millis(record.from) + 24 * 60 * 60000, millis(record.until) + 24 * 60 * 60000]).filter(value => value > from && value < until)])];
  for (const boundary of boundaries) {
    const lower = boundary - 24 * 60 * 60000;
    let duty = Math.max(0, Math.min(until, boundary) - Math.max(from, lower)), driving = input.activity === "driving" ? duty : 0;
    for (const record of working) {
      const overlap = Math.max(0, Math.min(millis(record.until), boundary) - Math.max(millis(record.from), lower));
      duty += overlap; if (record.activity === "driving") driving += overlap;
    }
    if (duty > policy.maximumDutyMinutes24h * 60000 || driving > policy.maximumDrivingMinutes24h * 60000) exceeded = true;
  }
  if (exceeded) return { state: "blocked" as const, reasons: [...reasons, "任务将超出已登记规则的24小时工作或驾驶上限"] };
  return { state: reasons.length ? "needs_review" as const : "eligible" as const, reasons };
}

export function evaluateResourceSafety(input: { resource: TransportRecord; records: SafetyRecord[]; from: string; until: string; evaluatedAt: string; coverageComplete: boolean }): SafetyGate {
  const { resource, records } = input, from = millis(input.from), until = millis(input.until), reasons: string[] = [], evidence: TransportReference[] = [];
  if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until) invalid("安全核对时间窗无效");
  if (resource.kind !== "resource" && resource.kind !== "node") invalid("安全判定只接受真实资源或场站节点");
  if (records.some(record => record.tenantId !== resource.tenantId || record.enterpriseId !== resource.enterpriseId)) invalid("安全事实范围与资源不一致");
  const matches = (record: SafetyRecord) => "target" in record.data && record.data.target.kind === "transport" && record.data.target.reference.id === resource.id;
  const relevant = records.filter(matches);
  if (from < millis(input.evaluatedAt)) reasons.push("当前安全资料不能据此追溯承诺过去时段的安全状态");
  let blocked = false;
  if (!resource.publishedVersion || ["withdrawn", "deleted"].includes(resource.state)) { blocked = true; reasons.push("资源未发布或已经停用"); }
  for (const record of relevant) {
    const data = record.data;
    if (data.kind === "unavailability" && record.state !== "draft" && record.state !== "deleted" && millis(data.from) < until
      && (data.releasedAt === null || millis(data.releasedAt) > Math.max(from, millis(data.from)))) {
      blocked = true; reasons.push(`不可用限制：${record.title}`); evidence.push(ref(record));
    }
    if (data.kind === "maintenance" && !["draft", "deleted", "reviewed"].includes(record.state) && Math.min(millis(data.plannedFrom), data.startedAt ? millis(data.startedAt) : Infinity) < until) {
      blocked = true; reasons.push(`维修尚未复核恢复：${record.title}`); evidence.push(ref(record));
    }
  }
  const plans = relevant.filter(record => record.data.kind === "plan" && record.state === "active");
  for (const inspection of relevant) if (inspection.data.kind === "inspection" && inspection.state === "recorded"
    && millis(inspection.data.performedAt) <= from && inspection.data.evaluation?.outcome === "failed") {
    const repaired = relevant.some(record => record.data.kind === "maintenance" && record.state === "reviewed"
      && record.data.failedInspection?.id === inspection.id && record.data.failedInspection.version === inspection.revision
      && record.data.reviewInspection !== null && record.data.reviewedAt !== null && millis(record.data.reviewedAt) <= from);
    if (!repaired) { blocked = true; reasons.push(`检查缺陷尚未复核恢复：${inspection.title}`); evidence.push(ref(inspection)); }
  }
  if (!plans.length) reasons.push("没有可适用的有效检查计划");
  for (const plan of plans) {
    if (plan.data.kind !== "plan") continue;
    const inspections = records.filter(record => record.data.kind === "inspection" && record.data.plan.id === plan.id && record.state === "recorded" && millis(record.data.performedAt) <= from);
    const latest = [...inspections].sort((left, right) => left.data.kind === "inspection" && right.data.kind === "inspection" ? millis(right.data.performedAt) - millis(left.data.performedAt) : 0)[0];
    if (!latest || latest.data.kind !== "inspection") { reasons.push(`缺少真实检查记录：${plan.title}`); evidence.push(ref(plan)); continue; }
    evidence.push(ref(plan), ref(latest));
    if (latest.data.evaluation?.outcome !== "passed") reasons.push(`最新检查未通过或待复核：${plan.title}`);
    if (latest.data.plan.version !== plan.revision || plan.data.target.reference.version !== resource.revision) reasons.push(`检查计划或资源已变更，须按当前版本复核：${plan.title}`);
    const due = plan.data.intervalDays === null ? millis(plan.data.nextDueAt) : millis(latest.data.performedAt) + plan.data.intervalDays * 86400000;
    if (due < until) reasons.push(`检查有效期未覆盖任务：${plan.title}`);
  }
  if (resource.data.kind === "resource") {
    if (millis(resource.data.availableFrom) > from || millis(resource.data.availableUntil) < until) { blocked = true; reasons.push("任务超出资源可用时段"); }
    if (!resource.data.qualificationValidUntil) reasons.push("资源资格期限须由责任方核实");
    else if (millis(resource.data.qualificationValidUntil) < until) { blocked = true; reasons.push("资源资格未覆盖任务时间"); }
  }
  if (!input.coverageComplete) reasons.push("安全事实读取不完整，不能确认可调度");
  return { state: blocked ? "blocked" : reasons.length ? "needs_review" : "eligible", reasons,
    evidence: [...new Map(evidence.map(value => [`${value.id}:${value.version}`, value])).values()], evaluatedAt: input.evaluatedAt, methodVersion: "resource-safety-v1" };
}

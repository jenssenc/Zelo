/** 报表写入复用原操作账，审计只投影对象与修订，不复制企业账务。 */
import { MultimodalError } from "../contracts";
import { ReportingResultSchema, type ReportOutput, type ReportReference, type ReportSnapshot } from "./contracts";
import type { ReportingStoredReceipt } from "./ports";
export { ReportingReceiptSchema, type ReportingReceipt } from "./receipt-contracts";
// 原ID和版本可含分隔字符；实时统计和历史报告共用完整元组，避免漏核另一份来源。
export function reportReferenceKey(reference: ReportReference) {
  return JSON.stringify([reference.enterpriseId, reference.kind, reference.id, reference.version]);
}
export function reportOutputReferences(output: ReportOutput) {
  const records = [...output.metrics.flatMap(metric => metric.rows), ...(output.receivables?.separateRows ?? []), ...output.capacities, ...output.performance, ...output.modeRows,
    ...output.transferRows, ...(output.stationGroups ?? []), ...output.trips, ...output.aggregates, output.orderComposition, ...output.trips.flatMap(trip => trip.consumption)];
  const references = records.flatMap(row => row.references);
  if (output.financialBasis?.costPeriod) references.push(output.financialBasis.costPeriod);
  return [...new Map(references.map(reference => [reportReferenceKey(reference), reference])).values()];
}
export function reportSnapshotReferences(value: ReportSnapshot) {
  return reportOutputReferences(value.output);
}
export function assertReportSnapshotScope(value: ReportSnapshot, tenantId: string, enterpriseId: string) {
  if (value.tenantId !== tenantId || value.enterpriseId !== enterpriseId || value.output.scope.tenantId !== tenantId
    || value.output.scope.enterpriseIds.length !== 1 || value.output.scope.enterpriseIds[0] !== enterpriseId
    || JSON.stringify(value.query) !== JSON.stringify(value.output.query)
    || reportSnapshotReferences(value).some(reference => reference.enterpriseId !== enterpriseId)
    || value.output.performance.some(snapshot => snapshot.enterpriseId !== enterpriseId)) throw new MultimodalError("denied", "原报告及组成引用不属于同企业、同期间范围");
}
export function decodeReportingResult(raw: unknown, tenantId: string, enterpriseId: string) {
  if (raw === null || raw === undefined) return;
  const result = ReportingResultSchema.parse(raw);
  if (result.value.tenantId !== tenantId || result.value.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "原报表收据越出当前企业");
  if (result.kind === "report") assertReportSnapshotScope(result.value, tenantId, enterpriseId);
  if ((result.kind === "supervision_note" || result.kind === "supervision_case") && result.value.reference.enterpriseId !== enterpriseId)
    throw new MultimodalError("denied", "原监管引用越出当前企业");
  if (result.kind === "supervision_reply_work") {
    const work = result.value;
    if (work.draft?.corrections.some(reference => reference.enterpriseId !== enterpriseId)
      || (work.action === "claim") !== (work.revision === 1) || work.action === "claim" && work.draft
      || work.action === "save" && !work.draft || (work.action === "transfer") === (work.assigneeId === work.updatedBy))
      throw new MultimodalError("state_conflict", "企业说明原经办记录与动作或材料不符");
  }
  if (result.kind === "performance_review" && (result.value.snapshot.enterpriseId !== enterpriseId || result.value.subjectId !== result.value.snapshot.subjectId
    || result.value.subjectKind !== result.value.snapshot.subjectKind || result.value.snapshot.references.some(reference => reference.enterpriseId !== enterpriseId)))
    throw new MultimodalError("denied", "原绩效确认的对象或业务引用不符");
  return result;
}
export function reportingAuditProjection(receipt: ReportingStoredReceipt) {
  const result = decodeReportingResult(receipt.reporting, receipt.enterprise.tenantId, receipt.enterprise.id);
  return result && { targetType: `multimodal-reporting-${result.kind}`, targetId: result.value.id, revision: result.value.revision,
    state: result.kind === "period" || result.kind === "supervision_case" ? result.value.state : "recorded" };
}

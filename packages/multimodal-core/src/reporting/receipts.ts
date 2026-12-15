/** 报表写入复用原操作账，审计只投影对象与修订，不复制企业账务。 */
import { z } from "zod";
import { EnterpriseSchema, Id, MultimodalError } from "../contracts";
import { ReportingResultSchema, type ReportSnapshot } from "./contracts";
import type { ReportingStoredReceipt } from "./ports";
export const ReportingReceiptSchema = z.object({ operationId: Id, enterprise: EnterpriseSchema, reporting: ReportingResultSchema }).strict();
export function reportSnapshotReferences(value: ReportSnapshot) {
  const records = [...value.output.metrics.flatMap(metric => metric.rows), ...value.output.capacities, ...value.output.performance, ...value.output.modeRows,
    ...value.output.transferRows, ...value.output.trips, ...value.output.aggregates, value.output.orderComposition,
    ...value.output.trips.flatMap(trip => trip.consumption)];
  return [...new Map(records.flatMap(row => row.references).map(reference => [`${reference.enterpriseId}:${reference.kind}:${reference.id}:${reference.version}`, reference])).values()];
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

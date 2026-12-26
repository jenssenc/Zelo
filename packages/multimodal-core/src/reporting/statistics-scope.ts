/** 原报表事务的统计投影范围，复用当前政府权限或独立运营授权集合及原对象归属。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { assertOperationsObject } from "../operations-sources";
import type { ReportOutput, ReportReference } from "./contracts";
import type { ReportingAccess } from "./ports";
import { reportOutputReferences, reportReferenceKey } from "./receipts";

type StatisticsContext = {
  principal: CorePrincipal;
  access: ReportingAccess;
};
type StatisticalObject = { tenantId: string; enterpriseId: string; operatorEnterpriseId?: string };

export function usesStatisticalScope(context: StatisticsContext) {
  return Boolean(context.access.operationsRead || context.access.supervisionRead);
}

export function assertStatisticalObject(context: StatisticsContext, enterpriseId: string, value: StatisticalObject) {
  const { access, principal } = context;
  if (access.operationsRead) {
    assertOperationsObject(access, enterpriseId, value);
    return;
  }
  if (!access.supervisionRead || access.dataScope !== "all" || !access.reportingPermissions?.includes("reporting:read")
    || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId) {
    throw new MultimodalError("denied", "当前身份没有政府统计读取权限");
  }
  if (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId && value.operatorEnterpriseId !== enterpriseId) {
    throw new MultimodalError("denied", "原统计对象不属于当前租户或目标企业");
  }
}

// 没有原域读权时跳过逐单读取。有读权仍须沿原业务核实对象及版本。
function canRequestDetail(access: ReportingAccess, reference: ReportReference) {
  switch (reference.kind) {
    case "order":
    case "freight": return access.orderPermissions?.includes("orders:read");
    case "waybill":
    case "capacity":
    case "trip": return access.waybillPermissions?.includes("waybills:read");
    case "transfer": return access.handoverPermissions?.includes("handovers:read");
    case "invoice": return access.invoicePermissions?.includes("invoices:read");
    case "period":
    case "charge":
    case "allocation":
    case "movement":
    case "statement":
    case "cost":
    case "revenue": return access.settlementPermissions?.includes("settlements:read");
    default: return false;
  }
}

async function readableReferences(output: ReportOutput, access: ReportingAccess, references: Iterable<ReportReference>,
  check: (reference: ReportReference) => Promise<unknown>) {
  const readable = new Set<string>();
  for (const reference of references) {
    if (!output.scope.enterpriseIds.includes(reference.enterpriseId))
      throw new MultimodalError("state_conflict", "统计来源越出当前企业范围");
    if (!canRequestDetail(access, reference)) continue;
    try {
      await check(reference);
      readable.add(reportReferenceKey(reference));
    } catch (error) {
      if (!(error instanceof MultimodalError) || (error.code !== "denied" && error.code !== "not_found")) throw error;
    }
  }
  return (reference: ReportReference) => readable.has(reportReferenceKey(reference));
}

/** 企业报表读权允许汇总。账单、客户和预收明细继续按财务岗位和原对象核权。 */
export async function projectReceivableRows(output: ReportOutput, access: ReportingAccess, check: (reference: ReportReference) => Promise<unknown>) {
  const metric = output.metrics.find(item => item.id === "receivables");
  if (!metric || !output.receivables) return output;
  const rows = [...metric.rows, ...output.receivables.separateRows];
  const references = new Map(rows.flatMap(row => row.references).map(reference => [reportReferenceKey(reference), reference]));
  const allowed = await readableReferences(output, access, references.values(), check);
  metric.rows = metric.rows.filter(row => row.references.every(allowed));
  output.receivables.separateRows = output.receivables.separateRows.filter(row => row.references.every(allowed));
  return output;
}

/** 先按完整范围计数，再裁定原始组成。原单号还会出现在行键、客户分组、事实字段和嵌套趟次中。 */
export async function supervisionOutput(output: ReportOutput, access: ReportingAccess, check: (reference: ReportReference) => Promise<void>): Promise<ReportOutput> {
  const allowed = await readableReferences(output, access, reportOutputReferences(output), check);
  const complete = (row: { references: ReportReference[] }) => row.references.length > 0 && row.references.every(allowed);
  const project = <T extends { references: ReportReference[] }>(row: T) => ({ ...row, references: row.references.filter(allowed) });
  return {
    ...output,
    metrics: output.metrics.map(metric => ({ ...metric, rows: metric.rows.filter(complete) })),
    ...(output.receivables && { receivables: { ...output.receivables, separateRows: output.receivables.separateRows.filter(complete) } }),
    aggregates: output.aggregates.filter(group => group.metricId !== "revenue_share" || complete(group)).map(project),
    orderComposition: project(output.orderComposition),
    trips: output.trips.map(trip => ({ ...project(trip), consumption: trip.consumption.map(project) })),
    modeRows: output.modeRows.filter(complete),
    transferRows: output.transferRows.filter(complete),
    stationGroups: output.stationGroups?.filter(complete),
    capacities: output.capacities.filter(complete),
    performance: []
  };
}

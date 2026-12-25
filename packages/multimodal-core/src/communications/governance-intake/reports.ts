/** 用已保存的报告来源和筛选条件定位可能受影响的快照。通知按关闭轮次去重，原报告仍由企业另行生成。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { ReportReference, ReportSnapshot } from "../../reporting/contracts";
import { reportSnapshotReferences } from "../../reporting/receipts";
import type { OperationsDataset } from "../../reporting/operations/contracts";
import type { SupportCase, SupportEntry } from "../contracts";
import type { GovernanceReportPage, GovernanceReview } from "../governance-contracts";

const referenceKinds: Partial<Record<OperationsDataset, ReportReference["kind"]>> = {
  contracts: "order", waybills: "waybill", charges: "charge", invoice_books: "invoice"
};
type ReportMatch = GovernanceReportPage["rows"][number]["matches"][number];

export function governanceReportLinks(value: SupportCase, entries: readonly SupportEntry[]) {
  const releases = value.governance?.releases ?? [];
  const closure = value.state === "closed" ? [...entries].reverse().find(entry => entry.kind === "closure") : undefined;
  const reviewed = closure?.governanceReview?.sources;
  const notices = new Map(entries.flatMap(entry => entry.kind === "recalculation_requested" && entry.governanceReview?.reportNoticeKey
    ? [[entry.governanceReview.reportNoticeKey, entry.recordedAt] as const] : []));

  function matches(report: ReportSnapshot) {
    const refs = reportSnapshotReferences(report);
    const result: ReportMatch[] = [];
    for (const { source } of releases) {
      const { dataset, enterpriseId, id } = source;
      if (enterpriseId !== report.enterpriseId) continue;
      // 客户筛选条件只说明报告的选取范围，不能声称某笔客户金额参与了计算。
      if (dataset === "customers" && report.query.filter.customerId === id) result.push({ dataset, id, version: null });
      const kind = referenceKinds[dataset];
      if (!kind) continue;
      for (const ref of refs) {
        if (ref.enterpriseId === enterpriseId && ref.kind === kind && ref.id === id) result.push({ dataset, id, version: ref.version });
      }
    }
    return result;
  }

  function describe(report: ReportSnapshot) {
    const { enterpriseId, id, revision, title, query } = report;
    const key = requestFingerprint({ tenantId: value.tenantId, caseId: value.id, closure: closure?.revision ?? null, enterpriseId, id, revision });
    const notifiedAt = notices.get(key) ?? null, links = matches(report);
    const changed = reviewed?.some((row, index) => {
      const original = releases[index]?.source;
      if (!original || row.enterpriseId !== enterpriseId || row.enterpriseId !== original.enterpriseId || row.dataset !== original.dataset
        || row.id !== original.id || row.revision === original.revision && row.sourceVersion === original.sourceVersion) return false;
      return links.some(link => link.dataset === row.dataset && link.id === row.id && (link.version === null
        || row.dataset === "invoice_books" || link.version === String(original.revision)));
    });
    const canNotify = Boolean(closure && changed && !notifiedAt && value.enterpriseId === enterpriseId && value.assignedUserId
      && Date.parse(report.createdAt) <= Date.parse(closure.recordedAt));
    return { key, row: { enterpriseId, id, revision, title, cutoff: query.cutoff, matches: links, notifiedAt, canNotify } };
  }

  function stillReviewed(review: GovernanceReview) {
    return reviewed && reviewed.length === review.sources.length && reviewed.every((source, index) => {
      const current = review.sources[index];
      return source.enterpriseId === current.enterpriseId && source.dataset === current.dataset && source.id === current.id
        && source.revision === current.revision && source.sourceVersion === current.sourceVersion;
    });
  }
  return { matches, describe, stillReviewed };
}

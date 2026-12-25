/** 仅在原事项中显示当次获准的报告。通知指向固定快照，企业沿原报表入口核对与生成新版。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { DataTableText, ListSection, Pagination, Table } from "@rental-os/platform-admin/ui";
import { GovernanceReportPage, GovernanceReportQuery, type GovernanceSupportView } from "../../src/communications/governance-contracts";
import type { SupportCase } from "../../src/communications/contracts";
import { columnRole, RowAction, RowActions, shortAt, ShortCode } from "../list-ui";
import { labels } from "../reporting/operations-records";
import { useCommunicationNavigation } from "./shared";

export type RelatedReport = GovernanceReportPage["rows"][number];
export function GovernanceReports({ value, sources, notify }: {
  value: SupportCase; sources: GovernanceSupportView["sources"]; notify?: (report: RelatedReport) => void;
}) {
  const { navigate } = useCommunicationNavigation(), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const enterprises = [...new Set(sources.map(source => source.enterpriseId))];
  const [enterpriseId, setEnterpriseId] = useState(value.enterpriseId && enterprises.includes(value.enterpriseId) ? value.enterpriseId : enterprises[0]);
  const [offset, setOffset] = useState(0), limit = 10;
  const [opened, setOpened] = useState(false);
  const params = GovernanceReportQuery.parse({ enterpriseId, offset, limit });
  const query = useQuery({ queryKey: [...queryKey, "governance-reports", value.id, value.revision, params], enabled: opened,
    meta: { liveRefresh: false }, gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: "always", refetchOnReconnect: "always",
    queryFn: async ({ signal }) => {
      const result = GovernanceReportPage.parse(await request(`/support/${value.id}/governance-reports`, { params, signal }));
      if (!session.isCurrent("multimodal") || value.tenantId !== session.data?.tenantId || result.caseId !== value.id
        || result.caseRevision !== value.revision || result.enterpriseId !== enterpriseId || result.rows.some(row => row.enterpriseId !== enterpriseId
          || row.matches.some(link => !sources.some(source => source.enterpriseId === enterpriseId && source.id === link.id && source.dataset === link.dataset)))
        || new Set(result.rows.map(row => row.id)).size !== result.rows.length || result.rows.length !== Math.min(limit, Math.max(0, result.total - offset)))
        throw new Error("治理事项或报告范围已变化，请刷新工单");
      return result;
    } });
  const page = opened && query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  if (!opened) return <Button onClick={() => setOpened(true)}>查看关联报告</Button>;
  return <ListSection title="关联周期报告">
    {enterprises.length > 1 && <Select aria-label="报告所属企业" value={enterpriseId} options={enterprises.map(id => ({ value: id,
      label: id === value.enterpriseId ? "责任企业 · " + id : id }))} onChange={id => { setEnterpriseId(id); setOffset(0); }} />}
    <QueryState loading={query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {page && !page.total && <Alert type="info" title="未查到当前可见的关联报告" description="按报告保留的合同、运单、费用、票据引用和客户筛选条件查找。" />}
      {page && page.total > 0 && <Table<RelatedReport> rowKey="id" dataSource={page.rows} pagination={false} columns={[
        { title: "原报告", key: "name", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={row.title} secondary={<ShortCode value={row.id} />} /> },
        { title: "关联依据", key: "sources", ...columnRole.text(220), render: (_, row) => row.matches.map(link =>
          [link.version ? labels[link.dataset] : "客户筛选", link.id.slice(-8), link.version && "版本 " + link.version].filter(Boolean).join(" · ")).join("、") },
        { title: "数据截止", key: "cutoff", ...columnRole.dateTime(148), render: (_, row) => shortAt(row.cutoff) },
        { title: "本轮重算通知", key: "notice", ...columnRole.dateTime(148), render: (_, row) => shortAt(row.notifiedAt, "未通知") },
        { title: "操作", ...columnRole.actions(168), render: (_, row) => <RowActions>
          <RowAction onClick={() => navigate("reporting-report", { enterpriseId, recordId: row.id })}>查看报告</RowAction>
          {notify && row.canNotify && <RowAction onClick={() => notify(row)}>通知重算</RowAction>}
        </RowActions> }
      ]} />}
      {page && (offset > 0 || page.total > limit) && <Pagination total={page.total} current={offset / limit + 1} pageSize={limit}
        showSizeChanger={false} onChange={next => setOffset((next - 1) * limit)} />}
    </QueryState>
  </ListSection>;
}

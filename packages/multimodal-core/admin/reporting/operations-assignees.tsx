/** 草稿和原工单转交共用当前企业的在岗候选。搜索结果与已选人员分别核验，提交仍经过原受理权威。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { OperationsCaseAssigneePage, OperationsCaseAssigneeQuery, OperationsCaseDraft } from "../../src/reporting/operations-cases/contracts";
import { useDirectoryNavigation } from "../directory-shared";

export function useGovernanceAssignees(enterpriseId: string | undefined, selectedUserId: string | undefined, enabled: boolean) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useDirectoryNavigation();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState({ enterpriseId, term: "", offset: 0 });
  useEffect(() => {
    setSearch("");
    setFilter({ enterpriseId, term: "", offset: 0 });
  }, [enterpriseId]);
  useEffect(() => {
    const term = search.trim();
    const timer = setTimeout(() => setFilter(current => current.term === term ? current : { ...current, term, offset: 0 }), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const permitted = () => enabled && session.isCurrent("multimodal") && OperationsCaseDraft.shape.enterpriseId.safeParse(enterpriseId).success
    && ["platform-operations:read", "support:read", "support:manage", "support:assign"].every(can);
  const input = OperationsCaseAssigneeQuery.parse({ offset: filter.offset, ...(filter.term ? { search: filter.term } : {}),
    ...(selectedUserId ? { selectedUserId } : {}) });
  const current = permitted() && filter.enterpriseId === enterpriseId && filter.term === search.trim();
  const query = useQuery({ queryKey: [...queryKey, "operations-case-assignees", enterpriseId, input], enabled: current,
    meta: { liveRefresh: false }, gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: "always", refetchOnReconnect: "always",
    queryFn: async ({ signal }) => {
      const result = OperationsCaseAssigneePage.parse(await request(`/enterprises/${enterpriseId}/reporting/operations/case-assignees`,
        { signal, params: input, retryAuthentication: false }));
      if (!permitted() || result.tenantId !== session.data?.tenantId || result.enterpriseId !== enterpriseId
        || JSON.stringify(result.query) !== JSON.stringify(input) || result.selected && result.selected.userId !== selectedUserId
        || new Set(result.rows.map(row => row.userId)).size !== result.rows.length
        || result.rows.length !== Math.min(input.limit, Math.max(0, result.total - input.offset)))
        throw new Error("治理接手范围已变化，请重新读取");
      return result;
    } });
  const page = current && query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  return { page, search: (text: string) => setSearch(text.slice(0, 191)), offset: (offset: number) => setFilter({ ...filter, offset }),
    invalid: Boolean(page && selectedUserId && !page.selected), failed: current && query.isError, loading: query.isFetching,
    retry: () => query.refetch() };
}

export function GovernanceAssigneeField({ candidates, name, disabled }: {
  candidates: ReturnType<typeof useGovernanceAssignees>; name: "assigneeUserId" | "assignedUserId"; disabled: boolean;
}) {
  const { page, invalid } = candidates;
  const posts = { administrator: "企业管理员", business: "业务", operations: "运输作业" };
  const label = (row: NonNullable<typeof page>["rows"][number]) => [row.name || row.userId, posts[row.role], row.name && row.userId.slice(-8)].filter(Boolean).join(" · ");
  return <>
    <Form.Item name={name} label="拟接手人" rules={[{ required: true }]}>
      <Select disabled={disabled} showSearch filterOption={false} loading={candidates.loading} placeholder="搜索企业在岗接手人"
        onSearch={candidates.search} labelRender={item => page?.selected && page.selected.userId === item.value ? label(page.selected) : item.label ?? item.value}
        options={page?.rows.map(row => ({ value: row.userId, label: label(row) }))} />
    </Form.Item>
    {invalid && <Alert type="warning" title="原接手人当前不可受理，请重新选择" />}
    {candidates.failed && <Alert type="warning" title="接手候选读取失败" action={<Button onClick={candidates.retry}>重试</Button>} />}
    {page && !page.total && <Alert type="info" title={page.query.search ? "没有匹配的接手人" : "当前企业暂无获权接手人"} />}
    {page && (page.query.offset > 0 || page.nextOffset !== null) && <>
      <Button disabled={!page.query.offset || disabled} onClick={() => candidates.offset(Math.max(0, page.query.offset - page.query.limit))}>上一页接手人</Button>
      <Button disabled={page.nextOffset === null || disabled} onClick={() => candidates.offset(page.nextOffset ?? 0)}>下一页接手人</Button>
    </>}
  </>;
}

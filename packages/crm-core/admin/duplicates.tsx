/** 受权查重只读候选。原表单/查询缓存/动作生命周期由底座提供，输入变化隐藏旧结果。 */
import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution, type CorePageLocation } from "@rental-os/core-contracts";
import { CorePage, useCorePageHost, useCoreRequest, useLocale, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { Alert, Button, DataTableText, Form, FormSection, Input, ListSection, QueryState, Select, Table } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CrmDuplicatePageSchema, CrmDuplicateQuerySchema, type CrmDuplicateCandidate,
  type CrmDuplicateCoverage, type CrmDuplicateQuery } from "@rental-os/crm-core/contracts";

export const crmDuplicatePermissions = [{ resource: "data", action: "deduplicate" }];
type Values = { name?: string; kind: CrmDuplicateQuery["kind"]; email?: string; phone?: string };
const states: Record<CrmDuplicateCandidate["state"], [string, string]> = {
  prospect: ["潜在客户", "Prospect"], customer: ["成交客户", "Customer"], inactive: ["暂不经营", "Inactive"],
  new: ["新建线索", "New lead"], following: ["跟进中", "Following"], invalid: ["无效线索", "Invalid"], converted: ["已转化", "Converted"]
};
const matches = { name: ["名称", "Name"], email: ["邮箱", "Email"], phone: ["电话", "Phone"] } as const;
function Duplicates() {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), client = useQueryClient(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [form] = Form.useForm<Values>(), active = useRef(false);
  const [input, setInput] = useState<CrmDuplicateQuery>();
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const options = (query: CrmDuplicateQuery | undefined) => ({ queryKey: [...queryKey, "duplicates", query],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (!query) throw new Error("CRM duplicate criteria missing");
      const result = CrmDuplicatePageSchema.parse(await request("/duplicates/query", { method: "post", data: query, signal, retryAuthentication: false }));
      if (query.after && query.after.criteriaKey !== result.criteriaKey || result.next && result.next.criteriaKey !== result.criteriaKey)
        throw new Error("CRM duplicate cursor mismatch");
      return result;
    }, retry: false as const, staleTime: 0, gcTime: 0 });
  const query = useQuery({ ...options(input), enabled: Boolean(input), refetchOnWindowFocus: false, refetchOnMount: false, meta: { liveRefresh: false } });
  const run = async (next: CrmDuplicateQuery) => {
    if (!active.current || !host.canAccess(CRM_CORE_ID, crmDuplicatePermissions)) throw new Error(text("当前查重资格不可用", "Duplicate checking is unavailable"));
    setInput(next); return client.fetchQuery(options(next));
  };
  const search = async () => {
    const values = await form.validateFields();
    const points: CrmDuplicateQuery["points"] = [];
    if (values.email?.trim()) points.push({ kind: "email", value: values.email.trim() });
    if (values.phone?.trim()) points.push({ kind: "phone", value: values.phone.trim() });
    return run(CrmDuplicateQuerySchema.parse({ name: values.name?.trim() || undefined, kind: values.kind, points }));
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "query", kind: "command", label: text("查重", "Check duplicates"), emphasis: "primary",
    permissions: crmDuplicatePermissions, execute: search, disabled: query.isFetching }];
  if (input?.after) actions.push({ id: "first", kind: "command", label: text("第一页", "First page"),
    permissions: crmDuplicatePermissions, execute: () => run({ ...input, after: undefined }), disabled: query.isFetching });
  if (input && query.data?.next && !query.error) actions.push({ id: "next", kind: "command", label: text("下一页", "Next page"),
    permissions: crmDuplicatePermissions, execute: () => run({ ...input, after: query.data!.next }), disabled: query.isFetching });
  const location = (row: CrmDuplicateCandidate): CorePageLocation => ({ coreId: CRM_CORE_ID, pageId: row.recordType === "customer" ? "customer-detail" : "lead-detail",
    params: row.recordType === "customer" ? { customerId: row.id } : { leadId: row.id } });
  const scope = (coverage: CrmDuplicateCoverage) => {
    const names = { own: text("本人", "Own"), shared: text("本人及获权共享", "Own and shared"), tenant: text("获权租户范围", "Authorized tenant scope"),
      unavailable: text("无读取资格", "Unavailable") };
    return `${text("客户", "Customers")}：${names[coverage.customers]}；${text("线索", "Leads")}：${names[coverage.leads]}`;
  };
  const contactScope = (coverage: CrmDuplicateCoverage) => `${text("联系点匹配", "Contact matching")}：${
    coverage.customerContactPoints ? coverage.customerContactRelationships ? text("本人客户及企业关系", "Own customers and company relationships")
      : text("本人个人客户", "Own personal customers") : text("客户联系方式不可读", "Customer contact fields unavailable")
  }；${coverage.leadContactPoints ? text("本人原销售线索", "Own original sales leads") : text("线索联系方式不可读", "Lead contact fields unavailable")}`;
  return <CorePage<Values> summary={text("重复候选须人工核明；查询包含当前可读的归档记录", "Candidates require review; readable archived records are included")} actions={actions}>
    <Form form={form} layout="vertical" initialValues={{ kind: "unknown" }} clearOnDestroy
      onValuesChange={() => { setInput(undefined); void client.cancelQueries({ queryKey: [...queryKey, "duplicates"] }); }}>
      <FormSection title={text("查重条件", "Duplicate criteria")}
        description={text("填写名称或联系方式。电话使用国家或地区代码；共用联系方式只提示候选。", "Enter a name or contact address. Use a country code for phone numbers; shared addresses only suggest candidates.")}>
        <Form.Item name="name" label={text("名称", "Name")}><Input maxLength={160} allowClear /></Form.Item>
        <Form.Item name="kind" label={text("主体类型", "Party type")}>
          <Select options={[{ value: "unknown", label: text("尚未核明", "Not yet verified") },
            { value: "organization", label: text("企业", "Organization") }, { value: "person", label: text("个人", "Person") }]} />
        </Form.Item>
        <Form.Item name="email" label={text("邮箱", "Email")}><Input maxLength={254} allowClear /></Form.Item>
        <Form.Item name="phone" label={text("电话", "Phone")}><Input maxLength={254} allowClear placeholder="+86" /></Form.Item>
      </FormSection>
    </Form>
    {input ? <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => run(input)}>
      {query.data && !query.error && !query.isFetching && <>
        <Alert type="info" title={scope(query.data.coverage)} description={`${contactScope(query.data.coverage)}。${text(
          "只使用有效联系点；未列出候选不证明其他范围没有重复。",
          "Only active contact points are used; no result does not rule out duplicates outside this scope.")}`} />
        <ListSection title={text("重复候选", "Duplicate candidates")}><Table<CrmDuplicateCandidate> rowKey={row => `${row.recordType}:${row.id}`}
          dataSource={query.data.rows} pagination={false} columns={[
            { title: text("记录", "Record"), key: "name", render: (_, row) => <DataTableText primary={row.name}
              secondary={row.recordType === "customer" ? text("客户", "Customer") : text("线索", "Lead")} /> },
            { title: text("类型", "Type"), dataIndex: "kind", render: value => value === "organization" ? text("企业", "Organization")
              : value === "person" ? text("个人", "Person") : text("尚未核明", "Unverified") },
            { title: text("状态", "State"), key: "state", render: (_, row) => <DataTableText primary={text(...states[row.state])}
              secondary={row.archived ? text("已归档", "Archived") : undefined} /> },
            { title: text("匹配依据", "Matches"), key: "matches", render: (_, row) => row.matches.map(value => text(matches[value][0], matches[value][1])).join("、") },
            { title: text("操作", "Actions"), key: "actions", render: (_, row) => {
              const target = location(row), registered = host.pages.get(corePageKey(CRM_CORE_ID, target.pageId));
              return registered && host.canAccess(CRM_CORE_ID, registered.definition.permissions)
                ? <Button onClick={() => host.navigate(resolveCorePageLocation(host.pages, target))}>{text("查看", "View")}</Button> : null;
            } }
          ]} /></ListSection>
        {query.data.rows.length === 0 && <Alert type="info" title={!input.name && !query.data.coverage.customerContactPoints && !query.data.coverage.leadContactPoints
          ? text("当前没有可用的联系方式匹配范围", "No contact matching scope is available")
          : text("当前查询范围内没有匹配候选", "No matching candidates in the current scope")} />}
      </>}
    </QueryState> : <Alert type="info" title={text("填写条件后查重", "Enter criteria to check duplicates")} />}
  </CorePage>;
}
export function CrmDuplicatesPage() { const host = useCorePageHost(); return <Duplicates key={host.lifetimeKey} />; }
export function crmDuplicatePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "duplicates", path: "/duplicates", title: { default: "查重", translations: { "en-US": "Duplicate check" } },
    menu: { order: 70 }, permissions: crmDuplicatePermissions, component: CrmDuplicatesPage }];
}

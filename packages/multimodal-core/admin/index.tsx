/** 多式联运后台页面贡献；后台企业登记沿原核验和管理员绑定，官网申请单独受理。 */
import { AppliedListSearch, useMultimodalListState } from "./transport-resources/shared";
import { useEffect, useRef, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Phone, User } from "lucide-react";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import type { PlatformCoreAdminContribution } from "@rental-os/platform-admin/application";
import { Alert, CorePage, DataTableText, Form, Input, ListSection, QueryState, Select, UnsavedChangesGuard,
  useCoreBinding, useCoreForm, useCorePageHost, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { AdministratorPicker, OnboardingReview, type AdministratorSelection } from "./enterprise-accounts";
import { CardFacts, CardSection, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  ShortCode,
  StatusPill,
  TabularText,
  withMultimodalPageShell,
} from "./list-ui";
import { EnterpriseSchema, MULTIMODAL_CORE_ID, MULTIMODAL_CORE_VERSION, type Enterprise } from "@rental-os/multimodal-core/contracts";
import { createMultimodalAgentPreview } from "./agent-preview";
import { MULTIMODAL_HTTP as HTTP } from "@rental-os/multimodal-core/http";
import { enterpriseOperationFailure, useEnterpriseOperation } from "./operations";
import { groupMultimodalAdminPages } from "./navigation";
import { OriginalEventWorkItems } from "./communications/work-items";
import { EnterpriseMembersPage } from "./members";
import { carrierPages } from "./integrations/carriers";
import { createMultimodalSubdomainPages, createMultimodalSubdomainEnterpriseActions } from "./subdomains";
import { paymentIntegrationPages } from "./integrations/payments";
import { merchantVerificationPages } from "./integrations/merchant-verification";
import { directoryPages } from "./directory";
import { useDirectoryNavigation, enterpriseQualifications } from "./directory-shared";
import { transportResourcesPages } from "./transport-resources";
import { billingPages } from "./billing";
import { resourceSafetyPages } from "./resource-safety";
import { communicationPages } from "./communications";
import { supportReplyDraftPages } from "./communications/drafts";
import { benefitsPages } from "./benefits";
import { ordersPages } from "./orders";
import { transportPlansPages } from "./transport-plans";
import { waybillsPages } from "./waybills";
import { containersPages } from "./handovers/containers";
import { publishingPages } from "./communications/publishing";
import { portalPages } from "./portal";
import { handoverPages } from "./handovers";
import { customerProfilePages } from "./customer-profile";
import { settlementPages } from "./settlements";
import { invoicePages, type InvoiceAdminFiles } from "./invoices";
import { reportingPages, type ReportingAdminContext } from "./reporting";
const states = { submitted: "待审核", approved: "审核通过，待账号开通", rejected: "审核未通过", active: "已开通", suspended: "已停用新增业务" };
const stateTone = (state: Enterprise["state"]) => state === "active" ? "success" : state === "rejected" ? "error" : state === "submitted" || state === "approved" ? "warning" : "neutral";
const page = (pageId: string, enterpriseId?: string) => ({ coreId: MULTIMODAL_CORE_ID, pageId, ...(enterpriseId ? { params: { enterpriseId } } : {}) });
const permissions = (value: string) => { const [resource, action] = value.split(":"); return [{ resource, action }]; };
const path = (value: string, id?: string) => `/${value.replace(":enterpriseId", encodeURIComponent(id ?? ""))}`;
function useNavigation() {
  const host = useCorePageHost();
  return (pageId: string, id?: string) => {
    const target = host.pages.get(corePageKey(MULTIMODAL_CORE_ID, pageId));
    if (!target || !host.canAccess(MULTIMODAL_CORE_ID, target.definition.permissions)) throw new Error("当前页面不可用");
    host.navigate(resolveCorePageLocation(host.pages, page(pageId, id)));
  };
}
// 监管查统计维度，企业档案和准入材料另按管理职责开放。
function useStatisticsOnly() {
  const { can } = useDirectoryNavigation();
  return can("supervision:read") && !["platform-operations:read", "onboarding:review", "onboarding:activate", "onboarding:suspend"].some(can);
}
function SupervisionEntry() {
  const { can } = useDirectoryNavigation();
  return <CorePage actions={can("reporting:read") ? [{ id: "statistics", kind: "navigate", label: "统计与监管", to: page("reporting") }] : []}>
    <Alert type="info" title="当前岗位仅可查看获权统计，企业登记材料由准入人员查阅" />
  </CorePage>;
}
function EnterprisesPage() {
  return useStatisticsOnly() ? <SupervisionEntry /> : <EnterpriseRegistry />;
}
function EnterpriseRegistry() {
  const directory = useDirectoryNavigation();
  const operational = (row: Enterprise) => row.state === "active" || row.state === "suspended";
  const { request, queryKey } = useCoreRequest(), navigate = useNavigation();
  const [filters, apply] = useMultimodalListState(queryKey, "enterprise-directory", { offset: 0, limit: 20, search: "", state: undefined as string | undefined });
  const { offset, limit, search, state } = filters;
  const listKey = [...queryKey, "enterprises", offset, limit, state, search.trim()];
  const query = useQuery({ queryKey: listKey, queryFn: async ({ signal }) => HTTP.page.response.parse(await request(path(HTTP.page.path), {
    params: { offset, limit, state, search: search.trim() || undefined }, signal })), meta: { liveRefresh: false } });
  const cardView: ListCard<Enterprise> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.legalName,
    subtitle: row => row.creditCode,
    status: row => <StatusPill tone={stateTone(row.state)}>{states[row.state]}</StatusPill>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={User}>{row.contactName || "未登记联系人"}</CardMetaRow>
          <CardMetaRow icon={Phone} muted>{row.contactPhone || "未登记联系电话"}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="登记时间" value={shortAt(row.createdAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="企业登记资料">
        <CardFacts items={[
          { label: "统一社会信用代码", value: row.creditCode },
          { label: "企业状态", value: states[row.state] },
          { label: "联系人", value: row.contactName || "未登记" },
          { label: "联系电话", value: row.contactPhone || "未登记" },
          { label: "登记时间", value: shortAt(row.createdAt) },
          { label: "更新时间", value: shortAt(row.updatedAt) },
          ...(row.reviewNote ? [{ label: "审核说明", value: row.reviewNote }] : []),
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (<>
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("detail", row.id))}>查看资料</NativeButton>
      {operational(row) && directory.can("members:read") && <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("carrier-members", row.id))}>企业成员</NativeButton>}
      {operational(row) && directory.can("qualifications:read") && <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("enterprise-qualifications", row.id))}>经营资质</NativeButton>}
      {operational(row) && directory.can("parties:read") && <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("carriers", row.id))}>合作承运商</NativeButton>}
    </>),
  };
  return <CorePage
    actions={[{ id: "submit", kind: "navigate", label: "新增物流企业", emphasis: "primary", permissions: permissions("enterprise:submit"), to: page("submit") }]}>
    <MultimodalList<Enterprise> query={query} queryKey={listKey} rowKey="id" caption="物流企业管理" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => apply({ ...filters, offset: next, limit: size }) }}
      controls={<><AppliedListSearch label="搜索企业名称或信用代码" placeholder="企业名称或信用代码" value={search} onApply={value => apply({ ...filters, search: value, offset: 0 })} />
        <Select allowClear aria-label="企业状态" placeholder="全部状态" value={state} options={Object.entries(states).map(([value, label]) => ({ value, label }))}
          onChange={value => apply({ ...filters, state: value, offset: 0 })} /></>} columns={[
        { title: "物流企业", key: "enterprise", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={row.legalName} secondary={row.reviewNote || undefined} /> },
        { title: "统一社会信用代码", dataIndex: "creditCode", ...columnRole.code(176), render: value => <TabularText>{value}</TabularText> },
        { title: "联系人", dataIndex: "contactName", ...columnRole.compact(92) },
        { title: "联系电话", dataIndex: "contactPhone", ...columnRole.code(128), render: value => <TabularText>{value || "—"}</TabularText> },
        { title: "企业状态", dataIndex: "state", ...columnRole.status(136), render: (value: Enterprise["state"]) => <StatusPill tone={stateTone(value)}>{states[value]}</StatusPill> },
        { title: "登记时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: (value: string) => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(208), render: (_, row) => <RowActions>
          <RowAction onClick={() => navigate("detail", row.id)}>查看资料</RowAction>
          {operational(row) && directory.can("members:read") && <RowAction onClick={() => navigate("carrier-members", row.id)}>企业成员</RowAction>}
          {operational(row) && directory.can("qualifications:read") && <RowAction onClick={() => navigate("enterprise-qualifications", row.id)}>经营资质</RowAction>}
          {operational(row) && directory.can("parties:read") && <RowAction onClick={() => navigate("carriers", row.id)}>合作承运商</RowAction>}
        </RowActions> },
      ]} />
  </CorePage>;
}
function EnterpriseDetailPage() {
  return useStatisticsOnly() ? <SupervisionEntry /> : <EnterpriseRecord />;
}
function EnterpriseRecord() {
  const id = useCorePageHost().params?.enterpriseId;
  if (!id) throw new Error("企业详情缺少登记路由参数");
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), navigate = useNavigation();
  const query = useQuery({ queryKey: [...queryKey, "enterprise", id], queryFn: async ({ signal }) => EnterpriseSchema.parse(await request(path(HTTP.get.path, id), { signal })), meta: { liveRefresh: false } });
  const value = query.error ? undefined : query.data;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回物流企业管理", slot: "navigation", to: page("carrier-management") }];
  if (value && !query.error && !query.isFetching) {
    if (["active", "suspended"].includes(value.state)) actions.push(...createMultimodalSubdomainEnterpriseActions(value.id));
    if (["active", "suspended"].includes(value.state)) actions.push({ id: "members", kind: "navigate", label: "企业成员", permissions: permissions("members:read"), to: page("members", id) });
    actions.push({ id: "qualifications", kind: "navigate", label: "企业资质", permissions: permissions("qualifications:read"), to: enterpriseQualifications(id) });
    if (value.state === "submitted") actions.push({ id: "review", kind: "navigate", label: "核验登记资料", emphasis: "primary", permissions: permissions("onboarding:review"), to: page("review", id) });
    if (value.state === "rejected" && value.createdBy === session.data?.subjectId) actions.push({ id: "resubmit", kind: "navigate", label: "补充资料并重提", emphasis: "primary", permissions: permissions("enterprise:submit"), to: page("resubmit", id) });
    if (value.state === "approved" || value.state === "active" || value.state === "suspended")
      actions.push({ id: "organization", kind: "navigate", label: "核定任职组织", permissions: permissions("onboarding:activate"), to: page("enterprise-organization", id) });
    if (value.state === "approved" && value.organizationId) actions.push({ id: "activate", kind: "navigate", label: "开通物流企业", emphasis: "primary", permissions: permissions("onboarding:activate"), to: page("activate", id) });
    if (["active", "suspended"].includes(value.state)) actions.push({ id: "availability", kind: "navigate", label: value.state === "active" ? "停用新增业务" : "恢复新增业务",
      permissions: permissions("onboarding:suspend"), to: page("availability", id) });
  }
  actions.push({ id: "refresh", kind: "command", slot: "tools", label: "刷新资料", intent: "refresh", pending: query.isFetching,
    execute: () => query.refetch({ throwOnError: true }) });
  return <RecordDetailLayout title={value?.legalName ?? "物流企业资料"} onBack={() => navigate("carrier-management")}
    header={<CorePage title={value?.legalName ?? "物流企业资料"} actions={actions}>{null}</CorePage>}
    status={value && <StatusPill tone={stateTone(value.state)}>{states[value.state]}</StatusPill>}
    facts={value ? [
      { key: "creditCode", label: "统一社会信用代码", value: <TabularText>{value.creditCode}</TabularText> },
      { key: "contact", label: "联系人", value: value.contactName },
      { key: "phone", label: "联系电话", value: <TabularText>{value.contactPhone}</TabularText> },
      { key: "submittedAt", label: "登记时间", value: <TabularText>{shortAt(value.createdAt)}</TabularText> }
    ] : undefined}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {value && <RecordDetailStack>
        {value.state === "approved" && <Alert type="info" title="下一步：核对管理员账号"
          description="由底座账号管理人员准备账号并分配多式联运权限，再绑定为本物流企业的管理员。" />}
        {value.state === "suspended" && <Alert type="warning" title="新增业务已停用" description="原业务责任、历史资料与收据继续保留。" />}
        <ListSection title="登记材料与核验"><RecordFacts items={[
          { key: "evidence", label: "材料及核验来源", value: value.evidence, wide: true },
          { key: "updatedAt", label: "最近更新", value: <TabularText>{shortAt(value.updatedAt)}</TabularText> },
          { key: "revision", label: "当前修订", value: <TabularText>{`v${value.revision}`}</TabularText> },
          { key: "review", label: "审核或停用说明", value: value.reviewNote ?? "尚无记录", wide: true },
          { key: "administrator", label: "管理员账号", value: value.administratorId ? <ShortCode value={value.administratorId} /> : "待核对并绑定" }
        ]} /></ListSection>
      </RecordDetailStack>}
    </QueryState>
  </RecordDetailLayout>;
}
type EditKind = "submit" | "resubmit" | "review" | "activate" | "availability";
function EnterpriseForm({ kind }: { kind: EditKind }) {
  const host = useCorePageHost(), id = host.params?.enterpriseId, { request, queryKey } = useCoreRequest();
  const administrator = useRef<AdministratorSelection | undefined>(undefined);
  const definition = HTTP[kind], operation = useEnterpriseOperation(id), [form] = Form.useForm<Record<string, string>>();
  const query = useQuery({ queryKey: [...queryKey, "enterprise-basis", id], enabled: kind !== "submit" && Boolean(id),
    queryFn: async ({ signal }) => EnterpriseSchema.parse(await request(path(HTTP.get.path, id), { signal })), meta: { liveRefresh: false } });
  const unavailable = kind !== "submit" && (!query.data || query.isFetching || Boolean(query.error));
  const save = async (values: Record<string, string>) => {
    if (kind !== "submit" && (!query.data || unavailable)) throw new Error("请先读取当前企业资料");
    if (kind === "activate") {
      const selected = administrator.current;
      if (!selected || selected.enterpriseId !== id || selected.revision !== query.data?.revision
        || selected.userId !== values.administratorId || await selected.verify() !== selected.userId)
        throw new Error("请重新核对首位管理员与企业组织");
    }
    const body = kind === "submit" ? values : { ...values, expectedRevision: query.data!.revision,
      ...(kind === "availability" ? { enabled: query.data!.state === "suspended" } : {}) };
    // 使用同一HTTP schema在本地检查；服务端仍独立解析和复权。
    const parsed = definition.body.parse({ ...body, operationId: crypto.randomUUID() });
    const { operationId: _discarded, ...input } = parsed;
    return operation.execute(path(definition.path, id), input);
  };
  const editor = useCoreForm({ form, onSave: save, permissions: permissions(definition.permission),
    disabled: !operation.ready || unavailable || operation.unknown || Boolean(operation.receipt) || operation.busy });
  const busy = editor.busy || operation.busy, disabled = !operation.ready || busy || unavailable || operation.unknown || Boolean(operation.receipt);
  useEffect(() => {
    if (kind !== "resubmit" || !query.data || busy || editor.dirty || operation.unknown || operation.receipt) return;
    const { legalName, creditCode, contactName, contactPhone, evidence } = query.data;
    form.setFieldsValue({ legalName, creditCode, contactName, contactPhone, evidence }); editor.markClean();
  }, [kind, query.data, busy, editor.dirty, operation.unknown, operation.receipt, form]);
  const label = kind === "submit" ? "提交登记" : kind === "resubmit" ? "重新提交资料" : kind === "review" ? "确认审核结果" : kind === "activate" ? "开通物流企业" : query.data?.state === "suspended" ? "恢复新增业务" : "停用新增业务";
  const actions: CoreAdminPageAction<Record<string, string>>[] = [{ id: "back", kind: "navigate", label: id ? "返回物流企业资料" : "返回物流企业管理", slot: "navigation", to: page(id ? "detail" : "carrier-management", id) }];
  if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看已保存资料", emphasis: "primary", to: page("detail", operation.receipt.enterprise.id) });
  else if (operation.unknown) actions.push({ id: "receipt", kind: "command", intent: "review", label: "核对原提交", emphasis: "primary", disabled: busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else actions.push({ id: "save", kind: "save", intent: kind === "submit" ? "create" : "confirm", label, emphasis: "primary", disabled,
    permissions: permissions(definition.permission), form, onSave: editor.submit });
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={busy} />
    <CorePage<Record<string, string>> actions={actions} summary={query.data?.legalName}>
      {kind !== "submit" && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch()}>{null}</QueryState>}
      {operation.receipt && <Alert type="success" title="已保存" description={states[operation.receipt.enterprise.state]} />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`请保留页面和操作号，通过原操作核对。操作号：${operation.operationId}`} />}
      {!operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="本次办理未保存" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      {kind === "review" && query.data && !query.error && <ListSection title="待核验企业"><RecordFacts items={[
        { key: "name", label: "物流企业", value: query.data.legalName }, { key: "code", label: "统一社会信用代码", value: query.data.creditCode },
        { key: "contact", label: "联系人", value: query.data.contactName }, { key: "phone", label: "联系电话", value: query.data.contactPhone },
        { key: "basis", label: "登记依据", value: query.data.evidence, wide: true }
      ]} /></ListSection>}
      {(kind === "submit" || kind === "resubmit") && <FormSection title="企业登记信息">
        {kind === "resubmit" && query.data?.reviewNote && <Alert type="info" title="原审核意见" description={query.data.reviewNote} />}
        <Form.Item name="legalName" label="物流企业法定名称" rules={[{ required: true }, { min: 2, max: 160 }]}><Input disabled={disabled} /></Form.Item>
        <Form.Item name="creditCode" label="统一社会信用代码" rules={[{ required: true }, { pattern: /^[0-9A-HJ-NPQRTUWXY]{18}$/, message: "请输入18位统一社会信用代码" }]}><Input disabled={disabled} maxLength={18} /></Form.Item>
      </FormSection>}
      {(kind === "submit" || kind === "resubmit") && <FormSection title="业务联系人">
        <Form.Item name="contactName" label="联系人" rules={[{ required: true }, { max: 80 }]}><Input disabled={disabled} /></Form.Item>
        <Form.Item name="contactPhone" label="联系电话" rules={[{ required: true }, { min: 5, max: 40 }]}><Input disabled={disabled} /></Form.Item>
      </FormSection>}
      {(kind === "submit" || kind === "resubmit") && <FormSection title="登记依据">
        <Form.Item name="evidence" label="材料编号及核验来源" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={disabled} placeholder="填写已收取材料的归档编号、提供方和取得时间；尚未取得的材料如实说明。" /></Form.Item>
      </FormSection>}
      {kind === "review" && <FormSection title="登记资料核验">
        <Form.Item name="decision" label="审核结果" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: "approve", label: "审核通过，等待账号开通" }, { value: "reject", label: "审核不通过" }]} /></Form.Item>
        <Form.Item name="note" label="核验依据与审核意见" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={disabled} /></Form.Item>
      </FormSection>}
      {kind === "activate" && <FormSection title="原账号授权核对">
        <Alert type="info" title="先完成原账号准备" description="账号创建、首次改密及多式联运成员分配由原公共账号管理人员办理。这里仅绑定企业关系。" />
        {query.data && <Form.Item name="administratorId" label="首位管理员" rules={[{ required: true, message: "请核对并选择首位管理员" }]}>
          <AdministratorPicker key={query.data.id} enterprise={query.data} disabled={disabled} selection={administrator} />
        </Form.Item>}
        <Form.Item name="evidence" label="企业管理员委托依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={disabled} /></Form.Item>
      </FormSection>}
      {kind === "availability" && <FormSection title={label}>
        <Alert type="info" title="保留原业务责任" description="此操作只控制新增业务，历史资料与原操作结果继续保留。" />
        <Form.Item name="reason" label="办理依据及原因" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={disabled} /></Form.Item>
      </FormSection>}
    </CorePage>
  </Form>;
}
function SetupPage() {
  const setting = useCoreBinding(MULTIMODAL_CORE_ID);
  if (!setting.canManage) return <CorePage><Alert type="info" title="业务绑定由租户管理员维护" /></CorePage>;
  const actions: CoreAdminPageAction<unknown>[] = [];
  if (setting.original && setting.canManage) actions.push({ id: "reconcile", kind: "command", intent: "review", label: "核对原设置", emphasis: "primary", disabled: setting.busy, execute: setting.reconcile });
  else if (setting.binding) actions.push({ id: "open", kind: "navigate", label: "进入物流企业管理", emphasis: "primary", to: page("carrier-management") });
  else if (setting.canInitialize) actions.push({ id: "initialize", kind: "command", intent: "confirm", label: "完成多式联运设置", emphasis: "primary",
    disabled: setting.busy || setting.loading || Boolean(setting.error), execute: () => setting.initialize() });
  return <CorePage actions={actions}><QueryState loading={setting.loading} error={setting.error} onRetry={setting.refetch}>
    <ListSection title="业务绑定状态"><RecordFacts items={[
      { key: "status", label: "当前状态", value: <StatusPill tone={setting.binding ? "success" : "warning"}>{setting.binding ? "已完成业务绑定" : "待初始化绑定"}</StatusPill> },
    ]} /></ListSection>
    {!setting.binding && <Alert type="info" title="请由租户管理员完成业务绑定，再登记物流企业。" />}
  </QueryState>{setting.original && <Alert type="warning" title="原设置结果待核对" description={setting.original.operationId} />}
    {setting.failure === "rejected" && <Alert type="error" title="设置未获准，请核对当前授权" />}</CorePage>;
}
export function createMultimodalAdmin(input: { invoiceFiles?: InvoiceAdminFiles; reporting?: ReportingAdminContext } = {}):
  PlatformCoreAdminContribution<ComponentType> {
  const reporting: ReportingAdminContext = { timeZone: "Asia/Shanghai", ...input.reporting,
    renderSupervisionSupplement: value => <OriginalEventWorkItems origin={{ kind: "supervision", enterpriseId: value.enterpriseId,
      caseId: value.caseId, revision: value.revision, responsibility: value.responsibility }} disabled={value.disabled} /> };
  return { coreId: MULTIMODAL_CORE_ID, implementationVersion: MULTIMODAL_CORE_VERSION,
    agentPreview: createMultimodalAgentPreview, pages: groupMultimodalAdminPages<ComponentType>([
    ...carrierPages(),
    ...createMultimodalSubdomainPages(),
    ...directoryPages(EnterprisesPage), ...paymentIntegrationPages(), ...merchantVerificationPages(),
    ...transportResourcesPages(),
    ...billingPages(),
    ...resourceSafetyPages(),
    ...communicationPages(), ...supportReplyDraftPages(),
    ...benefitsPages(),
    ...ordersPages(),
    ...transportPlansPages(),
    ...waybillsPages(),
    ...containersPages(),
    ...publishingPages(), ...portalPages(), ...handoverPages(), ...customerProfilePages(),
    ...settlementPages(),
    ...invoicePages(input.invoiceFiles),
    ...reportingPages(reporting),
    { id: "enterprises", path: "/enterprises", title: "入驻审核", menu: {}, permissions: permissions("onboarding:review"), component: OnboardingReview },
    { id: "setup", path: "/setup", title: "多式联运设置", purpose: "configuration", menu: { order: 10 }, permissions: [], component: SetupPage },
    { id: "detail", path: "/enterprises/:enterpriseId", title: "物流企业资料", parent: "carrier-management", permissions: permissions("enterprise:read"), component: EnterpriseDetailPage },
    { id: "members", path: "/enterprises/:enterpriseId/members", title: "企业成员", parent: "carrier-management", permissions: [...permissions("enterprise:read"), ...permissions("members:read")], component: EnterpriseMembersPage },
    ...(["submit", "resubmit", "review", "activate", "availability"] as const).map(kind => ({ id: kind,
      path: kind === "submit" ? "/enterprises/new" : `/enterprises/:enterpriseId/${kind}`,
      title: { submit: "新增物流企业", resubmit: "补充企业资料", review: "核验登记资料", activate: "开通物流企业", availability: "物流企业新增业务管理" }[kind], parent: "carrier-management",
      permissions: [...permissions("enterprise:read"), ...permissions(HTTP[kind].permission)], component: () => <EnterpriseForm kind={kind} /> }))
  ]).map(entry => ({ ...entry, component: withMultimodalPageShell(entry.component) })) };
}

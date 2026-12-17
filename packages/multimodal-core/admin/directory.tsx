/** 客户资料按服务企业管理；物流企业与其合作承运商档案分开。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Calendar, Landmark, MapPin, Phone, ShieldCheck, User } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, Button, DataTableText, Select, QueryState, ListSection, Table, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, ListFilterItem, RecordDetailLayout, RecordDetailStack, RecordFacts, SearchField, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { EnterpriseSchema, type Party, type Qualification, type SettlementAccount, type CustomerMember } from "@rental-os/multimodal-core/contracts";
import { MULTIMODAL_HTTP as HTTP } from "@rental-os/multimodal-core/http";
import { EnterpriseEntry, EnterprisePickerList, useMultimodalListState } from "./transport-resources/shared";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardPillRow,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  ShortCode,
  TabularText,
} from "./list-ui";
import { DirectoryFormPage, directoryForms } from "./directory-form";
import { EnterpriseMembersPage } from "./members";
import { useDirectoryNavigation, DirectoryStatus, destination, partyDestination, partyQualifications, permit, options, scopeLabels, stateLabels, memberLabels, qualificationLabels } from "./directory-shared";

const managementPage = { customer: "shipper-management", carrier: "carrier-management" } as const;
function AccountsHome() {
  const { navigate, can } = useDirectoryNavigation();
  const open = (enterpriseId: string) => navigate("accounts", { enterpriseId, subjectId: "enterprise" });
  return <EnterpriseEntry pageId="accounts" render={id => <SubjectRecordsPage kind="accounts" direct={id} />}>
    <CorePage><EnterprisePickerList label="账户所属企业"
    actions={row => can("accounts:read") && <RowAction onClick={() => open(row.id)}>查看银行账户</RowAction>}
    cardActions={(row, close) => can("accounts:read") && <NativeButton variant="secondary" size="sm" onClick={() => close(() => open(row.id))}>查看银行账户</NativeButton>}
    /></CorePage>
  </EnterpriseEntry>;
}

function CustomerHome() {
  const { navigate, can } = useDirectoryNavigation();
  return <EnterpriseEntry pageId="customers" render={(id, company) =>
    <PartiesPage kind="customer" scopeId={id} scopeName={company.legalName} suspended={company.state==="suspended"} />}>
    <CorePage><EnterprisePickerList label="服务企业" contact actions={row => <RowActions>
      <RowAction onClick={() => navigate("customers", { enterpriseId: row.id })}>查看客户</RowAction>
      {row.state === "active" && can("parties:manage") && <RowAction onClick={() => navigate("customer-create", { enterpriseId: row.id })}>新增客户</RowAction>}
    </RowActions>} /></CorePage>
  </EnterpriseEntry>;
}

function PartiesPage({ kind, scopeId, scopeName, suspended }: { kind: Party["kind"]; scopeId?: string; scopeName?: string; suspended?: boolean }) {
  const { params, navigate, can } = useDirectoryNavigation(), enterpriseId = scopeId ?? params.enterpriseId;
  const { request, queryKey } = useCoreRequest();
  const [filters, setFilters] = useMultimodalListState([...queryKey.slice(0, 3), kind, enterpriseId], "party-directory", { offset: 0, limit: 20, search: "", state: undefined as string | undefined });
  const { offset, limit, state, search } = filters;
  const [input, setInput] = useState(search);
  const applySearch = (value: string) => setFilters({ ...filters, offset: 0, search: value.trim().slice(0, 160) });
  const provider = useQuery({ queryKey: [...queryKey, "provider", enterpriseId], enabled: !scopeId && can("enterprise:read"), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => EnterpriseSchema.parse(await request(`/enterprises/${enterpriseId}`, { signal })) });
  const providerName = scopeName ?? (!provider.error ? provider.data?.legalName : undefined);
  const key = [...queryKey, "parties", enterpriseId, kind, offset, limit, search, state];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => HTTP.partyPage.response.parse(await request(`/enterprises/${enterpriseId}/party-pages`, { params: { kind, offset, limit, search: search.trim() || undefined, state }, signal })) });
  const cardView: ListCard<Party> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.legalName,
    subtitle: row => row.registrationCode ?? (row.entityKind === "individual" ? "个人客户" : "信用代码未登记"),
    status: row => <>
      <DirectoryStatus state={row.state} />
      <CardBadge>{row.entityKind === "individual" ? "自然人" : "企业主体"}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={User}>{row.contactName || "未登记联系人"}</CardMetaRow>
          <CardMetaRow icon={Phone} muted>{row.contactPhone || "未登记电话"}</CardMetaRow>
          {row.address && <CardMetaRow icon={MapPin} muted>{row.address}</CardMetaRow>}
        </CardMetaList>
        {kind === "carrier" && row.serviceScopes.length > 0 && (
          <CardPillRow label="服务范围" items={row.serviceScopes.map(scope => ({ key: scope, label: scopeLabels[scope] ?? scope, subtle: true }))} />
        )}
        <CardDividerRow label="最近更新" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title={kind === "customer" ? "客户档案" : "合作承运商档案"}>
        <CardFacts items={[
          { label: "主体性质", value: row.entityKind === "individual" ? "自然人" : "企业主体" },
          { label: "信用代码", value: row.registrationCode ?? "未登记" },
          { label: "联系人", value: row.contactName || "未登记" },
          { label: "联系电话", value: row.contactPhone || "未登记" },
          { label: "联系地址", value: row.address || "未登记" },
          ...(kind === "carrier" ? [{ label: "服务范围", value: row.serviceScopes.map(scope => scopeLabels[scope] ?? scope).join("、") || "未登记" }] : []),
          { label: "登记依据", value: row.evidence || "未提供" },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => {
      const detail = partyDestination(kind, enterpriseId, row.id);
      return <>
        <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate(detail.pageId, detail.params))}>查看资料</NativeButton>
        {kind === "customer" && can("customer-members:read") && (
          <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("customer-members", { enterpriseId, subjectId: row.id }))}>客户成员</NativeButton>
        )}
      </>;
    },
  };
  return <CorePage actions={[...(scopeId ? [] : [{ id: "back", kind: "navigate" as const, label: kind === "customer" ? "切换服务企业" : "返回物流企业管理", slot: "navigation" as const, to: destination(managementPage[kind]) }]),
    { id: "new", kind: "navigate", label: kind === "customer" ? "新增客户" : "登记合作承运商", disabled: suspended || !scopeId && can("enterprise:read") && (Boolean(provider.error) || provider.data?.state !== "active"), emphasis: "primary", permissions: permit("parties:manage"),
      to: kind === "customer" ? destination("customer-create", { enterpriseId }) : destination("party-edit", { enterpriseId, subjectId: kind, recordId: "new" }) }]}>
    <MultimodalList<Party> query={query} queryKey={key} rowKey="id" caption={providerName ? providerName + (kind === "customer" ? " · 客户档案" : " · 合作承运商") : kind === "customer" ? "客户档案" : "合作承运商"} cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={<><SearchField value={input} label={kind === "customer" ? "搜索客户" : "搜索合作承运商"} placeholder="名称或信用代码，回车搜索"
        onValueChange={value => { setInput(value); if (!value && search) applySearch(""); }} onSearch={applySearch} />
        <ListFilterItem label="状态" active={Boolean(state)}><Select value={state} allowClear aria-label={kind === "customer" ? "客户状态" : "合作承运商状态"}
          placeholder="全部状态" options={options({ draft: stateLabels.draft, active: stateLabels.active, inactive: stateLabels.inactive })}
          onChange={value => setFilters({ ...filters, offset: 0, state: value })} /></ListFilterItem>
        {input.trim() !== search && <ListFilterItem kind="action"><Button onClick={() => applySearch(input)}>查询</Button></ListFilterItem>}
      </>}
      columns={[
        { title: kind === "customer" ? "客户名称" : "合作承运商", key: "name", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={row.legalName} secondary={row.address || undefined} /> },
        { title: "主体性质", key: "entityKind", ...columnRole.compact(84), render: (_, row) => row.entityKind === "individual" ? "自然人" : "企业主体" },
        { title: "统一社会信用代码", key: "registrationCode", ...columnRole.code(172), render: (_, row) => <TabularText>{row.registrationCode ?? "—"}</TabularText> },
        ...(kind === "carrier" ? [{ title: "服务范围", key: "scopes", ...columnRole.text(152), render: (_: unknown, row: Party) => row.serviceScopes.map(scope => scopeLabels[scope] ?? scope).join("、") || "未登记" }] : []),
        { title: "联系人", dataIndex: "contactName", ...columnRole.compact(92) },
        { title: "联系电话", dataIndex: "contactPhone", ...columnRole.code(128), render: value => <TabularText>{value || "—"}</TabularText> },
        { title: "状态", dataIndex: "state", ...columnRole.status(100), render: value => <DirectoryStatus state={value} /> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(132), render: (_, row) => {
          const detail = partyDestination(kind, enterpriseId, row.id);
          return <RowActions>
            <RowAction onClick={() => navigate(detail.pageId, detail.params)}>查看资料</RowAction>
            {kind === "customer" && can("customer-members:read") && <RowAction onClick={() => navigate("customer-members", { enterpriseId, subjectId: row.id })}>客户成员</RowAction>}
          </RowActions>;
        } },
      ]} />
  </CorePage>;
}
function PartyDetailPage({ kind }: { kind?: Party["kind"] }) {
  const { params, navigate } = useDirectoryNavigation(), { enterpriseId, partyId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "party", enterpriseId, partyId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => HTTP.party.response.parse(await request(`/enterprises/${enterpriseId}/parties/${partyId}`, { signal })) });
  const mismatch = kind && query.data && query.data.kind !== kind;
  const error = query.error ?? (mismatch ? new Error("该主体不在当前目录中。") : undefined);
  const value = error ? undefined : query.data, subject = { enterpriseId, subjectId: partyId };
  const directory = kind ?? value?.kind;
  const [scope] = useMultimodalListState<string>(queryKey.slice(0, 3), "customer-scope", "");
  const back = directory === "customer" && scope === enterpriseId ? destination("shipper-management") : directory ? destination(directory === "carrier" ? "carriers" : "customers", { enterpriseId }) : destination("detail", { enterpriseId });
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回列表", slot: "navigation", to: back },
    { id: "refresh", kind: "command", label: "刷新资料", slot: "tools", intent: "refresh", pending: query.isFetching, execute: () => query.refetch({ throwOnError: true }) }];
  if (value) actions.push(...[
    { id: "edit", kind: "navigate" as const, label: "编辑资料", permissions: permit("parties:manage"), to: value.kind === "customer" ? destination("customer-update", { enterpriseId, partyId }) : destination("party-edit", { ...subject, recordId: partyId }) },
    { id: "state", kind: "navigate" as const, label: "状态管理", permissions: permit("parties:manage"), to: value.kind === "customer" ? destination("customer-status", { enterpriseId, partyId }) : destination("party-state", { ...subject, recordId: partyId }) },
    { id: "qualifications", kind: "navigate" as const, label: value.kind === "carrier" ? "承运资质" : "主体资质", permissions: permit("qualifications:read"), to: partyQualifications(value.kind, enterpriseId, partyId) },
    { id: "accounts", kind: "navigate" as const, label: "收付款账户", permissions: permit("accounts:read"), to: destination("accounts", subject) },
    ...(value.kind === "customer" ? [{ id: "members", kind: "navigate" as const, label: "客户成员", permissions: permit("customer-members:read"), to: destination("customer-members", subject) }]
      : !value.linkedEnterpriseId ? [{ id: "link", kind: "navigate" as const, label: "关联已入驻物流企业", permissions: permit("parties:manage"), to: destination("carrier-link", { ...subject, recordId: partyId }) }] : [])]);
  if (value?.kind === "customer" && value.entityKind === "organization" && value.registrationCode && !value.linkedEnterpriseId)
    actions.push({ id: "link-customer", kind: "navigate", label: "核验关联采购企业", permissions: permit("parties:manage"),
      to: destination("customer-link", { ...subject, recordId: partyId }) });
  if (value?.kind === "customer" && value.entityKind === "organization")
    actions.push({ id: "addresses", kind: "navigate", label: "组织地址簿", permissions: permit("addresses:read"),
      to: destination("customer-addresses", { enterpriseId, customerId: partyId }) });
  return <RecordDetailLayout title={value?.legalName ?? "主体资料"} onBack={() => navigate(back.pageId, back.params)}
    header={<CorePage title={value?.legalName ?? "主体资料"} actions={actions}>{null}</CorePage>} status={value && <DirectoryStatus state={value.state} />}
    facts={value ? [
      { key: "code", label: "信用代码", value: <TabularText>{value.registrationCode ?? "自然人客户"}</TabularText> },
      { key: "contact", label: "联系人", value: value.contactName },
      { key: "phone", label: "联系电话", value: <TabularText>{value.contactPhone}</TabularText> },
      { key: "updatedAt", label: "最近更新", value: <TabularText>{shortAt(value.updatedAt)}</TabularText> }
    ] : undefined}>
    <QueryState loading={query.isPending} error={error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack>
      <ListSection title={value.kind === "customer" ? "客户资料" : "合作资料"}><RecordFacts items={[
        { key: "entityKind", label: "主体性质", value: value.entityKind === "individual" ? "自然人" : "企业主体" },
        { key: "source", label: "资料来源", value: value.kind === "carrier" && !value.linkedEnterpriseId ? "外部企业、人工代录" : "人工登记" },
        ...(value.kind === "carrier" ? [{ key: "scopes", label: "服务范围", value: value.serviceScopes.map(scope => scopeLabels[scope]).join("、") || "未登记" }] : []),
        ...(value.kind === "carrier" || value.linkedEnterpriseId ? [{ key: "link", label: value.kind === "carrier" ? "关联的物流企业" : "关联采购企业", value: value.linkedEnterpriseId ? <ShortCode value={value.linkedEnterpriseId} /> : "未关联" }] : []),
        { key: "address", label: "联系地址", value: value.address, wide: true },
      ]} /></ListSection>
      <ListSection title="核验依据"><RecordFacts items={[{ key: "evidence", label: "登记或变更依据", value: value.evidence, wide: true },
        ...(value.linkageEvidence ? [{ key: "linkEvidence", label: "关联核验依据", value: value.linkageEvidence, wide: true }] : [])]} /></ListSection>
    </RecordDetailStack>}</QueryState>
  </RecordDetailLayout>;
}
function SubjectRecordsPage({ kind, qualificationOwner, direct }: {
  direct?: string;
  kind: "qualifications" | "accounts" | "customer-members"; qualificationOwner?: "enterprise" | Party["kind"];
}) {
  const { params, navigate, can } = useDirectoryNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest();
  const subjectId = direct || qualificationOwner === "enterprise" ? "enterprise" : params.subjectId ?? params.partyId;
  const isEnterprise = subjectId === "enterprise", subjectParams = isEnterprise ? {} : { partyId: subjectId };
  const base = `/enterprises/${enterpriseId}`, path = kind === "customer-members" ? `${base}/parties/${subjectId}/members` : `${base}/${kind}`;
  const subject = useQuery({ queryKey: [...queryKey, "directory-subject", enterpriseId, subjectId], queryFn: async ({ signal }) => {
    const value = await request(isEnterprise ? base : `${base}/parties/${subjectId}`, { signal });
    return isEnterprise ? EnterpriseSchema.parse(value) : HTTP.party.response.parse(value);
  } });
  const key = [...queryKey, kind, enterpriseId, subjectId];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = await request(path, { params: subjectParams, signal });
    return kind === "qualifications" ? HTTP.qualifications.response.parse(value) : kind === "accounts" ? HTTP.accounts.response.parse(value) : HTTP.customerMembers.response.parse(value);
  } });
  const editPage = kind === "qualifications" ? "qualification-edit" : kind === "accounts" ? "account-edit" : "customer-member-edit";
  const refresh = async () => { await Promise.all([query.refetch({ throwOnError: true }), subject.refetch({ throwOnError: true })]); };
  const commonParams = { enterpriseId, subjectId }, editable = can(`${kind}:manage`);
  type Row = Qualification & { validity: string } | SettlementAccount | CustomerMember;
  const rowState = (row: Row) => "validity" in row ? row.validity : "active" in row ? row.active ? "active" : "revoked" : row.state;
  const [filters, setFilters] = useMultimodalListState(queryKey, "subject-records", { search: "", state: undefined as string | undefined });
  const search = filters.search.trim().toLocaleLowerCase();
  const rows = (query.data ?? []).filter(row => (!filters.state || rowState(row) === filters.state) && (!search ||
    ("accountName" in row ? [row.accountName, row.bankName, row.accountNumber.slice(-4)] : "title" in row
      ? [row.title, row.certificateNumber] : [row.userId]).some(value => value.toLocaleLowerCase().includes(search))));
  const stateOptions = kind === "qualifications" ? ["unverified", "valid", "expired", "not-yet-valid", "revoked"] : kind === "accounts"
    ? ["draft", "verified", "disabled"] : ["active", "revoked"];
  const searchLabel = kind === "qualifications" ? "资质名称或凭证编号" : kind === "accounts" ? "户名、银行或账号尾号" : "客户账号编号";
  const columns = kind === "qualifications" ? [
    { title: "资质名称", key: "title", ...columnRole.primary(210), render: (_: unknown, row: Row) => "title" in row && <DataTableText primary={row.title} secondary={row.certificateNumber} /> },
    { title: "资质类别", key: "category", ...columnRole.compact(108), render: (_: unknown, row: Row) => "category" in row ? qualificationLabels[row.category] : null },
    { title: "有效期", key: "dates", ...columnRole.code(210), render: (_: unknown, row: Row) => "validFrom" in row ? <TabularText>{`${row.validFrom} 至 ${row.validUntil ?? "长期有效"}`}</TabularText> : null },
    { title: "核验状态", key: "state", ...columnRole.status(112), render: (_: unknown, row: Row) => "validity" in row && <DirectoryStatus state={row.validity} /> },
  ] : kind === "accounts" ? [
    { title: "账户户名", key: "account", ...columnRole.primary(210), render: (_: unknown, row: Row) => "accountName" in row && <DataTableText primary={row.accountName} secondary={row.bankName} /> },
    { title: "开户银行", key: "bankName", ...columnRole.text(160), render: (_: unknown, row: Row) => "bankName" in row ? row.bankName : null },
    { title: "账号尾号", key: "number", ...columnRole.code(108), render: (_: unknown, row: Row) => "accountNumber" in row ? <TabularText>{`**** ${row.accountNumber.slice(-4)}`}</TabularText> : null },
    { title: "币种", key: "currency", ...columnRole.compact(76), render: (_: unknown, row: Row) => "currency" in row ? row.currency : null },
    { title: "核验状态", key: "state", ...columnRole.status(112), render: (_: unknown, row: Row) => "state" in row && <DirectoryStatus state={row.state} /> },
  ] : [
    { title: "账号编号", key: "user", ...columnRole.code(176), render: (_: unknown, row: Row) => "userId" in row ? <ShortCode value={row.userId} /> : null },
    { title: "客户角色", key: "role", ...columnRole.compact(108), render: (_: unknown, row: Row) => "role" in row ? memberLabels[row.role] : null },
    { title: "成员关系", key: "state", ...columnRole.status(100), render: (_: unknown, row: Row) => "active" in row && <DirectoryStatus state={row.active ? "active" : "revoked"} /> },
    { title: "委托依据", dataIndex: "evidence", ...columnRole.primary(220) },
  ];
  const cardView: ListCard<Row> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => "title" in row ? row.title : "accountName" in row ? row.accountName : row.userId,
    subtitle: row => "certificateNumber" in row ? row.certificateNumber : "accountNumber" in row ? `**** ${row.accountNumber.slice(-4)}` : memberLabels[row.role],
    status: row => <>
      <DirectoryStatus state={rowState(row)} />
      {"category" in row && <CardBadge>{qualificationLabels[row.category]}</CardBadge>}
      {"currency" in row && <CardBadge>{row.currency}</CardBadge>}
      {"role" in row && <CardBadge>{memberLabels[row.role]}</CardBadge>}
    </>,
    body: row => "title" in row ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={ShieldCheck}>编号：{row.certificateNumber}</CardMetaRow>
          <CardMetaRow icon={Calendar} muted>{`${row.validFrom} 至 ${row.validUntil ?? "长期有效"}`}</CardMetaRow>
        </CardMetaList>
      </CardStack>
    ) : "accountName" in row ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Landmark}>{row.bankName}</CardMetaRow>
          <CardMetaRow icon={Building2} muted>尾号 **** {row.accountNumber.slice(-4)} · {row.currency}</CardMetaRow>
        </CardMetaList>
      </CardStack>
    ) : (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={User}>账号：<ShortCode value={row.userId} /></CardMetaRow>
          {row.evidence && <CardMetaRow icon={ShieldCheck} muted>{row.evidence}</CardMetaRow>}
        </CardMetaList>
      </CardStack>
    ),
    details: row => "title" in row ? (
      <CardSection title="资质信息">
        <CardFacts items={[
          { label: "资质类别", value: qualificationLabels[row.category] },
          { label: "凭证编号", value: row.certificateNumber },
          { label: "生效日期", value: row.validFrom },
          { label: "到期日期", value: row.validUntil ?? "无固定到期日" },
          { label: "状态", value: stateLabels[row.validity] ?? row.validity },
          { label: "核验依据", value: row.evidence || "未提供" },
        ]} />
      </CardSection>
    ) : "accountName" in row ? (
      <CardSection title="收付款账户">
        <CardFacts items={[
          { label: "账户户名", value: row.accountName },
          { label: "开户银行", value: row.bankName },
          { label: "账号尾号", value: `**** ${row.accountNumber.slice(-4)}` },
          { label: "币种", value: row.currency },
          { label: "状态", value: stateLabels[row.state] ?? row.state },
          { label: "核验依据", value: row.evidence || "未提供" },
        ]} />
      </CardSection>
    ) : (
      <CardSection title="客户成员">
        <CardFacts items={[
          { label: "账号编号", value: row.userId },
          { label: "客户角色", value: memberLabels[row.role] },
          { label: "成员关系", value: row.active ? stateLabels.active : stateLabels.revoked },
          { label: "委托依据", value: row.evidence || "未提供" },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => {
      const state = "state" in row ? row.state : undefined;
      const recordId = "id" in row ? row.id : row.userId;
      const canEdit = editable && (!state || state === "draft");
      return <>
        <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate(editPage, { ...commonParams, recordId }))}>{canEdit ? "编辑" : "查看"}</NativeButton>
        {editable && (state === "verified" || state === "draft" && !inactive) && (
          <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate(kind === "accounts" ? "account-review" : "qualification-review", { ...commonParams, recordId }))}>
            {state === "draft" ? "核验" : kind === "accounts" ? "停用" : "撤销"}
          </NativeButton>
        )}
      </>;
    },
  };
  const profile = subject.data && "kind" in subject.data ? subject.data : undefined;
  const matchesOwner = !qualificationOwner || qualificationOwner === "enterprise" || !profile || profile.kind === qualificationOwner;
  const error = query.error || subject.error || (!matchesOwner ? new Error("该主体不在当前资质目录中。") : undefined);
  const back = isEnterprise ? destination(kind === "accounts" ? "directory" : managementPage.carrier)
    : profile ? partyDestination(profile.kind, enterpriseId, subjectId) : destination("party-detail", { enterpriseId, partyId: subjectId });
  const label = kind === "accounts" ? "银行账户" : kind === "qualifications" ? "经营资质" : "客户成员";
  const inactive = isEnterprise && subject.data?.state !== "active";
  const validSubject = !error && matchesOwner ? subject.data : undefined;
  return <CorePage title={validSubject ? `${validSubject.legalName} · ${label}` : label} actions={[...(direct ? [] : [{ id: "back", kind: "navigate" as const,
    label: isEnterprise ? kind === "accounts" ? "返回收付款账户" : "返回物流企业管理" : "返回主体资料", slot: "navigation" as const, to: back }]),
    { id: "new", kind: "navigate", label: kind === "customer-members" ? "关联客户账号" : kind === "accounts" ? "登记银行账户" : "登记资质", emphasis: "primary",
      permissions: permit(`${kind}:manage`), disabled: !validSubject || inactive,
      disabledReason: inactive && validSubject ? "该企业已暂停新增业务" : undefined, to: destination(editPage, { ...commonParams, recordId: "new" }) }]}>
    <QueryState loading={query.isPending || subject.isPending} error={error} onRetry={refresh}><ListSection controls={<>
      <SearchField label={`搜索${label}`} placeholder={searchLabel} value={filters.search} onValueChange={search => setFilters({ ...filters, search })} />
      <ListFilterItem label="状态" active={Boolean(filters.state)}><Select value={filters.state} allowClear aria-label={`${label}状态`}
        placeholder="全部状态" options={stateOptions.map(value => ({ value, label: value === "draft" ? "待核验" : stateLabels[value] ?? value }))}
        onChange={state => setFilters({ ...filters, state })} /></ListFilterItem>
    </>}>
      <Table<Row> rowKey={row => "id" in row ? row.id : row.userId} dataSource={rows} pagination={false} refreshing={query.isFetching} onRefresh={refresh}
        caption={label} cardView={cardView}
        columns={[...columns, { title: "操作", ...columnRole.actions(116), render: (_, row) => {
          const state = "state" in row ? row.state : undefined;
          const recordId = "id" in row ? row.id : row.userId;
          const canEdit = editable && (!state || state === "draft");
          return <RowActions>
            <RowAction onClick={() => navigate(editPage, { ...commonParams, recordId })}>{canEdit ? "编辑" : "查看"}</RowAction>
            {editable && (state === "verified" || state === "draft" && !inactive) && <RowAction onClick={() =>
              navigate(kind === "accounts" ? "account-review" : "qualification-review", { ...commonParams, recordId })}>
              {state === "draft" ? "核验" : kind === "accounts" ? "停用" : "撤销"}
            </RowAction>}
          </RowActions>;
        } }]} />
    </ListSection></QueryState>
  </CorePage>;
}
function CurrentEnterprise({enterpriseId}: {enterpriseId: string}) {
  const { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "enterprise", enterpriseId], meta: { liveRefresh: false },
    queryFn: async ({signal}) => {
      const enterprise = EnterpriseSchema.parse(await request("/enterprises/" + enterpriseId, {signal}));
      if (enterprise.id !== enterpriseId) throw new Error("当前企业资料已变化");
      return enterprise;
    } });
  const actions: CoreAdminPageAction<unknown>[] = [
    { id: "profile", kind: "navigate", label: "企业资料", to: destination("detail", {enterpriseId}) },
    { id: "members", kind: "navigate", label: "企业成员", permissions: permit("members:read"), to: destination("members", {enterpriseId}) },
    { id: "qualifications", kind: "navigate", label: "经营资质", permissions: permit("qualifications:read"), to: destination("enterprise-qualifications", {enterpriseId}) },
    { id: "partners", kind: "navigate", label: "合作承运商", permissions: permit("parties:read"), to: destination("carriers", {enterpriseId}) },
    { id: "registration", kind: "navigate", label: "登记与补正记录", permissions: permit("enterprise:submit"), to: destination("enterprise-registrations") }
  ];
  return <CorePage title="本企业资料" actions={actions}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({throwOnError:true})}>
      {query.isSuccess && !query.isPlaceholderData && query.data.id === enterpriseId && <RecordFacts items={[
        {key:"code",label:"统一社会信用代码",value:query.data.creditCode},
        {key:"contact",label:"企业联系人",value:query.data.contactName},
        {key:"updated",label:"最近更新",value:shortAt(query.data.updatedAt)}
      ]} />}
    </QueryState>
  </CorePage>;
}

export function directoryPages(EnterpriseDirectory: ComponentType): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "directory", path: "/directory", title: "收付款账户", menu: {}, permissions: [...permit("enterprise:read"), ...permit("accounts:read")], component: AccountsHome },
    { id: managementPage.customer, path: "/shippers", title: "客户管理", menu: {}, permissions: [...permit("enterprise:read"), ...permit("parties:read")], component: CustomerHome },
    { id: managementPage.carrier, path: "/carriers", title: "物流企业管理", menu: {}, permissions: permit("enterprise:read"), component: () =>
      <EnterpriseEntry pageId="detail" render={enterpriseId => <CurrentEnterprise enterpriseId={enterpriseId} />}>
        <EnterpriseDirectory />
      </EnterpriseEntry> },
    { id: "enterprise-registrations", path: "/enterprise-registrations", title: "登记与补正记录", parent: managementPage.carrier, permissions: [...permit("enterprise:read"), ...permit("enterprise:submit")], component: EnterpriseDirectory },
    { id: "carrier-members", path: "/enterprises/:enterpriseId/carrier-members", title: "物流企业成员", parent: managementPage.carrier,
      permissions: [...permit("enterprise:read"), ...permit("members:read")], component: () => <EnterpriseMembersPage fromCarrierManagement /> },
    { id: "customer-update", path: "/shippers/:enterpriseId/customers/:partyId/edit", title: "编辑客户", parent: "shipper-detail", permissions: [...permit("parties:read"), ...permit("parties:manage")], component: () => <DirectoryFormPage kind="party-edit" customerRecord /> },
    { id: "customer-status", path: "/shippers/:enterpriseId/customers/:partyId/status", title: "客户状态管理", parent: "shipper-detail", permissions: [...permit("parties:read"), ...permit("parties:manage")], component: () => <DirectoryFormPage kind="party-state" customerRecord /> },
    { id: "customer-create", path: "/shippers/:enterpriseId/new", title: "新增客户", parent: managementPage.customer, permissions: [...permit("parties:read"), ...permit("parties:manage")], component: () => <DirectoryFormPage kind="party-edit" newCustomer /> },
    { id: "customers", path: "/enterprises/:enterpriseId/customers", title: "客户档案", parent: managementPage.customer, permissions: permit("parties:read"), component: () => <PartiesPage kind="customer" /> },
    { id: "carriers", path: "/enterprises/:enterpriseId/carriers", title: "合作承运商", parent: managementPage.carrier, permissions: permit("parties:read"), component: () => <PartiesPage kind="carrier" /> },
    { id: "shipper-detail", path: "/enterprises/:enterpriseId/customers/:partyId", title: "客户资料", parent: "customers", permissions: permit("parties:read"), component: () => <PartyDetailPage kind="customer" /> },
    { id: "carrier-party-detail", path: "/enterprises/:enterpriseId/carriers/:partyId", title: "合作承运商资料", parent: "carriers", permissions: permit("parties:read"), component: () => <PartyDetailPage kind="carrier" /> },
    { id: "party-detail", path: "/enterprises/:enterpriseId/parties/:partyId", title: "主体资料", parent: "detail", permissions: permit("parties:read"), component: PartyDetailPage },
    { id: "enterprise-qualifications", path: "/enterprises/:enterpriseId/qualifications", title: "经营资质", parent: managementPage.carrier, permissions: permit("qualifications:read"), component: () => <SubjectRecordsPage kind="qualifications" qualificationOwner="enterprise" /> },
    { id: "shipper-qualifications", path: "/enterprises/:enterpriseId/customers/:partyId/qualifications", title: "主体资质", parent: "shipper-detail", permissions: permit("qualifications:read"), component: () => <SubjectRecordsPage kind="qualifications" qualificationOwner="customer" /> },
    { id: "carrier-qualifications", path: "/enterprises/:enterpriseId/carriers/:partyId/qualifications", title: "承运资质", parent: "carrier-party-detail", permissions: permit("qualifications:read"), component: () => <SubjectRecordsPage kind="qualifications" qualificationOwner="carrier" /> },
    ...(["qualifications", "accounts", "customer-members"] as const).map(kind => ({ id: kind, path: `/enterprises/:enterpriseId/subjects/:subjectId/${kind}`,
      title: { qualifications: "资质资料", accounts: "银行账户", "customer-members": "客户成员" }[kind], parent: { qualifications: "detail", accounts: "directory", "customer-members": "customers" }[kind], permissions: permit(`${kind}:read`), component: () => <SubjectRecordsPage kind={kind} /> })),
    ...Object.entries(directoryForms).map(([kind, config]) => ({ id: kind, path: `/enterprises/:enterpriseId/subjects/:subjectId/${kind}/:recordId`, title: config.title,
      parent: kind === "customer-member-edit" ? "customer-members" : kind.startsWith("qualification-") ? "qualifications" : kind.startsWith("account-") ? "accounts" : "detail",
      permissions: permit(config.read), component: () => <DirectoryFormPage kind={kind as keyof typeof directoryForms} /> }))];
}

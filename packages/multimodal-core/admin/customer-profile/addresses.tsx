/** 后台只办当前获权客户组织地址；复用公共页面、表单、确认与原操作恢复，个人资料不在此开放。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, MapPin, Phone, User } from "lucide-react";
import { CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DataTableText, FormSection, ListSection, RecordDetailLayout, RecordDetailStack, RecordFacts, SearchField, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import type { z } from "zod";
import { AddressBookCatalog, AddressBookReference, AddressDetail, AddressFields, AddressPage, type AddressPurpose, type AddressSummary } from "../../src/customer-profile/contracts";
import { useMultimodalListState } from "../transport-resources/shared";
import {
  ShortCode, shortAt, CardMetaList,
  CardMetaRow,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  StatusPill,
  TabularText,
} from "../list-ui";
import { destination, options, permit, ProfileFeedback, purposeLabels, useProfileNavigation, useProfileOperation } from "./shared";
const organization = (params: Record<string, string>) => AddressBookReference.options[1].parse({ kind: "customer", enterpriseId: params.enterpriseId, customerId: params.customerId });
const queryFor = (book: { enterpriseId: string; customerId: string }) => ({ kind: "customer", enterpriseId: book.enterpriseId, customerId: book.customerId });
type DirectoryBook = Omit<z.infer<typeof AddressBookCatalog>["books"][number], "reference"> & {
  reference: z.infer<typeof AddressBookReference.options[1]>;
};
// 服务端目录标签按客户和服务企业组成。名称本身含分隔符时保留原文，不猜测隶属关系。
function directoryNames(label: string) {
  const parts = label.split(" · ");
  return parts.length === 2 && label.length < 191 ? parts : [label, "见完整名称"];
}
export function AddressBooksPage() {
  const { request, queryKey } = useCoreRequest(), { navigate } = useProfileNavigation();
  const [filters, setFilters] = useMultimodalListState(queryKey, "address-directory", { search: "", access: undefined as string | undefined, offset: 0, limit: 20 });
  const { search, offset, limit } = filters, key = [...queryKey, "address-books"];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => AddressBookCatalog.parse(await request("/profile/address-books", { signal })),
    // The catalog is a complete authorized directory (bounded by its contract), not one server page.
    select: catalog => {
      const needle = search.trim().toLocaleLowerCase();
      const rows = catalog.books.filter((book): book is DirectoryBook => book.reference.kind === "customer"
        && (!filters.access || book.canManage === (filters.access === "edit"))
        && (!needle || book.label.toLocaleLowerCase().includes(needle)));
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    } });
  const bookCardView: ListCard<DirectoryBook> & { defaultView: "list" } = {
    defaultView: "list",
    kind: "location",
    title: row => row.label,
    subtitle: row => row.canManage ? "可维护组织地址簿" : "只读组织地址簿",
    status: row => <StatusPill tone={row.canManage ? "success" : "neutral"}>{row.canManage ? "可维护" : "只读"}</StatusPill>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Building2}>{row.label}</CardMetaRow>
          <CardMetaRow icon={MapPin} muted>{row.canManage ? "支持新增、编辑与设默认地址" : "当前账号仅可查阅已登记地址"}</CardMetaRow>
        </CardMetaList>
      </CardStack>
    ),
    details: row => (
      <CardSection title="地址簿权限范围">
        <CardFacts items={[
          { label: "客户与服务企业", value: row.label },
          { label: "访问范围", value: row.canManage ? "可维护" : "只读" },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("customer-addresses", {
        enterpriseId: row.reference.enterpriseId, customerId: row.reference.customerId,
      }))}>查看地址簿</NativeButton>
    ),
  };
  return <CorePage title="客户地址簿">
    <MultimodalList<DirectoryBook> query={query} queryKey={[...key, filters]} rowKey={row => `${row.reference.enterpriseId}:${row.reference.customerId}`} caption="客户地址簿" cardView={bookCardView}
      pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={<><SearchField label="查找客户或服务企业" placeholder="搜索客户或服务企业" value={search}
        onValueChange={next => setFilters({ ...filters, offset: 0, search: next })} />
        <Select aria-label="地址簿权限" allowClear placeholder="全部权限" value={filters.access}
          options={options({ edit: "可维护", read: "只读" })} onChange={access => setFilters({ ...filters, access, offset: 0 })} /></>}
      columns={[
        { title: "客户名称", key: "customer", ...columnRole.primary(206), render: (_, row) => <DataTableText primary={directoryNames(row.label)[0]} /> },
        { title: "客户档案号", key: "customerCode", ...columnRole.code(148), render: (_, row) => <ShortCode value={row.reference.customerId} /> },
        { title: "服务企业", key: "enterprise", ...columnRole.text(210), render: (_, row) => <DataTableText primary={directoryNames(row.label)[1]} secondary={<ShortCode value={row.reference.enterpriseId} />} /> },
        { title: "访问范围", key: "access", ...columnRole.status(108), render: (_, row) => <StatusPill tone={row.canManage ? "success" : "neutral"}>{row.canManage ? "可维护" : "只读"}</StatusPill> },
        { title: "操作", ...columnRole.actions(112), render: (_, row) => <RowActions><RowAction onClick={() => navigate("customer-addresses", {
          enterpriseId: row.reference.enterpriseId, customerId: row.reference.customerId,
        })}>查看地址簿</RowAction></RowActions> },
      ]} />
  </CorePage>;
}
export function OrganizationAddressesPage() {
  const { params, navigate } = useProfileNavigation(), book = organization(params), { request, queryKey } = useCoreRequest();
  const [filters, setFilters] = useMultimodalListState([...queryKey, book.enterpriseId, book.customerId], "organization-addresses", { offset: 0, limit: 20, purpose: undefined as AddressPurpose | undefined });
  const { offset, limit, purpose } = filters;
  const key = [...queryKey, "addresses", book.enterpriseId, book.customerId, purpose, offset, limit];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => AddressPage.parse(await request("/profile/addresses", { params: { ...queryFor(book), purpose, offset, limit }, signal })) });
  const route = { enterpriseId: book.enterpriseId, customerId: book.customerId };
  const cardView: ListCard<AddressSummary> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.label || purposeLabels[row.purpose],
    subtitle: row => purposeLabels[row.purpose],
    status: row => <>
      <CardBadge>{purposeLabels[row.purpose]}</CardBadge>
      {row.isDefault && <StatusPill tone="success">默认地址</StatusPill>}
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={MapPin}>{row.region || "未登记地区"}</CardMetaRow>
          <CardMetaRow icon={User} muted>{row.contact || "未登记联系人"}</CardMetaRow>
          <CardMetaRow icon={Phone} muted>{row.phone || "未登记电话"}</CardMetaRow>
        </CardMetaList>
      </CardStack>
    ),
    details: row => (
      <CardSection title="地址摘要">
        <CardFacts items={[
          { label: "地址用途", value: purposeLabels[row.purpose] },
          { label: "所在地区", value: row.region || "未登记" },
          { label: "联系人", value: row.contact || "未登记" },
          { label: "联系电话", value: row.phone || "未登记" },
          { label: "默认状态", value: row.isDefault ? "本用途默认地址" : "非默认" },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("customer-address-detail", { ...route, recordId: row.id }))}>查看地址</NativeButton>
    ),
  };
  return <CorePage actions={[{ id: "back", label: "返回客户地址簿", kind: "navigate", slot: "navigation", to: destination("customer-address-books") },
    { id: "new", label: "新增地址", kind: "navigate", emphasis: "primary", permissions: permit("addresses:manage"), disabled: !query.data?.canManage || Boolean(query.error),
      disabledReason: query.error || !query.data ? "请先读到当前组织地址簿" : "当前地址簿为只读", to: destination("customer-address-create", route) }]}>
    <MultimodalList<AddressSummary> query={query} queryKey={key} rowKey="id" caption="客户组织地址" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={<><Select aria-label="按地址用途筛选" allowClear placeholder="全部用途" value={purpose} options={options(purposeLabels)}
        onChange={value => setFilters({ ...filters, purpose: value, offset: 0 })} /></>}
      columns={[
        { title: "地址名称", key: "label", ...columnRole.primary(180), render: (_, row) => <DataTableText primary={row.label || purposeLabels[row.purpose]} /> },
        { title: "所在地区", key: "region", ...columnRole.text(180), render: (_, row) => row.region || "—" },
        { title: "用途", dataIndex: "purpose", ...columnRole.compact(88), render: (_, row) => purposeLabels[row.purpose] },
        { title: "联系人", dataIndex: "contact", ...columnRole.compact(92) },
        { title: "联系电话", dataIndex: "phone", ...columnRole.code(128), render: value => <TabularText>{value || "—"}</TabularText> },
        { title: "默认", dataIndex: "isDefault", ...columnRole.status(84), render: value => value ? <StatusPill tone="success">默认</StatusPill> : "—" },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(144), render: (_, row) => shortAt(row.updatedAt) },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("customer-address-detail", { ...route, recordId: row.id })}>查看地址</RowAction></RowActions> },
      ]} />
  </CorePage>;
}
type Values = AddressFields & { purpose: AddressPurpose; makeDefault: boolean };
export function OrganizationAddressEditor() {
  const { params } = useProfileNavigation(), book = organization(params), id = params.recordId, { request, queryKey } = useCoreRequest();
  const operation = useProfileOperation(id), [form] = Form.useForm<Values>(), opened = useRef<{ addressRevision: number; bookRevision: number } | undefined>(undefined);
  const country = Form.useWatch("countryCode", form);
  const catalog = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "address-books"], queryFn: async ({ signal }) => AddressBookCatalog.parse(await request("/profile/address-books", { signal })) });
  const page = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "address-book", book.enterpriseId, book.customerId], enabled: !id,
    queryFn: async ({ signal }) => AddressPage.parse(await request("/profile/addresses", { params: { ...queryFor(book), offset: 0, limit: 1 }, signal })) });
  const detail = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "address", book.enterpriseId, book.customerId, id], enabled: Boolean(id),
    queryFn: async ({ signal }) => AddressDetail.parse(await request(`/profile/addresses/${id}`, { params: queryFor(book), signal })) });
  const policy = catalog.data?.countries.find(row => row.countryCode === country);
  const disabled = !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !catalog.data || catalog.isFetching || Boolean(catalog.error)
    || (id ? !detail.data?.canManage || detail.isFetching || Boolean(detail.error) : !page.data?.canManage || page.isFetching || Boolean(page.error));
  const editor = useCoreForm({ form, permissions: permit("addresses:manage"), disabled, onSave: values => {
    if (!opened.current) throw new Error("地址版本尚未读取");
    const { purpose, makeDefault, ...fields } = values;
    return operation.execute("/profile/addresses", { book, id, expectedRevision: opened.current.addressRevision, expectedBookRevision: opened.current.bookRevision,
      purpose, makeDefault, fields: AddressFields.parse(fields) });
  } });
  useEffect(() => {
    if (editor.dirty || operation.busy || operation.unknown) return;
    if (id && detail.data) { const value = detail.data; opened.current = { addressRevision: value.value.revision, bookRevision: value.bookRevision };
      form.setFieldsValue({ ...value.value.fields, purpose: value.value.purpose, makeDefault: false }); }
    else if (!id && page.data) opened.current = { addressRevision: 0, bookRevision: page.data.bookRevision };
  }, [detail.data, page.data, id, form, editor.dirty, operation.busy, operation.unknown]);
  const route = { enterpriseId: book.enterpriseId, customerId: book.customerId };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", label: "返回地址簿", kind: "navigate", slot: "navigation", to: destination("customer-addresses", route) }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  else if (operation.receipt) actions.push({ id: "result", label: "查看地址", kind: "navigate", to: destination("customer-address-detail", { ...route, recordId: operation.receipt.profile.id }) });
  else actions.push({ id: "save", label: "保存地址", kind: "save", emphasis: "primary", form, onSave: editor.submit, disabled });
  const contactFields = [{ name: "label", label: "地址备注名", max: 80 }, { name: "contactName", label: "联系人", max: 80, required: true },
    { name: "contactPhone", label: "联系电话", max: 40, required: true }];
  const addressFields = [{ name: "province", label: "省份", max: 40 }, { name: "city", label: "城市", max: 40 },
    { name: "district", label: "区县", max: 40 }, { name: "postalCode", label: "邮编", max: 20 }, { name: "street", label: "街道与门牌", max: 300, required: true, wide: true },
    { name: "notes", label: "补充说明", max: 500, wide: true }];
  return <Form form={form} layout="vertical" initialValues={{ purpose: "recipient", countryCode: "CN", makeDefault: false, label: "", province: "", city: "", district: "", postalCode: "", notes: "" }} {...editor.formProps}>
    <CorePage actions={actions}><ProfileFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy || operation.busy} />
      <QueryState loading={catalog.isPending || (id ? detail.isPending : page.isPending)} error={catalog.error ?? (id ? detail.error : page.error)} onRetry={async () => { await catalog.refetch({ throwOnError: true }); await (id ? detail : page).refetch({ throwOnError: true }); }}>
        <FormSection title="用途与联系人"><Form.Item name="purpose" label="地址用途" rules={[{ required: true }]}><Select disabled={Boolean(id)} options={options(purposeLabels)} /></Form.Item>
          <Form.Item name="makeDefault" label="默认选择" rules={[{ required: true }]}><Select options={[{ value: false, label: "保留当前默认选择" }, { value: true, label: "设为本用途默认地址" }]} /></Form.Item>
          {contactFields.map(field => <Form.Item key={field.name} name={field.name} label={field.label} rules={[{ required: Boolean(field.required || policy?.required.includes(field.name as typeof policy.required[number])), max: field.max }]}>
            <Input maxLength={field.max} /></Form.Item>)}
        </FormSection>
        <FormSection title="地区与详细地址">
          <Form.Item name="countryCode" label="国家或地区" rules={[{ required: true }]}><Select options={(catalog.data?.countries ?? []).map(row => ({ value: row.countryCode, label: row.label }))} /></Form.Item>
          {addressFields.map(field => <Form.Item key={field.name} name={field.name} label={field.label} data-wide={field.wide ? "" : undefined} rules={[{ required: Boolean(field.required || policy?.required.includes(field.name as typeof policy.required[number])), max: field.max }]}>
            {field.name === "notes" ? <Input.TextArea maxLength={field.max} /> : <Input maxLength={field.max} />}</Form.Item>)}
        </FormSection>
      </QueryState>
    </CorePage>
  </Form>;
}
export function OrganizationAddressDetail() {
  const { params, navigate } = useProfileNavigation(), book = organization(params), id = params.recordId, { request, queryKey } = useCoreRequest(), operation = useProfileOperation(id);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "address", book.enterpriseId, book.customerId, id], queryFn: async ({ signal }) => AddressDetail.parse(await request(`/profile/addresses/${id}`, { params: queryFor(book), signal })) });
  const data = query.error ? undefined : query.data, value = data?.value, route = { enterpriseId: book.enterpriseId, customerId: book.customerId };
  const disabled = !data?.canManage || query.isFetching || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const refresh = async () => { await query.refetch({ throwOnError: true }); if (!operation.unknown) operation.prepareNext(); };
  const execute = (action: "delete" | "set_default" | "clear_default") => operation.execute("/profile/address-actions", { book, id, expectedRevision: value!.revision, expectedBookRevision: data!.bookRevision, action });
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", label: "返回地址簿", kind: "navigate", slot: "navigation", to: destination("customer-addresses", route) },
    { id: "refresh", label: "刷新", kind: "command", intent: "refresh", execute: refresh }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  if (value) actions.push({ id: "edit", label: "编辑地址", kind: "navigate", permissions: permit("addresses:manage"), disabled, to: destination("customer-address-edit", { ...route, recordId: id }) },
    { id: "default", label: data!.isDefault ? "清除默认" : "设为默认", kind: "command", permissions: permit("addresses:manage"), disabled,
      confirmation: data!.isDefault ? "清除此用途默认地址？不会自动改选其他地址。" : "将本地址设为该用途默认？历史订单仍保留原快照。", execute: () => execute(data!.isDefault ? "clear_default" : "set_default") },
    { id: "delete", label: "删除地址", kind: "command", permissions: permit("addresses:manage"), disabled, confirmTone: "danger",
      confirmation: "删除后编辑中的需求须重新选择。历史订单保留已确认快照；默认选择只清空，不自动改选。", execute: () => execute("delete") });
  return <RecordDetailLayout title={value?.fields.label || "客户组织地址"} onBack={() => navigate("customer-addresses", route)} header={<CorePage title={value?.fields.label || "客户组织地址"} actions={actions}>{null}</CorePage>}
    status={value && <StatusPill tone={data!.isDefault ? "success" : "neutral"}>{data!.isDefault ? "本用途默认地址" : purposeLabels[value.purpose]}</StatusPill>}
    facts={value ? [
      { key: "purpose", label: "地址用途", value: purposeLabels[value.purpose] },
      { key: "contact", label: "联系人", value: value.fields.contactName },
      { key: "phone", label: "联系电话", value: <TabularText>{value.fields.contactPhone}</TabularText> },
      { key: "revision", label: "当前修订", value: <TabularText>{`v${value.revision}`}</TabularText> }
    ] : undefined}>
    <ProfileFeedback operation={operation} /><QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{value && <RecordDetailStack>
      <ListSection title="详细地址与备注"><RecordFacts items={[
        { key: "address", label: "完整地址", value: [value.fields.countryCode, value.fields.province, value.fields.city, value.fields.district, value.fields.street].filter(Boolean).join(" "), wide: true },
        { key: "postcode", label: "邮政编码", value: value.fields.postalCode || "未填写" },
        { key: "default", label: "默认状态", value: data!.isDefault ? "本用途默认地址" : "常规地址" },
        { key: "notes", label: "补充说明", value: value.fields.notes || "无", wide: true }
      ]} /></ListSection>
    </RecordDetailStack>}</QueryState>
  </RecordDetailLayout>;
}

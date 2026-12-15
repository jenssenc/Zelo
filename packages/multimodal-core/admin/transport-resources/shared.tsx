/** 运输页面只使用公共页面宿主和当前授权；显示名称不参与服务端判断。 */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone, User } from "lucide-react";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { CorePage, QueryState, useCorePageHost, useCoreRequest } from "@rental-os/platform-admin/core";
import {
  Button,
  CardFacts,
  CardSection,
  DataTableStatus,
  DataTableText,
  ListFilterItem,
  SearchField,
  Select,
  type ListCard,
} from "@rental-os/platform-admin/ui";
import { EnterprisePage, type Enterprise } from "@rental-os/multimodal-core/contracts";
import type { TransportRecord } from "../../src/transport-resources/contracts";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardStack,
  columnRole,
  MultimodalList,
  RowActions,
  shortAt,
  StatusPill,
  TabularText,
} from "../list-ui";
export const kindLabels = { node: "公共节点", reference_route: "参考线路", service_route: "企业服务线路", resource: "运输资源", schedule: "班期与容量" };
export const modeLabels = { road: "公路", rail: "铁路", water: "水运", air: "航空" };
export const stateLabels = { draft: "草稿", in_review: "待公共审核", published: "已发布", withdrawn: "已撤回", deleted: "已删除草稿" };
export const resourceLabels = { road_vehicle: "公路车辆", road_trailer: "挂车", road_driver: "驾驶员", water_vessel: "船舶", rail_wagon: "铁路车皮", air_quota: "航空配额" };
export const nodeLabels = { factory: "工厂／货场", rail_station: "铁路站", port: "港口", airport: "机场", warehouse: "仓库", transfer: "中转站", delivery: "交货地" };
export const unitLabels = { tonne: "吨", m3: "立方米", teu: "标准箱位", wagon: "车皮", kg: "千克", piece: "件", vehicle: "车辆" };
export const sourceLabels = { self_owned: "自有资源", contracted: "签约采购", enterprise_report: "企业申报", external_source: "外部来源资料" };
export const confirmationLabels = { unconfirmed: "待确认", confirmed: "已有真实确认", unknown: "确认结果未知" };
export const capacityLabels = { owned_total: "自有总量", confirmed_share: "本企业已确认采购份额", reported: "申报能力" };
export const actionLabels = { publish: "发布资料", submit_review: "提交公共审核", approve: "通过公开信息审核", reject: "退回补充资料", withdraw: "撤回发布或审核", delete_draft: "删除未使用草稿" };
export const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
export const permit = (permission: string) => { const [resource, action] = permission.split(":"); return [{ resource, action }]; };
export const destination = (pageId: string, params: Record<string, string> = {}) => ({ coreId: "multimodal", pageId, params });
export const at = (value: string | null | undefined) => shortAt(value);
export const listDestination = (record: Pick<TransportRecord, "enterpriseId" | "kind">) => record.enterpriseId
  ? destination("transport-enterprise", { enterpriseId: record.enterpriseId, kind: record.kind }) : destination("transport-public", { kind: record.kind });
export function TransportStatus({ state }: { state: TransportRecord["state"] }) {
  return <DataTableStatus variant="soft" tone={state === "published" ? "success" : state === "in_review" ? "warning" : "neutral"}>{stateLabels[state]}</DataTableStatus>;
}
export function useTransportNavigation() {
  const host = useCorePageHost();
  return { host, params: host.params ?? {}, can: (permission: string) => host.canAccess("multimodal", permit(permission)),
    navigate: (pageId: string, params: Record<string, string> = {}) => {
      const target = host.pages.get(corePageKey("multimodal", pageId));
      if (!target || !host.canAccess("multimodal", target.definition.permissions)) throw new Error("当前页面不可用");
      host.navigate(resolveCorePageLocation(host.pages, destination(pageId, params)));
    } };
}

/** 返回同一列表时恢复已应用的条件；缓存与原 Core 页面及会话一同失效。 */
export function useMultimodalListState<T>(scope: readonly unknown[], name: string, initial: T) {
  const client = useQueryClient(), key = [...scope, "list-controls", name], identity = JSON.stringify(key);
  const [current, setCurrent] = useState<{ identity: string; value: T }>();
  const value = current?.identity === identity ? current.value : client.getQueryData<T>(key) ?? initial;
  return [value, (next: T) => {
    client.setQueryData<T>(key, () => next);
    setCurrent({ identity, value: next });
  }] as const;
}

// 入口只负责定位，企业资料可见不代表拥有该企业的经营权限。业务请求仍由各自服务核权。
export function EnterpriseEntry({ pageId, render, children }: {
  pageId: string; render: (id: string) => ReactNode; children: ReactNode;
}) {
  const { host, can } = useTransportNavigation(), { request, queryKey } = useCoreRequest();
  const target = host.pages.get(corePageKey("multimodal", pageId));
  const platform = ["platform-operations:read", "supervision:read", "onboarding:review", "onboarding:activate", "onboarding:suspend"].some(permission => can(permission));
  const enabled = !platform && can("enterprise:read") && !!target && host.canAccess("multimodal", target.definition.permissions);
  const scope = useQuery({ queryKey: [...queryKey, "business-entry"], enabled, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      // 忽略列表的搜索、状态、页码。暂停新增的企业仍可有历史业务，不能被当成不存在。
      const [active, suspended] = await Promise.all(["active", "suspended"].map(async state =>
        EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { state, offset: 0, limit: 2 } }))));
      if (active.total + suspended.total !== 1) return null;
      const only = active.total ? active : suspended;
      return only.rows.length === 1 ? only.rows[0].id : null;
    } });
  if (enabled && (scope.isPending || scope.error)) return <CorePage><QueryState loading={scope.isPending} error={scope.error}
    onRetry={() => scope.refetch({ throwOnError: true })}>{null}</QueryState></CorePage>;
  return enabled && scope.data ? <Fragment key={scope.data}>{render(scope.data)}</Fragment> : <>{children}</>;
}

/** 只查询当前人员可读的已开通／暂停企业；支持 Rental 同款列表与 UIArc 卡片视图切换。 */
export function EnterprisePickerList({
  label = "物流企业",
  contact = true,
  statisticsOnly = false,
  actions,
  cardActions,
}: {
  label?: string;
  contact?: boolean;
  statisticsOnly?: boolean;
  actions: (enterprise: Enterprise) => ReactNode;
  cardActions?: (enterprise: Enterprise, afterClose: (operation: () => void) => void) => ReactNode;
}) {
  const { request, queryKey } = useCoreRequest();
  const { page } = useCorePageHost();
  const [filters, setFilters] = useMultimodalListState([...queryKey, page.key], "enterprise-picker", {
    offset: 0, limit: 20, search: "", state: "active" as "active" | "suspended",
  });
  const { offset, limit, state, search } = filters;
  const [input, setInput] = useState(search);
  const applySearch = (value: string) => setFilters({ ...filters, search: value.trim().slice(0, 160), offset: 0 });
  const key = [...queryKey, "enterprises", filters];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", {
    params: { offset, limit, state, search: search || undefined }, signal,
  })) });

  const cardView: ListCard<Enterprise> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.legalName,
    subtitle: row => row.creditCode,
    status: row => (
      <StatusPill tone={row.state === "active" ? "success" : "neutral"}>
        {row.state === "active" ? "已开通" : "暂停新增业务"}
      </StatusPill>
    ),
    body: row => (
      <CardStack>
        {!statisticsOnly && <CardMetaList>
          <CardMetaRow icon={User}>{row.contactName || "未登记联系人"}</CardMetaRow>
          <CardMetaRow icon={Phone} muted>{row.contactPhone || "未登记联系电话"}</CardMetaRow>
        </CardMetaList>}
        <CardDividerRow label="更新时间" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="企业档案">
        <CardFacts items={[
          { label: "统一社会信用代码", value: row.creditCode },
          { label: "企业状态", value: row.state === "active" ? "已开通" : "暂停新增业务" },
          ...(statisticsOnly ? [] : [{ label: "联系人", value: row.contactName || "未登记" },
          { label: "联系电话", value: row.contactPhone || "未登记" }]),
          { label: "建档时间", value: shortAt(row.createdAt) },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => cardActions ? cardActions(row, afterClose) : (
      <div onClick={() => afterClose(() => undefined)}>{actions(row)}</div>
    ),
  };

  return <MultimodalList<Enterprise> query={query} queryKey={key} rowKey="id" caption={label} cardView={cardView}
    pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
    controls={<><SearchField label={`搜索${label}`} placeholder="企业名称或信用代码，回车搜索" value={input}
      onValueChange={value => { setInput(value); if (!value && search) applySearch(""); }} onSearch={applySearch} />
      <ListFilterItem label="企业状态" active={state === "suspended"}><Select aria-label="企业状态" value={state}
        options={[{ value: "active", label: "已开通" }, { value: "suspended", label: "暂停新增业务" }]}
        onChange={(value: "active" | "suspended") => setFilters({ ...filters, state: value, offset: 0 })} /></ListFilterItem>
      {input.trim() !== search && <ListFilterItem kind="action"><Button onClick={() => applySearch(input)}>查询</Button></ListFilterItem>}
    </>}
    columns={[
      { title: label, key: "legalName", ...columnRole.primary(176), render: (_, row) => <DataTableText primary={row.legalName} secondary={!statisticsOnly && !contact ? row.contactName : undefined} /> },
      { title: "统一社会信用代码", dataIndex: "creditCode", ...columnRole.code(152), render: value => <TabularText>{value}</TabularText> },
      ...(contact && !statisticsOnly ? [
        { title: "联系人", dataIndex: "contactName" as const, ...columnRole.compact(84) },
        { title: "联系电话", dataIndex: "contactPhone" as const, ...columnRole.code(120), render: (value: string) => <TabularText>{value || "—"}</TabularText> },
      ] : []),
      { title: "企业状态", key: "state", ...columnRole.status(88), render: (_, row) => <StatusPill tone={row.state === "active" ? "success" : "neutral"}>
        {row.state === "active" ? "已开通" : "暂停新增业务"}</StatusPill> },
      ...(statisticsOnly ? [] : [{ title: "企业管理员", key: "admin", ...columnRole.compact(96), render: (_: unknown, row: Enterprise) => row.administratorId ? "已指定" : "未指定" }]),
      { title: "登记时间", key: "registered", ...columnRole.dateTime(136), render: (_, row) => <TabularText>{shortAt(row.createdAt)}</TabularText> },
      { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(136), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
      { title: "操作", ...columnRole.actions(104), render: (_, row) => <RowActions>{actions(row)}</RowActions> },
    ]} />;
}

/** 服务端列表仅在回车或清空时查询；字段草稿不进入业务请求。 */
export function AppliedListSearch({ label, placeholder, value, onApply, onEdit, maxLength = 160 }: {
  label: string; placeholder: string; value: string; onApply: (value: string) => void; onEdit?: () => void; maxLength?: number;
}) {
  const [input, setInput] = useState(value);
  useEffect(() => { setInput(value); }, [value]);
  const apply = (next: string) => { const search = next.trim().slice(0, maxLength); setInput(search); if (search !== value) onApply(search); };
  return <SearchField label={label} placeholder={`${placeholder}，回车搜索`} value={input}
    onValueChange={next => { setInput(next); onEdit?.(); if (!next && value) onApply(""); }} onSearch={apply} />;
}

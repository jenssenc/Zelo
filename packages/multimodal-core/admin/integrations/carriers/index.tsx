/** 普通连接管理页贡献；中心负责原菜单、路由、权限和包资产注册。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Globe, Layers } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { EnterpriseEntry, EnterprisePickerList } from "../../transport-resources/shared";
import { Alert, CorePage, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, ListFilterItem, Select, type DataTableStatusTone, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { Id } from "../../../src/enterprise-contracts";
import { CarrierConnectionPage, type CarrierConnection } from "../../../src/integrations/carriers/contracts";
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
  StatusPill,
  TabularText,
} from "../../list-ui";
import { CarrierDetailPage } from "./detail";
import { CarrierEditorPage } from "./editor";
import { CarrierMappingPage } from "./mapping";
import { connectionPath, destination, directions, options, permit, states, useCarrierNavigation } from "./shared";

const connectionTone: Record<CarrierConnection["state"], DataTableStatusTone> = {
  draft: "neutral",
  active: "success",
  disabled: "error",
};

function CarrierHomePage() { const { queryKey } = useCoreRequest(); return <Home key={JSON.stringify(queryKey)} />; }
function Home() {
  const { can, navigate } = useCarrierNavigation();
  return <EnterpriseEntry pageId="carrier-enterprise" render={id => <Connections enterpriseId={id} direct />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("carrier-enterprise", { enterpriseId: row.id })}>查看系统连接</RowAction>}
    cardActions={(row, afterClose) => <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("carrier-enterprise", { enterpriseId: row.id }))}>查看系统连接</NativeButton>}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function CarrierEnterprisePage() {
  const { params } = useCarrierNavigation(), { queryKey } = useCoreRequest(); return <Connections key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} />;
}
function Connections({ enterpriseId, direct }: { enterpriseId: string; direct?: boolean }) {
  const { request, queryKey } = useCoreRequest(), { navigate } = useCarrierNavigation(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [state, setState] = useState<string>();
  const key = [...queryKey, "carrier-connections", enterpriseId, state, offset, limit], query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CarrierConnectionPage.parse(await request(connectionPath(enterpriseId), { signal, params: { state, offset, limit } })) });
  const cardView: ListCard<CarrierConnection> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.name,
    subtitle: row => `${row.provider} · ${row.environment === "test" ? "测试环境" : "正式环境"}`,
    status: row => <>
      <StatusPill tone={connectionTone[row.state]}>{states[row.state]}</StatusPill>
      <CardBadge>{directions[row.direction]}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Globe}>来源系统：{row.sourceSystem} · 接口 {row.apiVersion}</CardMetaRow>
          <CardMetaRow icon={ArrowLeftRight} muted>能力 {row.capabilities.length} 项 · 授权域 {row.authorities.length} 项</CardMetaRow>
          <CardMetaRow icon={Layers} muted>连接 v{row.revision} · 映射 v{row.mappingVersion}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="最近更新" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="承运商连接">
        <CardFacts items={[
          { label: "连接名称", value: row.name },
          { label: "服务商", value: row.provider },
          { label: "运行环境", value: row.environment === "test" ? "测试" : "正式" },
          { label: "数据方向", value: directions[row.direction] },
          { label: "来源系统", value: row.sourceSystem },
          { label: "连接状态", value: states[row.state] },
          { label: "版本号", value: `连接 v${row.revision} · 映射 v${row.mappingVersion}` },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" disabled={query.isFetching || Boolean(query.error)} onClick={() => afterClose(() => navigate("carrier-detail", { enterpriseId, connectionId: row.id }))}>查看办理</NativeButton>
    ),
  };
  return <CorePage title="企业承运商连接" actions={[
    ...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("carrier-integrations") }]),
    { id: "standard-webhook", kind: "navigate", label: "标准Webhook核对", slot: "navigation", permissions: permit("carrier-integrations:read"), to: destination("carrier-standard-webhook-entry", { enterpriseId }) },
    { id: "new", kind: "navigate", label: "新建连接草稿", emphasis: "primary", permissions: permit("carrier-integrations:manage"), to: destination("carrier-edit", { enterpriseId, connectionId: "new" }) }
  ]} summary="启用前核当前服务身份、企业关系、静态目标和各业务能力。停用保留原操作及历史引用。">
    <MultimodalList<CarrierConnection> query={query} queryKey={key} rowKey="id" caption="企业承运商连接" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<ListFilterItem label="状态" active={Boolean(state)}><Select aria-label="连接状态" placeholder="全部状态" value={state} allowClear options={options({ draft: states.draft, active: states.active, disabled: states.disabled })} onChange={next => { setState(next); setOffset(0); }} /></ListFilterItem>}
      columns={[
        { title: "连接", key: "name", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={row.name} secondary={`${row.provider} · ${row.environment === "test" ? "测试" : "正式"}`} /> },
        { title: "方向", key: "direction", ...columnRole.compact(92), render: (_, row) => directions[row.direction] },
        { title: "状态", key: "state", ...columnRole.status(100), render: (_, row) => <StatusPill tone={connectionTone[row.state]}>{states[row.state]}</StatusPill> },
        { title: "版本", key: "version", ...columnRole.code(140), render: (_, row) => <TabularText>{`连接 v${row.revision} · 映射 v${row.mappingVersion}`}</TabularText> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction disabled={query.isFetching || Boolean(query.error)} onClick={() => navigate("carrier-detail", { enterpriseId, connectionId: row.id })}>查看办理</RowAction></RowActions> }
      ]} />
  </CorePage>;
}
export function carrierPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "carrier-integrations", path: "/carrier-integrations", title: "承运商连接", permissions: permit("carrier-integrations:read"), component: CarrierHomePage },
    { id: "carrier-enterprise", path: "/carrier-integrations/enterprises/:enterpriseId", title: "企业承运商连接", parent: "carrier-integrations", permissions: permit("carrier-integrations:read"), component: CarrierEnterprisePage },
    { id: "carrier-detail", path: "/carrier-integrations/enterprises/:enterpriseId/:connectionId", title: "连接办理", parent: "carrier-integrations", permissions: permit("carrier-integrations:read"), component: CarrierDetailPage },
    { id: "carrier-edit", path: "/carrier-integrations/enterprises/:enterpriseId/edit/:connectionId", title: "连接草稿", parent: "carrier-integrations", permissions: permit("carrier-integrations:manage"), component: CarrierEditorPage },
    { id: "carrier-mapping", path: "/carrier-integrations/enterprises/:enterpriseId/:connectionId/mappings/:mappingId", title: "对象映射", parent: "carrier-integrations", permissions: permit("carrier-integrations:manage"), component: CarrierMappingPage }
  ];
}

/** 可选租户外部接入管理页；与原第三方配置/消息结果页面共用会话、权限和UIArc。 */
import { useQuery } from "@tanstack/react-query";
import { PlatformSettingReference } from "../../core/BusinessAgent";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Result, Table, Tabs } from "../../components/ui";
import { PageHeading, QueryState } from "../../shell";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { resolveAdminBrandName } from "../../app/branding";
import { hasTenantIntegrationPermission, tenantIntegrationLocation } from "../integrations/integrationAccess";
import { hasTenantMessagingPermission } from "../messaging/messagingAccess";
import { canManageExternalIntegrations, useExternalIntegrationsApi } from "./client";
import { useExternalText } from "./shared";
import { ServiceIdentities } from "./ServiceIdentities";
import { FederationManagement } from "./Federation";
import { Webhooks } from "./Webhooks";
import { ApiDocumentation } from "./ApiDocumentation";
import styles from "./ExternalIntegrations.module.css";

function Connectors() {
  const api = useExternalIntegrationsApi(), runtime = useAdminRuntime(), text = useExternalText(), navigate = useNavigate();
  const session = useAdminSession(), epoch = runtime.currentSessionEpoch();
  const open = (path: string, allowed: (user: typeof session.user) => boolean) => {
    const current = runtime.getSession();
    if (current.sessionVerified && runtime.currentSessionEpoch() === epoch && allowed(current.user)) navigate(path);
  };
  const catalog = useQuery({ queryKey: ["external", runtime.currentSessionEpoch(), "connectors"], queryFn: ({ signal }) => api.connectors(signal), meta: { liveRefresh: false } });
  const labels = { missing_configuration: text("未配置", "Not configured"), disabled: text("已停用", "Disabled"), configured_unverified: text("未完成真实连接检查", "Not verified live"),
    last_check_failed: text("上次检查失败", "Last check failed"), last_check_passed: text("上次真实检查通过", "Last live check passed") };
  return <QueryState loading={catalog.isPending} error={catalog.error} onRetry={() => catalog.refetch()}>
    <Table rowKey={row => row.declaration.id} pagination={false} dataSource={catalog.data?.items ?? []}
      refreshing={catalog.isFetching} onRefresh={() => catalog.refetch({ throwOnError: true })} columns={[
      { title: text("连接器", "Connector"), render: (_, row) => <>{row.declaration.title}<p className={styles.note}>{row.declaration.id} v{row.declaration.version}</p></> },
      { title: text("连接检查", "Connection check"), render: (_, row) => labels[row.state] },
      { title: text("上次检查时间", "Last checked"), render: (_, row) => row.configuration?.lastTestAt ?? "—" },
      { title: text("操作", "Actions"), render: (_, row) => <div className={styles.actions}>
        {hasTenantIntegrationPermission(session.user) && <Button type="link" onClick={() => open(tenantIntegrationLocation({ capability: row.declaration.capability, provider: row.declaration.provider }), hasTenantIntegrationPermission)}>{text("配置与连接检查", "Configure and check connection")}</Button>}
        {row.resultEntry === "tenant_dispatch" && hasTenantMessagingPermission(session.user, "system:integration:manage") && <Button type="link" onClick={() => open("/tenant/dispatch", user => hasTenantMessagingPermission(user, "system:integration:manage"))}>{text("查看投递结果", "Read delivery results")}</Button>}</div> }
    ]} />
  </QueryState>;
}
export function ExternalIntegrationsPage({ sections = ["services", "webhooks", "connectors", "api", "federation"] }:
  { sections?: readonly ("services" | "webhooks" | "connectors" | "api" | "federation")[] } = {}) {
  const session = useAdminSession(), runtime = useAdminRuntime(), text = useExternalText(), [search, setSearch] = useSearchParams();
  if (!session.sessionVerified || !canManageExternalIntegrations(session.user)) return <Result status="403" title={text("需要本租户集成管理权限", "Tenant integration management permission required")} />;
  const tabs = [{ key: "services", label: text("服务身份", "Service identities") }, { key: "webhooks", label: "Webhook" },
    { key: "connectors", label: text("连接器", "Connectors") }, { key: "api", label: text("接口文档", "API documentation") }, { key: "federation", label: text("企业登录", "Enterprise sign-in") }]
    .filter(tab => sections.some(section => section === tab.key));
  const view = tabs.some(tab => tab.key === search.get("view")) ? search.get("view")! : tabs[0]?.key;
  return <div className={styles.stack} key={runtime.currentSessionEpoch()}><PageHeading brandName={resolveAdminBrandName(session.tenant, session.user)} title={text("外部系统接入", "External integrations")} />
    {tabs.length > 1 && <Tabs activeKey={view} items={tabs} onChange={key => setSearch({ view: key })} />}
    {view && <div data-agent-reference-scope=""><PlatformSettingReference id={view} revision="integration-section-v1"
      label={tabs.find(tab => tab.key === view)!.label} /></div>}
    {view === "services" ? <ServiceIdentities /> : view === "webhooks" ? <Webhooks /> : view === "connectors" ? <Connectors /> : view === "api" ? <ApiDocumentation /> : view === "federation" ? <FederationManagement /> : null}
  </div>;
}

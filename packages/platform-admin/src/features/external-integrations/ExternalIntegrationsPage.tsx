/** 可选租户外部接入管理页；与原第三方配置/消息结果页面共用会话、权限和UIArc。 */
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Info, Mail, Plug, SlidersHorizontal, Unplug } from "lucide-react";
import { PlatformSettingReference } from "../../core/BusinessAgent";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, DataTableStatus, DataTableText, EmptyScene, Result, Table, Tabs, type DataTableStatusTone } from "../../components/ui";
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

const CONNECTOR_TONE: Record<string, DataTableStatusTone> = {
  last_check_passed: "success",
  last_check_failed: "error",
  configured_unverified: "warning",
  missing_configuration: "neutral",
  disabled: "neutral",
};

function Connectors() {
  const api = useExternalIntegrationsApi(), runtime = useAdminRuntime(), text = useExternalText(), navigate = useNavigate();
  const session = useAdminSession(), epoch = runtime.currentSessionEpoch();
  const open = (path: string, allowed: (user: typeof session.user) => boolean) => {
    const current = runtime.getSession();
    if (current.sessionVerified && runtime.currentSessionEpoch() === epoch && allowed(current.user)) navigate(path);
  };
  const catalog = useQuery({ queryKey: ["external", runtime.currentSessionEpoch(), "connectors"], queryFn: ({ signal }) => api.connectors(signal), meta: { liveRefresh: false } });
  const labels: Record<string, string> = {
    missing_configuration: text("未配置", "Not configured"),
    disabled: text("已停用", "Disabled"),
    configured_unverified: text("未完成真实连接检查", "Not verified live"),
    last_check_failed: text("上次检查失败", "Last check failed"),
    last_check_passed: text("上次检查通过", "Last live check passed"),
  };
  const rows = catalog.data?.items ?? [];
  return <QueryState loading={catalog.isPending} error={catalog.error} onRetry={() => catalog.refetch()}>
    <div className={styles.stack}>
      <div className={styles.sectionBar}>
        <div className={styles.sectionTitle}>
          <h3>{text("已装配连接器", "Installed connectors")}</h3>
          <span>{text(`当前企业可见 ${rows.length} 项`, `${rows.length} visible for current tenant`)}</span>
        </div>
      </div>
      <Table rowKey={row => row.declaration.id} pagination={false} dataSource={rows}
        refreshing={catalog.isFetching} onRefresh={() => catalog.refetch({ throwOnError: true })}
        locale={{ emptyText: <EmptyScene compact scene="empty" title={text("当前尚未装配外部连接器", "No installed connectors")} /> }}
        columns={[
          {
            title: text("连接器", "Connector"),
            render: (_, row) => {
              const isMail = row.declaration.capability === "email" || /smtp|mail/i.test(row.declaration.id);
              return <div className={styles.identityCell}>
                <span className="uxd-symbol" aria-hidden="true">{isMail ? <Mail size={16} /> : <Plug size={16} />}</span>
                <DataTableText primary={row.declaration.title} secondary={`${row.declaration.id} · v${row.declaration.version}`} />
              </div>;
            }
          },
          {
            title: text("连接检查", "Connection check"),
            render: (_, row) => <DataTableStatus variant="soft" tone={CONNECTOR_TONE[row.state] ?? "neutral"}>
              {labels[row.state] ?? row.state}
            </DataTableStatus>
          },
          { title: text("上次检查时间", "Last checked"), render: (_, row) => row.configuration?.lastTestAt ?? "—" },
          {
            title: text("操作", "Actions"),
            render: (_, row) => <div className={styles.actions}>
              {hasTenantIntegrationPermission(session.user) && <Button type="link" style={{ paddingInline: 0 }}
                onClick={() => open(tenantIntegrationLocation({ capability: row.declaration.capability, provider: row.declaration.provider }), hasTenantIntegrationPermission)}>
                <span>{text("配置与连接检查", "Configure and check")}</span><ArrowUpRight size={13} aria-hidden="true" />
              </Button>}
              {row.resultEntry === "tenant_dispatch" && hasTenantMessagingPermission(session.user, "system:integration:manage") && <Button type="link" style={{ paddingInline: 0 }}
                onClick={() => open("/tenant/dispatch", user => hasTenantMessagingPermission(user, "system:integration:manage"))}>
                <span>{text("查看投递结果", "Delivery results")}</span><ArrowUpRight size={13} aria-hidden="true" />
              </Button>}
            </div>
          }
        ]} />
      <section className={styles.flowCard} aria-label={text("从连接到投递", "From connection to delivery")}>
        <h4>{text("从连接到投递", "From connection to delivery")}</h4>
        <div className={styles.flowSteps}>
          <div className={styles.flowStep}>
            <span className="uxd-symbol" aria-hidden="true"><SlidersHorizontal size={16} /></span>
            <div>
              <strong>{text("核对配置", "Verify configuration")}</strong>
              <span>{text("检查邮箱、协议与发件人。", "Review mailbox, protocol and sender.")}</span>
            </div>
          </div>
          <ArrowRight size={16} className={styles.flowArrow} aria-hidden="true" />
          <div className={styles.flowStep}>
            <span className="uxd-symbol" data-tone="violet" aria-hidden="true"><Unplug size={16} /></span>
            <div>
              <strong>{text("连接检查", "Connection check")}</strong>
              <span>{text("上次通过仅代表当时连接正常。", "A prior pass reflects connectivity at that time only.")}</span>
            </div>
          </div>
          <ArrowRight size={16} className={styles.flowArrow} aria-hidden="true" />
          <div className={styles.flowStep}>
            <span className="uxd-symbol" data-tone="success" aria-hidden="true"><Mail size={16} /></span>
            <div>
              <strong>{text("查看寄件记录", "Read dispatch logs")}</strong>
              <span>{text("按每次发送的结果核对。", "Verify each delivery against its original record.")}</span>
            </div>
          </div>
        </div>
      </section>
      <p className={styles.footerHint}><Info size={14} aria-hidden="true" /><span>{text("更新服务配置请回到原第三方服务。", "Return to Third-party services to modify provider settings.")}</span></p>
    </div>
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
  const openApiDocs = tabs.some(tab => tab.key === "api") ? () => setSearch({ view: "api" }) : undefined;
  return <div className={styles.stack} key={runtime.currentSessionEpoch()}><PageHeading brandName={resolveAdminBrandName(session.tenant, session.user)} title={text("外部系统接入", "External integrations")} />
    {tabs.length > 1 && <Tabs className="uxd-section-tabs" activeKey={view} items={tabs} onChange={key => setSearch({ view: key })} />}
    {view && <div data-agent-reference-scope=""><PlatformSettingReference id={view} revision="integration-section-v1"
      label={tabs.find(tab => tab.key === view)!.label} /></div>}
    {view === "services" ? <ServiceIdentities onOpenApiDocs={openApiDocs} /> : view === "webhooks" ? <Webhooks /> : view === "connectors" ? <Connectors /> : view === "api" ? <ApiDocumentation /> : view === "federation" ? <FederationManagement /> : null}
  </div>;
}

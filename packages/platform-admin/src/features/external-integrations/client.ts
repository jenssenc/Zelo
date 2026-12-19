/** 外部接入页面只消费原会话和正式窄合同。写入不自动刷新重发，凭据不进入查询缓存。 */
import { useMemo } from "react";
import type { AuthUser } from "@rental-os/platform-contracts";
import { SERVICE_IDENTITIES_PATH, SERVICE_IDENTITIES_PERMISSION, type ServiceIdentityCatalog, type ServiceIdentityPage,
  type ServiceIdentitySummary, type ServiceCredentialIssued } from "@rental-os/platform-contracts/service-identities";
import { FEDERATION_PATH, FEDERATION_MANAGEMENT_PATH, type FederationOverview, type FederationBindings,
  type FederationProviderSummary, type FederationLoginPolicy, type FederationBrowserStart, type FederationDiscovery } from "@rental-os/platform-contracts/federation";
import { WEBHOOK_MANAGEMENT_PATH, type WebhookOverview, type WebhookConnectionSummary, type WebhookDeliverySummary,
  type WebhookReceiptSummary, type WebhookPage } from "@rental-os/platform-contracts/external-webhooks";
import { CONNECTORS_PATH, type ConnectorDiscovery } from "@rental-os/platform-contracts/connectors";
import type { ServiceIdentityDefinition, ServiceOperationScope } from "@rental-os/core-contracts/service-identities";
import type { FederationProviderDefinition } from "@rental-os/core-contracts/federation";
import type { WebhookConnectionDefinition } from "@rental-os/core-contracts/external-webhooks";
import type { ConnectorDeclaration } from "@rental-os/core-contracts/connectors";
import { useAdminRuntime, type AdminRuntime } from "../../runtime";

export const EXTERNAL_INTEGRATIONS_PATH = "/settings/external-integrations";
export type ServiceRow = ServiceIdentitySummary<ServiceOperationScope>;
export type WebhookRow = WebhookConnectionSummary<WebhookConnectionDefinition>;
export type SigningKey = { id: string; secret: string; display: "once" };
export function canManageExternalIntegrations(user?: AuthUser) {
  const member = user?.tenantMembership;
  return Boolean(member && !user?.isSaasAdmin && member.dataScope === "all"
    && (member.permissions.includes("*") || member.permissions.includes(SERVICE_IDENTITIES_PERMISSION)));
}
export function createExternalIntegrationsApi(request: AdminRuntime["request"]) {
  const read = <T,>(path: string, signal?: AbortSignal, cursor?: string) => request<T>(path, { signal, params: cursor ? { cursor } : undefined });
  const write = <T,>(path: string, data: unknown = {}, method: "post" | "put" = "post") => request<T>(path, { method, data, retryAuthentication: false });
  const sid = (id: string) => `${SERVICE_IDENTITIES_PATH}/${encodeURIComponent(id)}`;
  const wid = (id: string) => `${WEBHOOK_MANAGEMENT_PATH}/${encodeURIComponent(id)}`;
  const fid = (id: string) => `${FEDERATION_MANAGEMENT_PATH}/${encodeURIComponent(id)}`;
  return {
    services: (signal?: AbortSignal, cursor?: string) => read<ServiceIdentityPage<ServiceOperationScope>>(SERVICE_IDENTITIES_PATH, signal, cursor),
    serviceCatalog: (signal?: AbortSignal) => read<ServiceIdentityCatalog>(`${SERVICE_IDENTITIES_PATH}/catalog`, signal),
    createService: (definition: ServiceIdentityDefinition) => write<ServiceCredentialIssued<ServiceOperationScope>>(SERVICE_IDENTITIES_PATH, definition),
    updateService: (row: ServiceRow, definition: ServiceIdentityDefinition) => write<ServiceRow>(sid(row.id), { ...definition, revision: row.revision }, "put"),
    rotateService: (row: ServiceRow, expiresAt: string, overlapSeconds: number) => write<ServiceCredentialIssued<ServiceOperationScope>>(`${sid(row.id)}/rotate`, { revision: row.revision, expiresAt, overlapSeconds }),
    revokeService: (row: ServiceRow) => write(`${sid(row.id)}/revoke`, { revision: row.revision }),
    restoreService: (row: ServiceRow, expiresAt: string) => write<ServiceCredentialIssued<ServiceOperationScope>>(`${sid(row.id)}/restore`, { revision: row.revision, expiresAt }),
    federation: (signal?: AbortSignal) => read<FederationOverview>(FEDERATION_MANAGEMENT_PATH, signal),
    bindings: (signal?: AbortSignal, cursor?: string) => read<FederationBindings>(`${FEDERATION_MANAGEMENT_PATH}/bindings`, signal, cursor),
    saveFederation: (definition: FederationProviderDefinition, row?: FederationProviderSummary) => row
      ? write<FederationProviderSummary>(fid(row.id), { definition, revision: row.revision }, "put")
      : write<FederationProviderSummary>(FEDERATION_MANAGEMENT_PATH, definition),
    enableFederation: (row: FederationProviderSummary, enabled: boolean) => write(`${fid(row.id)}/${enabled ? "enable" : "disable"}`, { revision: row.revision }),
    saveLoginPolicy: (policy: FederationLoginPolicy) => write<FederationLoginPolicy>(`${FEDERATION_MANAGEMENT_PATH}/policy`, policy),
    bindingAction: (id: string, revision: number, action: "revoke" | "restore") => write(`${FEDERATION_MANAGEMENT_PATH}/bindings/${encodeURIComponent(id)}/${action}`, { revision }),
    startBinding: (providerId: string) => write<FederationBrowserStart>(`${FEDERATION_PATH}/bind`, { providerId }),
    memberLoginProviders: (signal?: AbortSignal) => read<FederationDiscovery>(`${FEDERATION_PATH}/providers`, signal),
    discoverSocialLogin: (tenantCode: string, signal?: AbortSignal) => request<FederationDiscovery>(`${FEDERATION_PATH}/tenant/${encodeURIComponent(tenantCode)}/discover`,
      { method: "post", data: {}, signal, retryAuthentication: false }),
    startSocialLogin: (tenantCode: string, providerId: string, signal?: AbortSignal) => request<FederationBrowserStart>(`${FEDERATION_PATH}/tenant/${encodeURIComponent(tenantCode)}/start`,
      { method: "post", data: { providerId }, signal, retryAuthentication: false }),
    discoverFederation: (tenantCode: string) => write<FederationDiscovery>(`${FEDERATION_PATH}/discover`, { tenantCode }),
    startFederation: (tenantCode: string, providerId: string) => write<FederationBrowserStart>(`${FEDERATION_PATH}/start`, { tenantCode, providerId }),
    webhooks: (signal?: AbortSignal) => read<WebhookOverview<WebhookConnectionDefinition>>(WEBHOOK_MANAGEMENT_PATH, signal),
    saveWebhook: (definition: WebhookConnectionDefinition, row?: WebhookRow) => write<{ connection: WebhookRow; signingKey: SigningKey }>(row ? wid(row.id) : WEBHOOK_MANAGEMENT_PATH,
      { ...definition, ...(row ? { revision: row.revision } : {}) }, row ? "put" : "post"),
    enableWebhook: (row: WebhookRow, enabled: boolean) => write(`${wid(row.id)}/enabled`, { revision: row.revision, enabled }),
    rotateWebhook: (row: WebhookRow, overlapSeconds: number) => write<{ key: SigningKey }>(`${wid(row.id)}/rotate`, { revision: row.revision, overlapSeconds }),
    importWebhookKey: (row: WebhookRow, overlapSeconds: number, key: { id: string; secret: string }) => write(`${wid(row.id)}/import-key`, { revision: row.revision, overlapSeconds, key }),
    deliveries: (signal?: AbortSignal, cursor?: string) => read<WebhookPage<WebhookDeliverySummary>>(`${WEBHOOK_MANAGEMENT_PATH}/deliveries`, signal, cursor),
    receipts: (signal?: AbortSignal, cursor?: string) => read<WebhookPage<WebhookReceiptSummary>>(`${WEBHOOK_MANAGEMENT_PATH}/receipts`, signal, cursor),
    advanceWebhooks: () => write<{ claimed: number }>(`${WEBHOOK_MANAGEMENT_PATH}/advance`, { limit: 10 }),
    reconcileWebhook: (id: string) => write(`${WEBHOOK_MANAGEMENT_PATH}/deliveries/${encodeURIComponent(id)}/reconcile`),
    processWebhook: (id: string) => write(`${WEBHOOK_MANAGEMENT_PATH}/receipts/${encodeURIComponent(id)}/process`),
    connectors: (signal?: AbortSignal) => read<{ items: ConnectorDiscovery<ConnectorDeclaration>[] }>(CONNECTORS_PATH, signal)
  };
}
export function useExternalIntegrationsApi() { const runtime = useAdminRuntime(); return useMemo(() => createExternalIntegrationsApi(runtime.request), [runtime]); }

/** Selected tenant settings use the original editor and the public host's verified session. */
import { useEffect, useMemo, useState } from 'react';
import { canManagePublicResource } from "@rental-os/platform-admin/access/permissions";
import { AI_PROVIDER_DIRECTORY, AI_PROVIDER_DISCOVERY_RESULT_SCHEMA, type AiProviderDiscoveryResultDraft } from '@rental-os/platform-contracts/ai-provider-discovery';
import { validateAiLeafSchemaValue } from '@rental-os/platform-contracts/ai-gateway';
import type { AdminRuntime } from "@rental-os/platform-admin/runtime";
import { PageHeading, resolveAdminBrandName } from "@rental-os/platform-admin/shell";
import { ActionButton, Alert, AnimatedIcon } from "@rental-os/platform-admin/ui";
import { useAiManagementLocale } from "./ai-native/management-locale";
import { AiAdminHostProvider, createAiAdminHost, useAiAdminHost } from "./host";
import { createAiSettingsRequest } from './platform-model-settings/request';
import { usePlatformModelRuntime } from "./platform-model-settings/model-runtime";
import { TenantSettingsEditor } from "./tenant-model-settings/TenantSettingsEditor";
import { AiServiceSettingsCard } from "./tenant-model-settings/AiServiceSettingsCard";

/** Read only the host's own permission receipt on mount. Supplier I/O requires a separate action. */
function TenantDirectorySetup({ tenantId, owner }: { tenantId: string; owner: string }) {
  const { t } = useAiManagementLocale();
  const host = useAiAdminHost();
  const request = useMemo(() => createAiSettingsRequest(host), [host]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'checking' | 'ready' | 'failed'>('checking');
  useEffect(() => {
    if (!window.isSecureContext) return;
    const controller = new AbortController();
    setState('checking');
    void request<{ mode: string }>(AI_PROVIDER_DIRECTORY.access, {
      audience: 'tenant', permission: AI_PROVIDER_DIRECTORY.permission, write: false
    }, { method: 'get', signal: controller.signal, headers: { 'Cache-Control': 'no-store' } }).then(value => {
      if (!controller.signal.aborted) setState(value?.mode === AI_PROVIDER_DIRECTORY.mode ? 'ready' : 'failed');
    }, () => { if (!controller.signal.aborted) setState('failed'); });
    return () => controller.abort();
  }, [request, attempt]);
  if (!window.isSecureContext) return <Alert type="warning" title={t('请通过 HTTPS 或本机 localhost 打开模型目录。')} />;
  if (state === 'checking') return <p role="status">{t('正在核对模型目录权限…')}</p>;
  if (state === 'failed') return <>
    <Alert type="warning" title={t('暂时无法确认模型目录权限，请检查登录状态和服务。')} />
    <ActionButton label={t('重新核对')} variant="secondary" onAction={async () => setAttempt(value => value + 1)} />
  </>;
  return <AiServiceSettingsCard preparationOnly configId={tenantId} contextIdentity={owner} expectedRevision={0}
    onDirectoryRead={async (input, signal) => {
      const result = await request<AiProviderDiscoveryResultDraft>(AI_PROVIDER_DIRECTORY.models,
        { audience: 'tenant', permission: AI_PROVIDER_DIRECTORY.permission, write: true },
        { method: 'post', signal, data: input, timeout: 16000, headers: { 'Cache-Control': 'no-store' } });
      if (!validateAiLeafSchemaValue(AI_PROVIDER_DISCOVERY_RESULT_SCHEMA, result, {})) throw Error('AI_INVALID_RESPONSE');
      return result;
    }} />;
}

function PublicTenantModelSettingsPage({ preparationOnly, directory }: { preparationOnly: boolean; directory: boolean }) {
  const { t } = useAiManagementLocale();
  const { auth, tenantIdentity, currentSessionEpoch } = usePlatformModelRuntime();
  const tenantId = auth.tenant?.tenantId, identity = tenantIdentity();
  const allowed = auth.sessionVerified && auth.authenticated && (preparationOnly || auth.currentWorkspaceId === undefined)
    && Boolean(auth.user?.id) && !auth.user?.isSaasAdmin && auth.hasPermission("system:params:manage");
  const owner = JSON.stringify([identity, currentSessionEpoch()]);
  return <>
    <PageHeading brandName={resolveAdminBrandName(auth.tenant, auth.user)} icon={<AnimatedIcon name="ai" />} title={t("供应商与模型")} />
    {!allowed || !tenantId ? <Alert type="warning" title={t("当前没有管理 AI 设置的权限。")} />
      : directory ? <TenantDirectorySetup key={owner} tenantId={tenantId} owner={owner} />
      : preparationOnly
        ? <AiServiceSettingsCard key={owner} preparationOnly configId={tenantId} contextIdentity={owner} expectedRevision={0} />
        : <TenantSettingsEditor key={owner} tenantId={tenantId} identity={identity} scope="tenant" />}
  </>;
}

export function createPublicTenantModelSettingsPage(runtime: AdminRuntime, { preparationOnly = false, directory = false }: { preparationOnly?: boolean; directory?: boolean } = {}) {
  if (directory && !preparationOnly) throw Error('Directory setup requires the unconfigured host');
  const host = createAiAdminHost({ runtime, getSession: () => {
    const state = runtime.getSession();
    return { ...state, authenticated: state.sessionVerified && Boolean(state.user),
      hasPermission: permission => canManagePublicResource(state.user, "tenant", permission) };
  } });
  return function SelectedPublicTenantModelSettingsPage() {
    return <AiAdminHostProvider host={host}><PublicTenantModelSettingsPage preparationOnly={preparationOnly} directory={directory} /></AiAdminHostProvider>;
  };
}

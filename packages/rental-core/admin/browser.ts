/** 一个 Rental Web 宿主一份 Zustand 会话、刷新运输与公共 QueryClient。
 * 原后台可传入既有缓存。独立后台通过同一工厂创建，业务身份只采纳原服务端响应。 */
import { createPublicBootstrapReader } from "@rental-os/platform-admin/runtime";
import { createRentalClientChannelApi } from "./channels/client";
import type { ApiResult, ChangePasswordRequest, LoginRequest, ResetLocalDemoPasswordResult } from "@rental-os/platform-contracts";
import type { LoginResponse } from "@rental-os/rental-core/auth-contracts";
import { createAdminSessionQueries, type AdminRuntime } from "@rental-os/platform-admin/runtime";
import { createRentalAdminSessionApi } from "./browser-api";
import { createRentalAdminAuthStore } from "./browser-auth-store";
import { credentials, createRentalAdminHttpClient } from "./browser-http";

export interface RentalBrowserAdminSessionOptions {
  baseURL: string;
  /** 原本机开发快捷入口，正式宿主默认不展示；服务端仍校验原环境和权限。 */
  loginDevelopment?: boolean;
  /** 与同一宿主的正式联邦模块一起选装。 */
  federation?: boolean;
  queries?: ReturnType<typeof createAdminSessionQueries>;
}

export function createRentalBrowserAdminSession(options: RentalBrowserAdminSessionOptions) {
  const queries = options.queries ?? createAdminSessionQueries(
    () => Boolean(credentials.access()),
  );
  const transport = createRentalAdminHttpClient(options.baseURL, queries);
  const api = createRentalAdminSessionApi(transport.request, transport.revokeSession);
  // 登录前只读网址租户的公开品牌；不携带旧会话凭据、不触发刷新。
  const publicChannel = createRentalClientChannelApi(createPublicBootstrapReader(options.baseURL));
  const federationRequest = async (path: string, data: unknown) => {
    const base = new URL(options.baseURL, window.location.href);
    if (!options.federation || base.origin !== window.location.origin || base.username || base.password || base.search || base.hash
      || base.pathname.replace(/\/$/u, "") !== "/api") throw new Error("federation_requires_same_origin_api");
    // 保留迟到回执供原store撤销孤儿会话；不自动刷新或重派exchange。
    return (await transport.http.request<ApiResult<LoginResponse>>({ url: path,
      method: "post", data, withCredentials: true, signal: new AbortController().signal, ...({ _authRetry: true } as object) })).data.data;
  };
  const auth = createRentalAdminAuthStore({ api, queries, onSessionRefreshed: transport.onSessionRefreshed,
    federation: options.federation ? {
      exchange: tenantCode => {
        if (tenantCode !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(tenantCode)) return Promise.reject(new Error("federation_tenant_invalid"));
        return federationRequest(tenantCode ? `/auth/federation/tenant/${encodeURIComponent(tenantCode.toLowerCase())}/exchange` : "/auth/federation/exchange", {});
      },
      recover: input => federationRequest("/auth/federation/recovery", input)
    } : undefined });
  const { useAuthStore } = auth;
  const subscribe = (listener: () => void) => useAuthStore.subscribe(listener);
  const runtime: AdminRuntime = {
    getSession: useAuthStore.getState,
    subscribe,
    currentSessionEpoch: queries.currentSessionEpoch,
    currentSessionSignal: queries.currentSessionSignal,
    request: transport.request,
  };

  return {
    ...queries,
    ...transport,
    federation: auth.federation,
    api,
    apiBaseURL: options.baseURL,
    loginDisplay: { apiAssetOrigin: transport.apiAssetOrigin, loadTenantBrand: publicChannel.getPublicBootstrap,
      development: options.loginDevelopment ? {
        accounts: [
          { label: "演示香港租户管理员", tenantCode: "demo", account: "admin" },
          { label: "演示深圳租户管理员", tenantCode: "demo2", account: "admin" },
          { label: "SaaS 平台管理员", tenantCode: "platform", account: "admin" },
        ],
        resetPassword: (data: { password: string }) => transport.request<ResetLocalDemoPasswordResult>("/auth/development/reset-demo-password", { method: "post", data, retryAuthentication: false }),
      } : undefined,
    },
    useAuthStore,
    runtime,
    getSnapshot: useAuthStore.getState,
    subscribe,
    bootstrap: () => useAuthStore.getState().bootstrap(),
    login: (input: LoginRequest) => useAuthStore.getState().login(input.tenantCode, input.account, input.password),
    changePassword: (input: ChangePasswordRequest) => useAuthStore.getState().changePassword(input.currentPassword, input.newPassword),
    signOut: () => useAuthStore.getState().logout(),
    invalidateBusinessScope() {
      queries.clearSessionQueryCache();
      useAuthStore.setState({});
    },
    dispose() {
      auth.dispose();
      queries.clearSessionQueryCache();
    },
  };
}

export type RentalBrowserAdminSession = ReturnType<typeof createRentalBrowserAdminSession>;

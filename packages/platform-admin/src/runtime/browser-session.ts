/** 无行业浏览器会话。只有原登录/刷新/上下文响应验证主体；本地 storage 变化立即失效并重读。
 * 缓存围栏先于主体切换，不把取消当业务回滚。宿主销毁必须释放 storage 监听。 */
import type { ChangePasswordRequest, LoginRequest, PlatformLoginResponse, PlatformSessionContextResponse } from "@rental-os/platform-contracts";
import type { AdminRuntime, AdminSessionSnapshot } from "./index";
import { createAdminHttpClient } from "./browser-http";
import { createAdminSessionQueries } from "./session-queries";
import { clearFederationReturn } from "./federation-return";

interface BrowserSessionSnapshot extends AdminSessionSnapshot {
  ready: boolean;
  verificationError?: unknown;
  expired?: boolean;
}

export function createBrowserAdminSession({ baseURL, storageKey, federation = false }: { baseURL: string; storageKey: string; federation?: boolean }) {
  const accessKey = `${storageKey}:access`, refreshKey = `${storageKey}:refresh`;
  let state: BrowserSessionSnapshot = { ready: false, sessionVerified: false };
  const listeners = new Set<() => void>();
  const queries = createAdminSessionQueries(() => Boolean(localStorage.getItem(accessKey)));
  let verification: Promise<void> | undefined;
  let disposed = false, federatedAttempt: Promise<PlatformLoginResponse> | undefined;
  const emit = (next: BrowserSessionSnapshot) => { state = next; for (const listener of listeners) listener(); };
  const token = () => localStorage.getItem(accessKey) ?? undefined;
  const refreshToken = () => localStorage.getItem(refreshKey) ?? undefined;
  function clear(expired = false) {
    if (federation) clearFederationReturn();
    queries.clearSessionQueryCache();
    localStorage.removeItem(accessKey); localStorage.removeItem(refreshKey);
    emit({ ready: true, sessionVerified: false, expired });
  }
  function authority(context: PlatformSessionContextResponse | BrowserSessionSnapshot) {
    const user = context.user;
    return JSON.stringify([context.tenant?.tenantId, user?.id, user?.scope, user?.roleIds, user?.permissions,
      user?.isPlatformAdmin, user?.isSaasAdmin, user?.dataScope, user?.locationScope, user?.organizationId,
      user?.tenantMembership, user?.mustChangePassword]);
  }
  function accept(context: PlatformSessionContextResponse, receipt?: PlatformLoginResponse) {
    if (authority(state) !== authority(context)) queries.clearSessionQueryCache();
    if (receipt) { localStorage.setItem(accessKey, receipt.accessToken); localStorage.setItem(refreshKey, receipt.refreshToken); }
    emit({ ready: true, sessionVerified: true, tenant: context.tenant, user: context.user });
  }
  const transport = createAdminHttpClient<PlatformLoginResponse>({ baseURL, refreshLockName: `${storageKey}:refresh`, session: {
    accessToken: token, refreshToken, tenant: () => state.sessionVerified ? state.tenant : undefined,
    currentSessionEpoch: queries.currentSessionEpoch, currentSessionSignal: queries.currentSessionSignal,
    commitRefresh: receipt => accept(receipt, receipt), expire: () => clear(true)
  } });
  const runtime: AdminRuntime = {
    getSession: () => state,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    currentSessionEpoch: queries.currentSessionEpoch, currentSessionSignal: queries.currentSessionSignal,
    request: transport.request
  };
  function bootstrap() {
    if (verification) return verification;
    if (!token()) { emit({ ready: true, sessionVerified: false }); return Promise.resolve(); }
    const epoch = queries.currentSessionEpoch(), original = token();
    const pending = (async () => {
      try {
        const context = await transport.request<PlatformSessionContextResponse>("/auth/session-context");
        if (epoch !== queries.currentSessionEpoch() || original !== token()) return;
        accept(context);
      } catch (error) {
        if (epoch !== queries.currentSessionEpoch() || original !== token()) return;
        emit({ ready: true, sessionVerified: false, verificationError: error });
      }
    })();
    const attempt = pending.finally(() => { if (verification === attempt) verification = undefined; });
    verification = attempt;
    return attempt;
  }
  async function login(input: LoginRequest) {
    if (federation) clearFederationReturn();
    const epoch = queries.currentSessionEpoch();
    const result = await transport.request<PlatformLoginResponse>("/auth/login", { method: "post", data: input });
    if (epoch !== queries.currentSessionEpoch()) throw new DOMException("会话已变化，请重新登录", "AbortError");
    queries.clearSessionQueryCache(); accept(result, result);
    return result;
  }
  async function changePassword(input: ChangePasswordRequest) {
    const epoch = queries.currentSessionEpoch();
    const result = await transport.request<PlatformLoginResponse>("/auth/change-password", { method: "post", data: input, retryAuthentication: false });
    if (epoch !== queries.currentSessionEpoch()) throw new DOMException("会话已变化，请核对原密码操作结果", "AbortError");
    queries.clearSessionQueryCache(); accept(result, result);
  }
  async function signOut() {
    const original = refreshToken();
    // 撤销使用原刷新凭证和独立请求，不被本地退出清缓存当场取消。
    const pending = original ? transport.revokeSession(original) : Promise.resolve();
    clear(); await pending;
  }
  /** 仅固定同源联邦入口可交原Auth回执；不接受页面提供的token或任意登录URL。
   * 原request在epoch变化时先丢响应，此处保留成功回执以撤销迟到孤儿，绝不写入新身份。 */
  function federationLogin(path: string, input: unknown, signal?: AbortSignal, tenantCode?: string) {
    if (disposed || !federation) return Promise.reject(new Error("federation_not_enabled"));
    if (signal?.aborted) return Promise.reject(new DOMException("联邦操作已取消", "AbortError"));
    const api = new URL(baseURL, window.location.href);
    if (api.origin !== window.location.origin || api.username || api.password || api.search || api.hash
      || api.pathname.replace(/\/$/u, "") !== "/api") return Promise.reject(new Error("federation_requires_same_origin_api"));
    if (federatedAttempt) return Promise.reject(new Error("federation_already_pending"));
    const epoch = queries.currentSessionEpoch(), access = token(), refresh = refreshToken();
    const pending = (async () => {
      // 不绑定会话AbortSignal：退出仍须接收可得的原响应并撤销它；网络失应答保持unknown。
      const response = await transport.http.request<{ data: PlatformLoginResponse }>({ url: path,
        method: "post", data: input, withCredentials: true, signal: new AbortController().signal,
        ...({ _authRetry: true } as object) });
      const result = response.data.data;
      if (disposed || signal?.aborted || epoch !== queries.currentSessionEpoch() || access !== token() || refresh !== refreshToken()) {
        if (typeof result?.refreshToken === "string" && result.refreshToken) await transport.revokeSession(result.refreshToken);
        throw new DOMException("联邦响应已失效，原会话未采用此身份", "AbortError");
      }
      if (!result?.accessToken || !result.refreshToken || !result.user || !result.tenant
        || tenantCode && result.tenant.tenantCode !== tenantCode) {
        if (typeof result?.refreshToken === "string" && result.refreshToken) await transport.revokeSession(result.refreshToken);
        throw new Error("federation_session_response_invalid");
      }
      queries.clearSessionQueryCache(); accept(result, result); return result;
    })();
    const attempt = pending.finally(() => { if (federatedAttempt === attempt) federatedAttempt = undefined; });
    federatedAttempt = attempt; return attempt;
  }
  function stored(event: StorageEvent) {
    if (event.key !== null && event.key !== accessKey && event.key !== refreshKey) return;
    if (federation) clearFederationReturn();
    queries.clearSessionQueryCache(); verification = undefined;
    emit({ ready: false, sessionVerified: false });
    void bootstrap();
  }
  /** 同步采用宿主验证后的业务范围后调用；清旧请求/缓存并通知路由，不改变公共身份或凭据。 */
  function invalidateBusinessScope() {
    queries.clearSessionQueryCache();
    emit({ ...state });
  }
  window.addEventListener("storage", stored);
  return { apiBaseURL: baseURL, runtime, ...queries, getSnapshot: () => state, subscribe: runtime.subscribe,
    bootstrap, login, changePassword, signOut, invalidateBusinessScope,
    federation: federation ? {
      exchange: (signal?: AbortSignal, tenantCode?: string) => {
        if (tenantCode !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(tenantCode)) return Promise.reject(new Error("federation_tenant_invalid"));
        const code = tenantCode?.toLowerCase();
        return federationLogin(code ? `/auth/federation/tenant/${encodeURIComponent(code)}/exchange` : "/auth/federation/exchange", {}, signal, code);
      },
      recover: (input: LoginRequest, signal?: AbortSignal) => federationLogin("/auth/federation/recovery", input, signal)
    } : undefined,
    dispose() { disposed = true; window.removeEventListener("storage", stored); queries.clearSessionQueryCache(); listeners.clear(); } };
}

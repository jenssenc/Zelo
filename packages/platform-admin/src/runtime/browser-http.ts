/** 浏览器 HTTP 单源。保留原刷新锁、取消和代次顺序，凭据存储/会话投影由宿主管理。
 * 401 后只轮换原刷新会话一次；网络或业务错误不重试写入，不推断 unknown 已回滚。 */
import axios, { type InternalAxiosRequestConfig } from "axios";
import type { ApiResult, PlatformLoginResponse, TenantIdentity } from "@rental-os/platform-contracts";
import { PLATFORM_CLIENT_AUTH_PATH } from "@rental-os/platform-contracts/client-session";
import type { AdminRequestOptions } from "./index";

export interface BrowserSessionCredentials { accessToken: string; refreshToken: string }
export interface BrowserSessionPort<T extends BrowserSessionCredentials> {
  accessToken: () => string | undefined;
  refreshToken: () => string | undefined;
  tenant: () => Pick<TenantIdentity, "tenantId" | "tenantCode"> | undefined;
  currentSessionEpoch: () => number;
  currentSessionSignal: () => AbortSignal;
  commitRefresh: (session: T) => void;
  expire: () => void;
}

export function createAdminHttpClient<T extends PlatformLoginResponse>({ baseURL, session, refreshLockName }: {
  baseURL: string; session: BrowserSessionPort<T>; refreshLockName: string;
}) {
  return createBrowserHttpClient({ baseURL, session, refreshLockName }, "/auth");
}

/** 客户运输只选择正式固定认证路径；刷新、取消、撤销和锁仍与原后台共用一个实现。 */
export function createClientHttpClient<T extends BrowserSessionCredentials>(options: {
  baseURL: string; session: BrowserSessionPort<T>; refreshLockName: string;
}) {
  return createBrowserHttpClient(options, PLATFORM_CLIENT_AUTH_PATH);
}

function createBrowserHttpClient<T extends BrowserSessionCredentials>({ baseURL, session, refreshLockName }: {
  baseURL: string; session: BrowserSessionPort<T>; refreshLockName: string;
}, authPath: "/auth" | typeof PLATFORM_CLIENT_AUTH_PATH) {
  const http = axios.create({ baseURL, timeout: 12_000 });
  let refreshPromise: Promise<T | undefined> | undefined;
  let refreshingToken: string | undefined;
  function refreshSession(refreshToken: string, callerSignal?: { readonly aborted: boolean }) {
    if (refreshPromise) return refreshPromise;
    const rotate = async () => {
      // 跨标签锁内复核，已经轮换的旧 token 不再提交第二次刷新。
      if (session.refreshToken() !== refreshToken) return undefined;
      const epoch = session.currentSessionEpoch();
      const response = await axios.post<ApiResult<T>>(`${baseURL}${authPath}/refresh`, { refreshToken }, { timeout: 12_000 });
      if (authPath !== "/auth" && callerSignal?.aborted || session.currentSessionEpoch() !== epoch || session.refreshToken() !== refreshToken) {
        // 服务端已经轮换，迟到凭据不能交给新身份，也不能作为有效孤儿会话遗留。
        await revokeCredential(response.data.data.refreshToken);
        return undefined;
      }
      try { session.commitRefresh(response.data.data); }
      catch (error) {
        // 响应校验/存储失败也可能已经签发新凭据；不能遗留一个未被采用的有效会话。
        await revokeCredential(response.data.data?.refreshToken);
        throw error;
      }
      return response.data.data;
    };
    const pending: Promise<T | undefined> = (async () => navigator.locks
      ? await navigator.locks.request(refreshLockName, rotate) : await rotate())();
    refreshingToken = refreshToken;
    refreshPromise = pending.finally(() => { refreshPromise = undefined; refreshingToken = undefined; });
    return refreshPromise;
  }

  type TrackedRequest = InternalAxiosRequestConfig & {
    _authRetry?: boolean; _sessionEpoch?: number; _sessionAccessToken?: string; _sessionRefreshToken?: string;
    _assertCurrent?: () => void;
  };
  // 这些固定入口用授权码/一次票据或原密码证明身份。其401不能证明现有会话失效。
  const federationEntry = (url?: string) => /^\/auth\/federation\/(?:discover|start|exchange|recovery|tenant\/[a-zA-Z0-9_-]{1,100}\/(?:discover|start|exchange))$/.test(url ?? "");
  const anonymousEntry = (url?: string) => authPath === "/auth" ? federationEntry(url)
    : ["login", "refresh", "logout"].some(operation => url === `${authPath}/${operation}`);
  const credentialEntry = (url?: string) => authPath === "/auth" ? federationEntry(url)
    : anonymousEntry(url) || url === `${authPath}/change-password`;
  http.interceptors.request.use(config => {
    (config as TrackedRequest)._assertCurrent?.();
    const token = session.accessToken(), tenant = session.tenant();
    const anonymous = anonymousEntry(config.url);
    if (anonymous) {
      for (const name of ["Authorization", "x-tenant-id", "x-tenant-code", "x-workspace-id"]) config.headers.delete(name);
    } else if (token) config.headers.Authorization = `Bearer ${token}`;
    if (!config.signal) config.signal = session.currentSessionSignal();
    const tracked = config as TrackedRequest;
    tracked._sessionEpoch = session.currentSessionEpoch();
    tracked._sessionAccessToken = token; tracked._sessionRefreshToken = session.refreshToken();
    if (!anonymous && tenant?.tenantId) config.headers["x-tenant-id"] = tenant.tenantId;
    if (!anonymous && tenant?.tenantCode) config.headers["x-tenant-code"] = tenant.tenantCode;
    return config;
  });
  http.interceptors.response.use(response => response, async error => {
    const original = error?.config as TrackedRequest | undefined, callerSignal = original?.signal;
    const stale = () => callerSignal?.aborted || original?._sessionEpoch !== undefined && original._sessionEpoch !== session.currentSessionEpoch();
    const credentialsChanged = () => original?._sessionAccessToken !== session.accessToken()
      || original?._sessionRefreshToken !== session.refreshToken();
    if (stale()) return Promise.reject(error);
    if (credentialEntry(original?.url)) return Promise.reject(error);
    const authEndpoint = original?.url?.includes(`${authPath}/login`) || original?.url?.includes(`${authPath}/refresh`);
    if (error?.response?.status === 401 && original && !original._authRetry && !authEndpoint) {
      const retry = (accessToken: string) => {
        const signal = callerSignal ? AbortSignal.any([callerSignal as AbortSignal, session.currentSessionSignal()]) : session.currentSessionSignal();
        if (signal.aborted) return Promise.reject(error);
        original.signal = signal; original.headers.Authorization = `Bearer ${accessToken}`;
        return http.request(original);
      };
      original._authRetry = true;
      // 同一主体已刷新时，迟到的旧401只用当前凭据重读一次，不再次轮换或退出新会话。
      if (credentialsChanged()) {
        const accessToken = session.accessToken();
        return accessToken ? retry(accessToken) : Promise.reject(error);
      }
      const refreshToken = original._sessionRefreshToken;
      if (refreshToken) {
        try {
          const refreshed = await refreshSession(refreshToken, callerSignal);
          if (stale()) return Promise.reject(error);
          const accessToken = refreshed?.accessToken ?? session.accessToken();
          if (!accessToken) throw error;
          return retry(accessToken);
        } catch (refreshError) {
          // Access-token expiry is not refresh-session revocation. Temporary
          // transport/server failures retain credentials for an explicit retry.
          if (!axios.isAxiosError(refreshError) || refreshError.response?.status !== 401) throw refreshError;
        }
      }
    }
    if (stale()) return Promise.reject(error);
    if (error?.response?.status === 401 && original && !credentialsChanged()) session.expire();
    return Promise.reject(error);
  });

  async function request<Output>(path: string, options: AdminRequestOptions = {}): Promise<Output> {
    const { retryAuthentication, responseFormat, ...requestOptions } = options;
    if (responseFormat === "raw-json" && (options.method ?? "get") !== "get")
      throw new Error("原始JSON文档只支持读取");
    const epoch = session.currentSessionEpoch(), originalSignal = session.currentSessionSignal();
    const signals = options.signal ? [options.signal, originalSignal] : [];
    const controller = options.signal ? new AbortController() : undefined;
    const abort = () => controller?.abort();
    for (const signal of signals) signal.addEventListener("abort", abort, { once: true });
    if (signals.some(signal => signal.aborted)) abort();
    try {
      const response = await http.request<ApiResult<Output> | Output>({ url: path, method: requestOptions.method ?? "get", ...requestOptions,
        ...(retryAuthentication === false ? { _authRetry: true } : {}), signal: controller?.signal ?? originalSignal });
      if (originalSignal.aborted || controller?.signal.aborted || session.currentSessionEpoch() !== epoch)
        throw new DOMException("原响应不能写入已变化的会话", "AbortError");
      return responseFormat === "raw-json" ? response.data as Output : (response.data as ApiResult<Output>).data;
    } finally {
      for (const signal of signals) signal.removeEventListener("abort", abort);
    }
  }
  async function requestText(path: string, params?: unknown) {
    const response = await http.request<string>({ url: path, method: "get", params, responseType: "text",
      transformResponse: [(body: unknown) => String(body ?? "")] });
    return response.data;
  }
  /** 固定认证提交在真正派发前再核寿命；已派发后保留回执供调用方撤销迟到凭据。 */
  async function requestCredentials(operation: "login" | "change-password", data: unknown, assertCurrent: () => void): Promise<T> {
    const response = await http.request<ApiResult<T>>({ url: `${authPath}/${operation}`, method: "post", data,
      signal: new AbortController().signal, ...({ _authRetry: true, _assertCurrent: assertCurrent } as object) });
    return response.data.data;
  }
  /** 撤销只提交原刷新凭证，独立于本地退出时立即中止的业务请求。 */
  async function revokeCredential(refreshToken: string): Promise<{ loggedOut: boolean }> {
    if (typeof refreshToken !== "string" || !refreshToken) throw new Error("invalid_refresh_receipt");
    const response = await axios.post<ApiResult<{ loggedOut: boolean }>>(
      `${baseURL}${authPath}/logout`, { refreshToken }, { timeout: 12_000 });
    return response.data.data;
  }
  async function revokeSession(refreshToken: string): Promise<{ loggedOut: boolean }> {
    const pending = refreshingToken === refreshToken ? refreshPromise : undefined;
    let refreshFailure: unknown, refreshFailed = false;
    // 先等已发出的原刷新完成，再取同一跨标签锁；不能持锁等待正在取锁的刷新。
    try { await pending; } catch (error) { refreshFailed = true; refreshFailure = error; }
    const revoke = () => revokeCredential(refreshToken);
    const result = navigator.locks ? await navigator.locks.request(refreshLockName, revoke) : await revoke();
    // 刷新失应答不能证明不存在后继会话，保留失败而非宣告服务端撤销完整成功。
    if (refreshFailed) throw refreshFailure;
    return result;
  }
  return { http, request, requestText, requestCredentials, revokeSession };
}

/** 登录前的公开品牌读口与登录运输隔离，调用者不能附加凭据或切换方法。 */
export function createPublicBootstrapReader(baseURL: string) {
  const http = axios.create({ baseURL, timeout: 12_000, withCredentials: false,
    headers: { Authorization: null, "x-tenant-id": null, "x-tenant-code": null, "x-workspace-id": null } });
  return async <T>(path: string, { params, signal }: AdminRequestOptions = {}) => {
    if (path !== "/client/v1/public/bootstrap") throw new Error("unsupported_public_bootstrap");
    return (await http.get<ApiResult<T>>(path, { params, signal })).data.data;
  };
}

/** 旧宿主按已有存储命名空间接回公共凭据生命周期。读到缓存不表示重新获权。 */
export function createAdminCredentialStorage(namespace: string) {
  const access = namespace + "_access_token", refresh = namespace + "_refresh_token";
  return {
    access: () => window.localStorage.getItem(access), refresh: () => window.localStorage.getItem(refresh),
    accept(receipt: { accessToken: string; refreshToken?: string | null }) {
      window.localStorage.setItem(access, receipt.accessToken);
      if (receipt.refreshToken) window.localStorage.setItem(refresh, receipt.refreshToken);
    },
    owns: (key: string) => key === access || key === refresh,
    clear() { window.localStorage.removeItem(access); window.localStorage.removeItem(refresh); },
  };
}
export function returnToAdminLogin() {
  if (window.location.pathname !== "/login") window.location.assign("/login");
}

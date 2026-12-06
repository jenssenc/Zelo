/** 公共客户 Auth 的浏览器适配；仅存凭据，身份始终由同源服务复核。
 * 共用底座刷新运输；Core 仍负责客户关系、当前准入、对象权限及原业务收据。 */
import { createClientHttpClient, type AdminRequestOptions } from "@rental-os/platform-admin/runtime";
import { PLATFORM_CLIENT_AUTH_PATH, type PlatformClientLoginResponse, type PlatformClientSession } from "@rental-os/platform-contracts/client-session";
import { ClientError, type ClientLifetime, type ClientSession, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { type ClientProofSubmission, type ClientSmsLoginResponse } from "@rental-os/platform-contracts/external-client";
import { createExternalCustomerAccount } from "./external";
export { createBrowserPublicPortal } from "./public";
export type { BrowserPublicPortal, PublicClientPending } from "./public";

export interface BrowserClientSessionOptions {
  /** 受信宿主配置；仅接受当前站点的 /api，不从 URL 查询参数选择服务器。 */
  readonly baseURL: string;
  readonly tenantCode: string;
  readonly namespace: string;
  /** 与同版externalClients API配对选择；旧人员客户模式保持原装配。 */
  readonly externalCustomer?: boolean;
}
export type ClientRequestOptions = Pick<AdminRequestOptions, "method" | "data" | "params" | "timeout">;
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("response" in error)) return undefined;
  const response = error.response;
  return response && typeof response === "object" && "status" in response && typeof response.status === "number" ? response.status : undefined;
}

export function createBrowserClientSession(options: BrowserClientSessionOptions) {
  const api = new URL(options.baseURL, window.location.href), tenantCode = options.tenantCode.toLowerCase();
  if (api.origin !== window.location.origin || api.username || api.password || api.search || api.hash
    || api.pathname.replace(/\/$/u, "") !== "/api" || !/^[a-zA-Z0-9_-]{1,100}$/.test(tenantCode)
    || !text(options.namespace, 128)) throw new ClientError("unavailable");
  const baseURL = `${api.origin}/api`;
  const storageKey = `zelo:client:${encodeURIComponent(baseURL)}:${encodeURIComponent(tenantCode)}:${encodeURIComponent(options.namespace)}:credentials`;
  const storage = window.localStorage, listeners = new Set<() => void>();
  let state: ClientSession = { status: "loading" }, identity: PlatformClientSession | undefined;
  let epoch = 0, controller = new AbortController(), disposed = false, mutationPending = false;
  let stored: string | null = storage.getItem(storageKey);
  if (stored === null) state = { status: "anonymous" };
  function emit(next: ClientSession) {
    if (disposed) return;
    state = next;
    external?.refreshVisibility();
    for (const listener of listeners) { try { listener(); } catch { /* 展示失败不阻止其余消费者清旧身份。 */ } }
  }
  function fence() { epoch++; controller.abort(); controller = new AbortController(); }
  function current(expected: number) { return !disposed && epoch === expected && storage.getItem(storageKey) === stored; }
  function credentials() {
    if (disposed || stored === null || storage.getItem(storageKey) !== stored) return undefined;
    let value: { accessToken?: unknown; refreshToken?: unknown };
    try { value = JSON.parse(stored); } catch { throw new ClientError("unavailable"); }
    if (!value || !text(value.accessToken, 8192) || !text(value.refreshToken, 1024)) throw new ClientError("unavailable");
    return { accessToken: value.accessToken, refreshToken: value.refreshToken };
  }
  function clear() {
    fence(); identity = undefined;
    // 旧退出不能抹去另一标签刚采用的新凭据；storage 事件会重新核对新身份。
    if (storage.getItem(storageKey) === stored) { storage.removeItem(storageKey); stored = null; }
    emit({ status: storage.getItem(storageKey) === null ? "anonymous" : "loading" });
  }
  function project(value: PlatformClientSession): PlatformClientSession {
    if (!value || value.audience !== "client" || value.tenant?.code !== tenantCode
      || !text(value.tenant?.id, 191) || !text(value.tenant?.name, 300)
      || !text(value.user?.id, 191) || !text(value.user?.displayName, 300) || typeof value.user?.mustChangePassword !== "boolean"
      || value.user.identityKind !== undefined && !["internal", "external"].includes(value.user.identityKind)
      || !text(value.sessionRevision, 64) || !text(value.authorizationRevision, 64)) throw new ClientError("unavailable");
    return Object.freeze({ audience: "client", tenant: Object.freeze({ id: value.tenant.id, code: tenantCode, name: value.tenant.name }),
      user: Object.freeze({ id: value.user.id, displayName: value.user.displayName, mustChangePassword: value.user.mustChangePassword,
        identityKind: value.user.identityKind === "external" ? "external" as const : "internal" as const }),
      sessionRevision: value.sessionRevision, authorizationRevision: value.authorizationRevision });
  }
  function accept(value: PlatformClientSession, receipt?: PlatformClientLoginResponse, authenticatedRecordId?: string) {
    const verified = project(value);
    if (identity && (identity.user.id !== verified.user.id || identity.tenant.id !== verified.tenant.id)) throw new ClientError("unavailable");
    if (receipt) {
      if (!text(receipt.accessToken, 8192) || !text(receipt.refreshToken, 1024)
        || !Number.isSafeInteger(receipt.expiresIn) || receipt.expiresIn <= 0) throw new ClientError("unavailable");
      const next = JSON.stringify({ accessToken: receipt.accessToken, refreshToken: receipt.refreshToken });
      storage.setItem(storageKey, next); stored = next;
    }
    identity = verified;
    external?.adopt(verified.user.id, authenticatedRecordId);
    emit(verified.user.mustChangePassword
      ? { status: "password_required", sessionRevision: verified.sessionRevision, displayName: verified.user.displayName, tenantName: verified.tenant.name }
      : { status: "authenticated", displayName: verified.user.displayName, tenantName: verified.tenant.name,
        identityKind: verified.user.identityKind,
        scope: { principal: { audience: "client", tenantId: verified.tenant.id, subjectId: verified.user.id },
          sessionRevision: verified.sessionRevision, authorizationRevision: verified.authorizationRevision } });
  }
  const transport = createClientHttpClient<PlatformClientLoginResponse>({ baseURL, refreshLockName: `${storageKey}:refresh`, session: {
    accessToken: () => credentials()?.accessToken, refreshToken: () => credentials()?.refreshToken,
    tenant: () => identity && { tenantId: identity.tenant.id, tenantCode },
    currentSessionEpoch: () => epoch, currentSessionSignal: () => controller.signal,
    commitRefresh: receipt => accept(receipt?.session, receipt), expire: clear,
  } });
  function signalFor(life: ClientLifetime) {
    const signal = new AbortController();
    const release = life.onCancel(() => signal.abort());
    return { signal: signal.signal, release };
  }
  async function verify(life: ClientLifetime) {
    life.assertCurrent();
    const expected = epoch;
    const request = signalFor(life);
    try {
      if (!credentials()) { emit({ status: "anonymous" }); return; }
      const value = await transport.request<PlatformClientSession>(`${PLATFORM_CLIENT_AUTH_PATH}/session`, { signal: request.signal });
      life.assertCurrent();
      if (!current(expected)) throw new ClientError("stale");
      accept(value);
    } catch (error) {
      if (life.current() && state.status === "anonymous" && statusOf(error) === 401) throw new ClientError("anonymous");
      if (!life.current() || !current(expected)) throw new ClientError("stale");
      if (statusOf(error) === 401) { clear(); throw new ClientError("anonymous"); }
      emit({ status: "unavailable" });
      throw new ClientError("unavailable");
    } finally { request.release(); }
  }
  async function externalRequest<T>(path: string, life: ClientLifetime, value: { method?: "get" | "post"; data?: unknown } = {}): Promise<T> {
    life.assertCurrent(); const expected = epoch, request = signalFor(life);
    try {
      const result = await transport.request<T>(path, { ...value, signal: request.signal, retryAuthentication: value.method !== "post" });
      life.assertCurrent(); if (!current(expected)) throw new ClientError("stale"); return result;
    } catch (error) {
      if (!life.current() || !current(expected)) throw new ClientError("stale");
      const status = statusOf(error);
      throw error instanceof ClientError ? error : new ClientError(status === 400 ? "proof_invalid" : status === 401 ? "anonymous"
        : status === 403 || status === 409 ? "denied" : status === 429 ? "auth_limited" : "unavailable");
    } finally { request.release(); }
  }
  let proofStorage: Storage | undefined;
  try { proofStorage = window.sessionStorage; } catch { /* 不可保存原定位时外部写保持不可用。 */ }
  const external = options.externalCustomer ? createExternalCustomerAccount({ storage: proofStorage, storageKey: `${storageKey}:external-recovery`,
    request: externalRequest, owner: () => ["authenticated", "password_required"].includes(state.status) ? identity?.user.id : undefined,
    ownerSession: () => identity?.sessionRevision, signedOut: () => state.status === "anonymous" && stored === null, credentialsChanged: clear }) : undefined;
  async function changeCredentials(operation: "login" | "change-password" | "sms-login", input: unknown, life: ClientLifetime) {
    life.assertCurrent();
    if (disposed) throw new ClientError("unavailable");
    if (mutationPending) throw new ClientError("auth_pending");
    if (operation !== "change-password" ? state.status !== "anonymous" : !["password_required", "authenticated"].includes(state.status)) throw new ClientError("unavailable");
    const expected = epoch;
    let dispatched = false;
    mutationPending = true;
    let recoveryId: string | undefined;
    try {
      if (!current(expected)) throw new ClientError("stale");
      if (operation === "sms-login") {
        if (!external) throw new ClientError("unavailable");
        recoveryId = external.begin("sms_login", input as ClientProofSubmission);
      }
      // 保留迟到成功回执以撤销孤儿；生命周期取消不能让已签发的凭据被运输层直接丢弃。
      const result = await transport.requestCredentials<PlatformClientLoginResponse | ClientSmsLoginResponse>(operation, input, () => {
        life.assertCurrent();
        if (!current(expected)) throw new ClientError("stale");
        dispatched = true;
      });
      let receipt: PlatformClientLoginResponse;
      if (operation === "sms-login") {
        const response = result as ClientSmsLoginResponse;
        if (response.status === "completed") { external!.complete(recoveryId!, response.receipt); throw new ClientError("signin_required"); }
        if (response.status !== "authenticated") throw new ClientError("unavailable");
        receipt = response.login;
      } else receipt = result as PlatformClientLoginResponse;
      try {
        if (operation === "sms-login") {
          const response = result as Extract<ClientSmsLoginResponse, { status: "authenticated" }>;
          external!.complete(recoveryId!, { operationId: response.operationId, kind: "sms_login", state: "completed", signInRequired: true });
        }
        life.assertCurrent();
        if (!current(expected)) throw new ClientError("stale");
        accept(receipt?.session, receipt, recoveryId);
      } catch (error) {
        if (text(receipt?.refreshToken, 1024)) await transport.revokeSession(receipt.refreshToken);
        throw error;
      }
    } catch (error) {
      if (!life.current() || !current(expected)) throw new ClientError("stale");
      if (error instanceof ClientError) {
        if (operation === "change-password" && dispatched && error.code === "unavailable") { clear(); throw new ClientError("password_unknown"); }
        throw error;
      }
      const status = statusOf(error);
      if (operation === "sms-login" && recoveryId && [400, 401, 403, 409, 429].includes(status ?? 0)) external?.abandon(recoveryId);
      if (status === 429) throw new ClientError("auth_limited");
      if (operation === "login") throw new ClientError(status === 400 || status === 401 || status === 403 ? "auth_invalid" : "unavailable");
      if (operation === "sms-login") throw new ClientError(status === 400 || status === 401 || status === 403 || status === 409 ? "proof_invalid" : "client_operation_unknown");
      if (status === 400) throw new ClientError("password_invalid");
      if (status === 401 || status === 403) { clear(); throw new ClientError("anonymous"); }
      // 失应答或服务端故障可能发生在密码提交后，清本地并要求重新登录核对，绝不自动重发。
      if (dispatched) { clear(); throw new ClientError("password_unknown"); }
      throw new ClientError("unavailable");
    } finally { mutationPending = false; }
  }
  const session: ClientSessionPort = {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    loginFields: [
      { name: "account", label: options.externalCustomer ? { "zh-CN": "手机号或原客户账号", "en-US": "Phone or existing customer account" }
        : { "zh-CN": "账号", "en-US": "Account" }, kind: "text", autocomplete: "username" },
      { name: "password", label: { "zh-CN": "密码", "en-US": "Password" }, kind: "password", autocomplete: "current-password" },
    ],
    ...(external ? { externalCustomer: external.port, signInWithSms: (input: ClientProofSubmission & { phone: string }, life: ClientLifetime) => changeCredentials("sms-login", input, life) } : {}),
    async refresh(life) {
      life.assertCurrent();
      if (mutationPending) throw new ClientError("auth_pending");
      fence(); emit({ status: "loading" });
      return verify(life);
    },
    signIn(fields, life) {
      if (!text(fields.account, 191) || !text(fields.password, 1024)) return Promise.reject(new ClientError("auth_invalid"));
      return changeCredentials("login", { tenantCode, account: fields.account, password: fields.password }, life);
    },
    changePassword(input, life) {
      if (!text(input.currentPassword, 1024) || !text(input.newPassword, 1024) || input.currentPassword === input.newPassword)
        return Promise.reject(new ClientError("password_invalid"));
      return changeCredentials("change-password", { currentPassword: input.currentPassword, newPassword: input.newPassword }, life);
    },
    async signOut() {
      let original: string | undefined;
      try { original = credentials()?.refreshToken; } catch { /* 损坏凭据仍须清除本机身份。 */ }
      const pending = original ? transport.revokeSession(original) : Promise.resolve();
      clear();
      try { await pending; } catch { throw new ClientError("signout_unknown"); }
    },
  };
  function storedChange(event: StorageEvent) {
    if (disposed || event.storageArea !== storage || event.key !== null && event.key !== storageKey) return;
    const next = storage.getItem(storageKey);
    if (next === stored) return;
    fence(); stored = next; identity = undefined;
    external?.refreshVisibility();
    emit({ status: next === null ? "anonymous" : "loading" });
    if (next === null) return;
    const expected = epoch, signal = controller.signal;
    const life: ClientLifetime = { current: () => current(expected), assertCurrent() { if (!current(expected)) throw new ClientError("stale"); },
      onCancel(listener) { if (signal.aborted) { listener(); return () => {}; }
        signal.addEventListener("abort", listener, { once: true }); return () => signal.removeEventListener("abort", listener); } };
    void verify(life).catch(() => { /* verify 已投影当前失败；旧标签响应不能覆盖后来身份。 */ });
  }
  window.addEventListener("storage", storedChange);
  return {
    session,
    /** 仅受信 Core 适配使用；普通写入禁用认证重派，失应答交 Core 的原操作收据。 */
    async request<T>(path: string, life: ClientLifetime, input: ClientRequestOptions = {}): Promise<T> {
      life.assertCurrent();
      if (state.status !== "authenticated" || !identity) throw new ClientError(state.status === "anonymous" ? "anonymous" : "unavailable");
      if (!/^\/(?!\/)[^\\?#\s]+$/u.test(path) || path.startsWith(PLATFORM_CLIENT_AUTH_PATH)
        || new URL(`${baseURL}${path}`).pathname !== `/api${path}`) throw new ClientError("unavailable");
      const expected = epoch, request = signalFor(life);
      try {
        if (!current(expected)) throw new ClientError("stale");
        const result = await transport.request<T>(path, { ...input, signal: request.signal, retryAuthentication: (input.method ?? "get") === "get" });
        life.assertCurrent();
        if (!current(expected)) throw new ClientError("stale");
        return result;
      } catch (error) {
        if (!life.current() || !current(expected)) throw new ClientError("stale");
        throw error instanceof ClientError ? error : new ClientError(statusOf(error) === 401 ? "anonymous" : statusOf(error) === 403 ? "denied" : "unavailable");
      } finally { request.release(); }
    },
    dispose() { if (disposed) return; disposed = true; fence(); identity = undefined; external?.dispose();
      state = { status: "unavailable" }; window.removeEventListener("storage", storedChange); listeners.clear(); },
  };
}

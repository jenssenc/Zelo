/** 同源公开运输与原定位缓存；不带Auth、不恢复执行闭包或重派，短时文件地址须由宿主登记来源。 */
import { createClientHttpClient } from "@rental-os/platform-admin/runtime";
import { ClientError, type ClientLifetime } from "@rental-os/platform-client-contracts";
import { CorePublicPortalSchema, PLATFORM_PUBLIC_CORE_PATH, type CorePublicOperation, type PublicOperationPreparation,
  type PublicMediaReference } from "@rental-os/core-contracts/public-portal";

export interface PublicClientPending { readonly id: string; readonly coreId: string; readonly operationId: string;
  readonly state: "preparing" | "prepared" | "unknown" | "completed" | "cancelled" }
interface Record { readonly id: string; readonly coreId: string; readonly operationId: string; state: PublicClientPending["state"];
  requestKey: string; preparation?: PublicOperationPreparation; grant?: string }
const registered = /^[a-z][a-z0-9.-]{0,127}$/u, proof = /^[A-Za-z0-9_-]{43,128}$/u;
const nonce = () => crypto.randomUUID().replace(/-/gu, "");
const terminal = (state: Record["state"]) => ["completed", "cancelled"].includes(state);
/** 拒绝开放对象、getter、非JSON及过大输入；本次提交的快照只留在执行闭包。 */
function jsonSnapshot(value: unknown, limit = 128 * 1024): unknown {
  const seen = new Set<object>(); let nodes = 0;
  const visit = (item: unknown, depth: number): boolean => {
    if (++nodes > 20_000 || depth > 16) return false;
    if (item === null || typeof item === "boolean" || typeof item === "string") return true;
    if (typeof item === "number") return Number.isFinite(item);
    if (typeof item !== "object" || seen.has(item)) return false;
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)) || Object.getOwnPropertySymbols(item).length) return false;
    seen.add(item);
    const fields = Object.entries(Object.getOwnPropertyDescriptors(item)).filter(([key]) => !Array.isArray(item) || key !== "length");
    const valid = fields.length <= (Array.isArray(item) ? 1000 : 200) && fields.every(([, field]) => "value" in field
      && (field.value === undefined && !Array.isArray(item) || visit(field.value, depth + 1)));
    seen.delete(item); return valid;
  };
  try { if (!visit(value, 0)) throw new Error("json_shape"); const raw = JSON.stringify(value);
    if (!raw || new TextEncoder().encode(raw).length > limit) throw new Error("json_size"); return JSON.parse(raw);
  } catch { throw new ClientError("proof_invalid"); }
}
export function createBrowserPublicPortal(options: { readonly baseURL: string; readonly tenantCode: string; readonly namespace: string;
  readonly cores: readonly { coreId: string; implementationVersion: string; operations: readonly CorePublicOperation[] }[];
  /** 已批准的对象存储来源；缺登记不交付签名地址，不从服务响应或URL参数追加。 */
  readonly mediaOrigins?: readonly string[] }) {
  const base = new URL(options.baseURL, window.location.href);
  if (base.origin !== window.location.origin || base.username || base.password || base.search || base.hash
    || base.pathname.replace(/\/$/u, "") !== "/api" || !/^[a-zA-Z0-9_-]{1,100}$/u.test(options.tenantCode)
    || !/^[a-zA-Z0-9_.:-]{1,128}$/u.test(options.namespace) || options.cores.length > 100) throw new ClientError("unavailable");
  const operations = new Map<string, CorePublicOperation>(), cores = new Set<string>();
  for (const core of options.cores) {
    const declaration = CorePublicPortalSchema.parse(core);
    if (cores.has(core.coreId) || core.coreId === "operations") throw new ClientError("unavailable"); cores.add(core.coreId);
    for (const operation of declaration.operations) {
      const key = `${core.coreId}:${operation.id}`;
      if (operations.has(key) || operation.receiptFor?.some(id => !declaration.operations.some(source => source.id === id
        && ["submission", "verified_action"].includes(source.purpose))) || ["submission", "verified_action"].includes(operation.purpose)
        && !declaration.operations.some(receipt => receipt.receiptFor?.includes(operation.id))) throw new ClientError("unavailable");
      operations.set(key, operation);
    }
  }
  const mediaOrigins = new Set((options.mediaOrigins ?? []).map(value => {
    const url = new URL(value);
    if (url.origin !== value || url.username || url.password || url.hash || url.search || url.pathname !== "/"
      || url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
      throw new ClientError("unavailable"); return url.origin;
  }));
  let epoch = 0, controller = new AbortController(), disposed = false, writable = true;
  let suspended = document.visibilityState !== "visible";
  const cacheKey = `zelo:public:${base.origin}:${options.tenantCode}:${options.namespace}:original-requests`;
  let storage: Storage | undefined, records: Record[] = [], projected: readonly PublicClientPending[] = [];
  const listeners = new Set<() => void>();
  try {
    storage = window.sessionStorage;
    const raw = storage.getItem(cacheKey) ?? "[]";
    if (raw.length > 128 * 1024) throw new Error("public_cache_size");
    const loaded: unknown = JSON.parse(raw);
    if (!Array.isArray(loaded) || loaded.length > 100 || loaded.some(value => !value || !/^[A-Za-z0-9_-]{24,128}$/u.test(value.requestKey)
      || value.id !== value.requestKey || !registered.test(value.coreId) || !registered.test(value.operationId)
      || !operations.has(`${value.coreId}:${value.operationId}`) || !["submission", "verified_action"].includes(operations.get(`${value.coreId}:${value.operationId}`)!.purpose)
      || !["preparing", "prepared", "unknown", "completed", "cancelled"].includes(value.state)
      || value.grant !== undefined && !proof.test(value.grant)) || new Set(loaded.map(value => value.id)).size !== loaded.length) throw new Error("invalid_public_recovery");
    records = loaded.map(value => ({ id: value.id, requestKey: value.requestKey, coreId: value.coreId, operationId: value.operationId,
      // 刷新丢失本次执行闭包，原prepared不得恢复成派发权。
      state: terminal(value.state) ? value.state : "unknown", ...(value.grant ? { grant: value.grant } : {}) }));
    storage.setItem(cacheKey, JSON.stringify(records));
  } catch { writable = false; records = []; }
  const transport = createClientHttpClient({ baseURL: `${base.origin}/api`, refreshLockName: `${cacheKey}:public`, session: {
    accessToken: () => undefined, refreshToken: () => undefined, tenant: () => undefined,
    currentSessionEpoch: () => epoch, currentSessionSignal: () => controller.signal,
    commitRefresh: () => { throw new ClientError("unavailable"); }, expire: () => { epoch++; controller.abort(); controller = new AbortController(); },
  } });
  function emit() { projected = records.map(({ id, coreId, operationId, state }) => ({ id, coreId, operationId, state }));
    for (const listener of listeners) { try { listener(); } catch { /* 原定位不因消费者异常失效。 */ } } }
  function find(coreId: string, id: string, purpose?: CorePublicOperation["purpose"]) {
    const operation = operations.get(`${coreId}:${id}`);
    if (disposed || !operation || purpose && operation.purpose !== purpose) throw new ClientError("denied"); return operation;
  }
  async function request<T>(path: string, input: unknown, method: "GET" | "POST", life: ClientLifetime): Promise<T> {
    life.assertCurrent(); if (disposed || suspended) throw new ClientError("stale");
    const expected = epoch, cancellation = new AbortController();
    const release = life.onCancel(() => cancellation.abort());
    try {
      const result = await transport.request<T>(path, { method: method === "GET" ? "get" : "post", ...(method === "GET" ? { params: input } : { data: input }),
        signal: cancellation.signal, retryAuthentication: false });
      life.assertCurrent(); if (disposed || epoch !== expected) throw new ClientError("stale");
      try { return jsonSnapshot(result, 1024 * 1024) as T; } catch { throw new ClientError("unavailable"); }
    } catch (error) {
      if (!life.current() || disposed || epoch !== expected) throw new ClientError("stale");
      const status = (error as { response?: { status?: number } })?.response?.status;
      throw error instanceof ClientError ? error : new ClientError(status === 400 ? "proof_invalid" : status === 401 || status === 403 ? "denied"
        : status === 409 ? "operation_pending" : status === 429 ? "auth_limited" : "unavailable");
    }
    finally { release(); }
  }
  function save() {
    try { if (!writable || !storage || disposed) throw new Error("public_storage");
      const raw = JSON.stringify(records.map(({ id, coreId, operationId, state, requestKey, grant }) => ({ id, coreId, operationId, state, requestKey, grant })));
      if (raw.length > 128 * 1024) throw new Error("public_storage_size"); storage.setItem(cacheKey, raw);
    } catch { writable = false; throw new ClientError("storage_unavailable"); } finally { emit(); }
  }
  function original(id: string) { const record = records.find(record => record.id === id); if (!record || disposed) throw new ClientError("denied"); return record; }
  function accept(record: Record, value: PublicOperationPreparation) {
    const operation = find(record.coreId, record.operationId);
    if (!value || value.reference?.coreId !== record.coreId || value.reference.operationId !== operation.id
      || !/^[a-f0-9]{64}$/u.test(value.reference.operationKey) || !proof.test(value.receiptToken)
      || !["prepared", "completed", "cancelled"].includes(value.state) || !Array.isArray(value.receiptOperations)
      || !value.receiptOperations.length || value.receiptOperations.length > 200 || new Set(value.receiptOperations).size !== value.receiptOperations.length
      || value.receiptOperations.some(id => !find(record.coreId, id, "original_receipt").receiptFor?.includes(record.operationId)))
      throw new ClientError("unavailable");
    if (record.preparation && (record.preparation.reference.operationKey !== value.reference.operationKey || record.preparation.receiptToken !== value.receiptToken))
      throw new ClientError("unavailable");
    // 迟到的prepared不能覆盖已确认的终态，也不能使失应答重新获得执行权。
    if (terminal(record.state) && value.state !== record.state) {
      if (value.state === "prepared" && record.preparation) return record.preparation;
      throw new ClientError("unavailable");
    }
    record.preparation = Object.freeze({ reference: Object.freeze({ ...value.reference }), receiptToken: value.receiptToken,
      receiptOperations: Object.freeze([...value.receiptOperations]), state: value.state });
    if (record.state !== "unknown" || value.state !== "prepared") record.state = value.state;
    try { save(); } catch { /* 原结果保持，禁止继续派发。 */ }
    return record.preparation;
  }
  async function status(record: Record, life: ClientLifetime) {
    const value = await request<PublicOperationPreparation>(`${PLATFORM_PUBLIC_CORE_PATH}/operations/status`,
      { coreId: record.coreId, operationId: record.operationId, requestKey: record.requestKey }, "POST", life);
    life.assertCurrent(); return accept(record, value);
  }
  function suspend() {
    if (disposed) return;
    suspended = true; epoch++; controller.abort(); controller = new AbortController();
    for (const record of records) { delete record.preparation; if (!terminal(record.state)) record.state = "unknown"; }
    try { save(); } catch { /* 原缓存保留，恢复不重派。 */ }
  }
  function resume() {
    if (disposed || document.visibilityState !== "visible") return;
    suspended = false; emit();
  }
  const visibility = () => { if (document.visibilityState === "visible") resume(); else suspend(); };
  // 公开办理也受真实页面寿命约束。BFCache恢复只允许新的读取，不恢复旧执行闭包。
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", suspend); window.addEventListener("pageshow", resume);
  emit();
  return {
    get writable() { return writable && !disposed && !suspended; },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    read<T>(coreId: string, operationId: string, input: unknown, life: ClientLifetime): Promise<T> {
      const operation = find(coreId, operationId, "anonymous_read");
      return request(`${PLATFORM_PUBLIC_CORE_PATH}/${coreId}/${operationId}`, jsonSnapshot(input), operation.method, life);
    },
    async prepare(coreId: string, operationId: string, input: unknown, life: ClientLifetime, grant?: string) {
      const operation = find(coreId, operationId);
      if (!["submission", "verified_action"].includes(operation.purpose) || (operation.purpose === "verified_action" ? !grant || !proof.test(grant) : grant !== undefined))
        throw new ClientError("proof_invalid");
      if (records.some(value => value.coreId === coreId && value.operationId === operationId && !terminal(value.state)))
        throw new ClientError("operation_pending");
      life.assertCurrent(); if (disposed || suspended) throw new ClientError("stale");
      const snapshot = jsonSnapshot(input);
      if (records.length >= 100) records = records.filter(record => !["completed", "cancelled"].includes(record.state));
      if (records.length >= 100) throw new ClientError("storage_unavailable");
      const requestKey = nonce(), record: Record = { id: requestKey, requestKey, coreId, operationId, state: "preparing", ...(grant ? { grant } : {}) };
      records.push(record); save();
      let preparation: PublicOperationPreparation;
      try { preparation = accept(record, await request<PublicOperationPreparation>(`${PLATFORM_PUBLIC_CORE_PATH}/operations/prepare`,
        { coreId, operationId, requestKey, input: snapshot, ...(grant ? { grant } : {}) }, "POST", life)); }
      catch (error) {
        // 核原结果或关闭请求可能先确认终态；迟到的准备失败不能把它降回unknown。
        if (!terminal(record.state)) record.state = "unknown";
        try { save(); } catch { /* 原定位保持。 */ } throw error;
      }
      let dispatched = false; const preparedEpoch = epoch;
      return { id: record.id, preparation,
        async execute(executionLife: ClientLifetime) {
          executionLife.assertCurrent();
          if (disposed || suspended || preparedEpoch !== epoch) throw new ClientError("stale");
          if (dispatched || record.state !== "prepared" || !writable) throw new ClientError("operation_pending");
          // 输入只留在本次准备闭包，不持久化。刷新后的原记录只能查询或请求原子取消。
          dispatched = true; record.state = "unknown"; save();
          try {
            const result = await request<PublicOperationPreparation & { original: boolean; result?: unknown }>(`${PLATFORM_PUBLIC_CORE_PATH}/${coreId}/${operationId}`,
              { requestKey, input: snapshot, ...(grant ? { grant } : {}) }, operation.method, executionLife);
            executionLife.assertCurrent(); if (result.state !== "completed" || typeof result.original !== "boolean") throw new ClientError("unavailable");
            accept(record, result); return result;
          } catch (error) { throw error instanceof ClientError && error.code === "stale" ? error : new ClientError("client_operation_unknown"); }
        } };
    },
    pending: (): readonly PublicClientPending[] => projected,
    status(id: string, life: ClientLifetime) { return status(original(id), life); },
    async cancel(id: string, life: ClientLifetime) {
      const record = original(id), value = await request<PublicOperationPreparation>(`${PLATFORM_PUBLIC_CORE_PATH}/operations/cancel`,
        { coreId: record.coreId, operationId: record.operationId, requestKey: record.requestKey }, "POST", life);
      life.assertCurrent(); return accept(record, value);
    },
    async readReceipt<T>(id: string, receiptOperationId: string, input: unknown, life: ClientLifetime): Promise<T> {
      const record = original(id), snapshot = jsonSnapshot(input), preparation = await status(record, life);
      if (preparation.state !== "completed" || !preparation.receiptOperations.includes(receiptOperationId)) throw new ClientError("operation_pending");
      find(record.coreId, receiptOperationId, "original_receipt");
      return request(`${PLATFORM_PUBLIC_CORE_PATH}/${record.coreId}/${receiptOperationId}`, { reference: preparation.reference,
        receiptToken: preparation.receiptToken, input: snapshot, ...(record.grant ? { grant: record.grant } : {}) }, "POST", life);
    },
    async media(reference: PublicMediaReference, life: ClientLifetime): Promise<{ mediaId: string; version: string; downloadUrl: string; expiresAt: string }> {
      if (!cores.has(reference.coreId) || !mediaOrigins.size) throw new ClientError("denied");
      const value = await request<{ mediaId: string; version: string; downloadUrl: string; expiresAt: string }>(`${PLATFORM_PUBLIC_CORE_PATH}/operations/media`, jsonSnapshot(reference), "GET", life);
      const expiration = Date.parse(value.expiresAt);
      if (value.mediaId !== reference.mediaId || value.version !== reference.version || typeof value.downloadUrl !== "string" || value.downloadUrl.length > 8192
        || /[\u0000-\u0020\u007f\\]/u.test(value.downloadUrl) || !Number.isFinite(expiration) || expiration <= Date.now() || expiration > Date.now() + 6 * 60_000)
        throw new ClientError("unavailable");
      let url: URL; try { url = new URL(value.downloadUrl); } catch { throw new ClientError("unavailable"); }
      if (!mediaOrigins.has(url.origin) || url.username || url.password || url.hash || url.pathname === "/") throw new ClientError("denied");
      return { mediaId: value.mediaId, version: value.version, downloadUrl: url.href, expiresAt: value.expiresAt };
    },
    dismiss(id: string) { const record = original(id); if (!["completed", "cancelled"].includes(record.state)) throw new ClientError("operation_pending");
      records = records.filter(value => value.id !== id); save(); },
    suspend, resume,
    dispose() { disposed = true; epoch++; controller.abort(); records = []; projected = []; listeners.clear();
      document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pagehide", suspend); window.removeEventListener("pageshow", resume); },
  };
}
export type BrowserPublicPortal = ReturnType<typeof createBrowserPublicPortal>;

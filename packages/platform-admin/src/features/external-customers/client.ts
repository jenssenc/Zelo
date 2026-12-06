/** 客户管理沿当前租户基础权限和原HTTP；缓存只保存本人的原请求定位，不保存号码、邀请或政策正文。 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AuthUser } from "@rental-os/platform-contracts";
import { PLATFORM_CLIENT_MANAGE_PERMISSION, type ClientManagementOriginal, type ClientManagementResult,
  type ClientManagementOperationKind, type ClientPolicySaveRequest, type ClientInvitationResult, type ClientOperationReceipt,
  type ExternalClientPage, type ExternalClientSummary, type ExternalClientApplication, type ExternalClientPolicySummary,
  type ExternalClientCoreCatalogue, type ClientWebsiteSummary, type ClientApplicationInspection,
  type ExternalClientAccountQuery, type ExternalClientApplicationQuery } from "@rental-os/platform-contracts/external-client";
import { useAdminRuntime, type AdminRuntime } from "../../runtime";
import { useLocale } from "../../app/locale";

export const EXTERNAL_CUSTOMERS_PATH = "/settings/external-customers";
export function canManageExternalCustomers(user: AuthUser | undefined): boolean {
  const membership = user?.tenantMembership;
  return user?.isSaasAdmin !== true && Boolean(membership && (membership.isTenantAdmin
    || membership.dataScope === "all" && membership.permissions.includes(PLATFORM_CLIENT_MANAGE_PERMISSION)));
}
export function createExternalCustomersClient(request: AdminRuntime["request"]) {
  const base = "/platform/customer-management";
  const read = <T,>(path: string, signal?: AbortSignal, params?: unknown) => request<T>(base + path, { signal, params });
  const post = <T,>(path: string, data: unknown) => request<T>(base + path, { method: "post", data, retryAuthentication: false });
  return {
    policy: (signal?: AbortSignal) => read<ExternalClientPolicySummary | { revision: 0; policy: null }>("/policy", signal),
    catalogue: (signal?: AbortSignal) => read<ExternalClientCoreCatalogue[]>("/catalogue", signal),
    websites: (signal?: AbortSignal) => read<ClientWebsiteSummary[]>("/websites", signal),
    accounts: (signal?: AbortSignal, query: ExternalClientAccountQuery = {}) => read<ExternalClientPage<ExternalClientSummary>>("/accounts", signal, query),
    applications: (signal?: AbortSignal, query: ExternalClientApplicationQuery = {}) =>
      read<ExternalClientPage<ExternalClientApplication>>("/applications", signal, query),
    inspect: (id: string, signal?: AbortSignal) => request<ClientApplicationInspection>(base + "/applications/inspect", { method: "post", data: { id }, signal, retryAuthentication: false }),
    savePolicy: (data: ClientPolicySaveRequest) => request<ExternalClientPolicySummary>(base + "/policy", { method: "put", data, retryAuthentication: false }),
    invite: (data: { requestKey: string; phone: string; displayName: string }) => post<ClientInvitationResult>("/invitations", data),
    decide: (data: { requestKey: string; id: string; revision: number; approve: boolean; reason: string }) => post<ClientOperationReceipt>("/applications/decide", data),
    state: (data: { requestKey: string; id: string; revision: number; active: boolean; reason: string }) => post<ClientOperationReceipt>("/accounts/state", data),
    original: (data: ClientManagementOriginal) => post<ClientManagementResult>("/original-result", data),
    cancel: (data: ClientManagementOriginal) => post<ClientManagementResult>("/cancel-original", data),
  };
}
export function useExternalCustomersClient() {
  const runtime = useAdminRuntime();
  return useMemo(() => createExternalCustomersClient(runtime.request), [runtime]);
}
const kinds: readonly ClientManagementOperationKind[] = ["policy", "invitation", "application_decision", "account_state"];
function originals(value: unknown): ClientManagementOriginal[] {
  if (!Array.isArray(value) || value.length > 100 || value.some(row => !row || !kinds.includes(row.kind)
    || typeof row.requestKey !== "string" || !/^[A-Za-z0-9_-]{24,128}$/u.test(row.requestKey))) throw new Error("invalid_customer_originals");
  return value.map(({ requestKey, kind }) => ({ requestKey, kind }));
}
export function useCustomerCommand() {
  const runtime = useAdminRuntime(), { locale } = useLocale(), en = locale === "en-US", epoch = runtime.currentSessionEpoch();
  const user = runtime.getSession().user, key = `zelo:customer-management:${user?.tenantId}:${user?.id}`;
  const alive = useRef(true), pending = useRef<Promise<unknown> | null>(null);
  const visibilityGeneration = useRef(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [writable, setWritable] = useState(true);
  const initial = useMemo(() => {
    try { const raw = window.sessionStorage.getItem(key) ?? "[]"; if (raw.length > 32 * 1024) throw new Error("customer_original_limit");
      return { records: originals(JSON.parse(raw)), writable: true }; }
    catch { return { records: [] as ClientManagementOriginal[], writable: false }; }
  }, [key]);
  const saved = useRef(initial.records), [records, setRecords] = useState(initial.records);
  useEffect(() => {
    setWritable(initial.writable); alive.current = true;
    const hide = () => { visibilityGeneration.current++; };
    const visibility = () => { if (document.visibilityState !== "visible") hide(); else setBusy(Boolean(pending.current)); };
    document.addEventListener("visibilitychange", visibility); window.addEventListener("pagehide", hide);
    return () => { alive.current = false; hide(); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pagehide", hide); };
  }, [initial]);
  const current = () => alive.current && runtime.currentSessionEpoch() === epoch && runtime.getSession().sessionVerified
    && document.visibilityState === "visible" && runtime.getSession().user?.id === user?.id
    && runtime.getSession().user?.tenantId === user?.tenantId && canManageExternalCustomers(runtime.getSession().user);
  const persist = (next: ClientManagementOriginal[]) => {
    saved.current = next; setRecords(next);
    try { window.sessionStorage.setItem(key, JSON.stringify(next)); }
    catch { setWritable(false); throw new Error("customer_original_storage_unavailable"); }
  };
  const forget = (record: ClientManagementOriginal) => persist(saved.current.filter(row => row.requestKey !== record.requestKey));
  function command<T>(work: (isCurrent: () => boolean) => Promise<T>, accept?: (value: T) => void | Promise<void>): Promise<T> {
    if (!current() || pending.current) return Promise.reject(new Error("customer_command_unavailable"));
    const generation = visibilityGeneration.current, isCurrent = () => current() && visibilityGeneration.current === generation;
    setBusy(true); setError(undefined);
    const operation = Promise.resolve().then(() => { if (!isCurrent()) throw new Error("customer_command_stale"); return work(isCurrent); })
      .then(async result => { if (isCurrent()) {
        try { await accept?.(result); } catch { if (isCurrent()) setError(en ? "The result is confirmed, but the page could not refresh. Read the original record." : "操作结果已确认，但页面刷新失败，请重新读取原记录。"); }
      } return result; }).catch(caught => {
        if (isCurrent()) setError(en ? "The operation did not complete on this page. Check the original result and your current access." : "本页未能确认办理结果，请核对原结果与当前权限。");
        throw caught;
      }).finally(() => { pending.current = null; if (current()) setBusy(false); });
    pending.current = operation; return operation;
  }
  return { busy, error, records, writable: writable && initial.writable, locked: busy || records.length > 0 || !writable || !initial.writable,
    read: command,
    run<T>(kind: ClientManagementOperationKind, work: (requestKey: string) => Promise<T>, accept?: (value: T) => void | Promise<void>) {
      return command(async isCurrent => {
        if (saved.current.length || !writable || !initial.writable) throw new Error("customer_requires_original_result");
        const original: ClientManagementOriginal = { kind, requestKey: crypto.randomUUID().replace(/-/gu, "") };
        persist([...saved.current, original]);
        // 普通HTTP错误不证明原事务没有提交；只有确认响应或原结果/原子关闭才能解除原定位。
        const result = await work(original.requestKey);
        if (isCurrent()) { try { forget(original); } catch { /* 已成功，不能改称未知或重派。 */ } }
        return result;
      }, accept);
    },
    settle(original: ClientManagementOriginal, result: ClientManagementResult) {
      if (!current() || !["completed", "cancelled"].includes(result.state)) return;
      try { forget(original); } catch { /* 原结果仍可读取，本机写关闭。 */ }
    },
  };
}
export type CustomerCommand = ReturnType<typeof useCustomerCommand>;

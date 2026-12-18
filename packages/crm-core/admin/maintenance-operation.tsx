/** 维护页面沿公共会话、表单引用及查询缓存恢复原键；本机只保存操作编号，不保存客户表单或授权。 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isCoreVersionSupported } from "@rental-os/core-contracts";
import { useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { readSettingsReference, retainSettingsReference, clearSettingsReference } from "@rental-os/platform-admin/forms";
import { ActionButton, Alert } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmIdSchema } from "@rental-os/crm-core/contracts";
type Reference = { operationId: string };
type Action = "read" | "manage" | "publish" | "takeover" | "resume" | "control-read";
const parseReference = (value: unknown): Reference | null => {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("operationId" in value)) return null;
  const result = CrmIdSchema.safeParse(value.operationId); return result.success ? { operationId: result.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
export function useMaintenanceOperation<T extends { operationId: string }>(config: {
  resource: "maintenance" | "maintenance-date"; scope: readonly string[]; result: { parse(value: unknown): T };
  lookup: { parse(value: unknown): { status: "recorded"; receipt: T } | { status: "unavailable" } }; matches(value: T): boolean;
}) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const available = Boolean(host.binding && isCoreVersionSupported(host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.8.0" }));
  const takeoverAvailable = Boolean(host.binding && isCoreVersionSupported(host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.11.0" }));
  const key = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, config.resource, ...config.scope]);
  const read = () => readSettingsReference(storage(), key, parseReference);
  const [journal, setJournal] = useState(read), [busy, setBusy] = useState(false), [confirmed, setConfirmed] = useState<T>(), alive = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === null || event.key === key) setJournal(read()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [key]);
  const can = (action: Action) => {
    const control = ["takeover", "resume", "control-read"].includes(action), publishing = ["publish", "resume"].includes(action);
    if (!available || control && (config.resource !== "maintenance" || !takeoverAvailable)) return false;
    const permissions = [{ resource: "customer", action: "read" }, { resource: config.resource, action: "read" },
      ...(control ? [{ resource: "automation", action: "read" }, ...(action === "control-read" ? [] : [{ resource: "automation", action: "takeover" }])]
        : [{ resource: config.resource, action }]),
      ...(publishing ? [{ resource: "maintenance", action: "publish" }, { resource: "maintenance", action: "run" },
        { resource: "automation", action: "read" }, { resource: "automation", action: "publish" }, { resource: "automation", action: "run" }] : []),
      ...(action === "resume" ? [{ resource: "maintenance", action: "manage" }] : []),
      ...(config.resource === "maintenance-date" && action === "manage" ? [{ resource: "customer", action: "update" }] : [])];
    return permissions.filter(permission => permission.resource !== "customer").every(permission => session.user?.permissions?.includes(`crm:${permission.resource}:${permission.action}`))
      && host.canAccess(CRM_CORE_ID, permissions);
  };
  const accept = async (reference: Reference, value: T) => {
    if (value.operationId !== reference.operationId || !config.matches(value)) throw Error("CRM original maintenance receipt mismatch");
    if (!alive.current) return; clearSettingsReference(storage(), key, reference); setJournal(read()); setConfirmed(value);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const run = async <R,>(work: () => Promise<R>) => {
    if (!navigator.locks) throw Error("CRM safe maintenance submission unavailable"); setBusy(true);
    try { return await navigator.locks.request(key, { ifAvailable: true }, async lock => { if (!lock || !alive.current) throw Error("CRM original maintenance operation unavailable"); return work(); }); }
    finally { if (alive.current) setBusy(false); }
  };
  const dispatch = (action: "manage" | "publish" | "takeover" | "resume", path: string, make: () => { operationId: string }) => run(async () => {
    const current = read(); if (current.pending || current.blocked || !can(action)) throw Error("CRM maintenance requires current access and original reconciliation");
    const command = make(), reference = { operationId: command.operationId }; retainSettingsReference(storage(), key, reference); const saved = read(); setJournal(saved);
    if (saved.blocked || saved.pending?.operationId !== reference.operationId) throw Error("CRM original maintenance journal unavailable");
    let value: T;
    try { value = config.result.parse(await request(path, { method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
      if (alive.current && (response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
        || response?.status === 409 && ["state_conflict", "revision_conflict", "not_initialized"].includes(response.data?.code ?? ""))) {
        clearSettingsReference(storage(), key, reference); setJournal(read());
      }
      throw error;
    }
    await accept(reference, value); return value;
  });
  const reconcile = () => run(async () => {
    const current = read(); setJournal(current); if (!current.pending || current.blocked || !can("read")) throw Error("CRM original maintenance reference unavailable");
    const route = config.resource === "maintenance" ? "maintenance-operations" : "maintenance-date-operations";
    const value = config.lookup.parse(await request(`/${route}/${encodeURIComponent(current.pending.operationId)}/read`, { method: "post", data: {}, retryAuthentication: false }));
    if (value.status !== "recorded") throw Error("CRM original maintenance result remains unresolved"); await accept(current.pending, value.receipt); return value;
  });
  return { host, request, queryKey, journal, busy, confirmed, dispatch, reconcile, can, available, takeoverAvailable, isActive: () => alive.current,
    blocked: busy || Boolean(journal.pending) || journal.blocked, reset: () => setConfirmed(undefined) };
}
export function MaintenanceFeedback({ operation }: { operation: {
  available: boolean; journal: { blocked: boolean; pending?: Reference | null }; busy: boolean; confirmed?: { operationId: string };
  can(action: "read"): boolean; reconcile(): Promise<unknown>;
} }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  return <>{!operation.available && <Alert type="info" title={text("当前绑定尚未提供客户维护触发", "Customer maintenance triggers unavailable on current binding")} />}
    {operation.journal.blocked && <Alert type="error" title={text("原操作引用不可恢复，请核对原记录", "Original reference unavailable; reconcile the original record")} />}
    {operation.journal.pending && <Alert type="warning" title={text("原操作尚未核定，暂停新提交", "Original operation unresolved; new submissions paused")}
      description={<ActionButton label={text("核对原结果", "Read original result")} onAction={operation.reconcile} disabled={operation.busy || !operation.can("read")} />} />}
    {operation.confirmed && <Alert type="success" title={text("原操作已确认", "Original operation confirmed")} />}</>;
}

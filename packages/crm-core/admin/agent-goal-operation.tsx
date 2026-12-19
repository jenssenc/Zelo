/** 目标页面只保留原操作编号；真实保存与核对沿底座会话/缓存/异步按钮生命周期。 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { resolveCorePageLocation } from "@rental-os/core-contracts";
import { useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { readSettingsReference, retainSettingsReference, clearSettingsReference } from "@rental-os/platform-admin/forms";
import { ActionButton, Alert, Button, RecordDetailStack } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CrmIdSchema, CrmAgentGoalReceiptSchema, CrmAgentGoalReceiptLookupSchema, type CrmAgentGoalReceipt } from "@rental-os/crm-core/contracts";
type Reference = { operationId: string };
const reference = (value: unknown): Reference | null => {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("operationId" in value)) return null;
  const id = CrmIdSchema.safeParse(value.operationId); return id.success ? { operationId: id.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
export function useAgentGoalOperation(goalId?: string) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const key = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "agent-goal", goalId ?? "new"]);
  const readJournal = () => readSettingsReference(storage(), key, reference), [journal, setJournal] = useState(readJournal);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), [denied, setDenied] = useState(false), [confirmed, setConfirmed] = useState<CrmAgentGoalReceipt>();
  const active = useRef(false); useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { const change = (event: StorageEvent) => { if (event.key === null || event.key === key) setJournal(readJournal()); };
    window.addEventListener("storage", change); return () => window.removeEventListener("storage", change); }, [key]);
  const can = (action: "read" | "manage") => !denied && Boolean(session.user?.id) && host.canAccess(CRM_CORE_ID, [{ resource: "agent", action }])
    && (action !== "manage" || session.user?.permissions?.includes("crm:agent:manage") === true);
  const locked = busy || Boolean(journal.pending || journal.blocked || confirmed);
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error(text("当前浏览器无法安全保存，请使用支持的浏览器", "Safe submission is unavailable in this browser"));
    setBusy(true); setFailed(false);
    try { return await navigator.locks.request(key, { ifAvailable: true }, async lock => { if (!lock || !active.current) throw Error("CRM goal submission unavailable"); return work(); }); }
    catch (error) { if (active.current) setFailed(true); throw error; } finally { if (active.current) setBusy(false); }
  };
  const confirm = async (original: Reference, result: CrmAgentGoalReceipt) => {
    if (result.operationId !== original.operationId || goalId && result.goalId !== goalId) throw Error("CRM goal receipt mismatch");
    if (!active.current) return; clearSettingsReference(storage(), key, original); setJournal(readJournal()); setConfirmed(result);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const dispatch = (path: string, build: () => { operationId: string }, action: CrmAgentGoalReceipt["action"]) => run(async () => {
    const old = readJournal(); if (!can("manage") || locked || old.pending || old.blocked) throw Error("CRM goal requires current authority and original reconciliation");
    const command = build(), original = { operationId: command.operationId }; retainSettingsReference(storage(), key, original);
    const saved = readJournal(); setJournal(saved); if (saved.blocked || saved.pending?.operationId !== original.operationId) throw Error("CRM goal journal unavailable");
    let result: CrmAgentGoalReceipt;
    try { result = CrmAgentGoalReceiptSchema.parse(await request(path, { method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response, code = response?.data?.code;
      if (active.current && (response?.status === 400 && code === "input_invalid" || response?.status === 403 && code === "denied"
        || response?.status === 404 && code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(code ?? ""))) {
        clearSettingsReference(storage(), key, original); setJournal(readJournal());
        if (response?.status === 403) { setDenied(true); client.removeQueries({ queryKey }); }
      } throw error;
    }
    if (result.action !== action) throw Error("CRM goal action mismatch"); await confirm(original, result); return result;
  });
  const reconcile = () => run(async () => {
    if (!can("read")) throw Error("CRM goal original authority unavailable"); const original = readJournal().pending;
    if (!original) throw Error("CRM goal original ID missing");
    const result = CrmAgentGoalReceiptLookupSchema.parse(await request(`/agent/operations/${encodeURIComponent(original.operationId)}`, { retryAuthentication: false }));
    if (result.status !== "recorded") throw Error(text("原操作仍未核定，请保留原编号", "Keep the original ID while its result is unresolved"));
    await confirm(original, result.receipt); return result.receipt;
  });
  const open = (pageId: string, params: Record<string, string> = {}) => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId, params }));
  return { host, session, request, queryKey, locale, text, can, locked, journal, busy, failed, confirmed, dispatch, reconcile, open,
    reset: () => { if (busy || journal.pending || journal.blocked) throw Error("CRM goal original result unresolved"); setConfirmed(undefined); setFailed(false); } };
}
export type AgentGoalOperation = ReturnType<typeof useAgentGoalOperation>;
export function AgentGoalFeedback({ operation: o }: { operation: AgentGoalOperation }) {
  return <RecordDetailStack>{!o.can("read") && <Alert type="warning" title={o.text("当前目标范围不可用", "Goal scope is unavailable")} />}
    {o.journal.blocked && <Alert type="error" title={o.text("原操作记录不可用，保存已暂停", "Original operation storage is unavailable")} />}
    {o.journal.pending && <Alert type="warning" title={o.text("保存结果待核对", "The original result needs reconciliation")} description={<RecordDetailStack>
      <span>{o.journal.pending.operationId}</span><ActionButton label={o.text("核对原操作", "Read original operation")} disabled={o.busy || !o.can("read")} onAction={o.reconcile} /></RecordDetailStack>} />}
    {o.failed && <Alert type="warning" title={o.text("操作尚未确认，请检查输入、权限或原结果", "Check input, authority or the original result")} />}
    {o.confirmed && <Alert type="success" title={o.text("原目标操作已确认", "Original goal operation confirmed")} description={<Button onClick={() => o.open("agent-goal-detail", { goalId: o.confirmed!.goalId })}>{o.text("查看目标", "View goal")}</Button>} />}
  </RecordDetailStack>;
}

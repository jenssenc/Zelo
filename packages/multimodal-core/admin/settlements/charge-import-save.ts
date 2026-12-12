/** 费用导入保留原页面操作键；先核领域收据再清原号，当前读权可恢复，下一行仍须写权。 */
import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { Id, ReceiptLookup } from "@rental-os/multimodal-core/contracts";
import { ChargeImportPreview, ChargeImportRow, PrepareImportedCharge } from "../../src/settlements/charge-import/contracts";
import { SettlementReceiptSchema, type SettlementReceipt } from "../../src/settlements/receipt-contracts";
import { settlementPath, useSettlementNavigation } from "./shared";

const command = PrepareImportedCharge.omit({ operationId: true });
const sameSource = (left: ChargeImportRow["source"], right: ChargeImportRow["source"]) =>
  left.kind === right.kind && left.id === right.id && left.lineId === right.lineId;
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function useChargeImportSave(enterpriseId: string) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), host = useCorePageHost(),
    { can } = useSettlementNavigation(), cache = useQueryClient();
  // 与旧useEnterpriseOperation完全同键；刷新后仍能找到已有unknown，不迁移或另建定位。
  const storageKey = session.data ? JSON.stringify(["multimodal:pending", session.data.tenantId, session.data.subjectId,
    host.page.definition.id, enterpriseId]) : undefined, scopeKey = JSON.stringify(queryKey);
  type Pending = { operationId: string; expected?: ReturnType<typeof command.parse> };
  type Opening = { key?: string; scope: string; request: typeof request; active: boolean; busy: boolean; pending?: Pending };
  const openingRef = useRef<Opening | undefined>(undefined), live = useRef({ request, storageKey, scopeKey, session, can });
  live.current = { request, storageKey, scopeKey, session, can };
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [pending, setPending] = useState<string>(),
    [failure, setFailure] = useState<unknown>(), [receipt, setReceipt] = useState<SettlementReceipt>();
  useLayoutEffect(() => {
    const opening: Opening = { key: storageKey, scope: scopeKey, request, active: true, busy: false }; openingRef.current = opening;
    setReady(false); setBusy(false); setPending(undefined); setFailure(undefined); setReceipt(undefined);
    if (storageKey) try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) opening.pending = { operationId: Id.parse(JSON.parse(saved).operationId) };
      setPending(opening.pending?.operationId); setReady(true);
    } catch { setFailure(new Error("无法读取原操作定位，请恢复会话存储后办理")); }
    return () => { opening.active = false; };
  }, [storageKey, scopeKey, request]);
  const current = (opening: Opening | undefined) => Boolean(opening?.active && openingRef.current === opening
    && opening.key === live.current.storageKey && opening.scope === live.current.scopeKey
    && opening.request === live.current.request && live.current.session.isCurrent("multimodal"));
  const requireCurrent = (opening: Opening, write = false) => {
    if (!current(opening) || !live.current.can("settlements:read") || write && !live.current.can("settlements:prepare"))
      throw new DOMException("原费用范围、会话或权限已变化", "AbortError");
  };
  const clearReference = (opening: Opening) => {
    const saved = opening.key && sessionStorage.getItem(opening.key);
    if (!saved || Id.parse(JSON.parse(saved).operationId) !== opening.pending?.operationId)
      throw new Error("原操作定位已变化，请保留原号核对");
    sessionStorage.removeItem(opening.key!); opening.pending = undefined; setPending(undefined);
  };
  const accept = (opening: Opening, raw: unknown) => {
    requireCurrent(opening); const result = SettlementReceiptSchema.parse(raw), expected = opening.pending?.expected;
    if (result.operationId !== opening.pending?.operationId || result.enterprise.id !== enterpriseId
      || result.enterprise.tenantId !== live.current.session.data?.tenantId || result.settlement.kind !== "charge"
      || result.settlement.value.enterpriseId !== enterpriseId || result.settlement.value.tenantId !== result.enterprise.tenantId
      || result.settlement.adjustment !== null) throw new Error("原收据与本企业费用准备不一致");
    if (expected && (!sameSource(result.settlement.value.source, expected.source)
      || result.settlement.value.sourceFingerprint !== expected.sourceFingerprint || result.settlement.evidence !== expected.evidence))
      throw new Error("原费用收据与本行来源或核对依据不符");
    clearReference(opening); setReceipt(result); setFailure(undefined);
    void cache.invalidateQueries({ queryKey, refetchType: "none" }); return result;
  };
  const preview = async (rows: unknown[], signal: AbortSignal) => {
    const opening = openingRef.current;
    if (!ready || !opening?.key || opening.busy || opening.pending) throw new Error("请先核对原费用准备结果");
    requireCurrent(opening, true); signal.throwIfAborted(); opening.busy = true; setBusy(true); setFailure(undefined);
    try {
      const result = ChargeImportPreview.parse(await request(settlementPath(enterpriseId, "charge-import/preview"),
        { method: "post", data: { rows }, signal, retryAuthentication: false }));
      requireCurrent(opening, true); signal.throwIfAborted();
      if (result.enterpriseId !== enterpriseId || result.rows.length !== rows.length
        || result.rows.some((row, index) => {
          const original = ChargeImportRow.safeParse(rows[index]);
          return row.row !== index + 1 || Boolean(row.value && (!original.success || !sameSource(row.value.source, original.data.source)))
            || (row.state === "ready" || row.state === "existing") && (!row.value || !original.success)
            || row.state === "ready" && row.value?.existing !== null || row.state === "existing" && !row.value?.existing;
        })) throw new Error("预检结果与本批原费用来源不一致");
      setReceipt(undefined); return result;
    } catch (error) { if (current(opening)) setFailure(error); throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  const save = async (input: unknown) => {
    const opening = openingRef.current;
    if (!ready || !opening?.key || opening.busy || opening.pending) throw new Error("请先核对原费用准备结果");
    requireCurrent(opening, true); const body = command.parse(input);
    if (sessionStorage.getItem(opening.key)) throw new Error("已有原操作待核，不能覆盖原号");
    const operationId = crypto.randomUUID();
    sessionStorage.setItem(opening.key, JSON.stringify({ operationId }));
    opening.pending = { operationId, expected: body }; opening.busy = true; setPending(operationId); setBusy(true); setFailure(undefined); setReceipt(undefined);
    try { return accept(opening, await request(settlementPath(enterpriseId, "charge-import"),
      { method: "post", data: { ...body, operationId }, retryAuthentication: false })); }
    catch (error) { if (current(opening)) { if (rejected(error)) clearReference(opening); setFailure(error); } throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  const reconcile = async () => {
    const opening = openingRef.current;
    if (!ready || !opening?.pending || opening.busy) throw new Error("当前没有可核对的原费用操作");
    requireCurrent(opening); opening.busy = true; setBusy(true); setFailure(undefined);
    try {
      const result = ReceiptLookup.parse(await request(`/operations/${opening.pending.operationId}`)); requireCurrent(opening);
      if (result.status !== "recorded") throw new Error("暂未取得原费用收据，请保留原号继续核对");
      return accept(opening, result.receipt);
    } catch (error) { if (current(opening)) setFailure(error); throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  const visible = current(openingRef.current) && can("settlements:read");
  return { save, preview, reconcile, ready: visible && ready, busy: visible && busy,
    pending: current(openingRef.current) ? pending : undefined, receipt: visible ? receipt : undefined, failure: visible ? failure : undefined };
}

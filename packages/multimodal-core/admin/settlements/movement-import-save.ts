/** 导入行沿原操作号顺序保存；写入／预检核money权，原GET回读核read权，失应答保留原号。 */
import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Id, ReceiptLookup } from "@rental-os/multimodal-core/contracts";
import { useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { SettlementReceiptSchema, type SettlementReceipt } from "../../src/settlements/receipt-contracts";
import { SaveImportedMovement } from "../../src/settlements/movement-import/contracts";
import { settlementPath, useSettlementNavigation } from "./shared";
import { readMovementImportPreview } from "./movement-import-recovery";
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function useMovementImportSave(enterpriseId: string) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation(), cache = useQueryClient();
  const storageKey = session.data ? JSON.stringify(["multimodal:bank-import-pending", session.data.tenantId, session.data.subjectId, enterpriseId]) : undefined;
  type Opening = { key: string | undefined; request: typeof request; active: boolean; pending?: string; busy: boolean };
  const openingRef = useRef<Opening | undefined>(undefined), live = useRef({ request, storageKey, session, can }); live.current = { request, storageKey, session, can };
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [pending, setPending] = useState<string>(), [failure, setFailure] = useState<unknown>();
  useLayoutEffect(() => {
    const opening: Opening = { key: storageKey, request, active: true, busy: false }; openingRef.current = opening;
    setReady(false); setPending(undefined); setBusy(false); setFailure(undefined);
    if (storageKey) try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) opening.pending = Id.parse(JSON.parse(saved).operationId);
      setPending(opening.pending); setReady(true);
    } catch { setFailure(new Error("无法读取待核操作定位，请恢复会话存储后再办理")); }
    return () => { opening.active = false; };
  }, [storageKey, request]);
  const current = (opening: Opening) => opening.active && opening === openingRef.current && opening.request === live.current.request
    && opening.key === live.current.storageKey && live.current.session.isCurrent("multimodal");
  const requireCurrent = (opening: Opening, permission: "settlements:money" | "settlements:read" = "settlements:money") => {
    if (!current(opening) || !live.current.can(permission)) throw new DOMException("原导入范围或权限已变化", "AbortError");
  };
  const accept = (opening: Opening, raw: unknown, permission: "settlements:money" | "settlements:read" = "settlements:money") => {
    requireCurrent(opening, permission); const receipt = SettlementReceiptSchema.parse(raw);
    if (receipt.operationId !== opening.pending || receipt.enterprise.id !== enterpriseId || receipt.enterprise.tenantId !== session.data?.tenantId
      || receipt.settlement.kind !== "movement" || receipt.settlement.value.enterpriseId !== enterpriseId) throw new Error("返回收据与原导入操作不一致");
    // 存储清理失败时仍保留原号待回读，不冒险启动下一行。
    sessionStorage.removeItem(opening.key!); opening.pending = undefined; setPending(undefined);
    void cache.invalidateQueries({ queryKey, refetchType: "none" }); return receipt;
  };
  const save = async (rows: unknown[], onSaved: (index: number, receipt: SettlementReceipt) => void) => {
    const opening = openingRef.current;
    if (!ready || !opening?.key || opening.busy || opening.pending) throw new Error("请先核对原导入操作");
    requireCurrent(opening); opening.busy = true; setBusy(true); setFailure(undefined);
    try {
      for (const [index, input] of rows.entries()) {
        requireCurrent(opening); const body = SaveImportedMovement.parse(input);
        sessionStorage.setItem(opening.key, JSON.stringify({ operationId: body.operationId }));
        opening.pending = body.operationId; setPending(body.operationId);
        try {
          const receipt = accept(opening, await request(settlementPath(enterpriseId, "movement-import"), { method: "post", data: body, retryAuthentication: false }));
          onSaved(index, receipt);
        } catch (error) {
          if (current(opening) && rejected(error)) { sessionStorage.removeItem(opening.key); opening.pending = undefined; setPending(undefined); }
          throw error;
        }
      }
    } catch (error) { if (current(opening)) setFailure(error); throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  const preview = async (rows: unknown[], signal?: AbortSignal) => {
    const opening = openingRef.current;
    if (!ready || !opening?.key || opening.busy) throw new Error("当前导入范围尚未就绪");
    requireCurrent(opening); opening.busy = true; setBusy(true); setFailure(undefined);
    try {
      const value = await readMovementImportPreview(request, enterpriseId, rows, () => requireCurrent(opening), opening.pending, signal);
      if (value.recoveredOperationId) {
        // 通用收据只向原actor开放；原文件预检已复核同源原文和当前业务权，可解除这一个原号的待核。
        sessionStorage.removeItem(opening.key); opening.pending = undefined; setPending(undefined);
        void cache.invalidateQueries({ queryKey, refetchType: "none" });
      }
      return value.result;
    } catch (error) { if (current(opening)) setFailure(error); throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  const reconcile = async () => {
    const opening = openingRef.current;
    if (!ready || !opening?.pending || opening.busy) throw new Error("当前没有可回读的原导入操作");
    requireCurrent(opening, "settlements:read"); opening.busy = true; setBusy(true); setFailure(undefined);
    try {
      const response = ReceiptLookup.parse(await request(`/operations/${opening.pending}`)); requireCurrent(opening, "settlements:read");
      if (response.status !== "recorded") throw new Error("尚未取得原导入收据，请保留原号继续核对");
      return accept(opening, response.receipt, "settlements:read");
    } catch (error) { if (current(opening)) setFailure(error); throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  return { save, preview, reconcile, ready, busy, pending, failure };
}

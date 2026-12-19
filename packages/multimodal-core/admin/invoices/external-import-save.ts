/** 导入行沿原操作号顺序保存；只缓存待核操作定位，失应答停止后续并读取原收据。 */
import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { Id, ReceiptLookup } from "@rental-os/multimodal-core/contracts";
import { useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { InvoiceReceiptSchema } from "../../src/invoices/receipts";
import { SaveImportedInvoice } from "../../src/invoices/external-import/contracts";
import { invoicePath, useInvoiceNavigation } from "./shared";
type InvoiceReceipt = z.infer<typeof InvoiceReceiptSchema>;
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function useInvoiceImportSave(enterpriseId: string) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useInvoiceNavigation(), cache = useQueryClient();
  const storageKey = session.data ? JSON.stringify(["multimodal:invoice-import-pending", session.data.tenantId, session.data.subjectId, enterpriseId]) : undefined;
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
  const requireCurrent = (opening: Opening) => {
    if (!current(opening) || !live.current.can("invoices:register")) throw new DOMException("原导入范围或权限已变化", "AbortError");
  };
  const accept = (opening: Opening, raw: unknown) => {
    requireCurrent(opening); const receipt = InvoiceReceiptSchema.parse(raw);
    if (receipt.operationId !== opening.pending || receipt.enterprise.id !== enterpriseId || receipt.enterprise.tenantId !== session.data?.tenantId
      || !["book", "observation"].includes(receipt.invoice.kind) || (receipt.invoice.kind === "book" || receipt.invoice.kind === "observation") && receipt.invoice.value.enterpriseId !== enterpriseId) throw new Error("返回收据与原导入操作不一致");
    // 存储清理失败时仍保留原号待回读，不冒险启动下一行。
    sessionStorage.removeItem(opening.key!); opening.pending = undefined; setPending(undefined);
    void cache.invalidateQueries({ queryKey, refetchType: "none" }); return receipt;
  };
  const save = async (rows: unknown[], onSaved: (index: number, receipt: InvoiceReceipt) => void) => {
    const opening = openingRef.current;
    if (!ready || !opening?.key || opening.busy || opening.pending) throw new Error("请先核对原导入操作");
    requireCurrent(opening); opening.busy = true; setBusy(true); setFailure(undefined);
    try {
      for (const [index, input] of rows.entries()) {
        requireCurrent(opening); const body = SaveImportedInvoice.parse(input);
        sessionStorage.setItem(opening.key, JSON.stringify({ operationId: body.operationId }));
        opening.pending = body.operationId; setPending(body.operationId);
        try {
          const receipt = accept(opening, await request(invoicePath(enterpriseId, "external-import"), { method: "post", data: body, retryAuthentication: false }));
          onSaved(index, receipt);
        } catch (error) {
          if (current(opening) && rejected(error)) { sessionStorage.removeItem(opening.key); opening.pending = undefined; setPending(undefined); }
          throw error;
        }
      }
    } catch (error) { if (current(opening)) setFailure(error); throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  const reconcile = async () => {
    const opening = openingRef.current;
    if (!ready || !opening?.pending || opening.busy) throw new Error("当前没有可回读的原导入操作");
    requireCurrent(opening); opening.busy = true; setBusy(true); setFailure(undefined);
    try {
      const response = ReceiptLookup.parse(await request(`/operations/${opening.pending}`)); requireCurrent(opening);
      if (response.status !== "recorded") throw new Error("尚未取得原导入收据，请保留原号继续核对");
      return accept(opening, response.receipt);
    } catch (error) { if (current(opening)) setFailure(error); throw error; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  };
  return { save, reconcile, ready, busy, pending, failure };
}

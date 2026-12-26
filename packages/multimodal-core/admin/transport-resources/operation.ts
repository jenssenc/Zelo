/** 复用公共HTTP、缓存和会话，保留原操作定位及恢复必需字段；未知结果只走原收据或业务观察入口。 */
import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { z } from "zod";
import { TransportReceiptLookup, TransportReceiptSchema, type TransportReceipt } from "../../src/transport-resources/contracts";
export { enterpriseOperationFailure as transportOperationFailure } from "../operations";

function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function useMultimodalOriginalOperation<Result extends { operationId: string }>(contract: {
  module: string; receipt(input: unknown): Result; lookup(input: unknown): { status: "unavailable" } | { status: "recorded"; receipt: Result };
  /** 同一原件由多个详情页办理时，共用原号围栏。普通页面仍按各自入口隔离。 */
  sharedPageScope?: string;
  identity(receipt: Result): { id: string; tenantId: string; enterpriseId: string | null; subjectId?: string };
  recovery?: {
    /** 只保留原观察入口必需的闭合命令；不从缓存取得授权或生成新操作号。 */
    command?(input: unknown): Record<string, unknown> & { operationId: string };
    lookup(request: ReturnType<typeof useCoreRequest>["request"], operationId: string, command: unknown): Promise<unknown>;
  };
}, recordId?: string, enterpriseId?: string | null) {
  const { request, queryKey } = useCoreRequest(), host = useCorePageHost(), session = useCoreSession(), cache = useQueryClient();
  const storageKey = session.data ? JSON.stringify([`multimodal:${contract.module}:pending`, session.data.tenantId, session.data.subjectId,
    contract.sharedPageScope ?? host.page.definition.id, recordId ?? "new", enterpriseId ?? null]) : undefined;
  type Opening = { storageKey: string | undefined; request: typeof request; active: boolean };
  const pending = useRef<string | undefined>(undefined), pendingCommand = useRef<unknown>(undefined), inFlight = useRef(false), finished = useRef<Result | undefined>(undefined), loaded = useRef<Opening | undefined>(undefined);
  const live = useRef({ storageKey, request }); live.current = { storageKey, request };
  const [busy, setBusy] = useState(false), [unknown, setUnknown] = useState(false), [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<unknown>(), [receipt, setReceipt] = useState<Result>();
  useLayoutEffect(() => {
    // 请求寿命由公共hook提供；这里只隔离本组件对象切换后的显示和原操作定位。
    const opening: Opening = { storageKey, request, active: true }; loaded.current = opening;
    pending.current = undefined; pendingCommand.current = undefined; inFlight.current = false; finished.current = undefined;
    setBusy(false); setUnknown(false); setReady(false); setFailure(undefined); setReceipt(undefined);
    if (storageKey) try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const original = JSON.parse(saved);
        pending.current = z.string().uuid().parse(original.operationId);
        if (contract.recovery?.command) {
          const command = contract.recovery.command(original.command);
          if (command.operationId !== pending.current) throw new Error("原恢复命令与操作号不符");
          pendingCommand.current = command;
        }
      }
      setUnknown(Boolean(pending.current)); setReady(true);
    } catch { setFailure(new Error("无法读取原操作定位，请恢复会话存储后办理")); }
    return () => { opening.active = false; };
  }, [storageKey, request]);
  const isCurrent = (opening: Opening | undefined) => Boolean(opening?.active && loaded.current === opening
    && opening.storageKey === storageKey && live.current.storageKey === storageKey && opening.request === request
    && live.current.request === request && session.isCurrent("multimodal"));
  const requireCurrent = (opening: Opening | undefined) => {
    if (!isCurrent(opening)) throw new DOMException("原操作页面或会话已变化，请回到原范围核对收据", "AbortError");
  };
  const clear = () => { try { if (storageKey) sessionStorage.removeItem(storageKey); } catch { return; } };
  const accept = (opening: Opening | undefined, input: unknown) => {
    requireCurrent(opening);
    const result = contract.receipt(input), identity = contract.identity(result);
    if (result.operationId !== pending.current || identity.tenantId !== session.data?.tenantId || recordId && identity.id !== recordId
      || identity.subjectId !== undefined && identity.subjectId !== session.data?.subjectId
      || enterpriseId !== undefined && identity.enterpriseId !== enterpriseId) throw new Error("返回结果与原操作不符");
    finished.current = result; clear(); pending.current = undefined; pendingCommand.current = undefined; setUnknown(false); setFailure(undefined); setReceipt(result);
    void cache.invalidateQueries({ queryKey, refetchType: "none" }); return result;
  };
  const execute = async (path: string, data: Record<string, unknown>, preparedOperationId?: string) => {
    const opening = loaded.current;
    if (!ready || !storageKey || !isCurrent(opening)) throw new Error("当前会话不可办理");
    if (inFlight.current || pending.current || finished.current) throw new Error("请先核对原操作或查看已保存结果");
    // 已经核对过的预览命令沿原号提交，断线后也只查这个号。
    const operationId = preparedOperationId === undefined ? crypto.randomUUID() : z.string().uuid().parse(preparedOperationId);
    const command = { ...data, operationId }, recoveryCommand = contract.recovery?.command?.(command);
    sessionStorage.setItem(storageKey, JSON.stringify({ operationId, ...(recoveryCommand ? { command: recoveryCommand } : {}) }));
    pending.current = operationId; pendingCommand.current = recoveryCommand;
    inFlight.current = true; setBusy(true); setFailure(undefined);
    try { return accept(opening, await request(path, { method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      if (isCurrent(opening)) { if (rejected(error)) { clear(); pending.current = undefined; pendingCommand.current = undefined; } else setUnknown(true); setFailure(error); }
      throw error;
    } finally { if (isCurrent(opening)) { inFlight.current = false; setBusy(false); } }
  };
  const reconcile = async () => {
    const opening = loaded.current;
    if (!ready || !pending.current || inFlight.current || !isCurrent(opening)) throw new Error("当前没有可核对的原操作");
    inFlight.current = true; setBusy(true);
    try {
      const response = contract.recovery ? await contract.recovery.lookup(request, pending.current, pendingCommand.current)
        : await request(`/operations/${pending.current}`); requireCurrent(opening);
      const result = contract.lookup(response);
      if (result.status !== "recorded") throw new Error("暂未取得原收据，请保留原操作号继续核对");
      return accept(opening, result.receipt);
    } catch (error) { if (isCurrent(opening)) setFailure(error); throw error; }
    finally { if (isCurrent(opening)) { inFlight.current = false; setBusy(false); } }
  };
  const prepareNext = () => {
    if (pending.current || inFlight.current || unknown || !ready || !isCurrent(loaded.current)) throw new Error("原结果尚未核清");
    finished.current = undefined; setReceipt(undefined); setFailure(undefined);
  };
  const current = loaded.current?.active && loaded.current.storageKey === storageKey && loaded.current.request === request;
  return { execute, reconcile, prepareNext, receipt: current ? receipt : undefined, busy: Boolean(current && busy), unknown: Boolean(current && unknown),
    ready: Boolean(current && ready), failure: current ? failure : undefined, operationId: current ? pending.current : undefined };
}
export function useTransportOperation(recordId?: string, enterpriseId?: string | null) {
  return useMultimodalOriginalOperation<TransportReceipt>({ module: "transport", receipt: input => TransportReceiptSchema.parse(input),
    lookup: input => TransportReceiptLookup.parse(input), identity: receipt => receipt.record }, recordId, enterpriseId);
}

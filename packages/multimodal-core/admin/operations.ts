/** 页面只负责原请求/回执状态；正式授权、状态和幂等由Core服务处理，不自动重试写入。 */
import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { Id, ReceiptLookup, ReceiptSchema, type Receipt } from "@rental-os/multimodal-core/contracts";
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
/** 只呈现本Core已知拒绝的业务说明，网络／未知异常不透出任意响应正文。 */
export function enterpriseOperationFailure(error: unknown) {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return rejected(error) && typeof message === "string" && message.length <= 300
    ? message : "请核对资料、当前权限及对象状态后再办理。";
}
export function useEnterpriseOperation(enterpriseId?: string) {
  const { request, queryKey } = useCoreRequest(), cache = useQueryClient(), session = useCoreSession(), host = useCorePageHost();
  // 只存原操作定位，不存凭据、企业正文或权限。刷新/离页回来后仍须服务端复权读取原收据。
  const storageKey = session.data ? JSON.stringify(["multimodal:pending", session.data.tenantId, session.data.subjectId,
    host.page.definition.id, enterpriseId ?? null]) : undefined;
  type Opening = { storageKey: string | undefined; request: typeof request; active: boolean };
  const original = useRef<{ operationId: string } | undefined>(undefined), loaded = useRef<Opening | undefined>(undefined);
  const live = useRef({ storageKey, request }); live.current = { storageKey, request };
  const inFlight = useRef(false), finished = useRef<Receipt | undefined>(undefined);
  const [busy, setBusy] = useState(false), [unknown, setUnknown] = useState(false), [failure, setFailure] = useState<unknown>();
  const [receipt, setReceipt] = useState<Receipt>(), [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    // 公共请求负责会话及页面寿命；这里清除旧对象的显示，不删除尚待核对的原操作定位。
    const opening: Opening = { storageKey, request, active: true }; loaded.current = opening;
    original.current = undefined; inFlight.current = false; finished.current = undefined;
    setBusy(false); setUnknown(false); setReady(false); setFailure(undefined); setReceipt(undefined);
    if (storageKey) try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) { const value = JSON.parse(saved); original.current = { operationId: Id.parse(value.operationId) }; setUnknown(true); }
      setReady(true);
    } catch { setReady(false); setFailure(new Error("无法读取原操作定位，请恢复浏览器会话存储后再提交")); }
    return () => { opening.active = false; };
  }, [storageKey, request]);
  const isCurrent = (opening: Opening | undefined) => Boolean(opening?.active && loaded.current === opening
    && opening.storageKey === storageKey && live.current.storageKey === storageKey
    && opening.request === request && live.current.request === request && session.isCurrent("multimodal"));
  const requireCurrent = (opening: Opening | undefined) => {
    if (!isCurrent(opening)) throw new DOMException("原操作页面或会话已变化，请回到原范围核对收据", "AbortError");
  };
  const clearReference = () => {
    // 已确认成功不因本地清理失败变为unknown；残留定位下次仍只读取同一原收据。
    try { if (storageKey) sessionStorage.removeItem(storageKey); } catch { /* 保留安全定位即可恢复。 */ }
  };
  const accept = (opening: Opening | undefined, value: unknown) => {
    requireCurrent(opening);
    const parsed = ReceiptSchema.parse(value);
    if (parsed.operationId !== original.current?.operationId || parsed.enterprise.tenantId !== session.data?.tenantId
      || enterpriseId && parsed.enterprise.id !== enterpriseId)
      throw new Error("返回的收据与原操作不一致");
    finished.current = parsed; clearReference(); original.current = undefined;
    setUnknown(false); setReceipt(parsed); setFailure(undefined);
    // 刷新读取失败不改变已确认的业务结果。
    void cache.invalidateQueries({ queryKey, refetchType: "none" });
    return parsed;
  };
  const execute = async (path: string, data: Record<string, unknown>, preparedOperationId?: string) => {
    const opening = loaded.current;
    if (!ready || !storageKey || !isCurrent(opening)) throw new Error("请先核对当前会话及原操作定位");
    if (inFlight.current || original.current || finished.current) throw new Error("请先核对原操作或查看已保存结果");
    const operationId = preparedOperationId === undefined ? crypto.randomUUID() : Id.parse(preparedOperationId);
    sessionStorage.setItem(storageKey, JSON.stringify({ operationId }));
    original.current = { operationId };
    inFlight.current = true; setBusy(true); setFailure(undefined);
    try { return accept(opening, await request(path, { method: "post", data: { ...data, operationId }, retryAuthentication: false })); }
    catch (error) {
      if (isCurrent(opening)) { if (rejected(error)) { clearReference(); original.current = undefined; } else setUnknown(true); setFailure(error); }
      throw error;
    } finally { if (isCurrent(opening)) { inFlight.current = false; setBusy(false); } }
  };
  const reconcile = async () => {
    const opening = loaded.current;
    if (!ready || !original.current || inFlight.current || !isCurrent(opening)) throw new Error("当前没有可核对的原操作");
    inFlight.current = true; setBusy(true);
    try {
      const response = await request(`/operations/${original.current.operationId}`); requireCurrent(opening);
      const value = ReceiptLookup.parse(response);
      if (value.status !== "recorded") throw new Error("暂未取得原收据，请保留操作号稍后核对；不要重新提交");
      return accept(opening, value.receipt);
    } catch (error) { if (isCurrent(opening)) setFailure(error); throw error; }
    finally { if (isCurrent(opening)) { inFlight.current = false; setBusy(false); } }
  };
  const prepareNext = () => {
    // 仅在原操作已有可信结果或被明确拒绝后开始下一笔；unknown不能换号重做。
    if (!ready || inFlight.current || original.current || unknown || !isCurrent(loaded.current))
      throw new Error("请先核对原操作结果");
    finished.current = undefined; setReceipt(undefined); setFailure(undefined);
  };
  const current = loaded.current?.active && loaded.current.storageKey === storageKey && loaded.current.request === request;
  return { execute, reconcile, prepareNext, busy: Boolean(current && busy), unknown: Boolean(current && unknown),
    failure: current ? failure : undefined, receipt: current ? receipt : undefined, ready: Boolean(current && ready),
    operationId: current ? original.current?.operationId : undefined };
}

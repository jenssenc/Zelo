/** 只缓存原准备/Task续办定位，不缓存目标正文或授权。失应答和刷新只读同一原号。 */
import { useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { useCorePageHost, useCoreSession } from "@rental-os/platform-admin/core";
import { ContinueTask, PreparationQuery, Selection } from "../../ai/operator/contracts";
import { OperatorProposalDecision } from "../../ai/operator/proposal-contracts";

const Locator = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preparation"), query: PreparationQuery }).strict(),
  z.object({ kind: z.literal("creation"), query: PreparationQuery }).strict(),
  z.object({ kind: z.literal("continuation"), query: ContinueTask }).strict(),
  z.object({ kind: z.literal("decision"), query: OperatorProposalDecision }).strict()
]);
export type AssistantLocator = z.infer<typeof Locator>;
export function useAssistantOriginal(selection: Selection) {
  const host = useCorePageHost(), session = useCoreSession();
  const storageKey = session.data ? JSON.stringify(["multimodal:operator-assistant", session.data.tenantId, session.data.subjectId,
    host.page.definition.id, host.params?.taskId ?? null, selection]) : null;
  const [locator, setLocator] = useState<AssistantLocator | null>(null), [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [preparedQuery, setPreparedQuery] = useState<z.infer<typeof PreparationQuery> | null>(null);
  const active = useRef({ key: storageKey, live: false, locator: null as AssistantLocator | null, busy: false });
  const latest = useRef({ storageKey, session, lifetime: host.lifetimeKey }); latest.current = { storageKey, session, lifetime: host.lifetimeKey };
  useLayoutEffect(() => {
    const opening = { key: storageKey, live: true, locator: null as AssistantLocator | null, busy: false };
    active.current = opening; setReady(false); setBusy(false); setLocator(null); setError(false); setPreparedQuery(null);
    if (storageKey) try {
      const saved = sessionStorage.getItem(storageKey), value = saved ? Locator.parse(JSON.parse(saved)) : null;
      if (value && JSON.stringify(value.query.selection) !== JSON.stringify(selection)) throw new Error("原范围不一致");
      const savedPreparation = sessionStorage.getItem(`${storageKey}:prepared`);
      const reference = savedPreparation ? PreparationQuery.parse(JSON.parse(savedPreparation)) : null;
      if (reference && JSON.stringify(reference.selection) !== JSON.stringify(selection)) throw new Error("原准备范围不一致");
      setPreparedQuery(reference);
      opening.locator = value; setLocator(value); setReady(true);
    } catch { setError(true); }
    return () => { opening.live = false; };
  }, [storageKey, host.lifetimeKey]);
  const current = (opening: typeof active.current) => opening.live && opening === active.current && opening.key === latest.current.storageKey
    && latest.current.session.isCurrent("multimodal");
  async function run<T>(value: AssistantLocator, send: () => Promise<T>) {
    const opening = active.current;
    if (!ready || !storageKey || !current(opening) || opening.busy || opening.locator) throw new Error("请先核对原操作");
    const checked = Locator.parse(value);
    if (JSON.stringify(checked.query.selection) !== JSON.stringify(selection)) throw new Error("当前范围已变化");
    // 必须先保存定位才发请求；浏览器持久失败不能发出写入。
    sessionStorage.setItem(storageKey, JSON.stringify(checked));
    opening.locator = checked; opening.busy = true; setLocator(checked); setBusy(true);
    try { const result = await send(); if (!current(opening)) throw new DOMException("页面已失效", "AbortError"); return result; }
    finally { if (current(opening)) { opening.busy = false; setBusy(false); } }
  }
  function settled() {
    const opening = active.current;
    if (!current(opening) || !storageKey) throw new DOMException("页面已失效", "AbortError");
    // 仅调用方已解码到原持久结果时允许清除；未观察到/unknown不能调用。
    sessionStorage.removeItem(storageKey); opening.locator = null; setLocator(null);
  }
  function rememberPreparation(query: z.infer<typeof PreparationQuery> | null) {
    if (!current(active.current) || !storageKey) throw new DOMException("页面已失效", "AbortError");
    if (query) {
      const value = PreparationQuery.parse(query);
      if (JSON.stringify(value.selection) !== JSON.stringify(selection)) throw new Error("原准备范围不一致");
      sessionStorage.setItem(`${storageKey}:prepared`, JSON.stringify(value)); setPreparedQuery(value);
    } else { sessionStorage.removeItem(`${storageKey}:prepared`); setPreparedQuery(null); }
  }
  const valid = active.current.live && active.current.key === storageKey;
  return { run, settled, rememberPreparation, preparedQuery: valid ? preparedQuery : null, locator: valid ? locator : null,
    ready: valid && ready, busy: valid && busy, storageError: error };
}

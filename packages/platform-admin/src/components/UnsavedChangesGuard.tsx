import { useEffect, useLayoutEffect } from "react";
import { useBlocker } from "react-router-dom";
import { Modal } from "./ui";
import { useLocale } from "../app/locale";

// 切换空间会重建路由。只收集本次挂载的表单标识，不读取内容，也不提前清除草稿。
const sessionChangeEvent = "rental-desktop-before-session-change";
export function inspectSessionDrafts() {
  const drafts = new Set<symbol>();
  const ready = window.dispatchEvent(new CustomEvent(sessionChangeEvent, { cancelable: true, detail: drafts }));
  return { ready, dirty: drafts.size > 0, current() {
    const latest = new Set<symbol>();
    return window.dispatchEvent(new CustomEvent(sessionChangeEvent, { cancelable: true, detail: latest }))
      && drafts.size === latest.size && [...latest].every(item => drafts.has(item));
  } };
}

/** One mounted editor per route. Keep native unload and SPA navigation separate. */
export function UnsavedChangesGuard({ dirty, busy = false }: { dirty: boolean; busy?: boolean }) {
  const { t } = useLocale();
  const blocker = useBlocker(dirty || busy);
  useLayoutEffect(() => {
    if (!dirty && !busy) return;
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", leave);
    // Native account/space controls cannot discard a route's draft before the SPA blocker can run.
    const identity = Symbol();
    const sessionChange = (event: Event) => {
      if (busy || !(event instanceof CustomEvent) || !(event.detail instanceof Set)) event.preventDefault();
      else event.detail.add(identity);
    };
    window.addEventListener(sessionChangeEvent, sessionChange);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener(sessionChangeEvent, sessionChange);
    };
  }, [dirty, busy]);
  useEffect(() => {
    // A save completed while navigation was pending: stay on the saved page.
    if (!dirty && !busy && blocker.state === "blocked") blocker.reset();
  }, [dirty, busy, blocker]);
  return <Modal open={blocker.state === "blocked"} title={t("有未保存的改动，确定放弃吗？")}
    mask={{ closable: false }} keyboard={!busy} closable={!busy}
    okText={t("放弃并离开")} cancelText={t("继续编辑")}
    okButtonProps={{ disabled: busy }} cancelButtonProps={{ disabled: busy }}
    onOk={() => { if (!busy && blocker.state === "blocked") blocker.proceed(); }}
    onCancel={() => { if (!busy && blocker.state === "blocked") blocker.reset(); }}>
    {t(busy ? "正在保存，请等待操作完成。" : "离开后未保存的输入将丢失。")}
  </Modal>;
}

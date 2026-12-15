/** Only route gestures to mounted reference controls. Row markup describes
 * grouping, never field values, locators or authority. */
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Plus } from "lucide-react";
import { AnimatedIcon } from "./AnimatedIcon";
import { useLocale } from "../../app/locale";

type Entry = { key: object; locator: string; label: string; current(): boolean };
type Controls<T> = Map<HTMLButtonElement, T>;
const boundary = "[data-agent-reference-scope],[data-copilot-record]";
const interactive = "a,button,input,textarea,select,label,summary,video,audio,[contenteditable],[role=link],[role=button],[role=textbox],[role=combobox],[role=checkbox],[role=menu],[role=switch],[data-agent-menu-exclude]";
const blocked = "[inert],[hidden],[aria-hidden=true],[data-copilot-disabled=true],[data-copilot-list][aria-busy=true]";

function resolve<T extends Entry>(controls: Controls<T>, target: Element) {
  const scope = target.closest(boundary);
  if (!scope || scope.closest(blocked) || !scope.matches("[data-agent-reference-scope],tr[data-copilot-record],[data-record-card],[data-copilot-detail][data-copilot-id]")) return;
  const list = scope.closest("[data-copilot-list]");
  const grouped = list && scope.matches("tr[aria-selected=true]");
  const count = grouped ? Number(list.getAttribute("data-agent-selected-count")) : 1;
  if (!Number.isSafeInteger(count) || count < 1) return;
  const rows = new Map<Element, T>();
  for (const [button, entry] of controls) {
    const row = button.closest(boundary);
    if (!row || (row !== scope && !(grouped && row.matches("tr[aria-selected=true]") && row.closest("[data-copilot-list]") === list))) continue;
    if (rows.has(row) || !button.isConnected || !button.getClientRects().length || button.matches(":disabled")
      || button.closest(blocked) || !entry.current()) return;
    rows.set(row, entry);
  }
  // A filtered, virtualized or partly unloaded selection cannot be shortened.
  const values = [...rows.values()];
  if (!rows.has(scope) || rows.size !== count || new Set(values.map(entry => entry.locator)).size !== count) return;
  return values;
}

export function AgentReferenceMenu<T extends Entry>({ controls, choose, canAdd }: {
  controls: Controls<T>; choose(values: T[], ask: boolean): void; canAdd(values: T[]): boolean;
}) {
  const en = useLocale().locale === "en-US";
  const [menu, setMenu] = useState<{ x: number; y: number; target: Element; origin: Element | null; values: T[]; owner: Controls<T> }>();
  useLayoutEffect(() => {
    const close = () => setMenu(undefined);
    const show = (event: MouseEvent | KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || document.hidden || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey
        || target.closest(interactive) && !target.closest(".business-agent-reference") || window.getSelection()?.isCollapsed === false) return;
      const keyboard = event instanceof KeyboardEvent;
      if (keyboard && !(event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) return;
      const values = resolve(controls, target);
      if (!values) return;
      event.preventDefault();
      const rect = target.getBoundingClientRect();
      setMenu({ x: keyboard ? rect.left : event.clientX, y: keyboard ? rect.bottom : event.clientY, target, origin: document.activeElement, values, owner: controls });
    };
    document.addEventListener("contextmenu", show);
    document.addEventListener("keydown", show);
    document.addEventListener("visibilitychange", close);
    window.addEventListener("popstate", close);
    return () => {
      document.removeEventListener("contextmenu", show);
      document.removeEventListener("keydown", show);
      document.removeEventListener("visibilitychange", close);
      window.removeEventListener("popstate", close);
    };
  }, [controls]);
  if (!menu || menu.owner !== controls || !menu.target.isConnected || !menu.values.every(item => item.current())) return null;
  const { values, target } = menu;
  function apply(ask: boolean) {
    setMenu(undefined);
    const live = resolve(controls, target);
    if (!document.hidden && live && live.length === values.length && live.every((item, i) => item.key === values[i].key)
      && canAdd(live)) choose(live, ask);
  }
  const allowed = canAdd(values);
  return createPortal(<Menu.Root open modal={false} onOpenChange={next => { if (!next) setMenu(undefined); }}>
    <Menu.Trigger tabIndex={-1} aria-hidden="true" style={{ position: "fixed", left: menu.x, top: menu.y,
      pointerEvents: "none", opacity: 0, padding: 0, border: 0, width: 1, height: 1 }} />
    <Menu.Portal><Menu.Content className="business-agent-menu" align="start" sideOffset={4} collisionPadding={8}
      aria-label={en ? "Agent references" : "Agent 引用"} onCloseAutoFocus={e => e.preventDefault()}
      onEscapeKeyDown={() => { if (menu.origin instanceof HTMLElement && menu.origin.isConnected) menu.origin.focus({ preventScroll: true }); }}>
      <Menu.Label>{values.length === 1 ? values[0].label : en ? values.length + " records" : "已选 " + values.length + " 条记录"}</Menu.Label>
      <Menu.Item disabled={!allowed} onSelect={() => apply(true)}><AnimatedIcon name="ai" />{en ? "Ask Agent" : "询问 Agent"}</Menu.Item>
      <Menu.Item disabled={!allowed} onSelect={() => apply(false)}><Plus size={16} />{en ? "Add to sidebar" : "添加到侧栏"}</Menu.Item>
      {!allowed && <Menu.Label>{en ? "Keep up to 10 references" : "最多保留 10 项引用"}</Menu.Label>}
    </Menu.Content></Menu.Portal>
  </Menu.Root>, document.body);
}

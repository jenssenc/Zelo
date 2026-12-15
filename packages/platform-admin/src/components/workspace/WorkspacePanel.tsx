/** 公共可停靠面板及窄屏浮层。可把唯一顶栏放在分栏正文上方；业务内容和权限由宿主提供。 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ADMIN_SHELL_METRICS } from "../../app/designTokens";
import { AnimatedIcon } from "../ui/AnimatedIcon";
import { AssistantSpark } from "../AssistantMark";
import { Tooltip } from "../ui/Tooltip";
import { useLocale } from "../../app/locale";
import "./WorkspacePanel.css";

const narrowViewportQuery = "(width < 768px)";
const minDockWidth = 640;
const panelFocusSelector = "button, a[href], input, textarea, select, summary, [contenteditable], [tabindex]";

function isVisibleFocusRegion(node: Element) {
  return !node.closest('[hidden], [inert], [aria-hidden="true"]')
    && node.getClientRects().length > 0 && window.getComputedStyle(node).visibility === "visible";
}

function panelTabStops(pane: HTMLElement) {
  // Inactive sheets stay mounted to keep their drafts. Recompute on Tab so
  // the two ends of the loop always belong to the current visible view.
  return [...pane.querySelectorAll<HTMLElement>(panelFocusSelector)]
    .filter(node => node.tabIndex >= 0 && !node.matches(':disabled, [aria-disabled="true"], input[type="hidden"]') && isVisibleFocusRegion(node))
    .sort((left, right) => (left.tabIndex || Number.MAX_SAFE_INTEGER) - (right.tabIndex || Number.MAX_SAFE_INTEGER));
}

function canDockPanel(hostWidth: number, viewport: MediaQueryList | null) {
  return hostWidth >= minDockWidth && viewport !== null && !viewport.matches;
}

function readStoredPanelWidth(storageKey: string | undefined, fallback: number, minWidth: number, maxWidth: number) {
  if (!storageKey) return fallback;
  try {
    const raw = Number(window.localStorage.getItem(storageKey));
    return Number.isFinite(raw) && raw >= minWidth && raw <= maxWidth ? Math.round(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function WorkspacePanelToggle({ open, onChange, label, controls, attention, companion }: {
  open: boolean; onChange: (open: boolean) => void; label: string; controls: string; attention?: string; companion?: boolean;
}) {
  const description = useId();
  return <Tooltip title={attention ? `${label} · ${attention}` : label}><button type="button" className="workspace-copilot-entry" data-companion={companion || undefined} aria-label={label}
    aria-describedby={attention ? description : undefined} aria-controls={controls} aria-expanded={open}
    data-attention={attention ? '' : undefined} data-sound="press" onClick={() => onChange(!open)}>
    {companion && !open ? <AssistantSpark /> : <AnimatedIcon key={open ? "close" : "open"} name={open ? "panelRightClose" : "panelRightOpen"} style={{ fontSize: 16 }} />}
    {companion && !open && <span className="companion-label">{label}</span>}
    {attention && <span id={description} className="sr-only">{attention}</span>}
  </button></Tooltip>;
}

export function WorkspacePanel({ open, onClose, label, id, panel, children, header, defaultWidth = ADMIN_SHELL_METRICS.workspacePanelDefaultWidth,
  minWidth = ADMIN_SHELL_METRICS.workspacePanelMinWidth, maxWidth = ADMIN_SHELL_METRICS.workspacePanelMaxWidth, storageKey }: {
  open: boolean; onClose: () => void; label: string; id: string; panel: ReactNode; children: ReactNode; header?: ReactNode;
  defaultWidth?: number; minWidth?: number; maxWidth?: number; storageKey?: string;
}) {
  const root = useRef<HTMLDivElement>(null), pane = useRef<HTMLDivElement>(null), headerSlot = useRef<HTMLDivElement>(null);
  const sharedFrame = header != null;
  const viewport = useRef<MediaQueryList | null>(null), stopResize = useRef<(() => void) | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [hostWidth, setHostWidth] = useState(0);
  const [width, setWidth] = useState(() => readStoredPanelWidth(storageKey, defaultWidth, minWidth, maxWidth));
  const [resizing, setResizing] = useState(false);
  const { t, locale } = useLocale();
  useEffect(() => {
    setWidth(readStoredPanelWidth(storageKey, defaultWidth, minWidth, maxWidth));
  }, [storageKey, defaultWidth, minWidth, maxWidth]);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const media = window.matchMedia(narrowViewportQuery);
    viewport.current = media;
    const measure = () => {
      const width = node.clientWidth;
      setNarrow(!canDockPanel(width, media));
      setHostWidth(width);
    };
    measure(); const observer = new ResizeObserver(measure); observer.observe(node);
    media.addEventListener("change", measure);
    return () => { observer.disconnect(); media.removeEventListener("change", measure); viewport.current = null; };
  }, []);
  useLayoutEffect(() => () => stopResize.current?.(), [narrow, open, storageKey]);
  const reserveMain = hostWidth > 0 ? Math.min(420, Math.round(hostWidth * 0.48)) : 380;
  const dynamicMax = hostWidth > 0 ? Math.max(minWidth, Math.min(maxWidth, hostWidth - reserveMain)) : maxWidth;
  const effectiveWidth = Math.round(Math.min(dynamicMax, Math.max(minWidth, width)));
  const updateWidth = useCallback((next: number) => {
    const currentHost = root.current?.clientWidth ?? 0;
    if (!canDockPanel(currentHost, viewport.current)) return;
    const reserve = Math.min(420, Math.round(currentHost * 0.48));
    const upper = Math.max(minWidth, Math.min(maxWidth, currentHost - reserve));
    const clamped = Math.round(Math.min(upper, Math.max(minWidth, next)));
    setWidth(clamped);
    if (storageKey) {
      try { window.localStorage.setItem(storageKey, String(clamped)); } catch { /* 忽略本地存储异常。 */ }
    }
  }, [minWidth, maxWidth, storageKey]);
  const resetWidth = useCallback(() => {
    if (!canDockPanel(root.current?.clientWidth ?? 0, viewport.current)) return;
    setWidth(defaultWidth);
    if (storageKey) {
      try { window.localStorage.removeItem(storageKey); } catch { /* 忽略本地存储异常。 */ }
    }
  }, [defaultWidth, storageKey]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const trigger = [...(headerSlot.current?.querySelectorAll<HTMLButtonElement>("button[aria-controls]") ?? [])]
      .find(button => button.getAttribute("aria-controls") === id);
    const movesFocus = narrow || !sharedFrame;
    if (movesFocus && pane.current) (panelTabStops(pane.current)[0] ?? pane.current).focus({ preventScroll: true });
    const keys = (event: KeyboardEvent) => {
      if ([...document.querySelectorAll('[role="menu"], dialog[open], [role="dialog"]')]
        .some(node => node !== pane.current && isVisibleFocusRegion(node))) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (sharedFrame && !narrow && pane.current?.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
        onClose();
      }
      if (event.key !== "Tab" || !narrow || !pane.current) return;
      const targets = panelTabStops(pane.current);
      const first = targets[0], last = targets.at(-1);
      const active = document.activeElement;
      const inLoop = active instanceof HTMLElement && targets.includes(active);
      if (!inLoop || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        ((event.shiftKey ? last : first) ?? pane.current).focus();
      }
    };
    document.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("keydown", keys);
      if (!movesFocus && !pane.current?.contains(document.activeElement)) return;
      const restore = sharedFrame ? trigger : previous instanceof HTMLElement ? previous : undefined;
      if (restore?.isConnected) restore.focus({ preventScroll: true });
    };
  }, [open, narrow, onClose, id, sharedFrame]);
  const handleResizerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!open || narrow || event.button !== 0 || !canDockPanel(root.current?.clientWidth ?? 0, viewport.current)) return;
    event.preventDefault();
    stopResize.current?.();
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = effectiveWidth;
    target.setPointerCapture(pointerId);
    setResizing(true);
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      updateWidth(startWidth - (moveEvent.clientX - startX));
    };
    const finish = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onEnd);
      target.removeEventListener("pointercancel", onEnd);
      target.removeEventListener("lostpointercapture", onEnd);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      stopResize.current = null;
      setResizing(false);
    };
    const onEnd = (endEvent: PointerEvent) => { if (endEvent.pointerId === pointerId) finish(); };
    stopResize.current = finish;
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onEnd);
    target.addEventListener("pointercancel", onEnd);
    target.addEventListener("lostpointercapture", onEnd);
  };
  const handleResizerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!open || narrow) return;
    const step = event.shiftKey ? 48 : 16;
    if (event.key === "ArrowLeft") { event.preventDefault(); updateWidth(effectiveWidth + step); }
    else if (event.key === "ArrowRight") { event.preventDefault(); updateWidth(effectiveWidth - step); }
    else if (event.key === "Home") { event.preventDefault(); updateWidth(minWidth); }
    else if (event.key === "End") { event.preventDefault(); updateWidth(dynamicMax); }
    else if (event.key === "Enter") { event.preventDefault(); resetWidth(); }
  };
  const resizeLabel = locale === "en-US"
    ? `Drag to resize ${label}; double-click to reset width`
    : `拖动调整${label}宽度，双击恢复默认宽度`;
  const splitBody = <div ref={root} style={narrow ? undefined : { "--workspace-panel-width": `${effectiveWidth}px` } as CSSProperties}
    className={`workspace-panel-host${sharedFrame ? " is-embedded" : ""}${open ? " is-open" : ""}${narrow ? " is-sheet" : ""}${resizing ? " is-resizing" : ""}`}>
    <div className="workspace-panel-content" inert={open && narrow || undefined}>{children}</div>
    {open && narrow && <div className="workspace-panel-scrim" aria-hidden="true" onClick={onClose} />}
    <div className="workspace-panel-dock" inert={!open || undefined} aria-hidden={!open || undefined}>
      {!narrow && <div role="separator" aria-orientation="vertical" aria-controls={id} aria-label={resizeLabel} title={resizeLabel}
        aria-valuemin={minWidth} aria-valuemax={Math.round(dynamicMax)} aria-valuenow={effectiveWidth} tabIndex={open ? 0 : -1}
        className="workspace-panel-resizer" data-resizing={resizing || undefined}
        onPointerDown={handleResizerPointerDown} onDoubleClick={resetWidth} onKeyDown={handleResizerKeyDown} />}
      <div ref={pane} id={id} className="workspace-panel-inner" role={narrow ? "dialog" : "complementary"}
        tabIndex={-1} aria-modal={narrow && open || undefined} aria-label={label}>
        {(!sharedFrame || narrow) && <header className="workspace-panel-heading"><span>{label}</span><WorkspacePanelToggle open onChange={onClose} controls={id} label={t("收起面板")} /></header>}
        <div className="workspace-panel-body">{panel}</div>
      </div>
    </div>
  </div>;
  return sharedFrame ? <div className="workspace-main-panel">
    <div ref={headerSlot} className="workspace-panel-shared-header" inert={open && narrow || undefined}>{header}</div>
    {splitBody}
  </div> : splitBody;
}

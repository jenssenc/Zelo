/** 公共同级面板及窄屏底部浮层，沿原侧栏尺寸/曲线并支持桌面受控拖拽调宽；正文、业务上下文和 AI 权限由宿主提供。 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ADMIN_SHELL_METRICS } from "../../app/designTokens";
import { AnimatedIcon } from "../ui/AnimatedIcon";
import { Tooltip } from "../ui/Tooltip";
import { useLocale } from "../../app/locale";
import "./WorkspacePanel.css";

const narrowViewportQuery = "(width < 768px)";
const minDockWidth = 640;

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

export function WorkspacePanelToggle({ open, onChange, label, controls, attention }: {
  open: boolean; onChange: (open: boolean) => void; label: string; controls: string; attention?: string;
}) {
  const description = useId();
  return <Tooltip title={attention ? `${label} · ${attention}` : label}><button type="button" className="workspace-copilot-entry" aria-label={label}
    aria-describedby={attention ? description : undefined} aria-controls={controls} aria-expanded={open}
    data-attention={attention ? '' : undefined} data-sound="press" onClick={() => onChange(!open)}>
    <AnimatedIcon key={open ? "close" : "open"} name={open ? "panelRightClose" : "panelRightOpen"} style={{ fontSize: 16 }} />
    <span id={description} className="sr-only">{attention}</span>
  </button></Tooltip>;
}

export function WorkspacePanel({ open, onClose, label, id, panel, children, defaultWidth = ADMIN_SHELL_METRICS.workspacePanelDefaultWidth,
  minWidth = ADMIN_SHELL_METRICS.workspacePanelMinWidth, maxWidth = ADMIN_SHELL_METRICS.workspacePanelMaxWidth, storageKey }: {
  open: boolean; onClose: () => void; label: string; id: string; panel: ReactNode; children: ReactNode;
  defaultWidth?: number; minWidth?: number; maxWidth?: number; storageKey?: string;
}) {
  const root = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null), pane = useRef<HTMLDivElement>(null);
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
    const previous = document.activeElement as HTMLElement | null;
    pane.current?.querySelector<HTMLElement>("button, a[href], [tabindex='0']")?.focus({ preventScroll: true });
    const keys = (event: KeyboardEvent) => {
      if ([...document.querySelectorAll('[role="menu"], dialog[open], [role="dialog"]')]
        .some(node => node !== pane.current)) return;
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key !== "Tab" || !narrow || !pane.current) return;
      const targets = Array.from(pane.current.querySelectorAll<HTMLElement>("button:not(:disabled),a[href],input,textarea,select,[tabindex='0']"));
      const first = targets[0], last = targets.at(-1);
      if (event.shiftKey && (document.activeElement === first || !pane.current.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keys);
    return () => { document.removeEventListener("keydown", keys); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [open, narrow, onClose, id]);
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
  return <div ref={root} style={narrow ? undefined : { "--workspace-panel-width": `${effectiveWidth}px` } as CSSProperties}
    className={`workspace-panel-host${open ? " is-open" : ""}${narrow ? " is-sheet" : ""}${resizing ? " is-resizing" : ""}`}>
    <div ref={content} className="workspace-panel-content" inert={open && narrow || undefined}>{children}</div>
    {open && narrow && <div className="workspace-panel-scrim" aria-hidden="true" onClick={onClose} />}
    <div className="workspace-panel-dock" inert={!open || undefined} aria-hidden={!open || undefined}>
      {!narrow && <div role="separator" aria-orientation="vertical" aria-controls={id} aria-label={resizeLabel} title={resizeLabel}
        aria-valuemin={minWidth} aria-valuemax={Math.round(dynamicMax)} aria-valuenow={effectiveWidth} tabIndex={open ? 0 : -1}
        className="workspace-panel-resizer" data-resizing={resizing || undefined}
        onPointerDown={handleResizerPointerDown} onDoubleClick={resetWidth} onKeyDown={handleResizerKeyDown} />}
      <div ref={pane} id={id} className="workspace-panel-inner" role={narrow ? "dialog" : "complementary"}
        aria-modal={narrow && open || undefined} aria-label={label}>
        <header className="workspace-panel-heading"><span>{label}</span><WorkspacePanelToggle open onChange={onClose} controls={id} label={t("收起面板")} /></header>
        <div className="workspace-panel-body">{panel}</div>
      </div>
    </div>
  </div>;
}

/** Shared presentation frame. Hosts supply identity, permitted navigation and commands;
 * this module owns geometry and motion without importing an authentication runtime. */
import { Children, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { toCssTiming, useShouldReduceMotion, useTempoTransition } from "@animate-ui/react/utils/motion";
import { ADMIN_SHELL_METRICS, ADMIN_SIDEBAR_METRICS, ADMIN_SIDEBAR_REFERENCE_MOTION } from "../app/designTokens";
import { useAppearance } from "../app/theme";
import { useLocale } from "../app/locale";
import { MenuOutlined, RightOutlined } from "./ui/icons";
import { Sidebar, SidebarProvider, SidebarHeader, SidebarContent, SidebarFooter, SidebarRail, SidebarTrigger, SidebarInset, SidebarInput, useSidebar } from "./animate-sidebar/runtime/sidebar";
import { TooltipProvider } from "./animate-sidebar/runtime/tooltip";
import { Separator } from "./animate-sidebar/runtime/separator";
import { TenantSidebarHeader } from "./animate-sidebar/TenantSidebarHeader";
import { WorkspaceClock } from "./WorkspaceClock";
import { WorkspaceNavigationProvider, useWorkspaceNavigation } from "./workspace/WorkspaceNavigation";
import { WorkspaceHeaderProvider, WorkspaceBreadcrumbCurrent, useWorkspaceHeader } from "./workspace/WorkspaceHeader";
import "./animate-sidebar/animate-sidebar.css";
import "./animate-sidebar/sidebar-adapter.css";

export interface ShellNavigation {
  query: string;
  onNavigate: (path: string) => void;
  resetSearch: () => void;
}
export interface BusinessShellProps {
  fullWidth?: boolean;
  /** Share logo-slot controls and reference motion independently of the outer frame. */
  referenceSidebar?: boolean;
  identity?: string;
  /** Stable tenant/account scope for local layout preferences; excludes session epoch so reload retains user width while account switches stay isolated. */
  storageScope?: string;
  brand: ReactNode;
  account: ReactNode;
  selectedKey: string;
  navigation: (navigation: ShellNavigation) => ReactNode;
  sidebarExtra?: (navigation: ShellNavigation) => ReactNode;
  sidebarFooter?: (navigation: ShellNavigation) => ReactNode;
  headerContext: ReactNode;
  /** Hosts with their own breadcrumb/current-title target opt out of the default extension. */
  headerTitleTarget?: boolean;
  headerActions?: ReactNode;
  headerUtilities?: ReactNode;
  headerTime?: ReactNode;
  /** Independent panel toggle stays at the trailing edge after page actions. */
  headerPanelControl?: ReactNode;
  headerClassName?: string;
  contentClassName?: string;
  /** Frame adapters can use the original column or place its header above a split body. */
  wrapContent?: (column: ReactNode, parts: { header: ReactNode; body: ReactNode }) => ReactNode;
  overlay?: ReactNode;
  children: ReactNode;
}

const SIDEBAR_WIDTH_STORAGE_KEY = "zelo:shell:sidebar-width";

function clampSidebarWidth(value: number, minWidth: number, maxWidth: number, viewportWidth?: number) {
  const width = viewportWidth ?? (typeof window !== "undefined" ? window.innerWidth : undefined);
  const dynamicMax = width !== undefined ? Math.max(minWidth, Math.min(maxWidth, width - 420)) : maxWidth;
  return Math.round(Math.min(dynamicMax, Math.max(minWidth, value)));
}

function readStoredSidebarWidth(storageKey: string, fallback: number, minWidth: number, maxWidth: number) {
  try {
    const raw = Number(window.localStorage.getItem(storageKey));
    return Number.isFinite(raw) && raw >= minWidth && raw <= maxWidth ? Math.round(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function BusinessShell(props: BusinessShellProps) {
  const { mode } = useAppearance();
  const referenceSidebar = props.referenceSidebar ?? props.fullWidth;
  const sidebarMotion = toCssTiming(useTempoTransition(ADMIN_SIDEBAR_REFERENCE_MOTION.layout));
  const labelMotion = toCssTiming(useTempoTransition(ADMIN_SIDEBAR_REFERENCE_MOTION.label));
  const reduced = useShouldReduceMotion();
  const defaultWidth = props.fullWidth ? ADMIN_SHELL_METRICS.sidebarDefaultExpandedWidth : ADMIN_SIDEBAR_METRICS.expandedWidth;
  const baseStorageKey = props.fullWidth ? SIDEBAR_WIDTH_STORAGE_KEY : `${SIDEBAR_WIDTH_STORAGE_KEY}:compact`;
  const storageKey = props.storageScope ? `${baseStorageKey}:${props.storageScope}` : baseStorageKey;
  const [expandedWidth, setExpandedWidth] = useState(() =>
    readStoredSidebarWidth(storageKey, defaultWidth, ADMIN_SHELL_METRICS.sidebarMinWidth, ADMIN_SHELL_METRICS.sidebarMaxWidth));
  const [viewportWidth, setViewportWidth] = useState(() => typeof window !== "undefined" ? window.innerWidth : undefined);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    setExpandedWidth(readStoredSidebarWidth(storageKey, defaultWidth, ADMIN_SHELL_METRICS.sidebarMinWidth, ADMIN_SHELL_METRICS.sidebarMaxWidth));
  }, [storageKey, defaultWidth]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const effectiveExpandedWidth = clampSidebarWidth(expandedWidth, ADMIN_SHELL_METRICS.sidebarMinWidth, ADMIN_SHELL_METRICS.sidebarMaxWidth, viewportWidth);
  const updateSidebarWidth = useCallback((next: number) => {
    const clamped = clampSidebarWidth(next, ADMIN_SHELL_METRICS.sidebarMinWidth, ADMIN_SHELL_METRICS.sidebarMaxWidth);
    setExpandedWidth(clamped);
    try { window.localStorage.setItem(storageKey, String(clamped)); } catch { /* 本地偏好不可写不影响导航使用。 */ }
  }, [storageKey]);
  const resetSidebarWidth = useCallback(() => {
    setExpandedWidth(defaultWidth);
    try { window.localStorage.removeItem(storageKey); } catch { /* 忽略本地存储异常。 */ }
  }, [defaultWidth, storageKey]);
  const effectiveExpandedPx = `${effectiveExpandedWidth}px`;
  const style = { "--sidebar-width": effectiveExpandedPx, "--rental-sidebar-expanded-width": effectiveExpandedPx, ...(props.fullWidth ? {
    "--rental-sidebar-collapsed-width": "var(--rental-shell-sidebar-collapsed-width)",
    "--sidebar-width-icon": "var(--rental-shell-sidebar-collapsed-width)",
  } : {}), ...(referenceSidebar ? {
    // The inset frame has a different outer offset; its identity still centres on the 52px header.
    ...(!props.fullWidth ? { "--rental-shell-top-row-height": "calc(var(--rental-layout-context-height) - 2px)" } : {}),
    "--animate-ui-sidebar-duration": `${reduced || resizing ? 0 : sidebarMotion.duration}ms`,
    "--animate-ui-sidebar-easing": sidebarMotion.easing,
    "--rental-sidebar-label-duration": `${reduced ? 0 : labelMotion.duration}ms`,
    "--rental-sidebar-label-easing": labelMotion.easing,
  } : {}) } as CSSProperties;
  return <TooltipProvider><div className="app-frame-stage" data-tenant-console={props.fullWidth || undefined}
    data-reference-sidebar={referenceSidebar || undefined} data-sidebar-resizing={resizing || undefined}>
    <div className="app-shell native-admin-shell"><SidebarProvider animateOnHover={false} style={style}
      className={`rental-animate-scope relative h-full min-h-0${mode === "dark" ? " dark" : ""}`}>
      <WorkspaceHeaderProvider><BusinessShellContents {...props} sidebarWidth={effectiveExpandedWidth} defaultSidebarWidth={defaultWidth}
        resizingSidebar={resizing} onSidebarResizeState={setResizing} onSidebarWidthChange={updateSidebarWidth}
        onSidebarWidthReset={resetSidebarWidth} /></WorkspaceHeaderProvider>
    </SidebarProvider></div>
  </div></TooltipProvider>;
}

function BusinessShellContents({ fullWidth, referenceSidebar = fullWidth, identity, brand, account, selectedKey, navigation: renderNavigation, sidebarExtra, sidebarFooter,
  headerContext, headerTitleTarget = true, headerActions, headerUtilities, headerTime, headerPanelControl, headerClassName, contentClassName, wrapContent, overlay, children,
  sidebarWidth, defaultSidebarWidth, resizingSidebar, onSidebarResizeState, onSidebarWidthChange, onSidebarWidthReset }: BusinessShellProps & {
  sidebarWidth: number;
  defaultSidebarWidth: number;
  resizingSidebar: boolean;
  onSidebarResizeState: (resizing: boolean) => void;
  onSidebarWidthChange: (width: number) => void;
  onSidebarWidthReset: () => void;
}) {
  const { state, isMobile, openMobile, setOpenMobile, toggleSidebar } = useSidebar();
  const { pathname, search } = useLocation(), { t, locale } = useLocale(), headerSlots = useWorkspaceHeader()!;
  const [query, setQuery] = useState("");
  const navRef = useRef<HTMLDivElement>(null), contentRef = useRef<HTMLDivElement>(null);
  const navigation = useWorkspaceNavigation(contentRef, navRef, identity);
  const navigationExpanded = isMobile ? openMobile : state === "expanded";
  const navigationLabel = t(navigationExpanded ? "收起导航" : "展开导航");
  const slots = { query, onNavigate: navigation.fromSidebar, resetSearch: () => setQuery("") };
  useEffect(() => { setOpenMobile(false); }, [pathname, search, identity, setOpenMobile]);
  useEffect(() => { setQuery(""); }, [identity]);
  useEffect(() => {
    const host = navRef.current;
    if (!host || (isMobile && !openMobile)) return;
    let frame = 0;
    const reveal = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      // The group trigger and its nested link can both be active. Reveal the actual page first.
      const visible = (item: HTMLElement) => !item.closest('[inert], [aria-hidden="true"], [hidden]') && item.getBoundingClientRect().height > 0;
      const selected = Array.from(host.querySelectorAll<HTMLElement>('[aria-current="page"]')).find(visible)
        ?? Array.from(host.querySelectorAll<HTMLElement>('[data-sidebar="menu-button"][data-active], [data-sidebar="menu-sub-button"][data-active]')).find(visible);
      if (!selected) return;
      const viewport = host.getBoundingClientRect(), row = selected.getBoundingClientRect();
      if (row.bottom > viewport.bottom) host.scrollTop += row.bottom - viewport.bottom + 12;
      else if (row.top < viewport.top) host.scrollTop += row.top - viewport.top - 12;
    }); };
    // The business directory can arrive after the public links. Stop following as soon as the user takes over.
    const sizes = new ResizeObserver(reveal);
    const observe = () => {
      sizes.disconnect();
      sizes.observe(host);
      for (const child of Array.from(host.children)) sizes.observe(child);
      reveal();
    };
    const observer = new MutationObserver(observe);
    const events = ["pointerdown", "wheel", "keydown", "touchstart"];
    const stop = () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      sizes.disconnect();
      for (const event of events) host.removeEventListener(event, stop);
    };
    for (const event of events) host.addEventListener(event, stop, { passive: true });
    observer.observe(host, { childList: true });
    observe();
    return stop;
  }, [selectedKey, query, identity, state, isMobile, openMobile]);
  const triggerProps = { "aria-label": navigationLabel, "aria-expanded": referenceSidebar ? navigationExpanded : undefined,
    "aria-controls": "app-sidebar-navigation", "aria-keyshortcuts": "Control+B Meta+B",
    title: `${navigationLabel} (Ctrl / ⌘ B)`, "data-sound": "press" };
  // The fixed enterprise consumer supplied its clock through the old action slot.
  // Keep that public call compatible while placing time before the utility controls.
  const oldActions = Children.toArray(headerActions);
  const isClock = (node: ReactNode) => isValidElement(node) && node.type === WorkspaceClock;
  const actions = oldActions.filter(node => !isClock(node));
  const time = headerTime === undefined ? oldActions.find(isClock) ?? <WorkspaceClock /> : headerTime;
  const header = <header className={`native-workspace-context workspace-header${headerClassName ? ` ${headerClassName}` : ""}`}>
    <div className="workspace-header-location">
      {(!referenceSidebar || isMobile) && <><SidebarTrigger className="rental-sidebar-colors -ml-1" {...triggerProps}>
        {isMobile ? <MenuOutlined size={20} /> : undefined}
      </SidebarTrigger>{!isMobile && <Separator orientation="vertical" className="mr-2 h-4" />}</>}
      <div className="workspace-context-location">{headerContext}{headerTitleTarget && <span className="workspace-breadcrumb-extension">
        <RightOutlined size={13} className="workspace-breadcrumb-separator" /><WorkspaceBreadcrumbCurrent />
      </span>}</div>
    </div>
    <div className="workspace-header-commands">
      {time != null && <div className="workspace-header-time">{time}</div>}
      <div ref={headerSlots.setActions} className="workspace-header-actions" data-admin-content>
        {!!actions.length && <div className="workspace-page-action-group" data-workspace-page-actions="">{actions}</div>}
      </div>
      {headerUtilities && <div className="workspace-header-utilities">{headerUtilities}</div>}
      {headerPanelControl && <div className="workspace-header-panel-control">{headerPanelControl}</div>}
    </div>
  </header>;
  const body = <div ref={contentRef} className={`app-content${contentClassName ? ` ${contentClassName}` : ""}`} data-admin-content tabIndex={-1} style={{ flex: "1 1 auto" }}>
    <div className="content-canvas"><WorkspaceNavigationProvider value={navigation.context}>{children}</WorkspaceNavigationProvider></div>
  </div>;
  const column = <>{header}{body}</>;
  const railResizeLabel = locale === "en-US"
    ? "Drag to resize navigation sidebar; double-click to reset width"
    : "拖动调整左侧导航宽度，双击恢复默认宽度";
  const stopRailResize = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => stopRailResize.current?.(), [isMobile, state]);
  const handleRailPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (isMobile || state !== "expanded" || event.button !== 0) return;
    event.preventDefault();
    stopRailResize.current?.();
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    target.setPointerCapture(pointerId);
    onSidebarResizeState(true);
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      onSidebarWidthChange(startWidth + (moveEvent.clientX - startX));
    };
    const finish = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onEnd);
      target.removeEventListener("pointercancel", onEnd);
      target.removeEventListener("lostpointercapture", onEnd);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      stopRailResize.current = null;
      onSidebarResizeState(false);
    };
    const onEnd = (endEvent: PointerEvent) => { if (endEvent.pointerId === pointerId) finish(); };
    stopRailResize.current = finish;
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onEnd);
    target.addEventListener("pointercancel", onEnd);
    target.addEventListener("lostpointercapture", onEnd);
  };
  const handleRailKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (isMobile || state !== "expanded") return;
    const step = event.shiftKey ? 48 : 16;
    if (event.key === "ArrowLeft") { event.preventDefault(); onSidebarWidthChange(sidebarWidth - step); }
    else if (event.key === "ArrowRight") { event.preventDefault(); onSidebarWidthChange(sidebarWidth + step); }
    else if (event.key === "Home") { event.preventDefault(); onSidebarWidthChange(ADMIN_SHELL_METRICS.sidebarMinWidth); }
    else if (event.key === "End") { event.preventDefault(); onSidebarWidthChange(ADMIN_SHELL_METRICS.sidebarMaxWidth); }
    else if (event.key === "Enter") { event.preventDefault(); onSidebarWidthReset(); }
  };
  return <>
    <Sidebar collapsible="icon" className="rental-sidebar-colors"
      transition={resizingSidebar ? { duration: 0 } : referenceSidebar ? ADMIN_SIDEBAR_REFERENCE_MOTION.layout : undefined}>
      <SidebarHeader>{referenceSidebar ? <TenantSidebarHeader workspace={brand} showSearch={!fullWidth} query={query} onQueryChange={setQuery} /> : <>
        {brand}<SidebarInput className="group-data-[collapsible=icon]:hidden" type="search" aria-label={t("搜索菜单")}
          placeholder={t("搜索菜单")} value={query} onChange={event => setQuery(event.target.value)} />
      </>}</SidebarHeader>
      {sidebarExtra?.(slots)}
      <SidebarContent id="app-sidebar-navigation" ref={navRef}>{renderNavigation(slots)}</SidebarContent>
      <SidebarFooter>{sidebarFooter?.(slots)}{account}</SidebarFooter>
      <SidebarRail
        tabIndex={state === "expanded" && !isMobile ? 0 : -1}
        aria-label={state === "collapsed" ? navigationLabel : railResizeLabel}
        title={state === "collapsed" ? navigationLabel : railResizeLabel}
        data-resizing={resizingSidebar || undefined}
        data-default-width={sidebarWidth === defaultSidebarWidth || undefined}
        onPointerDown={handleRailPointerDown}
        onKeyDown={handleRailKeyDown}
        onClick={state === "collapsed" ? toggleSidebar : event => event.preventDefault()}
        onDoubleClick={state === "expanded" ? onSidebarWidthReset : undefined}
      />
    </Sidebar>
    <SidebarInset className="app-workspace min-h-0">{wrapContent ? wrapContent(column, { header, body }) : <div className="workspace-main-panel">{column}</div>}</SidebarInset>
    {overlay}
  </>;
}

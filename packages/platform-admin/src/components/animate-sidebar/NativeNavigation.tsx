import { ChevronDown, Plus } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { ADMIN_SIDEBAR_REFERENCE_MOTION } from "../../app/designTokens";
import { useLocale } from "../../app/locale";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { motion, type Transition } from "motion/react";
import { useShouldReduceMotion, useTempoTransition } from "@animate-ui/react/utils/motion";
import { Highlight, HighlightItem } from "@animate-ui/react/primitives/effects/highlight";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuBadge, SidebarMenuButton, SidebarMenuSub, SidebarMenuSubItem, SidebarMenuSubButton, useSidebar } from "./runtime/sidebar";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuItem } from "./runtime/dropdown-menu";
import { AnimatedIcon } from "../ui/AnimatedIcon";
import type { ShellContextGroup } from "./NativeContextSwitcher";

export interface ShellNavigationSection {
  key: string;
  label: string;
  displayLabel?: string;
  icon?: ReactNode;
  routes: Array<{ path: string; label: string; displayLabel?: string; icon?: ReactNode; badge?: string; badgeLabel?: string; badgeTone?: "accent" | "orange" }>;
}

export function filterSidebarWorkspaces(group: ShellContextGroup | undefined, query: string) {
  const keyword = query.trim().toLocaleLowerCase();
  return group?.options.filter(option => !keyword || option.name.toLocaleLowerCase().includes(keyword)) ?? [];
}

/** One matcher for route rendering and a composed sidebar's shared empty state. */
export function filterNavigationSections(sections: ShellNavigationSection[], query: string, translate: (label: string) => string) {
  const keyword = query.trim().toLocaleLowerCase();
  if (!keyword) return sections.filter(section => section.routes.length);
  const hits = (value: string) => value.toLocaleLowerCase().includes(keyword);
  const matches = ({ label, displayLabel = label }: { label: string; displayLabel?: string }) =>
    hits(label) || (displayLabel !== label && hits(displayLabel)) || hits(translate(label))
    || (displayLabel !== label && hits(translate(displayLabel)));
  const visible: ShellNavigationSection[] = [];
  for (const section of sections) {
    if (!section.routes.length) continue;
    if (matches(section)) visible.push(section);
    else {
      const routes = section.routes.filter(matches);
      if (routes.length) visible.push({ ...section, routes });
    }
  }
  return visible;
}

/** Shared navigation: original collapsible groups and native icon-rail popups. */
export function NativeNavigation({ sections, selectedKey, query, onNavigate, flat = false, showEmpty = true, groupLabel = "业务管理", groupIcon, sectionControl,
  beforeHeading, workspaceGroup, onWorkspaceError }: {
  sections: ShellNavigationSection[]; selectedKey: string; query: string; onNavigate: (path: string) => void;
  flat?: boolean; showEmpty?: boolean; groupLabel?: string; groupIcon?: ReactNode;
  sectionControl?: "toggle" | { label: string; onClick: () => void };
  beforeHeading?: ReactNode; workspaceGroup?: ShellContextGroup; onWorkspaceError?: () => void;
}) {
  const { t } = useLocale(), { state, isMobile } = useSidebar();
  const submenuId = useId();
  const reduced = useShouldReduceMotion();
  const submenuTransition = useTempoTransition<Transition>({
    height: ADMIN_SIDEBAR_REFERENCE_MOTION.layout,
    opacity: ADMIN_SIDEBAR_REFERENCE_MOTION.contentEnter,
  });
  const submenuExitTransition = useTempoTransition<Transition>({
    height: ADMIN_SIDEBAR_REFERENCE_MOTION.layout,
    opacity: ADMIN_SIDEBAR_REFERENCE_MOTION.contentExit,
  });
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [popupGroup, setPopupGroup] = useState<string | null>(null);
  const keyword = query.trim().toLocaleLowerCase();
  const visible = filterNavigationSections(sections, query, t);
  const workspaces = filterSidebarWorkspaces(workspaceGroup, query);
  const collapsed = !isMobile && state === "collapsed";
  useEffect(() => { setPopupGroup(null); }, [collapsed, selectedKey, keyword]);
  const overview = flat ? visible.length ? { label: sections.length === 1 ? sections[0].label : "", routes: visible.flatMap(section => section.routes) } : undefined : visible.find(s => s.key === "overview");
  const groups = visible.filter(section => section.key !== "overview");
  const [folded, setFolded] = useState(false);
  // The business picker stays accessible even when the route group is closed.
  const hidden = !collapsed && !keyword && folded;
  const heading = (label: string) => <SidebarGroupLabel className={groupIcon || sectionControl ? "rental-sidebar-section-heading" : undefined}>
    {sectionControl && !collapsed ? <>
      <button type="button" className="tenant-section-toggle" aria-expanded={!hidden}
        onClick={() => setFolded(!folded)} disabled={Boolean(keyword)}>
        {t(label)}<ChevronDown aria-hidden="true" />
      </button>
      {sectionControl !== "toggle" && <button type="button" className="tenant-section-add" aria-label={sectionControl.label}
        title={sectionControl.label} onClick={sectionControl.onClick}><Plus aria-hidden="true" /></button>}
    </> : <>{t(label)}{groupIcon && <span aria-hidden="true">{groupIcon}</span>}</>}
  </SidebarGroupLabel>;
  const selectedSection = visible.find(section => section.routes.some(route => route.path === selectedKey));
  const isExpanded = (section: ShellNavigationSection) => Boolean(keyword || (openGroups[section.key] ?? section === selectedSection));
  // Only the permitted current route owns the shared surface; hover/focus cannot steal it.
  const selectedValue = !flat && selectedSection && selectedSection.key !== "overview" && (collapsed || !isExpanded(selectedSection))
    ? `group:${selectedSection.key}` : selectedSection ? selectedKey : null;
  return <Highlight mode="parent" controlledItems value={hidden ? null : selectedValue} enabled={!hidden && selectedValue !== null} hover={false} click={false}
    containerClassName="rental-sidebar-navigation" className="rental-sidebar-route-highlight">
    {overview && <SidebarGroup>{overview.label && heading(overview.label)}{!hidden && <SidebarMenu>
      {overview.routes.map(route => <SidebarMenuItem key={route.path}><HighlightItem value={route.path} asChild><div className="rental-sidebar-route-target"><SidebarMenuButton render={flat ? <a href={route.path} /> : undefined} data-route={route.path} data-sound="page" aria-current={selectedKey === route.path ? "page" : undefined} isActive={selectedKey === route.path} tooltip={t(route.label)} aria-label={route.badgeLabel ? `${t(route.label)}, ${route.badgeLabel}` : undefined} onClick={event => {
        if (flat && (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
        event.preventDefault(); onNavigate(route.path);
      }}>
        {flat ? route.icon : route.icon ?? <AnimatedIcon name={route.path === "/workbench" ? "dashboard" : route.path === "/notifications" ? "messages" : "report"} />}<span>{t(route.displayLabel ?? route.label)}</span>
      </SidebarMenuButton></div></HighlightItem>{route.badge && (collapsed
        ? <span className="rental-sidebar-collapsed-dot" data-tone={route.badgeTone} aria-hidden="true" />
        : <SidebarMenuBadge data-tone={route.badgeTone} aria-hidden="true">{route.badge}</SidebarMenuBadge>)}</SidebarMenuItem>)}
    </SidebarMenu>}</SidebarGroup>}
    {!flat && (groups.length > 0 || workspaces.length > 0 || beforeHeading) && <SidebarGroup>
      {beforeHeading}
      {groupLabel && (groups.length > 0 || workspaces.length > 0) && heading(groupLabel)}
      {!hidden && workspaceGroup && workspaces.length > 0 && <WorkspaceRows group={workspaceGroup} options={workspaces} onError={onWorkspaceError} />}
      {!hidden && groups.length > 0 && <SidebarMenu>
      {groups.map(section => {
        const active = section === selectedSection;
        const expanded = isExpanded(section);
        const label = t(section.displayLabel ?? section.label);
        const panelId = `${submenuId}-${section.key}`;
        const panelOpen = expanded && !collapsed;
        return <DropdownMenu key={section.key} modal={false} open={collapsed && popupGroup === section.key}
          onOpenChange={(open, details) => {
            // In the wide sidebar this same trigger owns the inline group, never a popup.
            if (!collapsed) { details.cancel(); return; }
            setPopupGroup(current => open ? section.key : current === section.key ? null : current);
          }}>
          <SidebarMenuItem className="rental-menu-group" data-open={panelOpen || undefined}><HighlightItem value={`group:${section.key}`} asChild><div className="rental-sidebar-route-target">
            <DropdownMenuTrigger aria-label={label} aria-haspopup={collapsed ? "menu" : undefined}
              aria-expanded={collapsed ? popupGroup === section.key : expanded} aria-controls={collapsed ? undefined : panelId}
              data-sound="press" onClick={() => { if (!collapsed) setOpenGroups(groups => ({ ...groups, [section.key]: !expanded })); }}
              render={<SidebarMenuButton tooltip={label} isActive={active && !panelOpen} />}>
              {section.icon ?? <AnimatedIcon name="blocks" />}
              <span className="rental-sidebar-label" title={label}>{label}</span>
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} className="rental-sidebar-group-chevron" />
            </DropdownMenuTrigger>
          </div></HighlightItem>
          <motion.div id={panelId} className="rental-sidebar-submenu-motion" role="group" aria-label={label}
            aria-hidden={!panelOpen || undefined} inert={!panelOpen || undefined} data-rail={collapsed || undefined}
            initial={false} animate={{ height: panelOpen ? "auto" : 0, opacity: expanded ? 1 : 0 }}
            transition={reduced ? { duration: 0 } : expanded ? submenuTransition : submenuExitTransition}>
            <div className="rental-sidebar-submenu-content"><SidebarMenuSub>{section.routes.map(route => <HighlightItem key={route.path} value={route.path} activeClassName="rental-sidebar-sub-highlight" asChild><SidebarMenuSubItem>
              <SidebarMenuSubButton data-route={route.path} data-sound="page" aria-current={selectedKey === route.path ? "page" : undefined} isActive={selectedKey === route.path} render={<a href={route.path} />}
                onClick={event => { if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onNavigate(route.path); }}>
                <span>{t(route.displayLabel ?? route.label)}</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem></HighlightItem>)}</SidebarMenuSub></div>
          </motion.div></SidebarMenuItem>
          <DropdownMenuContent className="rental-sidebar-submenu" side="right" align="start" sideOffset={8} aria-label={label}>
            <DropdownMenuGroup><DropdownMenuLabel>{label}</DropdownMenuLabel>
              {section.routes.map(route => <DropdownMenuItem key={route.path} render={<a href={route.path} />}
                data-route={route.path} data-sound="page" aria-current={selectedKey === route.path ? "page" : undefined}
                onClick={event => { if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); setPopupGroup(null); onNavigate(route.path); }}>
                <span>{t(route.displayLabel ?? route.label)}</span>
                {selectedKey === route.path && <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} />}
              </DropdownMenuItem>)}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>;
      })}
    </SidebarMenu>}</SidebarGroup>}
    {showEmpty && !visible.length && !workspaces.length && keyword && <SidebarGroup><SidebarGroupLabel>{t("没有匹配的菜单")}</SidebarGroupLabel></SidebarGroup>}
  </Highlight>;
}

/** Workspace rows call the host's existing session switch; they never construct a workspace route. */
function WorkspaceRows({ group, options, onError }: { group: ShellContextGroup; options: ShellContextGroup["options"]; onError?: () => void }) {
  const { setOpenMobile } = useSidebar();
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const change = async (id: string) => {
    if (id === group.value || pendingRef.current || !options.some(option => option.id === id)) return;
    pendingRef.current = true; setPending(true);
    try { await group.onChange(id); setOpenMobile(false); }
    catch { onError?.(); }
    finally { pendingRef.current = false; setPending(false); }
  };
  return <SidebarMenu aria-label={group.label} aria-busy={pending || undefined}>
    {options.map(option => <SidebarMenuItem key={option.id}>
      <SidebarMenuButton tooltip={option.name} aria-pressed={option.id === group.value} disabled={pending}
        data-sound="press" onClick={() => { void change(option.id); }}>
        {option.icon ?? <AnimatedIcon name="folder" />}<span>{option.name}</span>
      </SidebarMenuButton>
      {option.id === group.value && <SidebarMenuBadge aria-hidden="true"><HugeiconsIcon icon={Tick02Icon} size={14} /></SidebarMenuBadge>}
    </SidebarMenuItem>)}
  </SidebarMenu>;
}

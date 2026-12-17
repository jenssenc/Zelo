import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { ADMIN_SIDEBAR_REFERENCE_MOTION } from "../../app/designTokens";
import { useLocale } from "../../app/locale";
import { useEffect, useId, useState, type ReactNode } from "react";
import { motion, type Transition } from "motion/react";
import { useShouldReduceMotion, useTempoTransition } from "@animate-ui/react/utils/motion";
import { Highlight, HighlightItem } from "@animate-ui/react/primitives/effects/highlight";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarMenuSub, SidebarMenuSubItem, SidebarMenuSubButton, useSidebar } from "./runtime/sidebar";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuItem } from "./runtime/dropdown-menu";
import { AnimatedIcon } from "../ui/AnimatedIcon";

export interface ShellNavigationSection {
  key: string;
  label: string;
  displayLabel?: string;
  icon?: ReactNode;
  routes: Array<{ path: string; label: string; displayLabel?: string; icon?: ReactNode }>;
}

/** One matcher for route rendering and a composed sidebar's shared empty state. */
export function filterNavigationSections(sections: ShellNavigationSection[], query: string, translate: (label: string) => string) {
  const keyword = query.trim().toLocaleLowerCase();
  const matches = (label: string, displayLabel = label) =>
    [label, displayLabel, translate(label), translate(displayLabel)].some(value => value.toLocaleLowerCase().includes(keyword));
  return sections.map(section => ({ ...section, routes: section.routes.filter(route => !keyword ||
    matches(section.label, section.displayLabel) || matches(route.label, route.displayLabel)) })).filter(section => section.routes.length);
}

/** Shared navigation: original collapsible groups and native icon-rail popups. */
export function NativeNavigation({ sections, selectedKey, query, onNavigate, flat = false, showEmpty = true, groupLabel = "业务管理" }: {
  sections: ShellNavigationSection[]; selectedKey: string; query: string; onNavigate: (path: string) => void;
  flat?: boolean; showEmpty?: boolean; groupLabel?: string;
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
  const collapsed = !isMobile && state === "collapsed";
  useEffect(() => { setPopupGroup(null); }, [collapsed, selectedKey, keyword]);
  const overview = flat ? visible.length ? { label: sections.length === 1 ? sections[0].label : "", routes: visible.flatMap(section => section.routes) } : undefined : visible.find(s => s.key === "overview");
  const groups = visible.filter(section => section.key !== "overview");
  const isExpanded = (section: ShellNavigationSection) => Boolean(keyword || (openGroups[section.key] ?? section.routes.some(route => selectedKey === route.path)));
  const selectedSection = visible.find(section => section.routes.some(route => route.path === selectedKey));
  // Only the permitted current route owns the shared surface; hover/focus cannot steal it.
  const selectedValue = !flat && selectedSection && selectedSection.key !== "overview" && (collapsed || !isExpanded(selectedSection))
    ? `group:${selectedSection.key}` : selectedSection ? selectedKey : null;
  return <Highlight mode="parent" controlledItems value={selectedValue} enabled={selectedValue !== null} hover={false} click={false}
    containerClassName="rental-sidebar-navigation" className="rental-sidebar-route-highlight">
    {overview && <SidebarGroup>{overview.label && <SidebarGroupLabel>{t(overview.label)}</SidebarGroupLabel>}<SidebarMenu>
      {overview.routes.map(route => <SidebarMenuItem key={route.path}><HighlightItem value={route.path} asChild><div className="rental-sidebar-route-target"><SidebarMenuButton render={flat ? <a href={route.path} /> : undefined} data-route={route.path} data-sound="page" aria-current={selectedKey === route.path ? "page" : undefined} isActive={selectedKey === route.path} tooltip={t(route.label)} onClick={event => {
        if (flat && (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
        event.preventDefault(); onNavigate(route.path);
      }}>
        {flat ? route.icon : route.icon ?? <AnimatedIcon name={route.path === "/workbench" ? "dashboard" : route.path === "/notifications" ? "messages" : "report"} />}<span>{t(route.displayLabel ?? route.label)}</span>
      </SidebarMenuButton></div></HighlightItem></SidebarMenuItem>)}
    </SidebarMenu></SidebarGroup>}
    {!flat && groups.length > 0 && <SidebarGroup><SidebarGroupLabel>{t(groupLabel)}</SidebarGroupLabel><SidebarMenu>
      {groups.map(section => {
        const active = section.routes.some(route => selectedKey === route.path);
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
    </SidebarMenu></SidebarGroup>}
    {showEmpty && !visible.length && keyword && <SidebarGroup><SidebarGroupLabel>{t("没有匹配的菜单")}</SidebarGroupLabel></SidebarGroup>}
  </Highlight>;
}

/** Only the host can switch a workspace. Browsing businesses in the picker
 * changes the preview column, never the active session or the current task. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, ChevronsUpDown, Info, LoaderCircle, X } from 'lucide-react';
import { useLocale } from '../../app/locale';
import { AnimatedIcon } from '../ui/AnimatedIcon';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from './runtime/sidebar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuTrigger } from './runtime/dropdown-menu';
import type { ShellContextGroup } from './NativeContextSwitcher';

export interface BusinessChoice {
  id: string;
  name: string;
  icon: ReactNode;
  workspaces?: ShellContextGroup;
  tenantWide: boolean;
}

export function BusinessSpaceSwitcher({ choices, selected, onChoose, onError }: {
  choices: BusinessChoice[];
  selected?: string;
  onChoose(coreId: string, workspaceId?: string): Promise<boolean>;
  onError(): void;
}) {
  const { locale } = useLocale(), en = locale === 'en-US';
  const { isMobile, state, setOpenMobile } = useSidebar();
  const collapsed = !isMobile && state === 'collapsed';
  const [open, setOpen] = useState(false), [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false), list = useRef<HTMLDivElement>(null);
  const detailId = useId();
  const active = choices.find(c => c.id === selected);
  const workspace = active?.workspaces?.options.find(w => w.id === active.workspaces?.value);
  const title = active?.name ?? (en ? 'Choose business' : '选择业务');
  const subtitle = workspace?.name ?? (active?.tenantWide ? (en ? 'Entire company' : '整个企业')
    : active?.workspaces ? (en ? 'Select workspace' : '选择经营空间') : '');
  const triggerName = [title, subtitle].filter(Boolean).join(' · ');
  const single = choices.length === 1;
  const multiple = (choice?: BusinessChoice) => (choice?.workspaces?.options.length ?? 0) > 1;
  const compact = isMobile;
  const split = !compact && choices.some(multiple);
  const focused = choices.find(c => c.id === preview);
  const detail = split ? focused ?? active ?? choices[0] : compact && multiple(focused) ? focused : undefined;
  const canChoose = !single || multiple(active) || !active || (active.workspaces?.options.length === 1 && !workspace);
  const businesses = en ? 'Business' : '业务';
  const spaces = en ? 'Workspace' : '工作空间';
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) setPreview(!isMobile ? active?.id ?? choices[0]?.id ?? '' : '');
  };
  useEffect(() => { setOpen(false); }, [selected, collapsed, isMobile]);
  const choose = async (choice: BusinessChoice, workspaceId?: string) => {
    if (pending.current) return;
    if (choice === active && (!workspaceId || workspaceId === workspace?.id)) { setOpen(false); return; }
    pending.current = true;
    setBusy(true);
    // Close first, so the original host confirmation can own keyboard focus.
    setOpen(false);
    try { if (await onChoose(choice.id, workspaceId)) setOpenMobile(false); }
    catch { onError(); }
    finally { pending.current = false; setBusy(false); }
  };
  const focusColumn = (column: 'business' | 'workspace', choiceId?: string) => {
    requestAnimationFrame(() => {
      const root = list.current?.querySelector('[data-column="' + column + '"]');
      const target = (choiceId && root?.querySelector<HTMLElement>('[data-business="' + CSS.escape(choiceId) + '"]')) ||
        root?.querySelector<HTMLElement>('[aria-current="true"]') ||
        root?.querySelector<HTMLElement>('.business-space-row:not([aria-disabled="true"])');
      target?.focus();
    });
  };
  const browse = (choice: BusinessChoice) => { setPreview(choice.id); focusColumn('workspace'); };
  const back = () => {
    if (isMobile) setPreview('');
    focusColumn('business', preview);
  };
  if (!choices.length) return null;
  const contents = <>
    {collapsed ? active?.icon ?? <AnimatedIcon name="layers" /> :
      <div className="business-space-mark" data-scoped={!!active?.workspaces || undefined} aria-hidden="true">{active?.icon ?? <AnimatedIcon name="layers" />}</div>}
    {!collapsed && <><div className="business-space-copy" data-inline={active?.tenantWide || !subtitle || undefined}>
      <strong>{title}</strong>
      {subtitle && <small>{subtitle}</small>}
    </div>
    {busy ? <LoaderCircle className="business-space-loader" aria-hidden="true" /> :
      canChoose && <ChevronsUpDown className="business-space-chevron" aria-hidden="true" />}</>}
  </>;
  return <SidebarMenu className="business-space-menu"><SidebarMenuItem>
    {!canChoose ? <SidebarMenuButton className="business-space-trigger" size="lg" tooltip={triggerName}
      render={<div role="group" title={triggerName} aria-label={triggerName} />}>{contents}</SidebarMenuButton> :
    <DropdownMenu open={open} onOpenChange={changeOpen} modal={false}>
      <DropdownMenuTrigger disabled={busy} aria-busy={busy || undefined}
        aria-label={(en ? 'Switch business or workspace, ' : '切换业务与空间，') + triggerName}
        title={triggerName} data-sound="press"
        render={<SidebarMenuButton size="lg" tooltip={triggerName} className="business-space-trigger" />}>
        {contents}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="business-space-popup" data-mobile={isMobile || undefined} aria-label={en ? 'Business and workspace' : '业务与经营空间'}
        side={isMobile ? 'bottom' : 'right'} align="start" sideOffset={isMobile ? 6 : 14}>
        <div ref={list} className="business-space-columns" data-split={Boolean(detail && !compact) || undefined}>
          {(!detail || !compact) && <DropdownMenuGroup data-column="business">
            <DropdownMenuLabel className="business-space-heading">{businesses}</DropdownMenuLabel>
            {choices.map(choice => {
              const spaces = choice.workspaces?.options, hasNext = multiple(choice);
              const current = choice === active, showing = choice === detail;
              return <DropdownMenuItem key={choice.id} className="business-space-row" closeOnClick={false}
                data-business={choice.id} data-preview={showing || undefined} aria-current={current || undefined}
                aria-controls={showing ? detailId : undefined} aria-expanded={hasNext ? showing : undefined}
                disabled={busy}
                onPointerEnter={event => {
                  if (!compact && event.pointerType === 'mouse') setPreview(choice.id);
                }}
                onKeyDown={event => {
                  if ((hasNext || split) && event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); browse(choice); }
                }}
                onClick={() => hasNext ? browse(choice) : void choose(choice, spaces?.[0]?.id)}>
                <span className="business-space-mark" data-scoped={!!choice.workspaces || undefined} aria-hidden="true">{choice.icon}</span>
                <span className="business-space-name">{choice.name}
                  {isMobile && current && subtitle && <small>{subtitle}</small>}</span>
                {current && !hasNext && <Check className="business-space-check" aria-hidden="true" />}
                {hasNext && <ChevronRight className="business-space-next" aria-hidden="true" />}
              </DropdownMenuItem>;
            })}
          </DropdownMenuGroup>}
          {detail && <DropdownMenuGroup id={detailId} data-column="workspace" onKeyDown={event => {
            if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); back(); }
          }}>
            {isMobile && <DropdownMenuItem className="business-space-back" closeOnClick={false} onClick={back}>
              <ChevronLeft aria-hidden="true" />{en ? 'All businesses' : '全部业务'}
            </DropdownMenuItem>}
            <DropdownMenuLabel className="business-space-heading">{compact ? detail.name + ' · ' : ''}{spaces}</DropdownMenuLabel>
            {!detail.workspaces?.options.length && <DropdownMenuItem className="business-space-row" closeOnClick={false}
              disabled={busy} aria-current={active === detail || undefined} onClick={() => void choose(detail)}>
              <span className="business-space-name">{detail.name}
                <small>{detail.tenantWide ? (en ? "Entire company" : "整个企业") : (en ? "Open business" : "进入业务")}</small>
              </span>
              {active === detail && <Check className="business-space-check" aria-hidden="true" />}
            </DropdownMenuItem>}
            {detail.workspaces?.options.map(option => {
              const current = active === detail && workspace?.id === option.id;
              return <DropdownMenuItem key={option.id} className="business-space-row" closeOnClick={false}
                aria-current={current || undefined} disabled={busy} data-icon-hover=""
                onClick={() => void choose(detail, option.id)}>
                {option.icon && <span className="business-space-mark" aria-hidden="true">{option.icon}</span>}
                <span className="business-space-name">{option.name}
                  <small>{current ? (en ? 'Current workspace' : '当前空间') : (en ? 'Available' : '可访问')}{option.description && ' · ' + option.description}</small>
                </span>
                {current ? <Check className="business-space-check" aria-hidden="true" /> : <ChevronRight className="business-space-next" aria-hidden="true" />}
              </DropdownMenuItem>;
            })}
          </DropdownMenuGroup>}
        </div>
        <DropdownMenuItem className="business-space-dismiss" aria-label={en ? "Close" : "关闭"} onClick={() => setOpen(false)}>
          <X size={16} aria-hidden="true"/>
        </DropdownMenuItem>
        <p className="business-space-note"><Info size={15} aria-hidden="true"/>
          {en ? "Saved work stays in its original workspace." : "已保存的工作仍留在原来的空间。"}</p>
      </DropdownMenuContent>
    </DropdownMenu>}
  </SidebarMenuItem></SidebarMenu>;
}

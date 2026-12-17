/** 工作台只汇集原通知和审核入口；读取与办理仍由原页面负责，不建立消息或审批副本。 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, ClipboardCheck } from "lucide-react";
import { CoreScopeReferenceSchema, corePageText, isCoreVersionSupported, matchesCoreScope, type CoreRegisteredPage, type CoreScopeReference } from "@rental-os/core-contracts";
import { usePlatformApplication } from "../../application-context";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { useMemberCoreScope } from "../../core/useCoreScope";
import { coreWorkLocation } from "../../core/work-sources";
import { useLocale } from "../../app/locale";
import { useAgentWorkspaceControls } from "./AgentResultWorkspace";
import { Button, Empty, ListSection } from "../../components/ui";
import { AUTOMATION_PAGE_PATH, canManageAutomation } from "../automation/client";

export function WorkEntries({ chosen, compact, kinds = ["notifications", "approvals"] }: { chosen: string; compact?: boolean; kinds?: readonly ("notifications" | "approvals")[] }) {
  const { pages = new Map(), automationPage } = usePlatformApplication(), cores = useCoreSession(), { locale } = useLocale();
  const session = useAdminSession();
  const platformNotifications = Boolean(automationPage && session.sessionVerified && canManageAutomation(session.user));
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const entries = [...pages.values()].filter(page => page.definition.workEntry && (chosen === "*" || chosen === page.coreId)
    && cores.canAccess(page.coreId, page.definition.permissions));
  return <>{kinds.map(kind => {
    const selected = entries.filter(page => page.definition.workEntry?.kind === kind);
    if (compact && kind === "approvals") return <ul key={kind} className="home-approval-links" aria-label={text("审批入口", "Approvals")}>
      {selected.map(page => <WorkEntry key={page.key} page={page} cores={cores} compact />)}
    </ul>;
    return <ListSection key={kind} title={kind === "notifications" ? text("通知入口", "Notifications") : text("审批入口", "Reviews & approvals")}>
      {selected.length || kind === "notifications" && platformNotifications ? <ul className="workbench-links">
        {kind === "notifications" && platformNotifications && <PlatformNotificationEntry />}
        {selected.map(page => <WorkEntry key={page.key} page={page} cores={cores} />)}</ul>
        : <Empty description={kind === "notifications" ? text("当前范围没有已接入且获权的通知入口", "No connected notification page is available in this scope")
          : text("当前范围没有已接入且获权的审批入口", "No connected review page is available in this scope")} />}
    </ListSection>;
  })}</>;
}

function PlatformNotificationEntry() {
  const { automationPage } = usePlatformApplication(), runtime = useAdminRuntime(), session = useAdminSession();
  const { locale } = useLocale(), navigate = useNavigate(), epoch = runtime.currentSessionEpoch();
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  return <li><span>{locale === "en-US" ? "Platform · My automation notifications" : "平台 · 我的自动化通知"}</span>
    <Button onClick={() => {
      const current = runtime.getSession();
      if (!active.current || !automationPage || runtime.currentSessionEpoch() !== epoch || current !== session
        || !current.sessionVerified || !canManageAutomation(current.user)) return;
      navigate(`${AUTOMATION_PAGE_PATH}?view=inbox`);
    }}>{locale === "en-US" ? "Open" : "打开"}</Button>
  </li>;
}

type EntryProps = { page: CoreRegisteredPage<unknown>; cores: ReturnType<typeof useCoreSession>; compact?: boolean };

function WorkEntry({ page, cores, compact }: EntryProps) {
  const { getCoreContainer } = usePlatformApplication(), runtime = useAdminRuntime();
  const { locale } = useLocale();
  const [attempt, retry] = useState(0);
  const failed = useRef(false);
  const core = cores.data?.cores.find(item => item.core.id === page.coreId)?.core;
  function readScope() {
    if (!core || failed.current || !cores.isCurrent(page.coreId)) return null;
    try {
      const parsed = CoreScopeReferenceSchema.shape.container.safeParse(getCoreContainer?.(page.coreId, page.definition.id));
      if (parsed.success && matchesCoreScope(core.scope, parsed.data)) return JSON.stringify([parsed.data]);
    } catch { /* 这一页的范围不可用，其他入口保持可读。 */ }
    failed.current = true;
    return null;
  }
  const key = useSyncExternalStore(runtime.subscribe, readScope, readScope);
  if (key === null) return <li><span>{core?.name ?? page.coreId} · {corePageText(page.definition.title, locale)}</span>
    <Button onClick={() => { failed.current = false; retry(value => value + 1); }}>{locale === "en-US" ? "Retry" : "重试"}</Button></li>;
  return <BoundWorkEntry key={`${attempt}:${key}`} page={page} cores={cores} compact={compact} container={JSON.parse(key)[0] ?? undefined}
    matches={() => readScope() === key} onChanged={() => retry(value => value + 1)} />;
}

function BoundWorkEntry({ page, cores, container, matches, onChanged, compact }: EntryProps & {
  container?: CoreScopeReference["container"]; matches(): boolean; onChanged(): void;
}) {
  const { pages = new Map() } = usePlatformApplication();
  const { locale } = useLocale(), navigate = useNavigate();
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const scope = useMemberCoreScope(cores, page.coreId, container), range = page.definition.workEntry?.data;
  const supported = scope.data?.status === "bound" && (!range || isCoreVersionSupported(scope.data.binding.dataVersion, range));
  const current = () => active.current && scope.ready && scope.isCurrent() && supported
    && matches()
    && cores.canAccess(page.coreId, page.definition.permissions);
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const name = useAgentWorkspaceControls().businessNames?.[page.coreId]
    ?? cores.data?.cores.find(entry => entry.core.id === page.coreId)?.core.name ?? page.coreId;
  const label = scope.isPending ? text("读取中", "Loading") : scope.error ? text("重试", "Retry")
    : !scope.ready ? text("尚未就绪", "Not ready") : !supported ? text("需升级此 Core", "Core upgrade required") : text("打开", "Open");
  const disabled = scope.isPending || !scope.error && (!scope.ready || !supported);
  const open = () => {
      if (!active.current) return;
      if (!matches()) { onChanged(); return; }
      if (scope.error) { void scope.refetch(); return; }
      if (!current()) { onChanged(); return; }
      const href = coreWorkLocation(page, { coreId: page.coreId, pageId: page.definition.id }, pages,
        target => target.key === page.key && current());
      if (href && current()) navigate(href);
      else onChanged();
  };
  const title = name + " · " + corePageText(page.definition.title, locale);
  return compact ? <li><button type="button" className="home-entry" disabled={disabled} onClick={open}>
    <ClipboardCheck aria-hidden="true"/><span className="home-row-name" title={title}>{title}</span>
    <span className="home-row-state"><ArrowUpRight size={14} aria-hidden="true"/>{label}</span>
  </button></li> : <li><span>{title}</span><Button disabled={disabled} onClick={open}>{label}</Button></li>;
}

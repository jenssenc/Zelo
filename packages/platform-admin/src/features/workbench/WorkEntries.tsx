/** 工作台只汇集原通知和审核入口；读取与办理仍由原页面负责，不建立消息或审批副本。 */
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { corePageText, isCoreVersionSupported, type CoreRegisteredPage, type CoreScopeReference } from "@rental-os/core-contracts";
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
      {selected.map(page => <WorkEntry key={page.key} page={page} cores={cores} />)}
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

function WorkEntry({ page, cores }: { page: CoreRegisteredPage<unknown>; cores: ReturnType<typeof useCoreSession> }) {
  const { pages = new Map(), getCoreContainer } = usePlatformApplication(), runtime = useAdminRuntime();
  const { locale } = useLocale(), navigate = useNavigate();
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const containerKey = useSyncExternalStore(runtime.subscribe, () => JSON.stringify(getCoreContainer?.(page.coreId, page.definition.id)) ?? "");
  const container: CoreScopeReference["container"] = containerKey ? JSON.parse(containerKey) : undefined;
  const scope = useMemberCoreScope(cores, page.coreId, container), range = page.definition.workEntry?.data;
  const supported = scope.data?.status === "bound" && (!range || isCoreVersionSupported(scope.data.binding.dataVersion, range));
  const current = () => active.current && scope.ready && scope.isCurrent() && supported
    && (JSON.stringify(getCoreContainer?.(page.coreId, page.definition.id)) ?? "") === containerKey
    && cores.canAccess(page.coreId, page.definition.permissions);
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const name = useAgentWorkspaceControls().businessNames?.[page.coreId]
    ?? cores.data?.cores.find(entry => entry.core.id === page.coreId)?.core.name ?? page.coreId;
  const label = scope.isPending ? text("读取中", "Loading") : scope.error ? text("重试", "Retry")
    : !scope.ready ? text("尚未就绪", "Not ready") : !supported ? text("需升级此 Core", "Core upgrade required") : text("打开", "Open");
  return <li><span>{name} · {corePageText(page.definition.title, locale)}</span>
    <Button disabled={scope.isPending || !scope.error && !current()} onClick={() => {
      if (scope.error) { void scope.refetch(); return; }
      if (!current()) return;
      const href = coreWorkLocation(page, { coreId: page.coreId, pageId: page.definition.id }, pages,
        target => target.key === page.key && current());
      if (href) navigate(href);
    }}>{label}</Button>
  </li>;
}

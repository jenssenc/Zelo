/** A registered notification page can expose its Core's existing task queue.
 * Both screens use the same original reader and never turn a task into inbox state. */
import { useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PlatformApplicationContext, usePlatformApplication } from '../../application-context';
import { useLocale } from '../../app/locale';
import { Tabs } from '../../components/ui';
import { WorkspaceHeaderActiveContext } from '../../components/workspace/WorkspaceHeaderContext';
import { useCoreSession } from '../../core/useCoreSession';
import { useOriginalTaskReadLifetime } from '../../core/useOriginalTaskReadLifetime';
import { useAdminRuntime, useAdminSession } from '../../runtime';
import { AgentTaskCollection } from '../workbench/AgentTaskCollection';
import { supportsAgentTaskAttention } from '../workbench/agent-task-attention-source';
import { originalTaskAttentionInboxView as attentionView } from '../workbench/agent-task-collection-location';
import { canReadAgentTaskSource } from '../workbench/agent-task-sources';

export function OriginalTaskAttentionInbox({ coreId, children }: { coreId: string; children: ReactNode }) {
  const app = useContext(PlatformApplicationContext);
  if (!app?.pages || !app.agentTaskSources?.some(source => source.coreId === coreId && supportsAgentTaskAttention(source))) return children;
  return <ConnectedInbox coreId={coreId}>{children}</ConnectedInbox>;
}

function ConnectedInbox({ coreId, children }: { coreId: string; children: ReactNode }) {
  const { pages, agentTaskSources } = usePlatformApplication(), cores = useCoreSession(), runtime = useAdminRuntime(), session = useAdminSession(), { locale } = useLocale();
  const active = useContext(WorkspaceHeaderActiveContext), location = useLocation(), navigate = useNavigate();
  const lifetime = useOriginalTaskReadLifetime(runtime);
  const epoch = runtime.currentSessionEpoch();
  const tenantId = session.tenant?.tenantId, subjectId = session.user?.id, member = JSON.stringify(session.user);
  const registered = pages && [...pages.values()].find(page => page.coreId === coreId && page.path === location.pathname
    && !page.path.includes(':') && page.definition.workEntry?.kind === 'notifications');
  const visitKey = JSON.stringify([active, coreId, epoch, tenantId, member, location.key, lifetime.revision, registered?.key]);
  const visitRef = useRef({ key: visitKey, navigating: false, mounted: false });
  if (visitRef.current.key !== visitKey) visitRef.current = { key: visitKey, navigating: false, mounted: false };
  const visit = visitRef.current;
  useLayoutEffect(() => {
    visit.mounted = true;
    return () => { visit.mounted = false; };
  }, [visit]);
  const current = () => {
    if (!active || !visit.mounted || visitRef.current !== visit || visit.navigating || !lifetime.current()
      || runtime.currentSessionEpoch() !== epoch || !registered || pages?.get(registered.key) !== registered) return false;
    const historyKey = window.history.state?.key;
    if (historyKey !== location.key && !(historyKey === undefined && location.key === 'default')) return false;
    const now = runtime.getSession();
    return Boolean(now.sessionVerified && tenantId && subjectId && now.tenant?.tenantId === tenantId && now.user?.id === subjectId
      && !now.user.isSaasAdmin && !now.user.mustChangePassword && JSON.stringify(now.user) === member);
  };
  const canOpenAttention = () => !!pages && agentTaskSources?.some(source => source.coreId === coreId
    && supportsAgentTaskAttention(source) && canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage)) === true;
  const views = new URLSearchParams(location.search).getAll('view');
  const attention = views.length === 1 && views[0] === attentionView;
  if (!registered || (!attention && !canOpenAttention())) return children;
  const en = locale === 'en-US';
  return <Tabs aria-label={en ? 'Message center views' : '消息中心视图'} destroyOnHidden
    activeKey={attention ? attentionView : 'messages'} onChange={key => {
      if (!current() || key === (attention ? attentionView : 'messages')) return;
      const params = new URLSearchParams(location.search);
      if (key === attentionView) {
        if (!canOpenAttention()) return;
        params.set('view', attentionView);
      } else if (key === 'messages') params.delete('view');
      else return;
      const search = params.toString();
      // Tabs can finish their interaction after a same-address list replace.
      // Do not overwrite that newer pagination state or dispatch this visit twice.
      visit.navigating = true;
      const release = () => { if (visitRef.current === visit) visit.navigating = false; };
      try {
        void Promise.resolve(navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash },
          { state: location.state })).then(release, release);
      } catch { release(); }
    }} items={[
      { key: 'messages', label: en ? 'Messages' : '消息', children },
      { key: attentionView, label: en ? 'Task follow-up' : '任务待处理', children: <AgentTaskCollection view="attention" chosen={coreId} /> },
    ]} />;
}

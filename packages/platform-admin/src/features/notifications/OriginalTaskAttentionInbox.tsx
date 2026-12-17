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
import { useAdminRuntime } from '../../runtime';
import { AgentTaskCollection } from '../workbench/AgentTaskCollection';
import { supportsAgentTaskAttention } from '../workbench/agent-task-attention-source';
import { canReadAgentTaskSource } from '../workbench/agent-task-sources';

const attentionView = 'agent-task-attention';

export function OriginalTaskAttentionInbox({ coreId, children }: { coreId: string; children: ReactNode }) {
  const app = useContext(PlatformApplicationContext);
  if (!app?.pages || !app.agentTaskSources?.some(source => source.coreId === coreId && supportsAgentTaskAttention(source))) return children;
  return <ConnectedInbox coreId={coreId}>{children}</ConnectedInbox>;
}

function ConnectedInbox({ coreId, children }: { coreId: string; children: ReactNode }) {
  const { pages, agentTaskSources } = usePlatformApplication(), cores = useCoreSession(), runtime = useAdminRuntime(), { locale } = useLocale();
  const active = useContext(WorkspaceHeaderActiveContext), location = useLocation(), navigate = useNavigate();
  const epoch = runtime.currentSessionEpoch();
  const lifetime = useOriginalTaskReadLifetime(runtime);
  const visit = useRef<symbol | undefined>(undefined);
  const member = () => {
    const { user, tenant, sessionVerified } = runtime.getSession();
    if (sessionVerified && tenant?.tenantId && user?.id && !user.isSaasAdmin && !user.mustChangePassword)
      return JSON.stringify([tenant.tenantId, user.id, runtime.currentSessionEpoch()]);
  };
  const owner = member();
  const generation = Symbol();
  useLayoutEffect(() => {
    visit.current = generation;
    return () => { visit.current = undefined; };
  });
  const canOpenAttention = () => !!pages && agentTaskSources?.some(source => source.coreId === coreId
    && supportsAgentTaskAttention(source) && canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage)) === true;
  const views = new URLSearchParams(location.search).getAll('view');
  const attention = views.length === 1 && views[0] === attentionView;
  if (!attention && !canOpenAttention()) return children;
  const en = locale === 'en-US';
  return <Tabs className="uxd-section-tabs" aria-label={en ? 'Message center views' : '消息中心视图'} destroyOnHidden
    activeKey={attention ? attentionView : 'messages'} onChange={key => {
      if (!active || visit.current !== generation || !owner || owner !== member() || !lifetime.current()
        || runtime.currentSessionEpoch() !== epoch || (window.history.state?.key ?? 'default') !== location.key) return;
      const params = new URLSearchParams(location.search);
      if (key === attentionView) {
        if (!canOpenAttention()) return;
        params.set('view', attentionView);
      } else if (key === 'messages') params.delete('view');
      else return;
      const search = params.toString();
      navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { state: location.state });
    }} items={[
      { key: 'messages', label: en ? 'Messages' : '消息', children },
      { key: attentionView, label: en ? 'Task follow-up' : '任务待处理', children: <AgentTaskCollection view="attention" chosen={coreId} /> },
    ]} />;
}

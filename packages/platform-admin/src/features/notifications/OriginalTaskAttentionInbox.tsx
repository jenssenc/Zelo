/** A registered notification page can expose its Core's original task and mandate readers.
 * Reading a message has no effect on a decision, wakeup or business receipt. */
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PlatformApplicationContext, usePlatformApplication } from '../../application-context';
import { useLocale } from '../../app/locale';
import { Alert, Button, Tabs } from '../../components/ui';
import { WorkspaceHeaderActiveContext } from '../../components/workspace/WorkspaceHeaderContext';
import { useCoreSession } from '../../core/useCoreSession';
import { useOriginalTaskReadLifetime } from '../../core/useOriginalTaskReadLifetime';
import { useAdminRuntime } from '../../runtime';
import { AgentTaskCollection, type MandateAttentionTarget } from '../workbench/AgentTaskCollection';
import { supportsAgentTaskAttention } from '../workbench/agent-task-attention-source';
import { agentTaskSourceIsMine, canReadAgentTaskSource } from '../workbench/agent-task-sources';

const attentionView = 'agent-task-attention';
const mandatesView = 'agent-mandates';

export function OriginalTaskAttentionInbox({ coreId, children }: { coreId: string; children: ReactNode }) {
  const app = useContext(PlatformApplicationContext);
  if (!app?.pages || !app.agentTaskSources?.some(source => source.coreId === coreId && agentTaskSourceIsMine(source)
    && (supportsAgentTaskAttention(source) || source.mandates))) return children;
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
  // Only carry a locator to the adjacent tab in this visit. The destination
  // reads the original again, including when its status has since changed.
  const [focus, setFocus] = useState<{ owner: string; visit: number; from: string; target: MandateAttentionTarget }>();
  const generation = Symbol();
  useLayoutEffect(() => {
    visit.current = generation;
    return () => { visit.current = undefined; };
  });
  const canOpen = (key: string) => !!pages && agentTaskSources?.some(source => source.coreId === coreId && agentTaskSourceIsMine(source)
    && (key === attentionView ? supportsAgentTaskAttention(source) : key === mandatesView && !!source.mandates)
    && canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage)) === true;
  const views = new URLSearchParams(location.search).getAll('view');
  const selected = views.length === 1 ? views[0] : undefined;
  const attention = canOpen(attentionView), mandates = canOpen(mandatesView);
  const activeKey = selected === attentionView && attention || selected === mandatesView && mandates ? selected : 'messages';
  const focused = active && activeKey === mandatesView && owner && focus?.owner === owner && focus.visit === lifetime.revision
    ? focus.target : undefined;
  useLayoutEffect(() => {
    if (focus && !focused && (location.key !== focus.from || !active || owner !== focus.owner || lifetime.revision !== focus.visit))
      setFocus(undefined);
  }, [focus, focused, location.key, active, owner, lifetime.revision]);
  const en = locale === 'en-US';
  const select = (key: string, target?: MandateAttentionTarget) => {
    if (!active || visit.current !== generation || !owner || owner !== member() || !lifetime.current()
      || runtime.currentSessionEpoch() !== epoch || (window.history.state?.key ?? 'default') !== location.key) return;
    const params = new URLSearchParams(location.search);
    if (key === 'messages') params.delete('view');
    else if (canOpen(key)) params.set('view', key);
    else return;
    setFocus(target && key === mandatesView ? { owner, visit: lifetime.revision, from: location.key, target } : undefined);
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { state: location.state });
  };
  // A revoked or temporarily unavailable deep link must not silently switch
  // to the regular inbox and trigger any of its read/selection behaviour.
  if ((selected === attentionView || selected === mandatesView) && activeKey === 'messages') {
    const uncertain = cores.isPending || !!cores.error || cores.data?.cores.some(entry =>
      entry.core.id === coreId && entry.admission.state === 'unknown');
    return <>
      <Alert type="warning" title={uncertain ? en ? 'Task access could not be verified.' : '暂时无法核实任务访问权限。'
        : en ? 'This view is unavailable in the current scope.' : '当前范围无法查看此列表。'}
        action={uncertain ? <Button disabled={cores.isFetching} onClick={() => {
          if (active && visit.current === generation && lifetime.current() && owner && owner === member()) void cores.refetch();
        }}>{en ? 'Retry' : '重新核对'}</Button> : undefined} />
      <Button onClick={() => select('messages')}>{en ? 'Back to messages' : '返回消息'}</Button>
    </>;
  }
  if (!attention && !mandates) return children;
  return <Tabs className="uxd-section-tabs" aria-label={en ? 'Message center views' : '消息中心视图'} destroyOnHidden
    activeKey={activeKey} onChange={key => select(key)} items={[
      { key: 'messages', label: en ? 'Messages' : '消息', children: <>
        {mandates && activeKey === 'messages' && <AgentTaskCollection view="tasks" chosen={coreId} section="mandates"
          onOpenMandateUpdates={target => select(mandatesView, target)} />}
        {children}
      </> },
      ...(attention ? [{ key: attentionView, label: en ? 'Task follow-up' : '任务待处理',
        children: activeKey === attentionView && <AgentTaskCollection view="attention" chosen={coreId} inbox /> }] : []),
      ...(mandates ? [{ key: mandatesView, label: en ? 'Mandate updates' : '委托动态',
        children: activeKey === mandatesView && <AgentTaskCollection view="tasks" chosen={coreId} section="mandates" mandateTarget={focused} /> }] : []),
    ]} />;
}

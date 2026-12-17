/** 共享 Agent 入口连接原任务、业务读取及受控对话插槽。实际执行沿原
 * Runtime/Core；没有原来源时明确不可用，不创建第二份任务或结果账。 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { coreNavigationEntries, corePageKey, corePageText } from "@rental-os/core-contracts";
import { usePlatformApplication, type PlatformAgentPageProps } from "../../application-context";
import { useCoreSession } from "../../core/useCoreSession";
import { useLocale } from "../../app/locale";
import { Alert, Button, Empty, Input, Select } from "../../components/ui";
import { ArrowRightOutlined, SendOutlined } from "../../components/ui/icons";
import { QueryState } from "../../components/QueryState";
import { WorkSource } from "./WorkSource";
import { WorkEntries } from "./WorkEntries";
import { AgentTaskCollection } from './AgentTaskCollection';
import { useAgentWorkspaceControls } from "./AgentResultWorkspace";
import { AgentDemoConversation } from "./AgentDemo";
import { agentCapabilityKey, agentCapabilityLabel, agentCapabilityPath } from "./agent-capabilities";
import { agentWorkbenchScopeCoreIds } from "./agent-task-collection-scope";
import { useAgentCapabilityDirectory } from "./useAgentCapabilities";
import "./workbench.css";
import "./agent-workbench.css";

export function AgentWorkbench({ view = "home", conversationId, admissionKey, taskId, capabilityId, demo,
  onConversationChange, onTaskLocationChange }: PlatformAgentPageProps) {
  const options = usePlatformApplication(), cores = useCoreSession(), { locale } = useLocale(), navigate = useNavigate();
  const workspace = useAgentWorkspaceControls(), Chat = options.agentWorkspaceChat;
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [selected, setSelected] = useState("*");
  const pages = options.pages ?? new Map();
  const capabilitySource = useAgentCapabilityDirectory();
  const capabilities = capabilitySource.data;
  const capability = capabilities.find(item => agentCapabilityKey(item) === capabilityId);
  const available = cores.data ? coreNavigationEntries(pages, cores.data, locale) : [];
  const ids = agentWorkbenchScopeCoreIds(available.map(entry => entry.coreId), options.agentTaskSources ?? [], pages, cores, view);
  const chosen = selected;
  const unavailableScope = chosen !== "*" && !ids.includes(chosen);
  const sources = (options.workSources ?? []).filter(source => {
    const page = pages.get(corePageKey(source.coreId, source.pageId));
    return source.kind === "tasks" && (chosen === "*" || source.coreId === chosen) && page
      && cores.canAccess(source.coreId, page.definition.permissions);
  });
  const home = view === "home", composeRequested = home || view === "new", compose = composeRequested && Boolean(capability);
  const titles = { home: text("工作台", "Workbench"), new: text("新任务", "New task"),
    tasks: text("我的任务", "My tasks"), attention: text("待我处理", "Needs attention"), recent: text("最近任务", "Recent tasks") };
  const scope = <div className="agent-work-scope"><Select aria-label={text("工作范围", "Work scope")} value={chosen}
    disabled={cores.isPending || (!ids.length && !unavailableScope)}
    options={[{ value: "*", label: text("全部获权业务", "All accessible business") },
      ...(unavailableScope ? [{ value: chosen, label: text("所选范围不可用", "Selected scope unavailable"), disabled: true }] : []),
      ...ids.map(id => ({ value: id, label: cores.data?.cores.find(entry => entry.core.id === id)?.core.name ?? id }))]}
    onChange={next => { if (next === "*" || ids.includes(next)) setSelected(next); }} /></div>;
  const tasks = sources.length ? sources.map(source => <WorkSource key={JSON.stringify([source.coreId, source.id, chosen])}
    source={source} query="" presentation={home ? "summary" : "table"} />)
    : <Empty description={text("当前范围尚未接入业务待办", "Business work is not connected in this scope")}>
      <Button onClick={() => navigate("/work")}>{text("打开业务工作台", "Open business workbench")}</Button></Empty>;
  if (conversationId && !(Chat && capability?.configuration && capability.conversationScene)) return <main className="platform-agent-workbench" aria-label={text("Agent 任务不可用", "Agent task unavailable")}>
    <Alert type="info" title={text("当前环境无法读取此 Agent 任务", "This Agent task is unavailable here")}
      description={text("任务没有重新创建或执行。接通原任务来源后，才能按原记录继续。", "The task has not been recreated or executed. Its original source is required to continue.")} />
    <Button onClick={() => navigate("/agent")}>{text("返回工作台", "Back to workbench")}</Button>
  </main>;
  if (demo) return <AgentDemoConversation />;
  if (capabilityId && !capability) return <main className="platform-agent-workbench">
    <QueryState loading={capabilitySource.isPending} error={capabilitySource.errors[0]} onRetry={capabilitySource.refetch}>
      <Empty description={text("此工作能力当前不可用", "This work capability is unavailable")}>
        <Button onClick={() => navigate("/agent")}>{text("返回工作台", "Back to workbench")}</Button>
      </Empty>
    </QueryState>
  </main>;
  return <main className={`platform-agent-workbench${compose && capability?.configuration ? " agent-conversation" : ""}`} aria-label={titles[view]}>
    {composeRequested && capabilitySource.errors.length > 0 && <Alert type="warning"
      title={text("部分工作能力暂时无法读取", "Some work capabilities could not be loaded")}
      action={<Button onClick={() => { void capabilitySource.refetch().catch(() => undefined); }}>{text("重新读取", "Reload")}</Button>} />}
    {composeRequested && !capability && <section className="agent-goal" aria-labelledby="agent-capability-choice-title">
      <h1 id="agent-capability-choice-title">{text("选择要处理的工作", "Choose the work to do")}</h1>
      <p className="agent-subtitle">{text("选择工作能力，再在对应范围内提出目标。", "Choose a capability, then describe a goal within its scope.")}</p>
      <QueryState loading={capabilitySource.isPending}>
        {capabilities.length ? <Select aria-label={text("选择工作能力", "Choose a work capability")}
          placeholder={text("选择工作能力", "Choose a work capability")} value={undefined}
          options={capabilities.map(item => ({ value: agentCapabilityKey(item), label: agentCapabilityLabel(item, capabilities, locale,
            cores.data?.cores.find(entry => entry.core.id === item.coreId)?.core.name) }))}
          onChange={key => { const item = capabilities.find(entry => agentCapabilityKey(entry) === key);
            if (item && capabilitySource.isCurrent(item)) navigate(agentCapabilityPath(item)); }} />
          : <Empty description={text("当前没有可用的工作能力", "No work capability is available") } />}
      </QueryState>
    </section>}
    {home && !compose && <div className="agent-shortcuts" aria-label={text("业务快捷入口", "Business shortcuts")}>
      <Button onClick={() => navigate("/work?view=search")}>{text("业务搜索", "Search business records")}</Button>
      <Button onClick={() => navigate("/work?view=pages")}>{text("常用与最近", "Favorites & recent pages")}</Button>
    </div>}
    {capability && <header className="agent-capability-heading"><h1>{corePageText(capability.title, locale)}</h1>
      <p className="agent-subtitle">{corePageText(capability.description, locale)}</p>
      <Button size="small" disabled={Boolean(workspace.draft)} onClick={() => {
        if (capabilitySource.isCurrent(capability)) workspace.setDraft(corePageText(capability.prompt, locale));
      }}>
        {text("使用目标示例", "Use suggested goal")}</Button>
    </header>}
    {compose && Chat ? <section className="agent-chat-stage" aria-label={text("任务对话", "Task conversation")}>
      <Chat key={capability ? agentCapabilityKey(capability) : "new"} home={home}
        draft={workspace.draft} onDraftChange={workspace.setDraft} contextDraft={workspace.contextDraft} capability={capability}
        isCapabilityCurrent={() => Boolean(capability && capabilitySource.isCurrent(capability))}
        conversationId={conversationId} admissionKey={admissionKey} taskId={taskId}
        onConversationChange={(id, origin) => {
          if (id && origin === "created" && workspace.beginDraftHandoff
            && !workspace.beginDraftHandoff()?.({ conversationId: id })) return;
          onConversationChange(id);
        }}
        beginDraftHandoff={() => {
          const bind = workspace.beginDraftHandoff?.();
          return bind && (target => {
            if (!bind(target)) return false;
            if ("taskId" in target) onTaskLocationChange?.(target);
            else onConversationChange(target.conversationId);
            return true;
          });
        }} />
    </section> : compose ? <section className="agent-goal" aria-labelledby="agent-goal-title">
      <h1 id="agent-goal-title">{text(home ? "今天，想推进什么？" : "告诉我你要达成的目标", home ? "What would you like to move forward?" : "What would you like to achieve?")}</h1>
      <p className="agent-subtitle">{text("从一个目标开始，在这里跟进任务、处理决策、查看结果。", "Start with a goal. Follow the work, make decisions and review results here.")}</p>
      <div className="agent-composer">
        <Input.TextArea aria-label={text("任务目标", "Task goal")} value={workspace.draft} maxLength={4000} rows={4}
          placeholder={text("描述你要完成的事情，以及需要遵守的条件…", "Describe the outcome and any constraints…")}
          onChange={event => workspace.setDraft(event.target.value)} aria-describedby="agent-execution-state" />
        <div className="agent-composer-footer">
          <Select aria-label={text("选择模型", "Select a model")} placeholder={text("暂无可用模型", "No model available")} options={[]} disabled />
          <span id="agent-execution-state" role="status">{text("Agent 执行尚未接通 · 输入不会发送", "Agent execution is not connected · Input will not be sent")}</span>
          <Button type="primary" disabled icon={<SendOutlined />}>{text("开始任务", "Start task")}</Button>
        </div>
      </div>
      <div className="agent-shortcuts">
        <Button type="text" onClick={() => navigate("/agent?view=attention")}>{text("处理待办与审批", "Review work & approvals")}<ArrowRightOutlined /></Button>
        <Button type="text" onClick={() => navigate("/agent?view=tasks")}>{text("查看我的任务", "View my tasks")}<ArrowRightOutlined /></Button>
      </div>
    </section> : !composeRequested ? <header className="agent-view-heading"><h1>{titles[view]}</h1>
      <p className="agent-subtitle">{text(view === "attention" ? "查看当前获权的业务待办，进入原页面处理。" : view === "recent"
        ? "继续最近的任务，查看原始结果与收据。" : "查看本人任务的进展、待办与结果。", view === "attention"
        ? "Review accessible business work and handle it in its original page." : view === "recent"
          ? "Continue recent tasks and review original results and receipts." : "Review progress, pending work and results for your tasks.")}</p></header> : null}
    {view !== "new" && !compose && <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>
      <div className="agent-section-heading">{(home || view === 'attention') && <h2>{text(home ? '业务待办' : '需要跟进的任务',
        home ? 'Business work' : 'Tasks to follow up')}</h2>}{scope}</div>
      {unavailableScope ? <Empty description={text("请选择其他业务范围。", "Choose another work scope.")} />
        : view === 'tasks' || view === 'recent' ? <AgentTaskCollection view={view} chosen={chosen} /> : <>
        {view === 'attention' && <AgentTaskCollection view="attention" chosen={chosen} />}
        {view === 'attention' && <div className="agent-section-heading"><h2>{text('业务待办与审批', 'Business work & approvals')}</h2></div>}
        <div className="agent-work-columns">
          <section className="agent-business-work" aria-label={text("业务待办", "Business work")}>{tasks}</section>
          {(home || view === "attention") && <aside className="agent-review-work" aria-label={text("通知与审批", "Notifications & approvals")}>
            <WorkEntries chosen={chosen} kinds={home ? ["approvals"] : undefined} />
          </aside>}
        </div>
        {home && <section className="agent-results" aria-label={text("任务进展", "Task progress")}>
          <div className="agent-section-heading"><h2>{text("任务进展", "Task progress")}</h2>
            <Button type="text" onClick={() => navigate("/agent?view=recent")}>{text("最近任务", "Recent tasks")}<ArrowRightOutlined /></Button></div>
          <AgentTaskCollection chosen={chosen} summary />
        </section>}
      </>}
    </QueryState>}
  </main>;
}

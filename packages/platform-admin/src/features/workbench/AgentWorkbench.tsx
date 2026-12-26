/** 共享 Agent 入口连接原任务、业务读取及受控对话插槽。实际执行沿原
 * Runtime/Core；没有原来源时明确不可用，不创建第二份任务或结果账。 */
import { AssistantMark, assistantMarkTone } from "../../components/AssistantMark";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { coreNavigationEntries, corePageKey, corePageText } from "@rental-os/core-contracts";
import { usePlatformApplication, type PlatformAgentPageProps } from "../../application-context";
import { useCoreSession } from "../../core/useCoreSession";
import { useOriginalTaskReadLifetime } from "../../core/useOriginalTaskReadLifetime";
import { useLocale } from "../../app/locale";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { AGENT_CAPABILITIES_PATH, canManageAgentCapabilities } from "../agent-capabilities/client";
import { Alert, AnimatedIcon, Button, Empty, EmptyScene, Input, Segmented, Select, Switch } from "../../components/ui";
import { ArrowRightOutlined, SendOutlined } from "../../components/ui/icons";
import { QueryState } from "../../components/QueryState";
import { AgentCapabilityScope } from "./AgentCapabilityScope";
import { useWorkPreferences } from "./preferences";
import { coreWorkLocation } from "../../core/work-sources";
import { usePreparationPage } from "../../core/AgentPreparationNavigation";
import { AssistantBusinessLookup, WorkSource } from "./WorkSource";
import { WorkEntries } from "./WorkEntries";
import { AgentTaskCollection, supportsTaskDelivery } from './AgentTaskCollection';
import { useAgentTaskCollectionCoreSelection, useAgentTaskCollectionViewLink } from './agent-task-collection-location';
import { agentTaskSourcesForView, agentWorkbenchScopeCoreIds } from './agent-task-collection-scope';
import { agentTaskContainerKeyForCore, resolveAgentTaskDestination, visibleAgentTaskSources } from './agent-task-sources';
import { AssistantWorkScope, useAgentWorkspaceControls, useAssistantTaskScene, type RolePreferences } from "./AgentResultWorkspace";
import { AgentDemoConversation } from "./AgentDemo";
import { useMemo, useState, useSyncExternalStore } from "react";
import { ChevronRight, LayoutDashboard, LayoutGrid, Pin, Search } from "lucide-react";
import { assistantPath, manualPageKey, type AssistantProfile, type AgentCapabilityPreset, agentCapabilityKey, agentCapabilityLabel, agentCapabilityPath } from "./agent-capabilities";
import { useAgentCapabilityDirectory } from "./useAgentCapabilities";
import "./workbench.css";
import { WorkWelcome } from "./WorkWelcome";

/** A shortcut can only reopen a registered business page in the same live
 * scope. It cannot submit a goal or make a page into an executable skill. */
function useManualPages(roleId?: string) {
  const { assistants, skillPreferences } = useAgentWorkspaceControls();
  const { pages, getCoreContainer } = usePlatformApplication();
  const cores = useCoreSession(), runtime = useAdminRuntime(), directory = useAgentCapabilityDirectory();
  const navigate = useNavigate(), { locale } = useLocale(), epoch = runtime.currentSessionEpoch();
  const links = (assistants ?? []).filter(role => roleId === undefined || role.id === roleId)
    .flatMap(role => (role.manualPages ?? []).map(link => ({ link, role })));
  const container = ({ coreId, pageId }: typeof links[number]["link"]) => {
    const scope = cores.data?.cores.find(entry => entry.core.id === coreId)?.core.scope;
    try { return agentTaskContainerKeyForCore(scope, getCoreContainer?.(coreId, pageId)); }
    catch { return null; }
  };
  useSyncExternalStore(runtime.subscribe, () => JSON.stringify(links.map(({ link }) => container(link))));
  const destinations = useMemo(() => new Map(pages && cores.data && links.length
    ? coreNavigationEntries(pages, cores.data, locale).map(entry => [entry.key, entry.path] as const) : []),
    [pages, cores.data, locale, links.length]);
  if (!pages || !cores.data) return [];
  return links.flatMap(({ role, link }) => {
    const { coreId, pageId } = link, key = corePageKey(coreId, pageId);
    const page = pages.get(key), scope = container(link), id = manualPageKey(role, link);
    if (!page || scope === null || destinations.get(key) !== page.path) return [];
    const current = () => epoch === runtime.currentSessionEpoch() && pages.get(key) === page && container(link) === scope
      && role.skills.some(skill => skill.coreId === coreId && directory.matchesPageScope(skill, pageId))
      && cores.canAccess(coreId, page.definition.permissions);
    if (!current()) return [];
    return [{ ...link, id, key, roleId: role.id, title: corePageText(page.definition.title, locale),
      visible: !skillPreferences?.hidden.has(id),
      show(enabled: boolean) { if (current()) skillPreferences?.show(id, enabled); },
      open() {
        const href = coreWorkLocation(link, { coreId, pageId }, pages, target => target === page && current());
        if (href && current()) navigate(href);
      } }];
  });
}

/** Personal shortcuts for the shared Agent. The directory and original task
 * pages remain authoritative for access, revisions and execution. */
export function AgentSkills({ roleId }: { roleId?: string }) {
  const { locale } = useLocale(), navigate = useNavigate(), cores = useCoreSession();
  const { pages, referenceDirectory } = usePlatformApplication();
  const directory = useAgentCapabilityDirectory(), { skillPreferences, businessNames, assistants } = useAgentWorkspaceControls();
  const { user, sessionVerified } = useAdminSession();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [params, setParams] = useSearchParams();
  const role = assistants?.find(item => item.id === roleId);
  const manual = useManualPages(roleId);
  const name = (id: string) => businessNames?.[id] ?? cores.data?.cores.find(entry => entry.core.id === id)?.core.name;
  const selected = roleId ?? params.get("assistant") ?? "";
  const mode = params.get("kind");
  type Filter = "all" | "skill" | "manual" | "hidden";
  const filter: Filter = mode === "skill" || mode === "manual" || mode === "hidden" ? mode : "all";
  const change = (key: "assistant" | "kind", value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const from = params.get("from");
  const backTab = from === "history" || from === "settings" || from === "mandates" ? "&tab=" + from : "";
  const groups = (assistants ?? []).filter(item => roleId === undefined || roleId === item.id).map(item => ({
    assistant: item,
    skills: item.skills.filter(skill => directory.isCurrent(skill)),
    pages: manual.filter(link => link.roleId === item.id),
  })).filter(group => group.skills.length || group.pages.length);
  const filtered = groups.filter(group => !selected || group.assistant.id === selected);
  const hidden = (skill: AgentCapabilityPreset) => !!skillPreferences?.hidden.has(agentCapabilityKey(skill));
  const count = (kind: Filter) => filtered.reduce((sum, group) => sum
    + (kind === "manual" ? 0 : kind === "hidden" ? group.skills.filter(hidden).length : group.skills.length)
    + (kind === "skill" ? 0 : kind === "hidden" ? group.pages.filter(link => !link.visible).length : group.pages.length), 0);
  const unavailable = selected !== "" && !filtered.length;
  const shared = new Set<string>(), seen = new Set<string>();
  for (const group of groups) for (const skill of group.skills) {
    const key = agentCapabilityKey(skill);
    if (seen.has(key)) shared.add(key);
    seen.add(key);
  }
  return <main className="platform-agent-workbench agent-skills" aria-labelledby="agent-skills-title">
    <header className="agent-view-heading">
      <div>
        <h1 id="agent-skills-title">{role ? role.name + text(" · 技能", " · Skills") : text("管理技能", "Manage skills")}</h1>
        <p className="agent-subtitle">{text("选择在你的工作台上显示的快捷入口。开关只影响本人的显示偏好。", "Choose shortcuts for your desk. These switches only change your display preferences.")}</p>
      </div>
      {sessionVerified && canManageAgentCapabilities(user) && <Button onClick={() => navigate(AGENT_CAPABILITIES_PATH)}>
        <AnimatedIcon name="settings" />{text("工作能力管理", "Manage capabilities")}</Button>}
    </header>
    <QueryState loading={directory.isPending} error={directory.errors[0]} onRetry={directory.refetch}>
      <div className="agent-skill-filters">
        <div className="agent-role-filter">
          <Segmented<Filter> aria-label={text("入口类型", "Shortcut type")} value={filter}
            onChange={kind => change("kind", kind === "all" ? "" : kind)}
            options={[
              { value: "all", label: text("全部", "All") + " " + count("all") },
              { value: "skill", label: text("助手技能", "Skills") + " " + count("skill") },
              { value: "manual", label: text("手动办理", "Manual") + " " + count("manual") },
              { value: "hidden", label: text("已隐藏", "Hidden") + " " + count("hidden") },
            ]} />
        </div>
        {roleId === undefined && <div className="agent-skill-owner">
          <Select<string> aria-label={text("按岗位筛选", "Filter by assistant")} value={selected}
            onChange={next => change("assistant", next)} options={[
              { value: "", label: text("全部助手", "All assistants") },
              ...(unavailable ? [{value: selected, label: text("原助手不可用", "Unavailable"), disabled: true}] : []),
              ...groups.map(({ assistant }) => ({ value: assistant.id, label: assistant.name })),
            ]} />
        </div>}
      </div>
      {filtered.map(({ assistant, skills: available, pages: links }) => {
        const skills = filter === "manual" ? [] : filter === "hidden" ? available.filter(hidden) : available;
        const manualLinks = filter === "skill" ? [] : filter === "hidden" ? links.filter(link => !link.visible) : links;
        if (!skills.length && !manualLinks.length) return null;
        const visible = skills.filter(skill => !hidden(skill)).length + manualLinks.filter(link => link.visible).length;
        return <section className="agent-skill-group" key={assistant.id} aria-label={assistant.name}>
          <div className="agent-skills-caption">
            <RoleMark role={assistant} /><h2>{assistant.name}</h2>
            <span>{filter === "hidden" ? text("已隐藏", "Hidden") + " " + (skills.length + manualLinks.length)
              : text("已显示", "Visible") + " " + visible + "/" + (skills.length + manualLinks.length)}</span>
          </div>
          <ul className="agent-skill-list">
            {skills.map(skill => {
              const id = agentCapabilityKey(skill), business = name(skill.coreId);
              const title = agentCapabilityLabel(skill, available, locale, business);
              const preview = !skill.configuration;
              const references = referenceDirectory?.sources(skill).flatMap(binding => {
                const page = pages?.get(corePageKey(skill.coreId, binding.pageId));
                if (!page || !cores.canAccess(skill.coreId, page.definition.permissions)
                  || !directory.matchesPageScope(skill, binding.pageId)) return [];
                return [corePageText(page.definition.title, locale)];
              }) ?? [];
              const originalPages = skill.requiredPages.flatMap(pageId => {
                const page = pages?.get(corePageKey(skill.coreId, pageId));
                return page && cores.canAccess(skill.coreId, page.definition.permissions) ? [corePageText(page.definition.title, locale)] : [];
              });
              return <li key={id}>
                <span className="agent-skill-icon" aria-hidden="true"><AnimatedIcon name={skill.icon ?? "ai"} /></span>
                <div className="agent-skill-copy">
                  <h3>{title}<small>{preview ? text("目标准备", "Draft only") : skill.conversationScene ? text("对话", "Chat") : text("资料核对", "Review records")}</small></h3>
                  <p>{corePageText(skill.description, locale)}</p>
                  <details className="agent-skill-example">
                    <summary>{text("示例与范围", "Example and scope")}</summary>
                    <p>{corePageText(skill.prompt, locale)}</p>
                    <p>{[business, ...originalPages].filter(Boolean).join(" · ")}</p>
                    {references.length > 0 && <p>{text("可从这些页面引用", "Reference sources")} · {[...new Set(references)].join(" / ")}</p>}
                    <AgentCapabilityScope skill={skill} />
                    <p>{preview ? text("仅可准备目标。助手不会查询资料或执行操作。", "Draft only. This assistant cannot read records or take actions.")
                      : text("实际可读资料按本人权限核对。需要批准的操作将在原任务中单独确认。", "Access is verified for each record. Review approvals in the original task.")}</p>
                  </details>
                  {shared.has(id) && <small>{text("各岗位共用此技能的显示偏好", "Shared display preference across assistants")}</small>}
                </div>
                <Button type="text" size="small" aria-label={text(preview ? "准备" : "使用", preview ? "Prepare " : "Use ") + title}
                  onClick={() => { if (directory.isCurrent(skill)) navigate(agentCapabilityPath(skill)); }}>
                  {skill.conversationScene ? text("开始对话", "Start chat") : text("准备目标", "Draft goal")}<ArrowRightOutlined /></Button>
                <Switch aria-label={text("设为常用", "Show in shortcuts: ") + title}
                  disabled={!skillPreferences} checked={!hidden(skill)}
                  onChange={checked => { if (directory.isCurrent(skill)) skillPreferences?.show(id, checked); }} />
              </li>;
            })}
            {manualLinks.map(link => <li key={link.id}>
              <span className="agent-skill-icon"><AnimatedIcon name={link.icon} /></span>
              <div className="agent-skill-copy"><h3>{link.label}<small>{text("手动办理", "Manual")}</small></h3><p>{link.title}</p></div>
              <Button type="text" size="small" aria-label={text("打开", "Open ") + link.title} onClick={link.open}>
                {text("打开业务页", "Open page")}<ArrowRightOutlined /></Button>
              <Switch aria-label={link.label + text("显示在工作台", " on the assistant desk")} checked={link.visible}
                disabled={!skillPreferences} onChange={link.show} />
            </li>)}
          </ul>
        </section>;
      })}
      {!count(filter) && <div className="agent-skill-empty" role="status">
        <p>{unavailable ? text("原助手当前不可用", "This assistant is unavailable")
          : !count("all") ? text("当前没有可用入口", "No shortcuts available")
          : filter === "hidden" ? text("所有入口均已显示", "All shortcuts are visible")
          : filter === "manual" ? text("该助手没有手动办理入口", "No manual shortcuts for this assistant")
          : text("当前没有可用技能", "No skills available")}</p>
        {filter !== "all" && <Button onClick={() => change("kind", "")}>{text("查看全部入口", "View all shortcuts")}</Button>}
      </div>}
      <p className="agent-skills-note">{text("偏好保存在当前浏览器。隐藏入口不会撤销企业授权、停止任务或关闭原业务菜单。",
        "Saved in this browser. Hiding a shortcut leaves permissions, tasks and business menus unchanged.")}</p>
    </QueryState>
    <Button type="text" onClick={() => navigate(role ? assistantPath(role.id) + backTab : "/agent?view=new")}>
      {role ? text("返回助手", "Back to assistant") : text("全部助手", "All assistants")}<ArrowRightOutlined /></Button>
  </main>;
}

type PersonalView = "tasks" | "attention" | "recent";
// Keep an unavailable filter visible until its owner explicitly clears it.
// No task or conversation identifier is carried between list views.
function workRole(params: URLSearchParams) {
  const roles = params.getAll("role");
  return !roles.length ? "" : roles.length === 1 && roles[0] && roles[0].length <= 128 ? roles[0] : "!";
}
export function AgentTaskViewSwitch({ view, chosen = "*" }: { view: PersonalView; chosen?: string }) {
  const navigate = useNavigate(), en = useLocale().locale === "en-US";
  const viewLink = useAgentTaskCollectionViewLink(chosen);
  const [search] = useSearchParams(), role = workRole(search);
  return <Segmented<PersonalView> aria-label={en ? "Task view" : "任务视图"} value={view}
    options={[{ value: "tasks", label: en ? "All tasks" : "全部任务" }, { value: "attention", label: en ? "Decisions" : "等我决定" },
      { value: "recent", label: en ? "Recent" : "最近打开" }]}
    onChange={next => {
      if (next === view) return;
      const target = viewLink(next, role);
      navigate(target.to, { state: target.state });
    }} />;
}

function PinAction({ role }: { role: AssistantProfile }) {
  const { pinnedAssistants, pinAssistant } = useAgentWorkspaceControls();
  const pinned = pinnedAssistants?.includes(role.id), en = useLocale().locale === "en-US";
  const label = pinned ? (en ? "Unpin" : "取消固定") : (en ? "Pin to sidebar" : "固定到侧栏");
  return <Button type="text" size="small" aria-label={label + " · " + role.name} title={label} aria-pressed={!!pinned}
    onClick={() => pinAssistant?.(role.id)}><Pin aria-hidden="true" size={15} fill={pinned ? "currentColor" : "none"} /></Button>;
}

function RoleMark({ role }: { role: AssistantProfile }) {
  return <span className="agent-role-mark" data-icon={role.icon}><AssistantMark icon={role.icon} size={34} /></span>;
}

function OpenBusinessWorkbench() {
  const navigate = useNavigate(), en = useLocale().locale === "en-US";
  return <Button onClick={() => navigate("/work")}>{en ? "Open business workbench" : "进入业务工作台"}</Button>;
}

/** The directory and role home use the same authorized projection. Only a
 * skill-specific chat can admit a task. Demo playback never enters this list. */
export function AssistantDirectory({ compact = false }: { compact?: boolean }) {
  const { assistants = [], businessNames, pinnedAssistants } = useAgentWorkspaceControls();
  const options = usePlatformApplication(), directory = useAgentCapabilityDirectory();
  const navigate = useNavigate(), { locale } = useLocale(), en = locale === "en-US";
  const visible = assistants.filter(role => role.skills.some(item => directory.isCurrent(item)));
  const pinned = visible.filter(role => pinnedAssistants?.includes(role.id));
  const [mode, setMode] = useState("all");
  const groups = [...new Set(visible.flatMap(role => role.skills.map(skill => skill.coreId)))];
  const list = compact ? (pinned.length ? pinned : visible).slice(0, 3) : mode === "all" ? visible : mode === "pinned" ? pinned
    : visible.filter(role => role.skills.some(item => "core:" + item.coreId === mode));
  return <section className="agent-directory" aria-label={en ? "Assistants" : "岗位助手"}>
    <header className="agent-role-heading">
      <div>{compact ? <h2>{en ? "My assistants" : "我的助手"}</h2> : <>
        <h1>{en ? "All assistants" : "全部助手"}</h1>
        <p>{en ? "Choose an assistant to start or continue your work."
          : "选择岗位助手，交办工作或继续对话。"}</p></>}</div>
      <Button type="text" size="small" onClick={() => navigate(compact ? "/agent?view=new" : "/agent?view=skills")}>
        {compact ? en ? "All assistants" : "全部助手" : en ? "Manage skills" : "管理技能"}<ArrowRightOutlined /></Button>
    </header>
    <QueryState loading={directory.isPending} error={directory.errors[0]} onRetry={directory.refetch}>
      {!list.length && <EmptyScene compact scene={visible.length ? "search" : "empty"}
        title={visible.length ? en ? "No assistants in this view" : "此分类没有助手" : en ? "No assistants available in this scope." : "当前没有可用的岗位助手。"}
        action={visible.length ? <Button onClick={() => setMode("all")}>{en ? "Show all assistants" : "查看全部助手"}</Button> : undefined} />}
    </QueryState>
    {!compact && !visible.length && <OpenBusinessWorkbench />}
    {!compact && visible.length > 0 && <div className="agent-role-filter">
      <Segmented<string> aria-label={en ? "Assistant directory" : "助手分类"} value={mode} onChange={setMode} options={[
        { value: "all", label: en ? "All" : "全部" }, { value: "pinned", label: en ? "Pinned" : "已固定" },
        ...(groups.length > 1 ? groups.map(core => ({ value: "core:" + core, label: businessNames?.[core] ?? core })) : []),
      ]} />
    </div>}
    <div className="agent-role-list" data-compact={compact || undefined}>
      {list.map(role => <article key={role.id}>
        <div className="agent-role-heading"><RoleMark role={role} /><h3>{role.name}</h3><PinAction role={role} /></div>
        <p>{role.description}</p>
        {!compact && <div className="agent-role-tags">{role.skills.filter(item => directory.isCurrent(item)).map(skill =>
          <span key={agentCapabilityKey(skill)}>{agentCapabilityLabel(skill, role.skills, locale, businessNames?.[skill.coreId])}</span>)}</div>}
        <footer><span>{[...new Set(role.skills.map(skill => businessNames?.[skill.coreId]))].filter(Boolean).join(" · ")}
          {role.skills.every(skill => !skill.configuration) && (en ? " · Preview" : " · 仅预览")}</span>
          {!compact && <Button size="small" type="text" className="agent-role-inspect"
            aria-label={en ? "View skills for " + role.name : "查看" + role.name + "的技能"}
            onClick={() => { if (role.skills.some(item => directory.isCurrent(item))) navigate("/agent?view=skills&role=" + encodeURIComponent(role.id)); }}>
            {en ? "View skills" : "查看技能"}</Button>}
          <Button size="small" type="text" aria-label={(en ? "Open " : "打开") + role.name}
            onClick={() => { if (role.skills.some(item => directory.isCurrent(item))) navigate(assistantPath(role.id)); }}>
            {en ? "Open" : "打开"}<ArrowRightOutlined /></Button></footer>
      </article>)}
    </div>
    {!compact && options.agentDemo && <div className="agent-demo-link"><AnimatedIcon name="globe" />
      <div><strong>{en ? "Multimodal planning · Demo" : "多式联运方案 · 演示"}</strong>
        <p>{en ? "Try plan review without creating a shipment." : "体验方案比较与人工审批，不会生成真实运单。"}</p></div>
      <Button onClick={() => navigate("/agent?demo=multimodal")}>{en ? "Try demo" : "进入演示"}</Button>
    </div>}
  </section>;
}



/** A planning note is editable input, never an active mandate. Only the
 * original delegation service may issue authority or schedule work. */
function MandatePlanner({ role, review, connected = false }: { role: AssistantProfile; review(): void; connected?: boolean }) {
  const en = useLocale().locale === "en-US";
  const directory = useAgentCapabilityDirectory();
  const { draft, mandateNote } = useAgentWorkspaceControls();
  const text = (zh: string, english: string) => en ? english : zh;
  if (!mandateNote) return <Empty description={text("请重新打开当前助手，核对可用技能。", "Reopen this assistant to verify its skills.")} />;
  const value = mandateNote.value ?? { goal: "", trigger: "schedule" as const, schedule: "", event: "", scope: "", until: "", limits: "" };
  const update = (patch: Partial<typeof value>) => mandateNote.edit({ ...value, ...patch });
  const { goal, trigger, scope, until, limits } = value, periodic = trigger === "schedule";
  const example = role.delegationExample;
  const exampleAvailable = () => example && role.skills.some(skill =>
    skill.coreId === example.coreId && skill.id === example.skillId && directory.isCurrent(skill));
  const canFill = !goal && !scope && !value.schedule && !value.event && !until && !limits;
  const fields = [[text("范围", "Scope"), scope], [periodic ? text("定时", "Schedule") : text("业务事件", "Business event"), value[trigger]],
    [text("截止", "Until"), until], [text("预算与次数上限", "Budget and run limits"), limits]];
  const combined = [goal.trim(), text("持续委托草稿", "Delegation draft"), ...fields.map(([name, entry]) => name + " · " + entry.trim()),
    text("仅准备建议，业务变更及对外发送须另外审批。", "Prepare recommendations only. Business changes and outbound messages require separate approval.")].join("\n");
  const tooLong = combined.length > 4000;
  const missing = [!goal.trim() && text("目标", "goal"), ...fields.filter(([, entry]) => !entry.trim()).map(([name]) => name)].filter(Boolean);
  return <section className="agent-role-settings agent-mandate-note">
    <h2>{text("准备持续委托", "Plan ongoing work")}</h2>
    <p>{connected ? text("先整理条件，再到对话中核对。这份草稿仅在本次会话中保留，不会更改已生效的委托。",
      "Review these conditions in a conversation. This session draft does not change active delegations.")
      : text("当前助手尚未接通委托服务。这份草稿仅在本次会话中保留，不会自动运行。", "Delegation is unavailable. This draft is kept for this session only and will not run.")}</p>
    {example && exampleAvailable() && canFill && <div className="agent-delegation-example">
      <span>{text("从示例开始", "Start with an example")}</span>
      <Button size="small" onClick={() => {
        if (!canFill || !exampleAvailable()) return;
        update({ goal: example.goal, scope: example.scope, trigger: example.trigger, [example.trigger]: example.condition });
      }}>{example.label}</Button>
    </div>}
    <Input.TextArea aria-label={text("委托目标", "Delegation goal")} value={goal} onChange={event => update({ goal: event.target.value })}
      placeholder={text("希望助手持续关注什么？", "What should this assistant watch for?")} rows={3} maxLength={4000} />
    <div className="agent-mandate-fields">
      <label>{text("工作范围", "Scope")}<Input value={scope} maxLength={240} onChange={event => update({ scope: event.target.value })} placeholder={text("例如我负责的订单", "Orders I manage")} /></label>
      <label>{text("触发方式", "Trigger")}<Select<"schedule" | "event"> value={trigger} onChange={next => update({ trigger: next })}
        options={[{value:"schedule",label:text("定时","Schedule")},{value:"event",label:text("业务事件或条件变化","Business event or change")}]} /></label>
      <label>{periodic ? text("执行时间", "Schedule") : text("触发条件", "Condition")}<Input value={value[trigger]} onChange={event => update({ [trigger]: event.target.value })} maxLength={160}
        placeholder={periodic ? text("例如每周一上午九点", "Monday at 9 AM") : text("例如预计延误超过两小时", "Delay exceeds two hours")} /></label>
      <label>{text("有效期至", "Until")}<Input value={until} maxLength={80} placeholder={text("例如本季度末", "End of this quarter")} onChange={event => update({ until: event.target.value })} /></label>
      <label>{text("资源限制", "Limits")}<Input value={limits} maxLength={120} placeholder={text("预算与最大执行次数", "Budget and run limits")} onChange={event => update({ limits: event.target.value })} /></label>
    </div>
    {!canFill && <section className="agent-delegation-summary" aria-label={text("委托条件预览", "Review conditions")}>
      <h3>{text("提交前核对", "Before submission")}</h3>
      {goal.trim() && <p>{goal.trim()}</p>}
      <p>{scope.trim() || text("未填工作范围", "Scope missing")} · {value[trigger].trim() || text("未填触发条件", "Trigger missing")}</p>
      <p>{text("执行边界", "Limits")} · {until.trim() || text("未填截止时间", "No end date")} · {limits.trim() || text("未填预算与次数", "No budget or run limit")}</p>
      <p>{text("创建待办、变更业务或对外发送，均须单独审批。", "Creating tasks, changing records and sending messages require separate approval.")}</p>
    </section>}
    <p role="status">{draft ? draft === combined ? text("草稿已复制到工作台，尚未发送。", "Copied to the desk. Nothing has been sent.")
      : text("工作台已有目标。请先处理原目标，两份草稿都已保留。", "Review the goal already on your desk first. Both drafts are kept.")
      : tooLong ? text("合并后超过 4,000 字，请缩短内容。", "Shorten the draft to fit 4,000 characters.")
      : missing.length ? text("还需填写", "Still needed") + " " + missing.join(en ? ", " : "、")
      : text("复制后仍需在工作台核对，委托不会自动生效。", "Review the copy on your desk. It does not activate a delegation.")}</p>
    <div className="agent-role-tools">
      <Button type="text" disabled={!mandateNote.value} onClick={() => mandateNote.edit()}>{text("清空委托草稿", "Clear delegation draft")}</Button>
      {draft ? <Button onClick={review}>{text("查看工作目标", "Review goal")}<ArrowRightOutlined /></Button> :
        <Button type="primary" disabled={tooLong || missing.length > 0}
          onClick={() => { if (mandateNote.copyToGoal(combined)) review(); }}>{text("复制到工作台核对", "Copy to desk for review")}<ArrowRightOutlined /></Button>}
    </div>
  </section>;
}

type DeskView = "desk" | "history" | "mandates" | "settings";
function RoleSettings({ role }: { role: AssistantProfile }) {
  const { rolePreferences, businessNames } = useAgentWorkspaceControls(), { locale } = useLocale();
  const en = locale === "en-US", navigate = useNavigate(), directory = useAgentCapabilityDirectory();
  if (!rolePreferences) return null;
  const value = rolePreferences.get(role);
  const available = role.skills.filter(item => directory.isCurrent(item));
  const selected = available.find(item => agentCapabilityKey(item) === value.skill);
  return <section className="agent-role-settings">
    <h2>{en ? "Working preferences" : "我的工作偏好"}</h2>
    <p>{en ? "Stored in this browser for this account only. Apply them to a draft before sending. No customer or order data is saved here."
      : "只在当前浏览器为本人保存。按需填入目标再发送，不记忆客户资料或订单内容。"}</p>
    <label>{en ? "Preferred skill" : "首选技能"}<Select<string>
      value={value.skill ?? ""} options={[{ value: "", label: en ? "Choose each time" : "不指定" },
        ...(value.skill && !selected ? [{ value: value.skill, label: en ? "Unavailable" : "原技能已不可用", disabled: true }] : []),
        ...available.map(item => ({ value: agentCapabilityKey(item), label: agentCapabilityLabel(item, role.skills, locale, businessNames?.[item.coreId]) }))]}
      onChange={skill => rolePreferences.update(role, { ...value, skill: skill || undefined })} /></label>
    <label>{en ? "Format" : "交付形式"}<Select<"table" | "steps" | "brief" | "">
      value={value.format ?? ""} options={[{ value: "", label: en ? "No preference" : "不指定" }, { value: "table", label: en ? "Table" : "对比表格" },
        { value: "steps", label: en ? "Checklist" : "行动清单" }, { value: "brief", label: en ? "Summary first" : "先给结论" }]}
      onChange={format => rolePreferences.update(role, { ...value, format: format || undefined })} /></label>
    <label>{en ? "Writing style" : "表达方式"}<Select<"formal" | "plain" | "">
      value={value.tone ?? ""} options={[{ value: "", label: en ? "No preference" : "不指定" }, { value: "plain", label: en ? "Plain" : "简明直接" },
        { value: "formal", label: en ? "Formal" : "正式严谨" }]}
      onChange={tone => rolePreferences.update(role, { ...value, tone: tone || undefined })} /></label>
    <div className="agent-role-tools">
      <Button disabled={!value.tone && !value.format && !value.skill} onClick={() => rolePreferences.update(role, {})}>
        {en ? "Clear these preferences" : "清除以上偏好"}</Button>
      <Button type="text" onClick={() => navigate("/agent?view=skills&role=" + encodeURIComponent(role.id) + "&from=settings")}>
        {en ? "Manage skills" : "管理常用技能"}<ArrowRightOutlined /></Button>
    </div>
    <h2>{en ? "Access and approval" : "资料与审批范围"}</h2>
    <p>{[...new Set(available.map(item => businessNames?.[item.coreId] ?? item.coreId))].join(" · ")}</p>
    <p>{available.some(skill => skill.configuration)
      ? en ? "Your current access limits what can be read. Review files, the model and any required approvals in the original conversation."
        : "按本人当前业务权限读取。模型、资料及需审批的操作在原对话中逐项确认，个人偏好不能授权执行。"
      : en ? "Preview only. No records are read and no actions are submitted." : "仅可编辑目标。助手不会读取业务记录、调用模型或提交操作。"}</p>
  </section>;
}

function WorkFilters({ children, outputs = false, local = false }: { children: React.ReactNode; outputs?: boolean; local?: boolean }) {
  const en = useLocale().locale === "en-US", { assistants = [] } = useAgentWorkspaceControls();
  const taskScene = useAssistantTaskScene();
  const roles = assistants.filter(role => local || role.skills.some(taskScene));
  const [search, setSearch] = useSearchParams(), location = useLocation();
  const choice = workRole(search);
  const [kind, setKind] = useState(""), [term, setTerm] = useState("");
  const [period, setPeriod] = useState(0);
  const role = roles.find(item => item.id === choice);
  return <>
    {(roles.length > 0 || choice || outputs) && <div className="agent-record-filters">
      {(roles.length > 0 || choice) && <Select<string> aria-label={en ? "Assistant" : "岗位助手"} value={choice}
        options={[{ value: "", label: en ? "All assistants" : "全部助手" },
          ...roles.map(item => ({ value: item.id, label: item.name })),
          ...(choice && !role ? [{ value: choice, label: en ? "Unavailable" : "原助手已不可用", disabled: true }] : [])]}
        onChange={next => {
          if (next && !roles.some(item => item.id === next)) return;
          const params = new URLSearchParams(search);
          if (next) params.set("role", next); else params.delete("role");
          setSearch(params, { replace: true, preventScrollReset: true, state: location.state });
        }} />}
      {outputs && <>
        <Select<string> aria-label={en ? "Delivery type" : "成果类型"} value={kind} onChange={setKind}
          options={[{ value: "", label: en ? "All types" : "全部类型" }, { value: "original_model_output", label: en ? "Analysis" : "分析建议" },
            { value: "original_saved_output", label: en ? "Plans & drafts" : "方案与草稿" },
            { value: "original_core_receipt", label: en ? "Business receipts" : "业务收据" }, { value: "unresolved", label: en ? "Unverified" : "待核对" }]} />
        <Select<number> aria-label={en ? "Checked within" : "核对时间"} value={period} onChange={setPeriod}
          options={[{ value: 0, label: en ? "Any date" : "不限时间" }, { value: 7, label: en ? "Last 7 days" : "近 7 天" },
            { value: 30, label: en ? "Last 30 days" : "近 30 天" }]} />
        <Input type="search" allowClear aria-label={en ? "Find results" : "查找成果"} maxLength={160} value={term}
          placeholder={en ? "Task ID or scene" : "任务编号或场景"} onChange={event => setTerm(event.target.value)} />
      </>}
    </div>}
    {choice && !role ? <Empty description={en ? "Select another assistant." : "请选择其他助手。"} /> :
      <AssistantWorkScope.Provider value={{ role, kind, term: term.trim(), from: period ? Date.now() - period * 86400000 : undefined }}>
        {!local && (role || outputs) && <p className="agent-desk-hint">{en ? "Filters apply to the original records on this page." : "筛选仅作用于本页已读取的原记录。"}</p>}
        {children}
      </AssistantWorkScope.Provider>}
  </>;
}

/** Only registered pages required by the role's current skills are offered.
 * Opening a page is a manual handoff. It cannot stand in for a Task receipt. */
function BusinessRecordLinks({ role, manual }: {
  role: AssistantProfile; manual?: ReturnType<typeof useManualPages>;
}) {
  const { pages, workSources, getCoreContainer } = usePlatformApplication();
  const cores = useCoreSession(), directory = useAgentCapabilityDirectory(), runtime = useAdminRuntime();
  const navigate = useNavigate(), { locale } = useLocale(), en = locale === "en-US";
  const epoch = runtime.currentSessionEpoch();
  const available = useMemo(() => pages && cores.data ? coreNavigationEntries(pages, cores.data, locale) : [],
    [pages, cores.data, locale]);
  const entries = available
    .filter(entry => !entry.path.includes(":") && !manual?.some(link => link.key === entry.key))
    .filter(entry => role.skills.some(skill => skill.coreId === entry.coreId && directory.isCurrent(skill)
      && skill.requiredPages.some(id => corePageKey(skill.coreId, id) === entry.key)));
  const scopeKey = (coreId: string, pageId: string) => {
    const scope = cores.data?.cores.find(entry => entry.core.id === coreId)?.core.scope;
    try { return agentTaskContainerKeyForCore(scope, getCoreContainer?.(coreId, pageId)); }
    catch { return null; }
  };
  const snapshot = () => entries.map(entry => {
    const page = pages?.get(entry.key);
    return page ? scopeKey(entry.coreId, page.definition.id) : null;
  });
  useSyncExternalStore(runtime.subscribe, () => JSON.stringify(snapshot()));
  const [, refresh] = useState(0);
  const links = entries.flatMap(entry => {
    const page = pages?.get(entry.key);
    if (!pages || !page || page.path !== entry.path) return [];
    const coreId = entry.coreId, pageId = page.definition.id, scope = scopeKey(coreId, pageId);
    const current = () => scope !== null && epoch === runtime.currentSessionEpoch()
      && pages.get(entry.key) === page && cores.isCurrent(coreId) && scopeKey(coreId, pageId) === scope
      && cores.canAccess(coreId, page.definition.permissions) && role.skills.some(skill =>
        skill.coreId === coreId && skill.requiredPages.includes(pageId) && directory.matchesPageScope(skill, pageId));
    return [{ ...entry, available: current(), open() {
      if (!current()) { refresh(n => n + 1); return; }
      const href = coreWorkLocation(entry, { coreId, pageId }, pages, target => target === page && current());
      if (href && current()) navigate(href);
    } }];
  });
  if (!links.length && !manual?.some(link => link.visible)) return null;
  return <section className="agent-original-pages" aria-label={role.name}>
    {manual ? <span>{en ? "Business pages" : "手动办理"}</span> :
      <div className="agent-role-heading"><RoleMark role={role} /><h3>{role.name}</h3></div>}
    {manual?.filter(link => link.visible).map(link => <Button key={link.id} type="text" title={link.title} onClick={link.open}>
      <AnimatedIcon name={link.icon} />{link.label}</Button>)}
    {links.filter(link => link.available).map(link => <Button key={link.key} type="text" onClick={link.open}>
      {link.label}<ArrowRightOutlined /></Button>)}
    {links.some(link => !link.available) && <Button type="text" onClick={() => refresh(n => n + 1)}>
      {en ? "Recheck unavailable pages" : "重新核对暂不可用的页面"}</Button>}
    {workSources?.filter(source => source.kind === "search" && links.some(link => link.available &&
      link.key === corePageKey(source.coreId, source.pageId))).map(source =>
      <AssistantBusinessLookup key={JSON.stringify([source.coreId, source.id])} source={source} />)}
  </section>;
}

function OriginalRecords({ roleId }: { roleId: string }) {
  const { assistants = [] } = useAgentWorkspaceControls(), directory = useAgentCapabilityDirectory();
  const en = useLocale().locale === "en-US", navigate = useNavigate(), cores = useCoreSession();
  const roles = assistants.filter(item => (!roleId || roleId === item.id) &&
    item.skills.some(skill => skill.requiredPages.length > 0 && directory.isCurrent(skill)));
  return <section className="agent-business-records">
    <p className="agent-desk-hint">{en ? "Assistant deliverables are unavailable here. Open a business page to check the original record."
      : "当前未接入助手成果。你可以到业务页核对原始记录，办理结果以原单据为准。"}</p>
    <h2>{en ? "Business records" : "查找业务记录"}</h2>
    <QueryState loading={directory.isPending || cores.isPending && cores.fetchStatus !== "paused"}
      error={cores.error ?? (cores.isPending && cores.fetchStatus === "paused" ? true : directory.errors[0])}
      onRetry={cores.error || cores.isPending ? () => cores.refetch() : directory.refetch}>
      {roles.length ? roles.map(role => <BusinessRecordLinks key={role.id} role={role} />) :
        roleId && <Button onClick={() => navigate("/agent?view=deliveries")}>
          {en ? "Clear assistant filter" : "清除助手筛选"}</Button>}
    </QueryState>
    {!roles.length && <OpenBusinessWorkbench />}
  </section>;
}

function goalStyle(preference: RolePreferences | undefined, en: boolean) {
  return [preference?.format && ({
    table: en ? "Use a comparison table." : "用表格比较各项内容。", steps: en ? "Provide an action checklist." : "整理成行动清单。",
    brief: en ? "Start with a summary." : "先给结论。" })[preference.format],
    preference?.tone && (preference.tone === "formal" ? en ? "Use a formal tone." : "措辞正式严谨。" : en ? "Use plain language." : "表达简明直接。")
  ].filter(Boolean).join(en ? " " : "");
}

/** 预览只编辑目标。已配置的只读技能可在同页核对业务，正文与选择由原 Core 管理。 */
function PrepareSkillGoal({ role, skill }: { role: AssistantProfile; skill: AgentCapabilityPreset }) {
  const workspace = useAgentWorkspaceControls(), directory = useAgentCapabilityDirectory();
  const { pages, preparationFor, agentTaskSources } = usePlatformApplication(), cores = useCoreSession();
  const runtime = useAdminRuntime(), session = useAdminSession();
  const Panel = preparationFor?.(skill);
  const assignment = skill.tools?.some(tool => tool.effectLevel === "commit") && agentTaskSources?.find(source =>
    source.coreId === skill.coreId && source.taskBinding?.presetId === skill.id
      && source.taskBinding.templateVersion === skill.configuration?.templateVersion);
  const transfer = usePreparationPage(skill), lifetime = useOriginalTaskReadLifetime(runtime);
  const navigate = useNavigate(), { locale } = useLocale(), en = locale === "en-US";
  const [conflict, setConflict] = useState(false);
  const value = workspace.draft, example = corePageText(skill.prompt, locale);
  const occupied = workspace.hasRoleGoal?.(role);
  const back = assistantPath(role.id), key = agentCapabilityKey(skill);
  const current = () => role.skills.includes(skill) && directory.isCurrent(skill) && (!skill.configuration || !!Panel);
  const openOriginal = async (taskId: string) => {
    if (!assignment || !assignment.taskBinding || !pages || !current() || !transfer.current()) throw Error("AI_SCOPE_CHANGED");
    const { scene } = assignment.taskBinding;
    const destination = await resolveAgentTaskDestination(assignment, { taskId, sceneCode: scene.code, sceneVersion: scene.version }, { pages, presets: [],
      isCapabilityCurrent: directory.isCurrent, canReadPage: cores.canReadPage, subjectId: session.user?.id,
      signal: runtime.currentSessionSignal(), current: () => transfer.current() && lifetime.current() && current()
        && directory.matchesPageScope(skill, assignment.pageId) });
    navigate(destination());
  };
  const openPage = (pageId: string, params: Record<string, string>, reference?: unknown) => {
    if (!pages || !current() || !directory.matchesPageScope(skill, pageId)) return;
    const href = coreWorkLocation(skill, { coreId: skill.coreId, pageId, params }, pages,
      page => page.definition.purpose !== "original_read" && cores.canAccess(skill.coreId, page.definition.permissions));
    if (!href || !current() || !transfer.current()) return;
    if (reference === undefined) navigate(href);
    else transfer.open(pageId, href, reference);
  };
  const change = (text: string) => {
    if (!current() || text.length > 4000) return;
    workspace.setDraft(text);
    setConflict(false);
  };
  const preference = workspace.rolePreferences?.get(role);
  const style = goalStyle(preference, en);
  const styled = [value, style].filter(Boolean).join("\n");
  return <main className="platform-agent-workbench agent-preparation">
    <header className="agent-role-heading">
      <RoleMark role={role} />
      <div className="agent-role-name">
        <h1>{corePageText(skill.title, locale)}</h1>
        <p>{[role.name, workspace.composerScope].filter(Boolean).join(" · ")}</p>
      </div>
    </header>
    <p className="agent-subtitle">{corePageText(skill.description, locale)}</p>
    <section className="agent-goal-entry">
      <Input.TextArea aria-label={en ? "Task goal" : "任务目标"} value={value} rows={6} maxLength={4000}
        placeholder={example} onChange={event => change(event.target.value)} />
      <div className="agent-composer-actions">
        {value && workspace.resetPreparedGoal
          ? <Button type="text" size="small" onClick={() => void workspace.resetPreparedGoal?.()}>
            {en ? "Start over" : "重新填写"}</Button>
          : <Button type="text" size="small" disabled={!!value || example.length > 4000}
            onClick={() => { if (!value) change(example); }}>{en ? "Use example" : "填入目标示例"}</Button>}
        <span>{value.length} / 4000</span>
      </div>
    </section>
    {style && <div className="agent-role-tools"><span>{style}</span>
      <Button type="text" size="small" disabled={!value.trim() || value.includes(style) || styled.length > 4000}
        onClick={() => change(styled)}>{en ? "Apply preferences" : "填入工作偏好"}</Button></div>}
    {Panel && skill.configuration && current() && <>
      <AgentCapabilityScope skill={skill} />
      <Panel configuration={skill.configuration} returned={transfer.returned} draft={workspace.contextDraft}
        assignment={assignment ? { goal: value, openOriginal } : undefined}
        isCurrent={current} openPage={openPage} />
    </>}
    <p className="agent-desk-hint">{assignment ? en ? "Review the proposal in My tasks before any business action." : "交办后，在「我的任务」审阅方案并决定是否批准。"
      : Panel ? en ? "This skill checks records. Follow up manually on the business page." : "当前技能可核对业务资料。跟进待办由你在原业务页办理。"
      : en ? "Draft only. No model or task will run. Reopen this draft in My tasks until you refresh or sign out."
      : "这里只准备目标，不会调用模型或执行任务。离开后可从「我的任务」继续编辑，刷新或退出会清除草稿。"}</p>
    <div className="agent-role-tools">
      <Button onClick={() => navigate(back)}>{en ? "Back to assistant" : "返回助手"}</Button>
      <Button type="primary" disabled={!value.trim() || !!occupied || !workspace.returnPreparedGoal} onClick={() => {
        if (!current() || !workspace.returnPreparedGoal?.(role, skill)) { setConflict(true); return; }
        navigate(back, { replace: true, state: { preparedSkill: key } });
      }}>{en ? "Move goal to desk" : "将目标移回工作台"}<ArrowRightOutlined /></Button>
    </div>
    {value && (conflict || occupied) && <p role="status" className="agent-desk-hint">{occupied
      ? en ? "The desk already has a goal. Both drafts are kept separately." : "工作台已有目标，两份草稿分别保留。请先处理工作台上的目标。"
      : en ? "Unable to move this draft. Recheck the original skill." : "未能移回目标，请重新核对原技能。"}</p>}
    <section className="agent-preparation-links">
      <h2>{en ? "Check business records" : "核对业务资料"}</h2>
      <p className="agent-desk-hint">{en ? "Open the original page to check details. No records are copied into the draft."
        : "打开原业务页核对细节，资料不会自动写入目标。"}</p>
      <BusinessRecordLinks role={{ ...role, skills: [skill] }} manual={[]} />
    </section>
  </main>;
}

export function AssistantDesk({ id }: { id: string }) {
  const manual = useManualPages(id);
  const workspace = useAgentWorkspaceControls(), navigate = useNavigate(), { locale } = useLocale();
  const [params] = useSearchParams();
  const requested = params.getAll("tab").length === 1 ? params.get("tab") : null;
  const tab: DeskView = requested === "history" || requested === "mandates" || requested === "settings" ? requested : "desk";
  const setTab = (next: DeskView) => {
    if (next !== tab) navigate(assistantPath(id) + (next === "desk" ? "" : "&tab=" + next));
  };
  const options = usePlatformApplication();
  const { state } = useLocation();
  const [selection, select] = useState<string | undefined>(() => typeof state?.preparedSkill === "string"
    && workspace.assistants?.some(role => role.id === id && role.skills.some(item =>
      !item.conversationScene && agentCapabilityKey(item) === state.preparedSkill)) ? state.preparedSkill : undefined);
  const [conflict, setConflict] = useState(false);
  const directory = useAgentCapabilityDirectory(), en = locale === "en-US";
  const taskScene = useAssistantTaskScene();
  const role = workspace.assistants?.find(item => item.id === id);
  if (!role) return <><QueryState loading={directory.isPending} error={directory.errors[0]} onRetry={directory.refetch}>
    <Empty description={en ? "Assistant unavailable" : "这位助手当前不可用"}>
      <Button onClick={() => navigate("/agent?view=new")}>{en ? "All assistants" : "查看全部助手"}</Button></Empty>
  </QueryState><OpenBusinessWorkbench /></>;
  const shortcuts = role.skills.filter(skill => !workspace.skillPreferences?.hidden.has(agentCapabilityKey(skill)));
  const preference = workspace.rolePreferences?.get(role);
  const choice = selection || preference?.skill;
  const skill = choice ? role.skills.find(item => agentCapabilityKey(item) === choice) : role.skills.length === 1 ? role.skills[0] : undefined;
  const style = goalStyle(preference, en);
  const withStyle = [workspace.draft, style].filter(Boolean).join("\n");
  const configured = role.skills.some(item => item.configuration && item.conversationScene);
  const hasTasks = role.skills.some(taskScene);
  const sources = options.agentTaskSources?.filter(source => role.skills.some(item => item.configuration && item.coreId === source.coreId)) ?? [];
  const hasMandates = sources.some(item => item.mandates);
  const unfinished = role.skills.filter(item => workspace.pendingSkill?.(item));
  const openSkill = (item: AgentCapabilityPreset) => { if (directory.isCurrent(item)) navigate(agentCapabilityPath(item)); };
  const reviewGoal = (item: AgentCapabilityPreset) => {
    if (!directory.isCurrent(item)) return;
    select(agentCapabilityKey(item));
    if (!workspace.stageGoal?.(item)) { setConflict(true); return; }
    openSkill(item);
  };
  const selected = skill && directory.isCurrent(skill) ? skill : undefined;
  const skillsPath = "/agent?view=skills&role=" + encodeURIComponent(id) + (tab === "desk" ? "" : "&from=" + tab);
  const title = (item: AgentCapabilityPreset) => agentCapabilityLabel(item, role.skills, locale, workspace.businessNames?.[item.coreId]);
  return <main className="platform-agent-workbench agent-desk">
    <header className="agent-role-heading"><RoleMark role={role} />
      <div className="agent-role-name"><h1>{role.name}</h1><p>{role.description}</p></div>
      <PinAction role={role} />
      <Button onClick={() => navigate(skillsPath)}><AnimatedIcon name="blocks" />{en ? "Skills" : "技能"}</Button>
    </header>
    <div className="agent-role-filter"><Segmented<DeskView> aria-label={en ? "Assistant workspace" : "助手工作区"}
      value={tab} onChange={setTab} options={[
        { value: "desk", label: en ? "Overview" : "工作台" }, { value: "history", label: hasTasks && !configured ? en ? "Tasks" : "任务" : en ? "Chats" : "对话" },
        { value: "mandates", label: en ? "Delegations" : "持续委托" }, { value: "settings", label: en ? "Settings" : "设置" },
      ]} /></div>
    <AssistantWorkScope.Provider value={{role}}>
    {tab === "settings" ? <RoleSettings role={role} /> : tab === "mandates" ? <>
      {hasMandates && <AgentTaskCollection view="tasks" section="mandates" />}
      {hasMandates ? <details className="agent-plan-conditions" open={!!workspace.hasMandateNote?.(role)}>
        <summary>{en ? "Prepare new conditions" : "准备新的委托条件"}</summary>
        <MandatePlanner role={role} connected review={() => setTab("desk")} />
      </details> : <MandatePlanner role={role} review={() => setTab("desk")} />}
    </> : tab === "history" ? <>
      <div className="agent-role-heading"><h2>{hasTasks && !configured ? en ? "Assignments and recent tasks" : "交办与最近任务" : en ? "Conversations by skill" : "按技能继续对话"}</h2></div>
      <p className="agent-desk-hint">{configured ? en ? "Choose a skill to start a conversation or reopen one of your own below." : "选择技能开始对话，或在下方继续自己的对话。"
        : hasTasks ? en ? "Open the original task to review a proposal or check its receipt." : "打开原任务，审阅方案或核对收据。"
        : en ? "Drafts are only kept until refresh or sign-out." : "草稿仅保留在本次会话中，刷新或退出后清除。"}</p>
      <ul className="agent-resume-list">{role.skills.map(item => <li key={agentCapabilityKey(item)}>
        <div><strong>{title(item)}</strong><p>{unfinished.includes(item) ? en ? "Unsent draft" : "有未发送的草稿"
          : item.conversationScene ? en ? "Original history" : "原对话记录" : item.configuration ? en ? "Review records" : "资料核对" : en ? "Preview" : "仅预览"}</p></div>
        <Button onClick={() => openSkill(item)}>{unfinished.includes(item) ? en ? "Continue" : "继续编辑"
          : item.conversationScene ? en ? "Open" : "打开对话" : en ? "Draft goal" : "准备目标"}</Button>
      </li>)}</ul>
    </> : <>
    <section className="agent-goal-entry" aria-label={en ? "New assignment" : "交办工作"}>
      <Input.TextArea aria-label={en ? "Goal" : "工作目标"} rows={3} maxLength={4000}
        placeholder={selected ? corePageText(selected.prompt, locale)
          : en ? "Describe the outcome you want and any constraints…" : "想让我帮你完成什么？写下目标、期限和要求…"}
        value={workspace.draft} onChange={event => { workspace.setDraft(event.target.value); setConflict(false); }} />
      <div className="agent-composer-actions">
        <div className="agent-composer-choice">
        <Select<string> aria-label={en ? "Choose a skill" : "选择办理技能"} placeholder={en ? "Choose a skill" : "选择办理技能"}
          value={selected && agentCapabilityKey(selected)} options={role.skills.map(item => ({ value: agentCapabilityKey(item), label: title(item) }))}
          onChange={value => { select(value); setConflict(false); }} />
        </div>
        <Button type="primary" disabled={!selected} onClick={() => selected && reviewGoal(selected)}>
          {(selected ? !selected.conversationScene : !configured) ? en ? "Review goal" : "核对目标" : en ? "Continue" : "进入对话"}<ArrowRightOutlined /></Button>
      </div>
    </section>
    {choice && !selected && <p role="status" className="agent-desk-hint">{en
      ? "Your previous skill is unavailable. Choose a skill before opening a conversation."
      : "原技能已不可用，请重新选择办理技能。工作目标不会自动转交。"}</p>}
    {style && <div className="agent-role-tools"><span>{style}</span><Button type="text" size="small"
      disabled={workspace.draft.includes(style) || withStyle.length > 4000}
      onClick={() => workspace.setDraft(withStyle)}>{en ? "Apply to draft" : "把偏好填入目标"}</Button></div>}
    {selected && conflict && <Alert type="warning" title={en ? "Existing draft kept" : "该技能已有草稿，两份输入都已保留"}
      action={<Button onClick={() => { if (directory.isCurrent(selected)) navigate(agentCapabilityPath(selected)); }}>
        {en ? "Open existing draft" : "查看已有草稿"}</Button>} />}
    <p className="agent-desk-hint">{(selected ? !selected.configuration : role.skills.every(item => !item.configuration))
      ? en ? "Preview only. You can prepare a goal here. No task will run." : "当前仅供预览。可以准备目标，不会创建或执行任务。"
      : selected && !selected.conversationScene ? en ? "Choose the records to review in the next step." : "下一步选择本次要核对的业务记录。"
      : en ? "Check details in the conversation before sending." : "进入对话后核对范围、资料和模型，再发送目标。"}</p>
    {unfinished.length > 0 && <div className="agent-resume"><h2>{en ? "Continue editing" : "继续编辑"}</h2>
      {unfinished.map(item => <Button key={agentCapabilityKey(item)} onClick={() => openSkill(item)}>{title(item)}<ArrowRightOutlined /></Button>)}</div>}
    </>}
    {hasTasks && sources.length > 0 && tab === "desk" && <AgentTaskCollection view="home" summary />}
    {(tab === "history" || tab === "desk") && role.skills.map(item => {
      const History = options.assistantHistory?.[item.coreId];
      if (!item.configuration || !item.conversationScene || !History || !directory.isCurrent(item)
        || tab === "desk" && item !== selected) return null;
      return <History key={JSON.stringify([role.id, agentCapabilityKey(item), item.configuration.templateDigest])}
        compact={tab === "desk"} capability={item} isCapabilityCurrent={() => directory.isCurrent(item)}
        hasDraft={(conversation, point) => !!workspace.hasConversationDraft?.(item, conversation, point?.admissionKey, point?.taskId)}
        onConversationChange={(conversation, point) => {
          const valid = (id: string) => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(id);
          if (!directory.isCurrent(item) || !valid(conversation) || point && (!valid(point.admissionKey)
            || point.admissionKey.length > 128 || point.taskId !== undefined && !valid(point.taskId))) return;
          const query = new URLSearchParams({ conversation });
          if (point) query.set("admission", point.admissionKey);
          if (point?.taskId) query.set("task", point.taskId);
          navigate(agentCapabilityPath(item) + "&" + query);
        }} />;
    })}
    {hasTasks && sources.length > 0 && tab === "history" && <AgentTaskCollection view="recent" />}
    {tab === "desk" && <>
    <div className="agent-role-heading"><h2>{en ? "Common skills" : "常用技能"}</h2></div>
    {shortcuts.length ? <ul className="agent-skill-list">{shortcuts.map(item => <li key={agentCapabilityKey(item)}>
      <span className="agent-skill-icon"><AnimatedIcon name={item.icon ?? "ai"} /></span>
      <div className="agent-skill-copy"><h2>{title(item)}</h2><p>{corePageText(item.description, locale)}</p></div>
      <Button size="small" type="text" disabled={!!workspace.draft} onClick={() => {
        if (directory.isCurrent(item) && !workspace.draft) { workspace.setDraft(corePageText(item.prompt, locale)); select(agentCapabilityKey(item)); }
      }}>{en ? "Use example" : "填入示例"}</Button>
      <Button size="small" type="text" onClick={() => reviewGoal(item)}>
        {workspace.draft.trim() ? en ? "Review goal" : "带入目标" : item.conversationScene ? en ? "Open chat" : "打开对话" : en ? "Draft goal" : "准备目标"}<ArrowRightOutlined /></Button>
    </li>)}</ul> : <p className="agent-subtitle">{en ? "Pin skills from Settings." : "可在技能页选择常用技能。"}</p>}
    <BusinessRecordLinks role={role} manual={manual} />
    </>}
    </AssistantWorkScope.Provider>
  </main>;
}

/** Moving text only prepares an assignment. Never dispatch a task from Home. */
function HomeAssignment() {
  const workspace = useAgentWorkspaceControls(), directory = useAgentCapabilityDirectory();
  const en = useLocale().locale === "en-US", navigate = useNavigate();
  const [selection, setSelection] = useState<string>();
  const roles = (workspace.assistants ?? []).filter(role => role.skills.every(item => directory.isCurrent(item)));
  const role = roles.find(item => item.id === selection) ?? (!selection && roles.length === 1 ? roles[0] : undefined);
  const pending = role && workspace.hasRoleGoal?.(role);
  const conflict = pending && !!workspace.draft.trim();
  const pinned = (workspace.pinnedAssistants ?? []).flatMap(id => roles.filter(item => item.id === id));
  const quick = [...new Set([...pinned, ...roles])].slice(0, 4);
  const [writing, setWriting] = useState<boolean>();
  const expanded = writing ?? Boolean(workspace.draft);
  const other = roles.filter(item => !quick.includes(item));
  const canAssign = roles.length > 0 && !!workspace.stageAssistant;
  return <section className="agent-home-assignment">
    <WorkWelcome freight={roles.some(item => item.icon === "vehicle")}>
        {canAssign ? <>
          <button type="button" onClick={() => setWriting(!expanded)} aria-expanded={expanded}>
            {expanded ? en ? "Collapse" : "收起目标" : workspace.draft ? en ? "Edit goal" : "继续编辑目标" : en ? "Write a goal" : "写下目标"}</button>
          <span>{en ? "or choose an assistant" : "或选择一位助手"}</span>
          {quick.length === 4 && <button type="button" onClick={() => navigate("/agent?view=new")}>{en ? "All assistants" : "全部助手"} <ArrowRightOutlined /></button>}
        </> :
          <button type="button" onClick={() => navigate("/work")}>{en ? "Open business workbench" : "进入业务工作台"} <ArrowRightOutlined /></button>
        }
    </WorkWelcome>
    {!canAssign ? <AssistantDirectory compact /> :
    <div className="agent-quick-roles" lang={en ? "en" : "zh-CN"}>
      {quick.map(item => <button key={item.id} type="button" data-tone={assistantMarkTone(item.icon)} title={item.description} onClick={() => {
        if (!item.skills.every(skill => directory.isCurrent(skill))) return;
        if ((workspace.hasRoleGoal?.(item) && workspace.draft.trim()) || workspace.stageAssistant?.(item)) navigate(assistantPath(item.id));
      }}>
        <AssistantMark icon={item.icon} size={40} />
        <span><strong>{item.name}</strong><small>{workspace.hasRoleGoal?.(item) ? en ? "Open draft" : "查看草稿" : item.description.split("，")[0]}</small></span>
        <ArrowRightOutlined />
      </button>)}
      {quick.length < 4 && <button type="button" data-tone="jade" onClick={() => navigate("/agent?view=new")}>
        <LayoutGrid className="home-directory-icon" aria-hidden="true"/>
        <span><strong>{en ? "All assistants" : "全部助手"}</strong><small>{en ? "Choose another role" : "选择其他岗位"}</small></span>
        <ArrowRightOutlined />
      </button>}
    </div>}
    {canAssign && expanded && <><div className="agent-goal-entry">
      <Input.TextArea aria-label={en ? "New goal" : "新工作目标"} value={workspace.draft} maxLength={4000} rows={3}
        placeholder={en ? "What would you like help with today?" : "今天想交办什么工作？写下目标、期限和要求…"}
        onChange={event => workspace.setDraft(event.target.value)} />
      <div className="agent-composer-actions">
        <div className="agent-home-pins" role="group" aria-label={en ? "Choose assistant" : "选择助手"}>
          {quick.map(item => <Button type="text" key={item.id} aria-pressed={role?.id === item.id}
            onClick={() => { if (item.skills.every(skill => directory.isCurrent(skill))) setSelection(item.id); }}>
            <RoleMark role={item} />{item.name}{workspace.hasRoleGoal?.(item) && <small>{en ? "Draft" : "草稿"}</small>}
          </Button>)}
          {other.length > 0 && <div className="agent-composer-choice">
            <Select<string> aria-label={en ? "Choose assistant" : "选择助手"} value={role && other.includes(role) ? role.id : undefined}
              placeholder={quick.length ? en ? "More assistants" : "其他助手" : en ? "Choose assistant" : "选择助手"} onChange={setSelection}
              options={other.map(item => ({ value: item.id, label: item.name }))} />
          </div>}
        </div>
        <Button type="primary" disabled={!role} onClick={() => {
          if (!role || !role.skills.every(item => directory.isCurrent(item))) return;
          if (conflict || workspace.stageAssistant?.(role)) navigate(assistantPath(role.id));
        }}>{pending ? en ? "Open existing draft" : "查看原草稿" : workspace.draft.trim()
            ? en ? "Review with assistant" : "前往核对" : en ? "Open assistant" : "进入助手"}<ArrowRightOutlined /></Button>
      </div>
    </div>
    <p role="status" className="agent-desk-hint">{!role
      ? selection ? en ? "That assistant is unavailable. Your goal is still here." : "原助手暂不可用，目标已保留，请重新选择。"
        : roles.every(item => item.skills.every(skill => !skill.configuration))
        ? en ? "Choose an assistant to prepare a goal. Preview only." : "选一位助手整理目标。当前为预览，不会执行任务。"
        : en ? "Choose an assistant. You can review the details before sending." : "选一位助手，发送前还可以核对资料。"
      : conflict
      ? en ? "This assistant has a draft. Your new goal will stay on Home." : "该助手已有草稿。查看原草稿时，新目标会留在首页。"
      : role.skills.every(item => !item.configuration)
      ? en ? `Preview with ${role.name}. No work will be submitted.` : `已选${role.name}。当前为预览，不会执行任务。`
      : role.skills.every(item => !item.conversationScene)
      ? en ? "Choose a skill and review the records in the assistant." : "进入助手后选择技能，核对本次业务资料。"
      : en ? "Review the skill and materials in the assistant before sending." : "进入助手后再选择技能、核对资料和发送。"}</p></>}
  </section>;
}

function MandateShortcuts({ roleId }: { roleId: string }) {
  const { assistants = [], hasMandateNote } = useAgentWorkspaceControls();
  const directory = useAgentCapabilityDirectory(), navigate = useNavigate(), en = useLocale().locale === "en-US";
  const current = (role: AssistantProfile) => role.skills.every(item => directory.isCurrent(item));
  const choices = assistants.filter(role => (!roleId || role.id === roleId) && current(role)).map(role => ({ role, pending: !!hasMandateNote?.(role) }))
    .sort((a, b) => Number(b.pending) - Number(a.pending));
  return <section className="agent-assignment-links">
    <h2>{en ? "Draft a delegation" : "准备委托"}</h2>
    <p className="agent-desk-hint">{en ? "Background runs are unavailable. Drafts stay in this session until refresh or sign-out."
      : "后台委托服务尚未接通。草稿仅在本次会话中保留，刷新或退出后清除。"}</p>
    <QueryState loading={directory.isPending} error={directory.errors[0]} onRetry={directory.refetch}>
      {choices.length ? <ul className="agent-resume-list">{choices.map(({ role, pending }) => <li key={role.id}>
        <RoleMark role={role} />
        <div className="agent-role-name"><strong>{role.name}</strong><p>{pending
          ? en ? "Unsubmitted draft" : "有未提交的委托草稿" : role.description}</p></div>
        <Button type={pending ? "primary" : "text"} onClick={() => {
          if (current(role)) navigate(assistantPath(role.id) + "&tab=mandates");
        }}>{pending ? en ? "Continue draft" : "继续编辑" : en ? "Prepare" : "准备委托"}<ArrowRightOutlined /></Button>
      </li>)}</ul> : <Empty description={en ? "No assistant available" : "当前没有可用助手"} />}
    </QueryState>
  </section>;
}

export function PersonalWork({ section }: { section: "deliveries" | "mandates" }) {
  const options = usePlatformApplication(), en = useLocale().locale === "en-US", navigate = useNavigate();
  const cores = useCoreSession(), { businessNames } = useAgentWorkspaceControls();
  const [params] = useSearchParams(), roleId = workRole(params);
  const [chosen, choose] = useAgentTaskCollectionCoreSelection(section);
  const viewLink = useAgentTaskCollectionViewLink(chosen);
  const outputs = section === "deliveries";
  const sources = agentTaskSourcesForView(options.agentTaskSources ?? [], "tasks")
    .filter(source => outputs ? supportsTaskDelivery(source) : !!source.mandates);
  const connected = sources.length > 0;
  const ids = [...new Set(visibleAgentTaskSources(sources, options.pages ?? new Map(), cores.canAccess, "*", cores.canReadPage)
    .map(source => source.coreId))];
  const lost = chosen !== "*" && !ids.includes(chosen);
  return <main className="platform-agent-workbench agent-personal-work">
    <header className="agent-role-heading"><div><h1>{outputs ? en ? "Deliverables" : "工作成果" : en ? "Standing instructions" : "持续委托"}</h1>
      {connected && <p>{outputs ? en ? "Review recent work and check the original records." : "查看近期交付的分析、方案、草稿和业务收据。"
        : en ? "Review ongoing work, its limits and the next trigger." : "管理已授权的长期工作，查看上次结果、下次触发条件和执行范围。"}</p>}</div>
      <Button onClick={() => {
        const target = viewLink("tasks", roleId);
        navigate(target.to, { state: target.state });
      }}>{en ? "My tasks" : "我的任务"}</Button></header>
    {connected && (ids.length > 1 || chosen !== "*") && <div className="agent-work-scope">
      <Select<string> aria-label={en ? "Business" : "业务范围"} value={chosen} onChange={next => {
        if (next === "*" || ids.includes(next)) choose(next);
      }} options={[{ value: "*", label: en ? "All authorized businesses" : "全部获权业务" },
        ...ids.map(id => ({ value: id, label: businessNames?.[id] ?? cores.data?.cores.find(entry => entry.core.id === id)?.core.name ?? id })),
        ...(lost ? [{ value: chosen, disabled: true, label: en ? "Unavailable" : "所选业务暂不可用" }] : [])]} />
    </div>}
    {connected ? <WorkFilters outputs={outputs}><AgentTaskCollection view="tasks" chosen={chosen} section={section} /></WorkFilters> :
      <WorkFilters local>{outputs ? <OriginalRecords roleId={roleId} /> : <MandateShortcuts roleId={roleId} />}</WorkFilters>}
  </main>;
}


/** Unsent inputs have no Task ID. Only link back to the owning editor and
 * never expose its text, files or a fabricated execution state in this list. */
function UnsentWork({ chosen }: { chosen: string }) {
  const workspace = useAgentWorkspaceControls(), directory = useAgentCapabilityDirectory();
  const navigate = useNavigate(), [params] = useSearchParams(), en = useLocale().locale === "en-US";
  const selectedRole = workRole(params);
  const seen = new Set<string>();
  const rows: { key: string; role: AssistantProfile; label: string; href: string; current(): boolean }[] = [];
  for (const role of workspace.assistants ?? []) {
    if (selectedRole && selectedRole !== role.id) continue;
    const current = () => role.skills.every(item => directory.isCurrent(item));
    if (!current()) continue;
    // An unassigned goal can span businesses. Never claim a match to just
    // one of them when the user is looking at a single business.
    if (chosen === "*" || role.skills.every(item => item.coreId === chosen)) {
      if (workspace.hasRoleGoal?.(role)) rows.push({ role, key: "goal:" + role.id, href: assistantPath(role.id),
        label: en ? "Work goal" : "工作目标", current: () => current() && !!workspace.hasRoleGoal?.(role) });
      if (workspace.hasMandateNote?.(role)) rows.push({ role, key: "note:" + role.id, href: assistantPath(role.id) + "&tab=mandates",
        label: en ? "Delegation draft" : "委托草稿", current: () => current() && !!workspace.hasMandateNote?.(role) });
    }
    for (const skill of role.skills) {
      const key = agentCapabilityKey(skill);
      if (seen.has(key) || chosen !== "*" && chosen !== skill.coreId || !workspace.pendingSkill?.(skill)) continue;
      seen.add(key);
      rows.push({ role, key: "skill:" + key, href: agentCapabilityPath(skill),
        label: corePageText(skill.title, en ? "en-US" : "zh-CN"),
        current: () => current() && !!workspace.pendingSkill?.(skill) });
    }
  }
  const hasHome = !selectedRole && chosen === "*" && workspace.hasHomeGoal?.();
  if (!rows.length && !hasHome) return null;
  return <section className="agent-unsent-work" aria-label={en ? "Unsent drafts" : "未发送的草稿"}>
    <div className="agent-role-heading"><h2>{en ? "Continue editing" : "继续编辑"}</h2></div>
    <p className="agent-desk-hint">{en ? "These drafts stay in this session. Refreshing or signing out clears them."
      : "这些草稿尚未提交，仅在本次会话中保留。刷新或退出后清除。"}</p>
    <ul className="agent-resume-list">
      {hasHome && <li><AnimatedIcon name="ai" /><div><strong>{en ? "Home goal" : "首页工作目标"}</strong>
        <p>{en ? "No assistant assigned" : "还未交给助手"}</p></div>
        <Button size="small" onClick={() => { if (workspace.hasHomeGoal?.()) navigate("/agent"); }}>
          {en ? "Choose assistant" : "选择助手"}</Button></li>}
      {rows.map(row => <li key={row.key}>
      <RoleMark role={row.role} /><div><strong>{row.label}</strong><p>{row.role.name}</p></div>
      <Button size="small" onClick={() => { if (row.current()) navigate(row.href); }}>{en ? "Edit draft" : "继续编辑"}</Button>
    </li>)}</ul>
  </section>;
}

export function AgentWorkbench({ view = "home", conversationId, admissionKey, taskId, capabilityId, demo,
  onConversationChange, onTaskLocationChange }: PlatformAgentPageProps) {
  const options = usePlatformApplication(), cores = useCoreSession(), { locale } = useLocale(), navigate = useNavigate();
  const workspace = useAgentWorkspaceControls(), Chat = options.agentWorkspaceChat;
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [search] = useSearchParams(), requestedRole = workRole(search);
  const [selected, setSelected] = useAgentTaskCollectionCoreSelection(view);
  const pages = options.pages ?? new Map();
  const preferences = useWorkPreferences();
  const capabilitySource = useAgentCapabilityDirectory();
  const capabilities = capabilitySource.data;
  const capability = capabilities.find(item => agentCapabilityKey(item) === capabilityId);
  const available = useMemo(() => cores.data ? coreNavigationEntries(pages, cores.data, locale) : [], [pages, cores.data, locale]);
  const ids = agentWorkbenchScopeCoreIds(available.map(entry => entry.coreId), options.agentTaskSources ?? [], pages, cores, view);
  const chosen = selected;
  const scopeUnavailable = chosen !== "*" && !ids.includes(chosen);
  const sources = (options.workSources ?? []).filter(source => {
    const page = pages.get(corePageKey(source.coreId, source.pageId));
    return source.kind === "tasks" && (chosen === "*" || source.coreId === chosen) && page
      && cores.canAccess(source.coreId, page.definition.permissions);
  });
  const reviews = [...pages.values()].some(page => page.definition.workEntry?.kind === "approvals"
    && (chosen === "*" || chosen === page.coreId) && cores.canAccess(page.coreId, page.definition.permissions));
  const quickPages = available.filter(entry => !entry.path.includes(":") && (chosen === "*" || chosen === entry.coreId));
  const shortcuts = [...new Set([...preferences.favorites, ...preferences.recent, ...quickPages.map(entry => entry.key)])]
    .flatMap(key => quickPages.filter(entry => entry.key === key)).slice(0, 3);
  const home = view === "home", composeRequested = home || view === "new", compose = composeRequested && Boolean(capability);
  const titles = { home: text("首页", "Home"), new: text("新对话", "New chat"),
    tasks: text("我的任务", "My tasks"), attention: text("等我决定", "Decisions"), recent: text("最近打开", "Recent") };
  const unavailableLabel = text("所选业务已不可用", "Selected business unavailable");
  const scope = <div className="agent-work-scope"><Select<string> key={scopeUnavailable ? "unavailable" : "available"}
    aria-label={text("工作范围", "Work scope")} value={scopeUnavailable ? "" : chosen} disabled={cores.isPending || !ids.length && !scopeUnavailable}
    options={[{ value: "*", label: text("全部获权业务", "All accessible business") },
      ...ids.map(id => ({ value: id, label: workspace.businessNames?.[id] ?? cores.data?.cores.find(entry => entry.core.id === id)?.core.name ?? id })),
      ...(scopeUnavailable ? [{ value: "", label: unavailableLabel, disabled: true }] : [])]}
    onChange={next => { if (next === "*" || ids.includes(next)) setSelected(next); }} /></div>;
  const tasks = sources.map((source, index) => <WorkSource key={JSON.stringify([source.coreId, source.id, chosen])}
    source={source} query="" presentation={index === 0 ? "featured" : "summary"} />);
  if (conversationId && !(Chat && capability?.configuration && capability.conversationScene)) return <main className="platform-agent-workbench" aria-label={text("Agent 任务不可用", "Agent task unavailable")}>
    <Alert type="info" title={text("当前环境无法读取此 Agent 任务", "This Agent task is unavailable here")}
      description={text("任务没有重新创建或执行。接通原任务来源后，才能按原记录继续。", "The task has not been recreated or executed. Its original source is required to continue.")} />
    <Button onClick={() => navigate("/agent")}>{text("返回首页", "Back to Home")}</Button>
  </main>;
  if (demo) return <AgentDemoConversation />;
  if (capabilityId && !capability) return <main className="platform-agent-workbench">
    <QueryState loading={capabilitySource.isPending} error={capabilitySource.errors[0]} onRetry={capabilitySource.refetch}>
      <Empty description={text("此工作能力当前不可用", "This work capability is unavailable")}>
        <Button onClick={() => navigate("/agent")}>{text("返回首页", "Back to Home")}</Button>
      </Empty>
    </QueryState>
  </main>;
  if (view === "new" && !capability) return <main className="platform-agent-workbench agent-directory-page"><AssistantDirectory /></main>;
  if (view === "new" && capability && (!capability.configuration || options.preparationFor?.(capability)) && !conversationId && !admissionKey && !taskId) {
    const role = workspace.assistants?.find(item => item.skills.includes(capability));
    if (role && capabilitySource.isCurrent(capability)) {
      return <PrepareSkillGoal key={JSON.stringify([agentCapabilityKey(capability), capabilitySource.draftBasis(capability)])} role={role} skill={capability} />;
    }
  }
  const connected = Boolean(options.agentTaskSources?.length);
  const hasAssistant = workspace.assistants?.some(role => role.skills.some(item => capabilitySource.isCurrent(item)));
  const coreReadPaused = cores.isPending && cores.fetchStatus === "paused";
  return <main className={`platform-agent-workbench${compose ? " agent-conversation" : home ? " agent-home-page" : " agent-tasks-page"}`} aria-label={titles[view]}>
    {home && !compose && <HomeAssignment />}
    {capability && !Chat && <header className="agent-capability-heading"><h1>{corePageText(capability.title, locale)}</h1>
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
        <OpenBusinessWorkbench />
        <Button type="text" onClick={() => navigate("/agent?view=attention")}>{text("等我决定", "Decisions")}<ArrowRightOutlined /></Button>
        <Button type="text" onClick={() => navigate("/agent?view=tasks")}>{text("查看我的任务", "View my tasks")}<ArrowRightOutlined /></Button>
      </div>
    </section> : null}
    {view !== "new" && !compose && !home && (cores.error || coreReadPaused) && <OpenBusinessWorkbench />}
    {view !== "new" && !compose && <QueryState loading={cores.isPending && !coreReadPaused} error={cores.error ?? coreReadPaused} onRetry={cores.refetch}>
      {view === "home" ? <>
        {connected && <section className="agent-results" aria-label={text("任务进展", "Task progress")}>
          <AgentTaskCollection view="home" summary chosen={chosen} />
        </section>}
        <div className="home-work-grid">
          {scopeUnavailable ? <Empty description={unavailableLabel} /> : tasks[0]}
          <aside className="home-secondary">
            <div className="home-section-title">
              <h2>{text("工作入口", "Workspaces")}</h2>
              {(ids.length > 1 || chosen !== "*") && scope}
            </div>
            <div className="home-work-card">
              {!scopeUnavailable && tasks.slice(1)}
              {!scopeUnavailable && reviews && <WorkEntries chosen={chosen} kinds={["approvals"]} compact />}
              <button className="home-entry" type="button" onClick={() => navigate("/work")}>
                <LayoutDashboard />{text("业务工作台", "Business workbench")}<ChevronRight />
              </button>
              <button className="home-entry" type="button" onClick={() => navigate("/work?view=search")}>
                <Search />{text("业务搜索", "Search business records")}<ChevronRight />
              </button>
            </div>
          </aside>
        </div>
        {!scopeUnavailable && <section className="home-shelf">
          <div className="home-section-title"><h2>{text("常用与最近", "Shortcuts and recent pages")}</h2>
            <button className="home-more" type="button" onClick={() => navigate("/work?view=pages")}>{text("查看全部", "View all")}<ChevronRight size={14} /></button>
          </div>
          <ul className="agent-quick-links">
            {shortcuts.map((entry, index) => <li key={entry.key}><button type="button" onClick={() => {
              const page = pages.get(entry.key);
              if (!page || !cores.isCurrent(entry.coreId)) return;
              const href = coreWorkLocation(entry, { coreId: entry.coreId, pageId: page.definition.id }, pages,
                target => cores.canAccess(target.coreId, target.definition.permissions));
              if (href) navigate(href);
            }}><img src={["/brand/preview-map.svg", "/brand/preview-sheet.svg", "/brand/preview-chart.svg"][index]} alt="" />
              <span><strong>{entry.label}</strong>
                <small>{workspace.businessNames?.[entry.coreId] ?? entry.coreName}</small>
                <small>{preferences.favorites.includes(entry.key) ? text("已收藏", "Favorite") :
                  preferences.recent.includes(entry.key) ? text("最近访问", "Recently visited") : text("快捷入口", "Shortcut")}</small>
              </span></button></li>)}
          </ul>
        </section>}
      </> : <>
        <h1 className="agent-task-title">{titles.tasks}</h1>
        <div className="agent-section-heading"><AgentTaskViewSwitch view={view} chosen={chosen} />{connected && scope}</div>
        {connected && view === "tasks" && !scopeUnavailable && <UnsentWork chosen={chosen} />}
        {scopeUnavailable && connected ? <Empty description={unavailableLabel} /> : connected ?
          <WorkFilters><AgentTaskCollection view={view} chosen={chosen} />
            {!requestedRole && view === "attention" && reviews && <WorkEntries chosen={chosen} kinds={["approvals"]} />}
          </WorkFilters> :
          <WorkFilters local>
            {view === "tasks" && <UnsentWork chosen={chosen} />}
            <section className="agent-offline-work">
              <EmptyScene scene="empty" compact title={view === "attention" ? text("暂时无法核对助手审批", "Assistant approvals unavailable")
                : view === "recent" ? text("暂时无法查看最近任务", "Recent tasks unavailable") : text("暂时无法查看已提交的任务", "Submitted tasks unavailable")}
                description={text("当前环境未接入助手任务记录。请到业务页核对原单据。",
                  "Task history is not connected. Check the original records on the business page.")}
                action={!requestedRole && view === "attention" && reviews ? undefined : !hasAssistant && view !== "recent" ? <OpenBusinessWorkbench />
                  : <Button type="primary" onClick={() => navigate(requestedRole ? assistantPath(requestedRole)
                  : view === "recent" ? "/work?view=pages" : "/agent?view=new")}>
                  {requestedRole ? text("返回助手", "Back to assistant") : view === "recent"
                    ? text("最近访问的业务页", "Recently visited business pages") : text("选择助手准备目标", "Draft a goal with an assistant")}
                  <ArrowRightOutlined /></Button>} />
              {!requestedRole && view === "attention" && reviews && <WorkEntries chosen={chosen} kinds={["approvals"]} />}
            </section>
          </WorkFilters>}
      </>}
    </QueryState>}
  </main>;
}

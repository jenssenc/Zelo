/** Business-page companion. Only explicit, live reference buttons may
 * contribute a display projection. No DOM scraping, task store or model client. */
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AgentReferenceMenu } from "../components/ui/AgentReferenceMenu";
import { useLocation, useNavigate } from "react-router-dom";
import { useLocale } from "../app/locale";
import { PlatformApplicationContext } from "../application-context";
import { AgentCapabilityScope } from "../features/workbench/AgentCapabilityScope";
import { ActionButton, AnimatedIcon, Button, Input, Select, Tooltip } from "../components/ui";
import { useAgentCapabilityDirectory } from "../features/workbench/useAgentCapabilities";
import { agentCapabilityKey, agentCapabilityLabel, type AgentCapabilityPreset, type AssistantProfile } from "../features/workbench/agent-capabilities";
import { BusinessAgentPage, BusinessAgentPageContext, type BusinessAgentPageScope } from "./business-agent-context";
import "./BusinessAgent.css";

export type CoreAgentReferenceProps = {
  kind: "record" | "setting";
  /** Local resource namespace. Required for mixed-object reference pages. */
  resourceType?: string;
  /** Original locator and revision are local expiry keys. Never put field values or credentials here. */
  id: string;
  revision: string | number;
  label: string;
  /** Already visible, non-sensitive display facts. Only shown locally; never appended to questions. */
  facts?: readonly { label: string; value: string }[];
  compact?: boolean;
  /** Local skill ids in this Core only. Omitting them uses the registered page binding. */
  skills?: readonly string[];
};
type Page = BusinessAgentPageScope;
type Selection = { key: object; locator: string; coreId?: string; resourceType?: string; label: string; kind: CoreAgentReferenceProps["kind"]; skills?: readonly string[];
  facts: readonly { label: string; value: string }[]; current(): boolean };
type Captured = Selection & { at: number };
type Bridge = { coreId?: string; controls: Map<HTMLButtonElement, Selection>;
  choose(values: Selection[], ask: boolean): void; canAdd(values: Selection[]): boolean; retire(key: object): void };
const Panel = createContext<Bridge | null>(null), PageScope = BusinessAgentPageContext;
export function BusinessAgentProvider({ value, children }: { value: Bridge | null; children: ReactNode }) {
  return <Panel.Provider value={value}>{children}
    {value && <AgentReferenceMenu controls={value.controls} choose={value.choose} canAdd={value.canAdd} />}
  </Panel.Provider>;
}
export { BusinessAgentPage };

const clean = (s: string, max: number) => typeof s === "string" && s.trim().length > 0 && s.length <= max
  && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s);

/** Must be rendered inside the actual authorized row, detail or settings form. */
export function CoreAgentReference(props: CoreAgentReferenceProps) {
  return <ReferenceButton {...props} />;
}
/** First-party platform settings only. Does not accept a caller-supplied Core. */
export function PlatformSettingReference(props: Omit<CoreAgentReferenceProps, "kind">) {
  return <ReferenceButton {...props} kind="setting" platform />;
}
function ReferenceButton({ kind, label, id, revision, facts = [], skills, resourceType, compact, platform }: CoreAgentReferenceProps & { platform?: boolean }) {
  const bridge = useContext(Panel), page = useContext(PageScope), en = useLocale().locale === "en-US";
  const registry = useContext(PlatformApplicationContext)?.referenceDirectory;
  const binding = page && registry?.resolve(page.coreId, page.pageId, kind, resourceType);
  const valid = !!bridge && (platform ? !page && !bridge.coreId : !!page && page.coreId === bridge.coreId)
    && (!page || !registry || !!binding)
    && (resourceType === undefined || clean(resourceType, 64))
    && (kind === "record" || kind === "setting") && clean(id, 191) && clean(label, 96)
    && (typeof revision === "number" ? Number.isSafeInteger(revision) && revision >= 0 : clean(revision, 128))
    && (skills === undefined || Array.isArray(skills) && skills.length <= 32 && skills.every(s => clean(s, 128)))
    && Array.isArray(facts) && facts.length <= 6 && facts.every(fact => fact && clean(fact.label, 32) && clean(fact.value, 100))
    && new Set(facts.map(fact => normalizeField(fact.label))).size === facts.length;
  const resource = platform ? "platform-setting" : binding?.resourceType ?? resourceType;
  const allowed = valid && binding ? binding.skills.filter(skill => skills === undefined || skills.includes(skill)) : skills;
  const signature = valid ? JSON.stringify([page?.lifetime, page?.pageId, kind, resource, id, revision, label, allowed, facts.map(f => [f.label, f.value])]) : "";
  const key = useMemo(() => ({}), [signature, bridge]);
  const button = useRef<HTMLButtonElement>(null);
  const latest = useRef<{ key: object; page: Page | null } | null>(null);
  const value: Selection = { key, locator: valid ? JSON.stringify([page?.pageId, kind, resource, id]) : "", kind, label, resourceType: resource,
    coreId: page?.coreId, current: () => {
      const element = button.current;
      if (latest.current?.key !== key || !element?.isConnected || element.matches(":disabled")
        || element.closest("[inert],[hidden],[aria-hidden=true],[data-copilot-disabled=true],[data-copilot-list][aria-busy=true]")) return false;
      try { return platform || latest.current.page?.current() === true; } catch { return false; }
    },
    skills: valid ? allowed?.slice() : undefined, facts: valid ? facts.map(f => ({ label: f.label, value: f.value })) : [] };
  useLayoutEffect(() => { latest.current = valid ? { key, page } : null; });
  useLayoutEffect(() => {
    const el = button.current;
    if (!valid || !bridge || !el) return;
    bridge.controls.set(el, value);
    return () => { bridge.controls.delete(el); };
  }, [bridge, key, valid]);
  useLayoutEffect(() => () => { latest.current = null; bridge?.retire(key); }, [key, bridge]);
  if (!bridge || !valid) return null;
  const title = en ? "Ask Agent" : "问 Agent";
  return <Tooltip title={title + " · " + label}><Button ref={button} type="text" size="small" htmlType="button"
    className="business-agent-reference" aria-label={title + " · " + label} onClick={event => {
      event.stopPropagation();
      bridge.choose([value], true);
    }}><AnimatedIcon name="ai" />{!compact && title}</Button></Tooltip>;
}

export function useBusinessAgent(enabled: boolean, coreId: string | undefined, open: (value: boolean) => void, identity: string, inline: boolean) {
  const location = useLocation();
  const owner = useMemo(() => ({}), [enabled, identity, coreId, location.key, location.pathname, location.search, location.hash]);
  const [picked, pick] = useState<{owner: object; value: Selection & { visit: object }}>();
  const active = useRef<{ key: object } | undefined>(undefined);
  const liveOwner = useRef<object | undefined>(owner);
  const currentPage = () => liveOwner.current === owner && !document.hidden
    && location.key === (window.history.state?.key ?? "default") && location.pathname === window.location.pathname
    && location.search === window.location.search && location.hash === window.location.hash;
  const [items, setItems] = useState<Captured[]>([]);
  const kept = useRef<Captured[]>([]);
  const [focus, requestFocus] = useState(0);
  const [limit, setLimit] = useState(false);
  const editing = useRef(inline);
  useLayoutEffect(() => { editing.current = inline; }, [inline]);
  const store = (values: Captured[]) => { kept.current = values; setItems(values); };
  // Keep the recipient with the draft, even when the panel unmounts. A null
  // recipient means that typing began without a single unambiguous choice.
  const [draft, write] = useState<{owner: object; text: string; source?: object; recipient: AgentCapabilityPreset | null}>();
  const bridge = useMemo<Bridge | null>(() => {
    if (!enabled) return null;
    const canAdd = (values: Selection[]) => new Set([...kept.current.filter(v => v.current()), ...values].map(v => v.locator)).size <= 10;
    return { coreId, controls: new Map(), canAdd, choose(values, ask) {
      if (!currentPage() || !values.length || !values.every(v => v.current())
        || new Set(values.map(v => v.locator)).size !== values.length) return;
      if (!canAdd(values)) { setLimit(true); open(true); return; }
      const merged = new Map(kept.current.filter(v => v.current()).map(v => [v.locator, v]));
      for (const value of values) {
        const previous = merged.get(value.locator);
        if (previous?.key !== value.key) merged.set(value.locator, { ...value, at: Date.now() });
      }
      store([...merged.values()]);
      setLimit(false);
      // Two controls can refer to different revisions of the same record.
      // Replacing a tray item also retires the old selection and its inline chat.
      if (active.current && !kept.current.some(item => item.key === active.current?.key)) {
        active.current = undefined;
        pick(undefined);
      }
      if (ask && !editing.current) {
        // Batch selection is for inspection only. Never send one arbitrary member of a batch.
        const value = values.length === 1 ? values[0] : undefined;
        const visit = value && (active.current?.key === value.key ? active.current : { key: value.key });
        active.current = visit;
        pick(value && visit && { owner, value: { ...value, visit, current: () => active.current === visit && value.current() } });
        requestFocus(n => n + 1);
      }
      open(true);
    },
    retire(key) {
      if (kept.current.some(v => v.key === key)) { store(kept.current.filter(v => v.key !== key)); setLimit(false); }
      if (active.current?.key !== key) return;
      active.current = undefined;
      pick(undefined);
    } };
  }, [owner, coreId, enabled, open]);
  useLayoutEffect(() => {
    liveOwner.current = owner;
    active.current = undefined;
    pick(undefined); write(undefined); store([]); setLimit(false); requestFocus(0);
    if (enabled) open(false);
    return () => { liveOwner.current = undefined; active.current = undefined; };
  }, [owner, open]);
  const selection = picked?.owner === owner && picked.value.current() ? picked.value : undefined;
  const local = draft?.owner === owner ? draft : undefined;
  // Returning to the same record after a replacement is a new selection.
  // Keep the typed question, but require confirmation before reusing it.
  const changed = !!local?.text && local.source !== selection?.visit;
  const current = () => currentPage() && !editing.current && (selection ? selection.current() : !active.current);
  useLayoutEffect(() => {
    if (!local?.text) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [!!local?.text]);
  return { bridge, selection, items: liveOwner.current === owner ? items.filter(v => v.current()) : [], focus, limit, current,
    remove: (key: object) => bridge?.retire(key), text: local?.text ?? "", changed,
    recipient: local?.source === selection?.visit ? local?.recipient : changed ? null : undefined,
    chooseRecipient: (skill: AgentCapabilityPreset) => {
      if (!changed && current()) write({ owner, source: selection?.visit, text: local?.text ?? "", recipient: skill });
    },
    setText: (text: string, skill?: AgentCapabilityPreset) => {
      if (!currentPage() || selection && !selection.current()) return;
      write(previous => {
        if (!text) return undefined;
        if (previous?.owner === owner && previous.text) return { ...previous, text };
        return { owner, text, source: selection?.visit, recipient: skill ?? null };
      });
    },
    confirmReference: () => {
      if (changed && local && current())
        write({ ...local, source: selection?.visit, recipient: null });
    } };
}

const normalizeField = (input: string) => input.toLowerCase().replace(/[\s?？。.!！]/gu, "");

/** Only align exact display labels within the same registered resource.
 * Never total amounts or infer missing values from another row. */
function ReferenceComparison({ items }: { items: Captured[] }) {
  const en = useLocale().locale === "en-US";
  const group = items[0];
  const [opened, show] = useState<readonly object[]>();
  if (items.length < 2 || !group.resourceType || !items.every(item => item.current() && item.kind === group.kind
    && item.coreId === group.coreId && item.resourceType === group.resourceType)) return null;
  const fields = [...new Set(items.flatMap(item => item.facts.map(fact => fact.label)))];
  if (!fields.length) return null;
  const visible = opened?.length === items.length && opened.every((key, i) => items[i].key === key);
  return <div className="business-agent-compare">
    <Button type="text" size="small" aria-expanded={visible} onClick={() => {
      if (items.every(item => item.current())) show(visible ? undefined : items.map(item => item.key));
    }}>{visible ? en ? "Hide comparison" : "收起对比" : en ? "Compare on this page" : "本页对比"}</Button>
    {visible && <>
      <p>{en ? "Visible fields only. No model call." : "仅对照本页已显示的字段，不调用模型。"}</p>
      {fields.map(label => <section key={label}><h3>{label}</h3>
        <dl>{items.map(item => <div key={item.locator}>
          <dt>{item.label}</dt>
          <dd>{item.facts.find(fact => fact.label === label)?.value ?? (en ? "Not shown" : "未显示")}</dd>
        </div>)}</dl>
      </section>)}
    </>}
  </div>;
}

export function BusinessAgentPanel({ context, pageTitle, roles, transfer, close, pageId }: {
  context: ReturnType<typeof useBusinessAgent>; pageTitle: string; roles: readonly AssistantProfile[];
  transfer(skill: AgentCapabilityPreset, question: string, label: string): boolean;
  close(): void; pageId?: string;
}) {
  const { locale } = useLocale(), directory = useAgentCapabilityDirectory();
  const registry = useContext(PlatformApplicationContext)?.referenceDirectory;
  const navigate = useNavigate();
  const t = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const { selection, remove, text, setText, bridge, items, focus } = context;
  const panel = useRef<HTMLElement>(null);
  const pending = items.length > 0 && !selection;
  useLayoutEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => (panel.current?.querySelector<HTMLElement>(pending
      ? ".business-agent-tray button" : "textarea") ?? panel.current?.querySelector<HTMLElement>(".business-agent-tray button[aria-pressed=true]"))?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focus, pending]);
  const chosen = context.recipient;
  const [warning, warn] = useState("");
  const [, recheckSource] = useState(0);
  const [showFacts, setFacts] = useState(false);
  const [answer, setAnswer] = useState<{key: object; question: string; index: number}>();
  useLayoutEffect(() => { setFacts(false); setAnswer(undefined); warn(""); }, [selection?.key]);
  const matchesPage = (skill: AgentCapabilityPreset) => skill.coreId === bridge?.coreId
    && !!pageId && (selection?.skills === undefined || selection.skills.includes(skill.id))
    && (selection && registry
      ? registry.resolve(skill.coreId, pageId, selection.kind, selection.resourceType)?.skills.includes(skill.id) === true
      : skill.requiredPages.includes(pageId));
  const scope = (skill: AgentCapabilityPreset) => matchesPage(skill) && pageId ? directory.pageScope(skill, pageId) : "unavailable";
  const usable = (skill: AgentCapabilityPreset) => scope(skill) === "current";
  const scopes = new Map(roles.flatMap(role => role.skills).map(skill => [skill, scope(skill)] as const));
  const unresolved = [...scopes.values()].includes("unresolved");
  const different = [...scopes.values()].includes("different");
  const choices = roles.flatMap(role => role.skills.filter(skill => scopes.get(skill) === "current")
    .map(skill => ({ role, skill, value: agentCapabilityKey(skill),
      label: role.name + " · " + agentCapabilityLabel(skill, role.skills, locale) })));
  const unique = choices.filter((choice, index) => choices.findIndex(item => item.value === choice.value) === index);
  const availability = bridge?.coreId ? directory.availability(bridge.coreId, matchesPage).state : "inactive";
  // A destination captured while typing is tied to its exact grant. Never
  // retarget an unsent question when another skill becomes the sole option.
  const selected = chosen === undefined && unique.length === 1 ? unique[0] : unique.find(item => item.skill === chosen);
  const target = selection?.label ?? pageTitle;
  const question = text.trim();
  const prompts = selection?.kind === "setting" ? [
    t("这项设置影响哪些业务？", "What does this setting affect?"),
    t("修改前要确认什么？", "What should I check before making a change?"),
  ] : [t("下一步需要我做什么？", "What should I do next?"), t("帮我找出需要核对的地方", "What needs verification?")];
  const change = (value: string) => {
    warn(""); setText(value, selected?.skill);
  };
  const facts = selection?.facts ?? [];
  const reply = answer && answer.key === selection?.key ? facts[answer.index] : undefined;
  const answerNode = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reply) answerNode.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [answer, reply]);
  // Ambiguous aliases never resolve to an arbitrary field.
  const matches = facts.filter(fact => [fact.label, "查看" + fact.label, fact.label + "是什么",
    fact.label + "是多少", "当前" + fact.label, "当前" + fact.label + "是什么", "check " + fact.label,
    "what is the " + fact.label].some(phrase => normalizeField(phrase) === normalizeField(text)));
  const field = matches.length === 1 && text.trim() ? facts.indexOf(matches[0]) : -1;
  const check = (index: number, prompt: string) => {
    if (selection && context.current() && facts[index]) {
      setAnswer({ key: selection.key, question: prompt, index });
      if (prompt === text && !context.changed) change("");
    }
  };
  return <section ref={panel} className="business-agent" aria-label={t("业务助手", "Business assistant")}>
    <header><span className="business-agent-mark"><AnimatedIcon name="ai" /></span>
      <div><h2>{t("问 Agent", "Ask Agent")}</h2><p>{pageTitle}</p></div>
      <Button type="text" size="small" onClick={close}>{t("收起", "Close")}</Button>
    </header>
    <div className="business-agent-body">
      {context.limit && <p role="status">{t("最多保留 10 项，请先移除一项。", "Remove a reference before adding more. Limit 10.")}</p>}
      {items.length > 0 && <div className="business-agent-tray">
        <p role="status">{t("本页引用", "References")} · {items.length} / 10</p>
        {items.map(item => <div key={item.locator} data-active={selection?.key === item.key || undefined}>
          <Button type="text" size="small" aria-pressed={selection?.key === item.key} onClick={() => bridge?.choose([item], true)}>
            {item.label}</Button>
          <time dateTime={new Date(item.at).toISOString()}>{new Date(item.at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time>
          <Button type="text" size="small" aria-label={t("移除", "Remove") + " · " + item.label}
            onClick={() => remove(item.key)}>×</Button>
        </div>)}
      </div>}
      <ReferenceComparison items={items} />
      {selection ? <div className="business-agent-context">
        <div><small>{selection.kind === "setting" ? t("已选设置", "Selected setting") : t("已选记录", "Selected record")}</small>
        </div>
        <strong>{target}</strong>
        {facts.length > 0 && <><Button type="text" size="small" aria-expanded={showFacts} onClick={() => setFacts(value => !value)}>
          {showFacts ? t("收起当前资料", "Hide details") : t("查看当前资料", "Check details")}</Button>
          {showFacts && <dl>{facts.map((fact, i) => <div key={i}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>}</>}
      </div> : pending ? <p>{t("请选择一项核对。每次仅带入选中的名称和问题。", "Choose one reference. Only its label and your question will be used.")}</p>
        : <p>{t("右键点击已接入的记录或设置，也可以点旁边的「问 Agent」。", "Right-click a supported record or setting, or use its Ask Agent button.")}</p>}
      {selection && facts.length > 0 && <>
        <h3>{t("快速核对", "Quick checks")}</h3>
        <div className="business-agent-checks">{facts.map((fact, index) => <Button key={index} size="small" onClick={() =>
          check(index, t("查看", "Check ") + fact.label)}>{t("查看", "Check ") + fact.label}</Button>)}</div>
        {reply && <div ref={answerNode} className="business-agent-answer" role="status">
          <p>{answer?.question}</p><strong>{reply.label} · {reply.value}</strong>
          <p>{t("来源", "Source")} · {pageTitle} / {target}</p>
        </div>}
      </>}
      {!pending && !!unique.length && <><h3>{t("向岗位助手提问", "Ask your assistant")}</h3>
        {prompts.map(prompt => <Button key={prompt} type="text" disabled={!!text} onClick={() => change(prompt)}>{prompt}</Button>)}</>}
      {!pending && unique.length > 0 && availability === "preview" &&
        <p role="status">{t("仅准备目标。不会查询关联记录、调用模型或提交业务。", "Draft only. No linked records are read, models called or actions submitted.")}</p>}
      {!pending && unresolved && <><p role="status">{t("部分技能的业务范围暂时无法核实。", "The business scope for some skills could not be verified.")}</p>
        <Button size="small" onClick={() => recheckSource(n => n + 1)}>{t("重新核对范围", "Check scope again")}</Button></>}
      {!pending && !unique.length && !unresolved && <><p role="status">{availability === "loading"
        ? t("正在核对当前范围的技能…", "Checking skills for this scope…")
        : availability === "failed" ? t("暂时无法核实技能或业务范围。仍可核对本页资料。", "Skills or scope could not be verified. You can still check this page.")
        : availability === "denied" ? t("当前身份无权使用此业务的对话技能。", "This account cannot use chat skills for this business.")
        : different ? t("当前记录与技能所属的业务范围不同。", "This record and the skill belong to different business scopes.")
        : t("当前页面没有可用的对话技能。仅核对页面已显示的资料。", "No chat skill is available for this page. Only visible facts can be checked.")}</p>
        {availability === "failed" && <ActionButton variant="secondary" label={t("重新核对", "Retry")}
          onAction={() => directory.retryFailed(bridge?.coreId)} />}
        <Button type="text" onClick={() => navigate("/agent?view=new")}>{t("查看全部助手", "All assistants")}</Button></>}
    </div>
    {!pending && (!!unique.length || !!facts.length || !!text) && <footer>
      {!!unique.length && <Select<string> aria-label={t("接收问题的助手与技能", "Assistant and skill")}
        placeholder={t("选择助手与技能", "Choose assistant and skill")} value={selected?.value} disabled={context.changed}
        options={unique.map(({ label, value }) => ({ label, value }))} onChange={next => {
          const item = unique.find(option => option.value === next);
          if (item && usable(item.skill)) { context.chooseRecipient(item.skill); warn(""); }
        }} />}
      {chosen && !selected && !!unique.length && <p role="status">{t("原技能已变化，请重新选择。", "The original skill changed. Choose a skill again.")}</p>}
      {selected && <AgentCapabilityScope skill={selected.skill} />}
      <Input.TextArea aria-label={t("向助手提问", "Ask a question")} rows={2} maxLength={3800} value={text}
        placeholder={facts.length ? t("例如，查看", "Try: Check ") + facts[0].label : t("输入你想核对的问题…", "What would you like to check?")}
        onChange={event => change(event.target.value)} />
      {context.changed ? <div role="status"><p>{t("引用已变化。请确认问题适用于当前对象。", "The reference changed. Check the question before continuing.")}</p>
        <Button size="small" onClick={() => { warn(""); context.confirmReference(); }}>{t("使用当前引用", "Use this reference")}</Button></div>
        : matches.length > 1 ? <p role="status">{t("匹配多个字段，请点上方的快捷核对。", "Several fields match. Choose a quick check above.")}</p>
        : field >= 0 ? <p>{t("从当前页面核对，不调用模型。", "Check this page without using a model.")}</p>
        : <p>{unique.length ? t("仅带入名称和问题，表单字段与附件不会自动发送。", "Only the label and question are carried over. No form fields or files are sent.")
          : t("输入上方字段名即可核对。其他问题需要接入相应技能。", "Enter a field name above. Other questions require an authorized skill.")}</p>}
      {warning && <p role="status">{warning}</p>}
      {field >= 0 ? <Button type="primary" disabled={context.changed} onClick={() => check(field, text)}>{t("本页核对", "Check here")}</Button>
        : unique.length > 0 && <Button type="primary" disabled={context.changed || matches.length > 1 || !selected || !question} onClick={() => {
        if (context.changed || matches.length > 1 || !selected || !question || !context.current() || !usable(selected.skill)) return;
        if (!transfer(selected.skill, question, target)) warn(t("该技能已有草稿或当前范围已变更。问题已保留，请先核对。", "A draft exists or access changed. Your question is still here."));
      }}>{selected?.skill.conversationScene ? t("带到对话核对", "Review in chat") : t("带到目标草稿", "Review draft")}</Button>}
    </footer>}
  </section>;
}

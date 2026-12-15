/** Shared conversation start view. Actions come from the current capability or a declared demo. */
import { useState, type ComponentProps } from "react";
import { useNavigate } from "react-router-dom";
import { useLocale } from "../../app/locale";
import { AnimatedIcon, Button, Input } from "../../components/ui";
import { RightOutlined, SearchOutlined } from "../../components/ui/icons";
import { useAgentWorkspaceControls } from "./AgentResultWorkspace";

export interface AgentConversationAction {
  id: string;
  title: string;
  description?: string;
  source?: string;
  icon?: ComponentProps<typeof AnimatedIcon>["name"];
  disabled?: boolean;
  onSelect(): void;
}

export function AgentConversationIntro({ title, description, actions = [], searchable = false }: {
  title: string; description?: string; actions?: readonly AgentConversationAction[]; searchable?: boolean;
}) {
  const { locale } = useLocale(), en = locale === "en-US";
  const [filter, setFilter] = useState("");
  const search = searchable && actions.length > 4;
  const keyword = search ? filter.trim().toLocaleLowerCase() : "";
  const visible = keyword ? actions.filter(action => [action.title, action.description, action.source]
    .some(value => value?.toLocaleLowerCase().includes(keyword))) : actions;
  const label = en ? "Search capabilities or business spaces" : "搜索能力或业务空间名称";
  return <div className="agent-conversation-intro">
    <header>
      <span className="agent-conversation-mark" aria-hidden="true"><AnimatedIcon name="ai" /></span>
      <h2>{title}</h2>
      {description && <p>{description}</p>}
    </header>
    {search && <Input type="search" aria-label={label} placeholder={label} value={filter}
      prefix={<SearchOutlined aria-hidden="true" />} allowClear onChange={event => setFilter(event.target.value)} />}
    {keyword && !visible.length && <p role="status">{en ? "No matching capabilities." : "没有匹配的能力，请换个关键词。"}</p>}
    {visible.length > 0 && <ul className="agent-conversation-actions" data-single={visible.length === 1 || undefined}>
      {visible.map(action => <li key={action.id}>
        <Button className="agent-conversation-action" type="text" disabled={action.disabled} onClick={action.onSelect}>
          <span className="agent-conversation-action-icon" aria-hidden="true"><AnimatedIcon name={action.icon ?? "ai"} /></span>
          <span className="agent-conversation-action-copy"><strong>{action.title}</strong>
            {action.description && <span>{action.description}</span>}
          </span>
          <RightOutlined size={14} aria-hidden="true" />
        </Button>
      </li>)}
    </ul>}
  </div>;
}

/** Reopen the original, permission-scoped business search. It does not attach results to a task. */
export function AgentConversationSearch() {
  const navigate = useNavigate(), { locale } = useLocale();
  const { composerScope } = useAgentWorkspaceControls();
  const search = <Button type="text" size="small" className="agent-conversation-search" icon={<SearchOutlined size={15} />}
    onClick={() => navigate("/work?view=search")}>
    {locale === "en-US" ? "Search your workspace" : "搜索业务空间"}
  </Button>;
  return composerScope ? <div className="agent-conversation-context">
    <span title={composerScope}>{composerScope}</span>{search}
  </div> : search;
}

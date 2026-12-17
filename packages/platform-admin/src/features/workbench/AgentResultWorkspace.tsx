/** 共享成果区的呈现与收展控制；真实内容由执行页消费原任务，空态不推断任务成功或结果为空。 */
import { createContext, useCallback, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from 'react-dom';
import { useLocale } from "../../app/locale";
import { Tabs } from "../../components/ui";
import { FileTextOutlined, SafetyCertificateOutlined, CalendarOutlined, HistoryOutlined } from "../../components/ui/icons";
import type { AgentDemoController } from "./AgentDemo";
import type { PlatformAgentDraftContext, PlatformAgentDraftHandoff } from "../../application-context";

export type AgentWorkspaceAttention = 'results' | 'plan' | 'reviews' | 'activity';
type ReportAttention = (view: AgentWorkspaceAttention | null) => void;

export interface AgentWorkspaceControlValue {
  open: boolean;
  toggle: () => void;
  draft: string;
  setDraft: (value: string) => void;
  contextDraft?: PlatformAgentDraftContext;
  /** Scope one draft handoff to the composer that requested the original receipt. */
  beginDraftHandoff?(): PlatformAgentDraftHandoff | undefined;
  demoStage: number;
  demoController?: AgentDemoController;
  /** 仅呈现插槽，原页面保持唯一运行状态和订阅。 */
  contentTarget?: HTMLElement | null;
  registerContent?(owner: string): () => void;
  /** Only the registered pane can mark its current presentation as updated. */
  reportAttention?(owner: string, view: AgentWorkspaceAttention | null): void;
  ensureOpen?(): void;
  navigationTarget?: HTMLElement | null;
  navigationQuery?: string;
  navigateFromSidebar?(path: string): void;
  reportNavigationMatches?(matches: boolean): void;
}

export const AgentWorkspaceControls = createContext<AgentWorkspaceControlValue>({
  open: false,
  toggle: () => undefined,
  draft: "",
  setDraft: () => undefined,
  demoStage: 0,
});
export const useAgentWorkspaceControls = () => useContext(AgentWorkspaceControls);

/** Portal保留原页面上下文，不能在侧栏新建第二个Runtime/会话提供者。
 * 收起仍保留同一组件树，业务读取由原消费者的visible/current控制。 */
export function AgentWorkspaceContentPortal({ children }: { children: ReactNode | ((reportAttention: ReportAttention) => ReactNode) }) {
  const controls = useAgentWorkspaceControls(), owner = useId();
  const report = useCallback<ReportAttention>(view => controls.reportAttention?.(owner, view), [controls.reportAttention, owner]);
  useLayoutEffect(() => controls.registerContent?.(owner), [controls.registerContent, owner]);
  const target = controls.contentTarget;
  return target ? createPortal(typeof children === 'function' ? children(report) : children, target) : null;
}

/** Only moves presentation into the shared Agent navigation; the conversation
 * still owns one state, original transport and its current-identity checks. */
export function AgentWorkspaceNavigationPortal({ children }: { children: ReactNode }) {
  const { navigationTarget } = useAgentWorkspaceControls();
  return navigationTarget ? createPortal(children, navigationTarget) : null;
}

export function AgentWorkspaceNavigationTarget({ query, onNavigate, onTarget }: {
  query: string; onNavigate(path: string): void;
  onTarget(target: HTMLDivElement | null, query: string, navigate?: (path: string) => void): void;
}) {
  const target = useRef<HTMLDivElement>(null);
  // The destination supplies only current search/navigation presentation. It
  // cannot inject another Provider or confer authority on a conversation.
  useLayoutEffect(() => { onTarget(target.current, query, onNavigate); });
  useLayoutEffect(() => () => onTarget(null, ''), [onTarget]);
  return <div ref={target} />;
}

export function AgentResultWorkspace({ contentRef, hasContent = false }: {
  contentRef?(element: HTMLDivElement | null): void;
  hasContent?: boolean;
}) {
  const [view, setView] = useState("results");
  const { locale } = useLocale(), en = locale === "en-US";
  const tabs = [
    { key: "results", label: en ? "Results" : "成果", icon: <FileTextOutlined />, title: en ? "Task results appear here" : "任务成果会在这里呈现",
      detail: en ? "Review documents, tables, files and original business receipts beside the conversation." : "文档、表格、文件和业务原始收据，与对话并排查看。" },
    { key: "plan", label: en ? "Plan" : "计划", icon: <CalendarOutlined />, title: en ? "Review the task plan" : "查看任务计划",
      detail: en ? "Follow the proposed steps, dependencies and current progress." : "查看执行步骤、依赖条件和当前进展。" },
    { key: "approvals", label: en ? "Reviews" : "审批", icon: <SafetyCertificateOutlined />, title: en ? "Decisions stay with you" : "需要确认的事项在这里处理",
      detail: en ? "Review the proposed change and its scope before approving. Saved drafts are not executed actions." : "核对草稿、变更范围和依据后再批准；草稿保存不代表业务已执行。" },
    { key: "activity", label: en ? "Activity" : "记录", icon: <HistoryOutlined />, title: en ? "Read the original execution record" : "查看原始执行记录",
      detail: en ? "Inspect original steps and receipts. An unknown outcome must be reconciled before retrying." : "核对原任务步骤与收据。结果未知时先核对原操作，不直接重做。" },
  ];
  const selected = tabs.find(tab => tab.key === view)!;
  return <><div ref={contentRef} className={hasContent ? "agent-result-workspace" : undefined} hidden={!hasContent} />
    {!hasContent && <div className="agent-result-workspace">
    <Tabs activeKey={view} onChange={setView} items={tabs.map(({ key, label }) => ({ key, label }))} />
    <section className="agent-result-empty" aria-label={selected.label}>
      <span className="agent-result-icon">{selected.icon}</span>
      <h2>{selected.title}</h2><p>{selected.detail}</p>
      <p className="agent-result-state" role="status">{en ? "No original Agent task is connected in this environment." : "当前环境尚未接通 Agent 原任务来源。"}</p>
    </section>
  </div>}</>;
}

/** Shared conversational UI adapted from the original Rental AI chat archive.
 * Renders the visible thread only. The host owns admission, tools and receipts. */
import { usePrefersReducedMotion } from '@/lib/usePrefersReducedMotion';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Dispatch, type SetStateAction } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Database, FileText, Plus, Pencil, RotateCcw, Search, Sparkles, Square, SquarePen, ThumbsDown, ThumbsUp, X, AlertCircle, Zap } from 'lucide-react';
import type { ComponentType } from 'react';
import type { ChatSource, ChatTool } from './chat-state';
import { appendNode, applyEvent, fromMessages, ROOT, uid, updateNode, visibleMessages, type AiChatHistoryItem, type AiChatMessage, type ChatAttachment, type ChatConversation, type ChatModel, type ChatNode, type ChatRespond } from './chat-state';
import './chat.css';

export type { AiChatHistoryItem, AiChatMessage, ChatAttachment, ChatModel, ChatRespond, ChatSource, ChatStreamEvent, ChatTool } from './chat-state';
export type ChatSuggestion = { label: string; prompt?: string; icon?: 'database' | 'timer' | 'activity' | 'search' };
export type AiChatProps = {
  respond: ChatRespond; initialMessages?: AiChatMessage[]; history?: AiChatHistoryItem[];
  models: ChatModel[]; defaultModel?: string; title?: string; autoPlay?: false;
  suggestions?: ChatSuggestion[]; greeting?: string; placeholder?: string;
  onFeedback?: (message: AiChatMessage, value: 'up' | 'down' | null) => void;
  onModelChange?: (model: ChatModel) => boolean | void; onNewChat?: () => void;
  className?: string; style?: CSSProperties;
  store?: { chats: ChatConversation[]; setChats: Dispatch<SetStateAction<ChatConversation[]>>; activeId: string; objectUrls?: { current: string[] }; setActiveId: (id: string) => void };
  headerActions?: ReactNode; disabled?: boolean;
  /** Business hosts supply real transport labels and keep unsupported uploads/model choice closed. */
  host: { scope: string; notice: string; modelMenu: string; attachments?: boolean; modelLocked?: boolean;
    language?: 'zh-CN' | 'en-US';
    /** The host presents its own authorized starting points within the existing thread. */
    emptyState?: (actions: { fill(text: string): void; send(text: string): void; hasDraft: boolean; disabled: boolean }) => ReactNode;
    composerContext?: ReactNode;
    /** Current authorized host owns selection; a refresh must not silently
     * replace a choice or remount the conversation/composer. */
    selectedModel?: string; modelActions?: ReactNode; onModelMenuOpen?(): void;
    /** Business-specific input controls belong to the host, not chat state. */
    composerControls?: ReactNode;
    /** A pending reply has no actual call evidence yet; hosts may keep its
     * label distinct from the chosen input model until an original result. */
    pendingReplyModel?: ChatModel;
    maxInputLength?: number; preserveInput?: boolean;
    /** The original host settles an owned draft after its verified reply. */
    composer?: { value: string; onChange(value: string): void; retainUntilReply?: boolean; settlement?: 'host' };
    editAsDraft?: { label: string; conflict: string };
    originalReplyLabel?: string;
    /** Enables only the source references supplied by the fixed demo responder. */
    demoSourceLinks?: true;
    /** 共享导航拥有历史和新建；只读回放禁用会改变消息的控件。 */
    header?: false; readOnly?: boolean;
    /** Render-time availability is pure; canSend may explain a rejected click. */
    sendAvailable?(text: string): boolean;
    canSend(text: string): boolean; onHistory?(): void; onStop?(): void; onRetry?(nodeId: string): void;
    onReplyStarted?(chatId: string, nodeId: string): void;
    renderText?(message: AiChatMessage, body: ReactNode): ReactNode };
  historyConversationIds?: readonly string[];
  queuedPrompt?: { id: string; text: string; chatId: string } | null;
  onQueuedPromptUsed?: () => void;
};
const noVersions: ChatNode[] = [];
type LocalInput = { text: string; attachments: ChatAttachment[] };
const emptyInput: LocalInput = { text: '', attachments: [] };

type ChatContentLinks = 'web' | 'sources' | 'none';
export type AgentChatPresentation = {
  ChatMarkdown?: ComponentType<{ content: string; sources?: ChatSource[]; streaming?: boolean;
    onCopy(value: string): void; visibleText?: boolean; links?: ChatContentLinks }>;
  BrandMark?: ComponentType<{ brand?: string; size?: number; className?: string }>;
  ToolCall?: ComponentType<{ tool: ChatTool; linkSources?: boolean }>;
};

const plain: AgentChatPresentation = {
  ChatMarkdown: ({ content, visibleText }) => <div className="chat-markdown" style={{ whiteSpace: 'pre-wrap' }}
    data-ai-visible-text={visibleText || undefined}>{content}</div>,
  BrandMark: ({ size, className }) => <Sparkles aria-hidden="true" size={size} className={className} />,
  ToolCall: ({ tool }) => <div className="chat-tool-call" role="status">{tool.name} · {tool.summary || tool.status}</div>,
};
const unavailableModel: ChatModel = { id: 'model-unavailable', name: '—', disabled: true };

/** Bind trusted renderers once at module scope. All business effects stay
 * with the supplied responder. No example data or automatic resubmission. */
export function createAgentChat(presentation: AgentChatPresentation = {}) {
  const { ChatMarkdown = plain.ChatMarkdown!, BrandMark = plain.BrandMark!, ToolCall = plain.ToolCall! } = presentation;
  function ModelMark({ model }: { model?: ChatModel }) {
    return model?.brand ? <BrandMark brand={model.brand} size={17} className="chat-model-mark" /> : <Sparkles className="chat-model-mark" size={17} strokeWidth={1.65} style={{ color: model?.color ?? 'currentColor' }} aria-hidden="true" />;
  }
  const menuItemSelector = '[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])';
  function focusModelOption(popup: HTMLDivElement) {
    const option = popup.querySelector<HTMLElement>(`${menuItemSelector}[aria-checked="true"]`)
      ?? popup.querySelector<HTMLElement>(menuItemSelector) ?? popup;
    if (document.activeElement !== option) option.focus();
  }
  function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(menuItemSelector)];
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' || (index < 0 && event.key === 'ArrowDown') ? 0
      : event.key === 'End' || index < 0 ? items.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  }
  function Fold({ label, children, busy = false }: { label: string; children: React.ReactNode; busy?: boolean }) {
    const id = useId(); const [open, setOpen] = useState(false);
    return <div className={`chat-fold ${open ? 'is-open' : ''}`}><button type="button" className={`chat-fold-trigger ${busy ? 'chat-shimmer' : ''}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{label}<ChevronRight size={13} /></button><div className="chat-fold-grid" inert={!open}><div id={id}>{children}</div></div></div>;
  }
  const MessageTurn = memo(function MessageTurn({ message, siblings, onVersion, onEdit, onRetry, onCopy, onFeedback,
    busy, hosted = false, readOnly = false, english = false, links, editDraftLabel, originalReplyLabel, renderText }: {
    message: ChatNode; siblings: ChatNode[]; onVersion: (message: ChatNode) => void; onEdit: (message: ChatNode, text: string) => boolean;
    onRetry?: (message: ChatNode) => void; onCopy: (text: string) => void; onFeedback: (message: ChatNode, value: 'up' | 'down') => void; busy: boolean; hosted?: boolean;
    english?: boolean; links: ChatContentLinks; editDraftLabel?: string; originalReplyLabel?: string;
    readOnly?: boolean; renderText?: (message: AiChatMessage, body: ReactNode) => ReactNode;
  }) {
    const [editing, setEditing] = useState(false), [edit, setEdit] = useState(message.content);
    const editButton = useRef<HTMLButtonElement>(null);
    const cancelEdit = () => {
      setEditing(false);
      requestAnimationFrame(() => editButton.current?.focus());
    };
    const index = siblings.findIndex(item => item.id === message.id);
    const streaming = ['thinking', 'streaming'].includes(message.status ?? '');
    const text = (zh: string, en: string) => english ? en : zh;
    const summaryLabel = message.status === 'thinking' && !message.thoughtFor ? text('整理资料中', 'Gathering information…')
      : hosted && message.thoughtFor === undefined ? text('执行摘要', 'Activity summary')
        : text(`执行摘要 · ${message.thoughtFor ?? 1}秒`, `Activity summary · ${message.thoughtFor ?? 1}s`);
    const body = <ChatMarkdown content={message.content} sources={message.sources} streaming={message.status === 'streaming'}
      onCopy={onCopy} visibleText={hosted} links={links} />;
    const saveEdit = () => { if (!busy && edit.trim() && onEdit(message, edit)) setEditing(false); };
    const openEdit = () => {
      if (editDraftLabel) { onEdit(message, message.content); return; }
      setEdit(message.content); setEditing(true);
    };
    return <article className={`chat-turn is-${message.role}`} aria-label={message.role === 'user' ? text('我的消息', 'Your message')
      : english ? `${message.model?.name ?? 'Assistant'} reply` : `${message.model?.name ?? '助手'} 回复`} aria-busy={streaming}>
      {editing ? <div className="chat-edit"><textarea aria-label="编辑消息" autoFocus value={edit} onChange={event => setEdit(event.target.value)} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); cancelEdit(); }
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); saveEdit(); }
      }} /><div><button onClick={cancelEdit}>{text('取消', 'Cancel')}</button><button onClick={saveEdit} disabled={busy || !edit.trim()}>{text('放入输入框', 'Use as draft')}</button></div></div> : <>
        {message.role === 'user' ? <div className="chat-user-body"><div className="chat-bubble"><ChatMarkdown content={message.content} onCopy={onCopy} links={hosted ? 'none' : 'web'} />
          {!!message.attachments?.length && <div className="chat-attachments">{message.attachments.map(file => <span className="chat-file" key={file.id}>{file.preview ? <img src={file.preview} alt="" /> : <FileText size={15} />}<span>{file.name}</span></span>)}</div>}
        </div></div> : <div className="chat-assistant-body">
          <div className="chat-reasoning"><ModelMark model={message.model} /><Fold label={summaryLabel} busy={message.status === 'thinking' && !message.thoughtFor}><p>{links === 'sources' && message.reasoning || text('任务步骤与事实来源见工作区。', 'See the results workspace for steps and sources.')}</p></Fold></div>
          {!!message.tools?.length && <div className="chat-tools">{message.tools.map(tool => <ToolCall key={tool.id} tool={tool} linkSources={links !== 'none'} />)}</div>}
          {renderText ? renderText(message, body) : body}
          {message.status === 'stopped' && <p className="chat-state-label">{hosted ? text('已停止接收原回复', 'Stopped receiving the reply') : '已停止'}</p>}
          {message.status === 'pending' && <p className="chat-state-label" role="status">{message.notice}</p>}
          {message.status === 'error' && <div className="chat-error" role="alert"><AlertCircle size={16} /><div><strong>{text('回复失败', 'Reply could not be completed')}</strong><p>{message.error}</p>
            {!readOnly && onRetry && <button disabled={busy} onClick={() => onRetry(message)}>{originalReplyLabel ?? text('重试', 'Retry')}</button>}</div></div>}
        </div>}
        <div className="chat-turn-actions">
          {siblings.length > 1 && <div className="chat-versions" role="group" aria-label={`Version ${index + 1} of ${siblings.length}`}><button aria-label="上一版本" disabled={index === 0 || busy} onClick={() => onVersion(siblings[index - 1])}><ChevronLeft size={13} /></button><span>{index + 1} / {siblings.length}</span><button aria-label="下一版本" disabled={index === siblings.length - 1 || busy} onClick={() => onVersion(siblings[index + 1])}><ChevronRight size={13} /></button></div>}
          {!streaming && <>{message.content && <button aria-label={message.role === 'user' ? text('复制消息', 'Copy message') : text('复制回复', 'Copy reply')} title={text('复制', 'Copy')} onClick={() => onCopy(message.content)}><Copy size={14} /></button>}
            {!readOnly && (message.role === 'user' ? <button ref={editButton} aria-label={editDraftLabel ?? '编辑消息'} title={editDraftLabel ?? '编辑'} disabled={busy} onClick={openEdit}><Pencil size={14} /></button>
              : <>{onRetry && message.status !== 'error' && <button aria-label={originalReplyLabel ?? '重试回复'} title={originalReplyLabel ?? '重试'} disabled={busy} onClick={() => onRetry(message)}><RotateCcw size={14} /></button>}<button aria-label="有帮助" title="有帮助" aria-pressed={message.feedback === 'up'} onClick={() => onFeedback(message, 'up')}><ThumbsUp size={14} /></button><button aria-label="无帮助" title="无帮助" aria-pressed={message.feedback === 'down'} onClick={() => onFeedback(message, 'down')}><ThumbsDown size={14} /></button></>)}
          </>}
        </div>
      </>}
    </article>;
  });

  function AiChat({ respond, initialMessages, history, models, defaultModel, title, suggestions = [], greeting = 'What are we working on?', placeholder = 'Ask anything', onFeedback, onModelChange, onNewChat, className = '', style, store, headerActions, disabled: blocked = false, queuedPrompt, onQueuedPromptUsed, historyConversationIds, host }: AiChatProps) {
    const availableModels = models.length ? models : [unavailableModel];
    const [localChats, setLocalChats] = useState<ChatConversation[]>(() => {
      if (initialMessages) return [fromMessages('initial', title ?? 'Conversation', initialMessages), ...(history ?? []).map(item => fromMessages(item.id, item.title, item.messages, item.group))];
      return (history ?? []).map(item => fromMessages(item.id, item.title, item.messages, item.group));
    });
    const [localActiveId, setLocalActiveId] = useState<string | null>(() => initialMessages ? 'initial' : history?.[0]?.id ?? null);
    const chats = store ? store.chats : localChats;
    const setChats = store?.setChats ?? setLocalChats;
    const activeId = store ? store.activeId : localActiveId;
    const setActiveId = (id: string | null) => { if (store) { if (id) store.setActiveId(id); } else setLocalActiveId(id); };
    const reducedMotion = usePrefersReducedMotion();
    const [localModel, setModel] = useState(availableModels.find(item => item.id === defaultModel) ?? availableModels[0]);
    const selectedId = host.selectedModel ?? localModel.id;
    const model = availableModels.find(item => item.id === selectedId) ?? unavailableModel;
    const disabled = blocked || host.readOnly === true || typeof respond !== 'function' || typeof host.canSend !== 'function';
    // Resolve the input during render. A passive reset leaves a frame where
    // the previous chat's attachments and text belong to the new recipient.
    const [inputs, setInputs] = useState(() => new Map<string | null, LocalInput>());
    const input = inputs.get(activeId) ?? emptyInput;
    const attachments = host.attachments === true ? input.attachments : emptyInput.attachments;
    const editInput = useCallback((change: (previous: LocalInput) => LocalInput) => setInputs(previous => {
      const next = new Map(previous), value = change(previous.get(activeId) ?? emptyInput);
      if (value.text || value.attachments.length) next.set(activeId, value);
      else next.delete(activeId);
      return next;
    }), [activeId]);
    const setLocalDraft = useCallback((value: string) => editInput(old => ({ ...old, text: value })), [editInput]);
    const setAttachments = (change: (files: ChatAttachment[]) => ChatAttachment[]) =>
      editInput(old => ({ ...old, attachments: change(old.attachments) }));
    const [editConflict, setEditConflict] = useState(false);
    const draft = host.composer?.value ?? input.text;
    const tooLong = host.maxInputLength !== undefined && draft.length > host.maxInputLength;
    const setDraft = host?.composer?.onChange ?? setLocalDraft;
    const changeDraft = (value: string) => { setEditConflict(false); setDraft(value); };
    const liveComposer = useRef({ activeId, draft, setDraft, mounted: false });
    useLayoutEffect(() => {
      liveComposer.current = { activeId, draft, setDraft, mounted: true };
      return () => { liveComposer.current.mounted = false; };
    }, [activeId, draft, setDraft]);
    const [menu, setMenu] = useState<'chats' | 'models' | null>(null), [announcement, setAnnouncement] = useState(host.notice);
    const [busy, setBusy] = useState(false), [atBottom, setAtBottom] = useState(true);
    const flight = useRef<{ chatId: string; cancel(): void } | null>(null);
    const root = useRef<HTMLElement>(null), thread = useRef<HTMLDivElement>(null), composer = useRef<HTMLTextAreaElement>(null), files = useRef<HTMLInputElement>(null);
    const picker = useRef<HTMLInputElement | null>(null);
    const chatsButton = useRef<HTMLButtonElement>(null), modelsButton = useRef<HTMLButtonElement>(null);
    const modelPopup = useRef<HTMLDivElement>(null), modelFocus = useRef(false);
    const scrollPositions = useRef(new Map<string, { top: number; follow: boolean }>());
    const follow = useRef(true), localObjectUrls = useRef<string[]>([]);
    const objectUrls = store?.objectUrls ?? localObjectUrls;
    const followingFrame = useRef(0), lastScrollTop = useRef(0);
    const requestFollow = useRef<(() => void) | null>(null);
    const menuId = useId();
    const historyGroups = useMemo(() => {
      if (menu !== 'chats') return [];
      const ids = historyConversationIds && new Set(historyConversationIds);
      const groups = new Map<string, ChatConversation[]>();
      for (const item of chats) {
        if (ids && !ids.has(item.id)) continue;
        const group = item.group ?? '今天';
        const rows = groups.get(group);
        if (rows) rows.push(item);
        else groups.set(group, [item]);
      }
      return [...groups];
    }, [menu, chats, historyConversationIds]);
    const chat = chats.find(item => item.id === activeId);
    const messages = useMemo(() => chat ? visibleMessages(chat) : [], [chat]);
    const versions = useMemo(() => {
      const groups = { user: new Map<string, ChatNode[]>(), assistant: new Map<string, ChatNode[]>() };
      for (const node of chat?.nodes ?? []) {
        const group = groups[node.role];
        const siblings = group.get(node.parent);
        if (siblings) siblings.push(node);
        else group.set(node.parent, [node]);
      }
      return groups;
    }, [chat?.nodes]);
    const mutate = useCallback((id: string, update: (value: ChatConversation) => ChatConversation) => setChats(previous => previous.map(value => value.id === id ? update(value) : value)), [setChats]);
    const cancelReply = useCallback(() => {
      const pending = flight.current;
      if (!pending) return false;
      // Invalidate this response before aborting its transport. A late iterator
      // must not alter a replacement reply or another conversation's node.
      flight.current = null;
      pending.cancel();
      return true;
    }, []);
    const stop = useCallback(() => {
      if (cancelReply()) setAnnouncement('回复已停止');
      setBusy(false);
    }, [cancelReply]);
    const stopFromControl = () => { if (!flight.current) return; stop(); host?.onStop?.(); };
    useEffect(() => () => { cancelReply(); if (!store?.objectUrls) objectUrls.current.forEach(url => URL.revokeObjectURL(url)); }, [cancelReply]);
    useEffect(() => {
      if (!menu) return;
      const click = (event: PointerEvent) => {
        if (!root.current?.querySelector(`[data-chat-menu="${menu}"]`)?.contains(event.target as Node)) {
          modelFocus.current = false;
          setMenu(null);
        }
      };
      document.addEventListener('pointerdown', click);
      return () => document.removeEventListener('pointerdown', click);
    }, [menu]);
    useLayoutEffect(() => {
      if (menu !== 'models') modelFocus.current = false;
      if (menu === 'models' && modelPopup.current) focusModelOption(modelPopup.current);
      if (menu === 'chats') root.current?.querySelector<HTMLElement>(`[data-chat-menu="chats"] ${menuItemSelector}`)?.focus();
    }, [menu]);
    useLayoutEffect(() => {
      const popup = modelPopup.current, focused = document.activeElement;
      if (!popup || !modelFocus.current || !document.hasFocus() || !focused) return;
      // Refresh can disable the focused option while the popup stays open.
      if (focused === document.body || (popup.contains(focused) && !focused.matches(menuItemSelector))) focusModelOption(popup);
    }, [menu, models, host?.modelLocked]);
    useLayoutEffect(() => {
      const element = composer.current;
      if (element) { element.style.height = 'auto'; element.style.height = `${Math.min(element.scrollHeight, 160)}px`; }
    }, [draft]);
    useLayoutEffect(() => {
      if (flight.current && flight.current.chatId !== activeId) stop();
      setMenu(null);
    }, [activeId, stop]);
    useEffect(() => {
      if (!inputs.size || host.demoSourceLinks) return;
      const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
      window.addEventListener('beforeunload', warn);
      return () => window.removeEventListener('beforeunload', warn);
    }, [inputs.size, host.demoSourceLinks]);
    useLayoutEffect(() => {
      const dismiss = () => {
        picker.current = null;
        if (document.hidden) { setMenu(null); stop(); }
      };
      document.addEventListener('visibilitychange', dismiss);
      return () => { picker.current = null; document.removeEventListener('visibilitychange', dismiss); };
    }, [activeId, disabled, host.attachments, stop]);
    useEffect(() => { setEditConflict(false); }, [activeId, draft]);
    const saveScroll = useCallback(() => {
      if (activeId && thread.current) scrollPositions.current.set(activeId, { top: thread.current.scrollTop, follow: follow.current });
    }, [activeId]);
    const followLatest = useCallback(() => { follow.current = true; requestFollow.current?.(); }, []);
    const pauseFollowing = (element: HTMLDivElement) => {
      if (element.scrollHeight <= element.clientHeight) return;
      follow.current = false;
      cancelAnimationFrame(followingFrame.current);
      followingFrame.current = 0;
      setAtBottom(false);
      saveScroll();
    };
    const trackScroll = (element: HTMLDivElement) => {
      const top = element.scrollTop, previous = lastScrollTop.current;
      if (top === previous) return;
      lastScrollTop.current = top;
      // An upward move takes over immediately, even close to the latest reply.
      // While reading above it, only reaching the bottom resumes following.
      if (element.scrollHeight - top - element.clientHeight <= 1 && (top > previous || follow.current)) {
        follow.current = true;
        setAtBottom(true);
        saveScroll();
      } else pauseFollowing(element);
    };
    useLayoutEffect(() => {
      const element = thread.current;
      if (!element) return;
      const position = activeId ? scrollPositions.current.get(activeId) : undefined;
      const restoredTop = position && !position.follow ? position.top : element.scrollHeight;
      follow.current = position?.follow ?? true;
      element.scrollTop = activeId ? restoredTop : 0;
      lastScrollTop.current = element.scrollTop;
      setAtBottom(follow.current);
    }, [activeId]);
    useEffect(() => {
      if (!thread.current) return;
      const element = thread.current;
      const advance = () => {
        followingFrame.current = 0;
        if (!follow.current) return;
        const target = Math.max(0, element.scrollHeight - element.clientHeight);
        const distance = target - element.scrollTop;
        element.scrollTop = Math.abs(distance) <= 2 || reducedMotion ? target : element.scrollTop + distance * .3;
        lastScrollTop.current = element.scrollTop;
        saveScroll();
        if (Math.abs(target - element.scrollTop) > 1) schedule();
        else setAtBottom(true);
      };
      const schedule = () => { if (follow.current && !followingFrame.current) followingFrame.current = requestAnimationFrame(advance); };
      requestFollow.current = schedule;
      const observer = new ResizeObserver(schedule);
      const column = element.firstElementChild;
      if (column) observer.observe(column);
      observer.observe(element);
      return () => { observer.disconnect(); cancelAnimationFrame(followingFrame.current); followingFrame.current = 0; requestFollow.current = null; };
    }, [activeId, reducedMotion, saveScroll]);

    const run = useCallback(async (targetChat: ChatConversation, parent: string, context: AiChatMessage[], chosenModel: ChatModel) => {
      if (flight.current) return false;
      const abort = new AbortController(), id = uid();
      // Bind cancellation to the store that accepted this reply, even if a
      // parent supplies a new dispatch function on its next render.
      const cancel = () => {
        abort.abort();
        mutate(targetChat.id, value => {
          const node = value.nodes.find(item => item.id === id);
          return node?.status === 'thinking' || node?.status === 'streaming' ? updateNode(value, id, { status: 'stopped' }) : value;
        });
      };
      const pending = { chatId: targetChat.id, cancel };
      flight.current = pending;
      const ownsReply = () => flight.current === pending && !abort.signal.aborted;
      const markPending = (message: string) => {
        mutate(targetChat.id, value => {
          const node = value.nodes.find(item => item.id === id);
          return node ? updateNode(value, id, applyEvent(node, { type: 'pending', message })) : value;
        });
        setAnnouncement(message);
      };
      const displayModel = host?.pendingReplyModel ?? chosenModel;
      mutate(targetChat.id, value => appendNode(value, { id, parent, role: 'assistant', content: '', model: displayModel, status: 'thinking', tools: [], sources: [] }));
      setBusy(true);
      setAnnouncement(host?.pendingReplyModel ? displayModel.name : `${chosenModel.name} is replying`);
      followLatest();
      let endedWithStatus = false, receivedText = false;
      try {
        host?.onReplyStarted?.(targetChat.id, id);
        for await (const event of respond(context, { signal: abort.signal, model: chosenModel, chatId: targetChat.id })) {
          if (!ownsReply()) return false;
          // Only the fictional demo supplies scripted progress in these events.
          if (!host.demoSourceLinks && (event.type === 'reasoning' || event.type === 'reasoning-end')) continue;
          if (event.type === 'text' && event.delta.trim()) receivedText = true;
          mutate(targetChat.id, value => {
            const message = value.nodes.find(node => node.id === id);
            return message ? updateNode(value, id, applyEvent(message, event)) : value;
          });
          if (event.type === 'error' || event.type === 'pending') {
            setAnnouncement(event.message); endedWithStatus = true; break;
          }
        }
        if (!ownsReply() || endedWithStatus) return false;
        if (!receivedText) {
          const notice = host.language === 'en-US' ? 'No reply received. Check the original task.' : '未收到回复，请核对原任务。';
          markPending(notice);
          return false;
        }
        mutate(targetChat.id, value => updateNode(value, id, { status: 'done' }));
        setAnnouncement(`Reply finished`);
        return true;
      } catch {
        if (!ownsReply()) return false;
        // A transport exception cannot settle the submission or prove a failure.
        const notice = host.demoSourceLinks
          ? host.language === 'en-US' ? 'Demo interrupted. Replay the example.' : '演示已中断，请重新演示。'
          : host.language === 'en-US' ? 'Reply interrupted. Check the original task before sending again.' : '回复中断，请先核对原任务再发送。';
        markPending(notice);
        return false;
      } finally {
        if (flight.current === pending) { flight.current = null; setBusy(false); }
      }
    }, [mutate, respond, host.language, host.demoSourceLinks, host?.onReplyStarted, host?.pendingReplyModel, followLatest]);
    const send = (prompt?: string) => {
      const text = prompt ?? draft, filesToSend = prompt === undefined ? attachments : [];
      if (disabled || document.hidden || !liveComposer.current.mounted || liveComposer.current.activeId !== activeId
        || flight.current || (!text.trim() && !filesToSend.length) || model.disabled || store && !chat
        || host.maxInputLength !== undefined && text.length > host.maxInputLength || !host.canSend(text)) return;
      const target = chat ?? fromMessages(uid(), text.trim().slice(0, 42) || 'Attachments', []);
      if (!chat) {
        setChats(previous => [target, ...previous]); setActiveId(target.id);
        if (prompt === undefined && inputs.has(activeId)) setInputs(previous => {
          const next = new Map(previous); next.delete(activeId); next.set(target.id, input); return next;
        });
      }
      const path = messages;
      const user: ChatNode = { id: uid(), role: 'user', parent: path.at(-1)?.id ?? ROOT,
        content: host?.preserveInput ? text : text.trim(), attachments: filesToSend };
      mutate(target.id, value => appendNode(value, user));
      const retain = host.composer?.retainUntilReply ?? !host.demoSourceLinks, hostSettles = host?.composer?.settlement === 'host';
      // Panel commands have their own text. They never consume the draft.
      const settle = () => {
        if (prompt !== undefined) return;
        const current = liveComposer.current;
        if (host.composer && !hostSettles && current.mounted && current.activeId === target.id && current.draft === text) current.setDraft('');
        if (input !== emptyInput) setInputs(previous => {
          const entry = previous.get(target.id);
          if (!entry) return previous;
          const next = new Map(previous);
          if (entry === input) next.delete(target.id);
          else if (filesToSend.length) {
            const remaining = entry.attachments.filter(file => !filesToSend.includes(file));
            if (entry.text || remaining.length) next.set(target.id, { ...entry, attachments: remaining });
            else next.delete(target.id);
          } else return previous;
          return next;
        });
      };
      if (!retain) settle();
      void run(target, user.id, [...path, user], model).then(completed => {
        if (retain && completed && liveComposer.current.mounted) settle();
      });
      if (prompt === undefined) composer.current?.focus();
    };
    const consumedPrompt = useRef<string | null>(null);
    const queuedSend = useRef({ send, queuedPrompt, onQueuedPromptUsed });
    useLayoutEffect(() => { queuedSend.current = { send, queuedPrompt, onQueuedPromptUsed }; });
    useEffect(() => {
      if (!queuedPrompt || queuedPrompt.chatId !== activeId || consumedPrompt.current === queuedPrompt.id) return;
      // Defer until the mount commits. StrictMode's rehearsal cleanup must not
      // abort the only copy of a queued automation demo before it can be retried.
      const frame = requestAnimationFrame(() => {
        const latest = queuedSend.current;
        if (latest.queuedPrompt?.id !== queuedPrompt.id || latest.queuedPrompt.chatId !== activeId) return;
        consumedPrompt.current = queuedPrompt.id;
        latest.send(latest.queuedPrompt.text); latest.onQueuedPromptUsed?.();
      });
      return () => cancelAnimationFrame(frame);
    }, [queuedPrompt?.id, activeId]);
    const copy = useCallback(async (text: string) => {
      try { await navigator.clipboard.writeText(text); setAnnouncement('已复制'); }
      catch { setAnnouncement('Copy unavailable. Select the text and copy it manually.'); }
    }, []);
    // Typing should not invalidate every earlier message. Read the committed
    // composer only on interaction and reject events from a previous chat.
    const chatId = chat?.id;
    const editMessage = useCallback((_message: ChatNode, text: string) => {
      const current = liveComposer.current;
      if (!chatId || !current.mounted || current.activeId !== chatId || disabled || flight.current) return false;
      if (current.draft && current.draft !== text) {
        setEditConflict(true);
        setAnnouncement(host.editAsDraft?.conflict ?? (host.language === 'en-US' ? 'Keep or clear the current draft first.' : '请先处理当前草稿。'));
        composer.current?.focus();
        return false;
      }
      setEditConflict(false);
      current.setDraft(text);
      composer.current?.focus();
      return true;
    }, [chatId, disabled, host.editAsDraft?.conflict, host.language]);
    const retry = useCallback((message: ChatNode) => {
      if (disabled || flight.current || liveComposer.current.activeId !== chatId) return;
      host.onRetry?.(message.id);
    }, [chatId, disabled, host.onRetry]);
    const pickVersion = useCallback((message: ChatNode) => {
      if (!chatId || liveComposer.current.activeId !== chatId) return;
      stop(); mutate(chatId, value => ({ ...value, choices: { ...value.choices, [message.parent]: message.id } }));
      setAnnouncement('已切换消息版本');
    }, [chatId, mutate, stop]);
    const feedback = useCallback((message: ChatNode, value: 'up' | 'down') => {
      if (!chatId || liveComposer.current.activeId !== chatId) return;
      const next = message.feedback === value ? null : value;
      mutate(chatId, item => updateNode(item, message.id, { feedback: next }));
      onFeedback?.(message, next);
      setAnnouncement(onFeedback ? 'Feedback recorded' : '评价已保存在本地');
    }, [chatId, mutate, onFeedback]);
    const switchChat = (id: string | null) => {
      setMenu(null);
      if (id && id === activeId) return;
      saveScroll();
      stop();
      setActiveId(id);
      setAnnouncement(id ? 'Conversation opened' : '新对话');
      if (!id) onNewChat?.();
      composer.current?.focus();
    };
    const closeMenu = () => { const trigger = menu === 'chats' ? chatsButton : modelsButton; setMenu(null); trigger.current?.focus(); };
    const english = host?.language === 'en-US';
    const text = (zh: string, en: string) => english ? en : zh;
    const turns = useMemo(() => messages.map(message => {
      const siblings = versions[message.role].get(message.parent)!;
      return <MessageTurn key={message.id} message={message} siblings={siblings.length > 1 ? siblings : noVersions}
        onVersion={pickVersion} onEdit={editMessage} onRetry={host.onRetry ? retry : undefined} onCopy={copy} onFeedback={feedback}
        busy={busy || disabled} hosted readOnly={host.readOnly} english={english} links={host.demoSourceLinks ? 'sources' : 'none'}
        editDraftLabel={host.editAsDraft?.label} originalReplyLabel={host.originalReplyLabel} renderText={host.renderText} />;
    }), [messages, versions, pickVersion, editMessage, host.onRetry, retry, copy, feedback, busy, disabled, host.readOnly, english,
      host.demoSourceLinks, host.editAsDraft?.label, host.originalReplyLabel, host.renderText]);
    const hostedEmpty = () => host?.emptyState?.({ hasDraft: Boolean(draft || attachments.length), disabled: disabled || busy,
      fill: value => {
        if (disabled || busy || liveComposer.current.activeId !== activeId || liveComposer.current.draft || attachments.length || !value.trim()) return;
        changeDraft(value); composer.current?.focus();
      }, send: value => { if (!disabled && !busy && !liveComposer.current.draft && !attachments.length) send(value); } });
    return <section ref={root} className={`ai-chat ${className}`} aria-label="AI chat" style={style} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); if (menu) closeMenu(); else if (busy) stopFromControl(); }
    }}>
      {host?.header !== false && <header className="chat-header">
        <div className="chat-menu-anchor" data-chat-menu="chats"><button ref={chatsButton} className="chat-title-button" aria-label={`最近对话，当前：${chat?.title ?? '新对话'}`} aria-expanded={menu === 'chats'} aria-haspopup="menu" aria-controls={menu === 'chats' ? menuId : undefined} onClick={() => { if (menu !== 'chats') host?.onHistory?.(); setMenu(menu === 'chats' ? null : 'chats'); }}><span>{chat?.title ?? '新对话'}</span><ChevronDown size={13} /></button>
          {menu === 'chats' && <div id={menuId} className="chat-menu chat-history-menu" role="menu" aria-label="最近对话" onKeyDown={menuKeys}>
            <button role="menuitem" onClick={() => switchChat(null)}><SquarePen size={16} />新对话</button>
            <div className="chat-menu-divider" role="separator" />
            {historyGroups.map(([group, rows]) => <div role="group" aria-label={group} key={group}>
              <span className="chat-menu-label">{group}</span>
              {rows.map(item => <button type="button" key={item.id} role="menuitemradio" aria-checked={item.id === activeId} onClick={() => switchChat(item.id)}>
                <span>{item.title}</span>{item.id === activeId && <Check size={14} />}
              </button>)}
            </div>)}
          </div>}
        </div>
        <div className="chat-header-end">{headerActions}<button className="chat-icon" aria-label="新对话" title="新对话" onClick={() => switchChat(null)}><SquarePen size={18} /></button></div>
      </header>}
      <div className="chat-thread-wrap"><div ref={thread} className="chat-thread" role="region" aria-label={text('对话记录', 'Conversation history')} tabIndex={0}
        onWheel={event => { if (event.deltaY < 0 && !event.ctrlKey) pauseFollowing(event.currentTarget); }}
        onTouchMove={event => pauseFollowing(event.currentTarget)} onKeyDown={event => {
          if (event.target === event.currentTarget && (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || event.key === ' ' && event.shiftKey))
            pauseFollowing(event.currentTarget);
        }} onScroll={event => trackScroll(event.currentTarget)}>
        <div className="chat-column" key={activeId ?? 'empty'}>{turns.length ? turns
        : hostedEmpty() ?? <div className="chat-empty"><h2>{greeting}</h2><div className="chat-suggestions">{suggestions.slice(0, 3).map(suggestion => <button key={suggestion.label}
          disabled={disabled || busy || Boolean(draft || attachments.length)} onClick={() => {
            if (!disabled && !busy && !liveComposer.current.draft && liveComposer.current.activeId === activeId && !attachments.length) {
              changeDraft(suggestion.prompt ?? suggestion.label); composer.current?.focus();
            }
          }}>{suggestion.icon === 'database' ? <Database size={17} /> : suggestion.icon === 'search' ? <Search size={17} /> : <Zap size={17} />}<span>{suggestion.label}</span><ArrowUp size={14} /></button>)}</div></div>}</div></div>
        {!atBottom && messages.length > 0 && <button className="chat-jump" aria-label={text('回到最新消息', 'Jump to latest message')} onClick={followLatest}><ArrowDown size={16} /></button>}
      </div>
      <div className="chat-composer-wrap"><form className="chat-composer" onSubmit={event => { event.preventDefault(); send(); }}>
        {host?.composerContext && <div className="chat-composer-context">{host.composerContext}</div>}
        {host?.composerControls}
        {!!attachments.length && <div className="chat-attachments">{attachments.map(file => <span key={file.id} className="chat-file">{file.preview ? <img src={file.preview} alt="" /> : <FileText size={16} />}<span>{file.name}</span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => setAttachments(previous => previous.filter(item => item.id !== file.id))}><X size={13} /></button></span>)}</div>}
        <div className="chat-input-row"><textarea ref={composer} rows={2} disabled={disabled} aria-invalid={tooLong || undefined} aria-label={text('消息', 'Message')} placeholder={placeholder} value={draft} onChange={event => { changeDraft(event.target.value); }} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
        }} /></div><div className="chat-composer-toolbar"><button type="button" className="chat-icon" aria-label={text('添加附件', 'Add attachments')}
          title={host.attachments !== true ? text('此对话暂不支持附件', 'Attachments unavailable in this conversation') : text('附件仅保存在本地', 'Attachments stay on this device')}
          disabled={disabled || host.attachments !== true} onClick={() => { picker.current = files.current; picker.current?.click(); }}><Plus size={20} /></button><span className="chat-composer-scope">{host.scope}</span><div className="chat-composer-end"><div className="chat-menu-anchor" data-chat-menu="models"><button type="button" ref={modelsButton} className="chat-model-button" aria-label={text(`模型：${model.name}`, `Model: ${model.name}`)} aria-expanded={menu === 'models'} aria-haspopup="menu" aria-controls={menu === 'models' ? menuId : undefined} onClick={() => { if (menu !== 'models') host?.onModelMenuOpen?.(); setMenu(menu === 'models' ? null : 'models'); }}><ModelMark model={model} /><span>{model.name}</span><ChevronDown size={12} /></button>
          {menu === 'models' && <div ref={modelPopup} id={menuId} className="chat-menu chat-model-menu" role="menu" tabIndex={-1} aria-label="模型"
            onKeyDown={menuKeys} onFocusCapture={() => { modelFocus.current = true; }}
            onBlurCapture={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) modelFocus.current = false; }}>
            <span className="chat-menu-label">{host?.modelMenu ?? '选择模型 · 本地演示'}</span>{availableModels.map(item => <button type="button" key={item.id} role="menuitemradio" disabled={host?.modelLocked || item.disabled} aria-checked={item.id === model.id} onClick={() => {
            if (host?.modelLocked || item.disabled || onModelChange?.(item) === false) return;
            if (host?.selectedModel === undefined) setModel(item);
            setMenu(null); setAnnouncement(`${item.name} selected`); modelsButton.current?.focus();
          }}><ModelMark model={item} /><span><strong>{item.name}</strong><small>{item.note}</small></span>{item.id === model.id && <Check size={14} />}</button>)}{host?.modelActions}</div>}
        </div><button className="chat-send" type={busy ? 'button' : 'submit'} aria-label={busy ? text('停止回复', 'Stop reply') : text('发送消息', 'Send message')} disabled={disabled || (!busy && (tooLong || model.disabled || (!draft.trim() && !attachments.length) || Boolean(host?.sendAvailable && !host.sendAvailable(draft))))} onClick={busy ? stopFromControl : undefined}>{busy ? <Square size={13} fill="currentColor" /> : <ArrowUp size={18} />}</button></div></div>
        <input ref={files} type="file" multiple className="sr-only" disabled={disabled || host.attachments !== true} tabIndex={-1} aria-label="Choose attachments" onChange={event => {
          const valid = event.currentTarget === picker.current && event.currentTarget === files.current;
          picker.current = null;
          if (!valid || disabled || !host.attachments || document.hidden) { event.currentTarget.value = ''; return; }
          const picked = [...(event.target.files ?? [])].map(file => {
            const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
            if (preview) objectUrls.current.push(preview);
            return { id: uid(), name: file.name, size: file.size, type: file.type, preview };
          });
          setAttachments(previous => [...previous, ...picked]); event.target.value = ''; setAnnouncement('Files attached locally. Nothing uploaded.');
        }} />
      </form><div className="chat-notice" role="status">{tooLong
        ? text('输入已超过 ' + host.maxInputLength + ' 字符，请缩短后再发送。', 'Shorten the message to ' + host.maxInputLength + ' characters before sending.')
        : editConflict && host?.editAsDraft ? host.editAsDraft.conflict
        : host.notice}</div></div>
      <div className="sr-only" role="status" aria-live="polite">{announcement}</div>
    </section>;
  }

  return AiChat;
}

export const AgentChat = createAgentChat();

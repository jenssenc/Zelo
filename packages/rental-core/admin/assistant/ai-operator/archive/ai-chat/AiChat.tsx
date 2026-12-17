import { usePrefersReducedMotion } from '@/lib/usePrefersReducedMotion';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Dispatch, type SetStateAction } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Database, FileText, Plus, Pencil, RotateCcw, Search, Sparkles, Square, SquarePen, ThumbsDown, ThumbsUp, X, AlertCircle, Zap } from 'lucide-react';
import { ChatMarkdown, type ChatContentLinks } from './ChatMarkdown';
import { ToolCall } from './ToolCall';
import { BrandMark } from '../shared/BrandMark';
import { appendNode, applyEvent, fromMessages, ROOT, uid, updateNode, visibleMessages, type AiChatHistoryItem, type AiChatMessage, type ChatAttachment, type ChatConversation, type ChatModel, type ChatNode, type ChatRespond } from './chat-state';
import { demoHistory, demoModels, makeDemoChats, sampleResponder } from './chat-demo';
import './chat.css';

export type { AiChatHistoryItem, AiChatMessage, ChatAttachment, ChatModel, ChatRespond, ChatSource, ChatStreamEvent, ChatTool } from './chat-state';
export { sampleResponder } from './chat-demo';
export type ChatSuggestion = { label: string; prompt?: string; icon?: 'database' | 'timer' | 'activity' | 'search' };
type ReadingAnchor = { key: string; offset: number };
export type ChatReadingPosition = { top: number; follow: boolean; anchor?: ReadingAnchor; seenReply?: string };
type ReplyFocus = { nodeId: string; current(): boolean; finish(): void; acceptsRestoredFocus?(element: Element | null): boolean };
export type AiChatProps = {
  respond?: ChatRespond; initialMessages?: AiChatMessage[]; history?: AiChatHistoryItem[];
  models?: ChatModel[]; defaultModel?: string; title?: string; autoPlay?: boolean;
  suggestions?: ChatSuggestion[]; greeting?: string; placeholder?: string;
  onFeedback?: (message: AiChatMessage, value: 'up' | 'down' | null) => void;
  onModelChange?: (model: ChatModel) => boolean | void; onNewChat?: () => void;
  className?: string; style?: CSSProperties;
  store?: { chats: ChatConversation[]; setChats: Dispatch<SetStateAction<ChatConversation[]>>; activeId: string; objectUrls?: { current: string[] }; setActiveId: (id: string) => void };
  headerActions?: ReactNode; disabled?: boolean;
  /** Business hosts supply real transport labels and keep unsupported uploads/model choice closed. */
  host?: { scope: string; notice: string; modelMenu: string; attachments?: boolean; modelLocked?: boolean;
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
    composer?: { value: string; onChange(value: string): void; retainUntilReply?: boolean };
    editAsDraft?: { label: string; conflict: string; accept?(message: AiChatMessage): boolean };
    originalReplyLabel?: string;
    /** A declared reader can leave a particular reply without a read action. */
    readReplyLabel?(nodeId: string): string | undefined;
    canCopyMessage?(message: AiChatMessage): boolean;
    readingPosition?: { scope: string; read(): ChatReadingPosition | undefined; write(value: ChatReadingPosition): void };
    readingKey?(nodeId: string): string | undefined;
    /** Only a verified reply in this reading partition, never provisional text. */
    verifiedReply?: { nodeId: string; key: string; current(): boolean; action(jump: () => void): ReactNode };
    receptionLabels?: { stop: string; stopped: string; latest: string };
    focusReply?: ReplyFocus;
    /** Enables only the source references supplied by the fixed demo responder. */
    demoSourceLinks?: true;
    /** 共享导航拥有历史和新建；只读回放禁用会改变消息的控件。 */
    header?: false; readOnly?: boolean;
    /** Render-time availability is pure; canSend may explain a rejected click. */
    sendAvailable?(text: string): boolean;
    canSend?(text: string): boolean; onHistory?(): void; onStop?(): void; onRetry?(nodeId: string): void;
    receptionActive?: boolean;
    onReplyStarted?(chatId: string, nodeId: string, inputNodeId?: string): void;
    renderText?(message: AiChatMessage, body: ReactNode): ReactNode };
  historyConversationIds?: readonly string[];
  queuedPrompt?: { id: string; text: string; chatId: string } | null;
  onQueuedPromptUsed?: () => void;
};
type ActiveReply = { abort: AbortController; chatId: string; nodeId: string };
const messageRows = (element: HTMLDivElement) => element.querySelectorAll<HTMLElement>('.chat-column > article[data-chat-node]');
const rowKey = (row: HTMLElement) => row.dataset.chatReadingKey ?? row.dataset.chatNode!;
const viewportTop = (element: HTMLDivElement) => element.getBoundingClientRect().top + element.clientTop;

function visibleReadingAnchor(element: HTMLDivElement): ReadingAnchor | undefined {
  const top = viewportTop(element), bottom = top + element.clientHeight;
  let first: ReadingAnchor | undefined;
  for (const row of messageRows(element)) {
    const bounds = row.getBoundingClientRect();
    if (bounds.bottom <= top || bounds.top >= bottom) continue;
    const anchor = { key: rowKey(row), offset: bounds.top - top };
    if (row.dataset.chatReadingKey) return anchor;
    first ??= anchor;
  }
  return first;
}

const defaultSuggestions: ChatSuggestion[] = [
  { label: 'Plan a schema change', prompt: 'How can we safely change a database schema?', icon: 'database' },
  { label: 'Prepare a release', prompt: 'Help me prepare a release checklist.', icon: 'activity' },
  { label: 'Explore an idea', prompt: 'Help me turn a new product idea into a small first version.', icon: 'search' },
];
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
  busy, hosted = false, readOnly = false, links, editDraftLabel, originalReplyLabel, retryAvailable = true, readingKey, stoppedLabel, renderText }: {
  message: ChatNode; siblings: ChatNode[]; onVersion: (message: ChatNode) => void; onEdit: (message: ChatNode, text: string) => boolean;
  onRetry: (message: ChatNode) => void; onCopy: (text: string) => void; onFeedback: (message: ChatNode, value: 'up' | 'down') => void; busy: boolean; hosted?: boolean;
  links: ChatContentLinks; editDraftLabel?: string; originalReplyLabel?: string;
  retryAvailable?: boolean; readingKey?: string; stoppedLabel?: string;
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
  const summaryLabel = message.status === 'thinking' && !message.thoughtFor ? '整理资料中'
    : hosted && message.thoughtFor === undefined ? '执行摘要' : `执行摘要 · ${message.thoughtFor ?? 1}秒`;
  const body = <ChatMarkdown content={message.content} sources={message.sources} streaming={message.status === 'streaming'}
    onCopy={onCopy} visibleText={hosted} links={links} />;
  const saveEdit = () => { if (!busy && edit.trim() && onEdit(message, edit.trim())) setEditing(false); };
  const openEdit = () => {
    if (editDraftLabel) { onEdit(message, message.content); return; }
    setEdit(message.content); setEditing(true);
  };
  return <article className={`chat-turn is-${message.role}`} data-chat-node={message.id} data-chat-reading-key={readingKey} tabIndex={hosted ? -1 : undefined}
    aria-label={message.role === 'user' ? '我的消息' : `${message.model?.name ?? '助手'} 回复`} aria-busy={streaming}>
    {editing ? <div className="chat-edit"><textarea aria-label="编辑消息" autoFocus value={edit} onChange={event => setEdit(event.target.value)} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); cancelEdit(); }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); saveEdit(); }
    }} /><div><button onClick={cancelEdit}>取消</button><button onClick={saveEdit} disabled={busy || !edit.trim()}>保存并发送</button></div></div> : <>
      {message.role === 'user' ? <div className="chat-user-body"><div className="chat-bubble"><ChatMarkdown content={message.content} onCopy={onCopy} links={hosted ? 'none' : 'web'} />
        {!message.content && message.notice && <p className="chat-state-label">{message.notice}</p>}
        {!!message.attachments?.length && <div className="chat-attachments">{message.attachments.map(file => <span className="chat-file" key={file.id}>{file.preview ? <img src={file.preview} alt="" /> : <FileText size={15} />}<span>{file.name}</span></span>)}</div>}
      </div></div> : <div className="chat-assistant-body">
        <div className="chat-reasoning"><ModelMark model={message.model} /><Fold label={summaryLabel} busy={message.status === 'thinking' && !message.thoughtFor}><p>{message.reasoning || (hosted ? '任务步骤与事实来源见工作区。' : '正在整理本地示例…')}</p></Fold></div>
        {!!message.tools?.length && <div className="chat-tools">{message.tools.map(tool => <ToolCall key={tool.id} tool={tool} linkSources={links !== 'none'} />)}</div>}
        {renderText ? renderText(message, body) : body}
        {message.status === 'stopped' && <p className="chat-state-label">{stoppedLabel ?? (hosted ? '已停止接收原回复' : '已停止')}</p>}
        {message.status === 'pending' && <p className="chat-state-label" role="status">{message.notice}</p>}
        {message.status === 'error' && <div className="chat-error" role="alert"><AlertCircle size={16} /><div><strong>回复失败</strong><p>{message.error}</p>
          {!readOnly && retryAvailable && <button disabled={busy} onClick={() => onRetry(message)}>{originalReplyLabel ?? '重试'}</button>}</div></div>}
      </div>}
      <div className="chat-turn-actions">
        {siblings.length > 1 && <div className="chat-versions" role="group" aria-label={`Version ${index + 1} of ${siblings.length}`}><button aria-label="上一版本" disabled={index === 0 || busy} onClick={() => onVersion(siblings[index - 1])}><ChevronLeft size={13} /></button><span>{index + 1} / {siblings.length}</span><button aria-label="下一版本" disabled={index === siblings.length - 1 || busy} onClick={() => onVersion(siblings[index + 1])}><ChevronRight size={13} /></button></div>}
        {!streaming && <>{message.content && <button aria-label={message.role === 'user' ? '复制消息' : '复制回复'} title="复制" onClick={() => onCopy(message.content)}><Copy size={14} /></button>}
          {!readOnly && (message.role === 'user' ? (!message.content && message.notice ? null : <button ref={editButton} aria-label={editDraftLabel ?? '编辑消息'} title={editDraftLabel ?? '编辑'} disabled={busy} onClick={openEdit}><Pencil size={14} /></button>)
            : <>{retryAvailable && message.status !== 'error' && <button aria-label={originalReplyLabel ?? '重试回复'} title={originalReplyLabel ?? '重试'} disabled={busy} onClick={() => onRetry(message)}><RotateCcw size={14} /></button>}<button aria-label="有帮助" title="有帮助" aria-pressed={message.feedback === 'up'} onClick={() => onFeedback(message, 'up')}><ThumbsUp size={14} /></button><button aria-label="无帮助" title="无帮助" aria-pressed={message.feedback === 'down'} onClick={() => onFeedback(message, 'down')}><ThumbsDown size={14} /></button></>)}
        </>}
      </div>
    </>}
  </article>;
});

export function AiChat({ respond, initialMessages, history, models = demoModels, defaultModel, title, autoPlay = !respond && !initialMessages && !history, suggestions = defaultSuggestions, greeting = 'What are we working on?', placeholder = 'Ask anything', onFeedback, onModelChange, onNewChat, className = '', style, store, headerActions, disabled = false, queuedPrompt, onQueuedPromptUsed, historyConversationIds, host }: AiChatProps) {
  const availableModels = models.length ? models : demoModels;
  const [localChats, setLocalChats] = useState<ChatConversation[]>(() => {
    if (initialMessages) return [fromMessages('initial', title ?? 'Conversation', initialMessages), ...(history ?? []).map(item => fromMessages(item.id, item.title, item.messages, item.group))];
    if (respond || history) return (history ?? []).map(item => fromMessages(item.id, item.title, item.messages, item.group));
    const samples = makeDemoChats();
    if (autoPlay) samples[0] = fromMessages(samples[0].id, samples[0].title, demoHistory[0].messages.slice(0, 1), samples[0].group);
    return samples;
  });
  const [localActiveId, setLocalActiveId] = useState<string | null>(() => initialMessages ? 'initial' : respond ? history?.[0]?.id ?? null : (history ?? demoHistory)[0]?.id ?? null);
  const chats = store ? store.chats : localChats;
  const historyChats = historyConversationIds ? chats.filter(chat => historyConversationIds.includes(chat.id)) : chats;
  const setChats = store?.setChats ?? setLocalChats;
  const activeId = store ? store.activeId : localActiveId;
  const setActiveId = (id: string | null) => { if (store) { if (id) store.setActiveId(id); } else setLocalActiveId(id); };
  const reducedMotion = usePrefersReducedMotion();
  const [localModel, setModel] = useState(availableModels.find(item => item.id === defaultModel) ?? availableModels[0]);
  const model = host?.selectedModel === undefined ? localModel
    : availableModels.find(item => item.id === host.selectedModel) ?? availableModels[0];
  useEffect(() => { setModel(previous => availableModels.find(item => item.id === previous.id) ?? availableModels.find(item => item.id === defaultModel) ?? availableModels[0]); }, [models, defaultModel]);
  const [localDraft, setLocalDraft] = useState(''), [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [editConflict, setEditConflict] = useState(false);
  const draft = host?.composer?.value ?? localDraft;
  const setDraft = host?.composer?.onChange ?? setLocalDraft;
  const changeDraft = (value: string) => { setEditConflict(false); setDraft(value); };
  const [menu, setMenu] = useState<'chats' | 'models' | null>(null), [announcement, setAnnouncement] = useState(host?.notice ?? 'Local demo · sample responses');
  const [busy, setBusy] = useState(false), [atBottom, setAtBottom] = useState(true);
  const flight = useRef<ActiveReply | null>(null), root = useRef<HTMLElement>(null), thread = useRef<HTMLDivElement>(null), composer = useRef<HTMLTextAreaElement>(null), files = useRef<HTMLInputElement>(null);
  const chatsButton = useRef<HTMLButtonElement>(null), modelsButton = useRef<HTMLButtonElement>(null);
  const modelPopup = useRef<HTMLDivElement>(null), modelFocus = useRef(false);
  const scrollPositions = useRef(new Map<string, ChatReadingPosition>());
  const parkedReading = useRef<ChatReadingPosition | undefined>(undefined);
  const seenReply = useRef<string | undefined>(undefined);
  const [unread, setUnread] = useState<string>();
  const verifiedReply = host?.verifiedReply;
  const readingPosition = host?.readingPosition, readingScope = readingPosition?.scope ?? activeId;
  const follow = useRef(true), localObjectUrls = useRef<string[]>([]), currentChats = useRef(chats);
  const objectUrls = store?.objectUrls ?? localObjectUrls;
  const followingFrame = useRef(0), lastScrollTop = useRef(0);
  const requestFollow = useRef<(() => void) | null>(null);
  const readingInteraction = useRef(0), focusedReply = useRef<ReplyFocus | undefined>(undefined);
  const playback = useRef(false);
  const menuId = useId();
  currentChats.current = chats;
  const chat = chats.find(item => item.id === activeId);
  const messages = chat ? visibleMessages(chat) : [];
  const mutate = useCallback((id: string, update: (value: ChatConversation) => ChatConversation) => setChats(previous => previous.map(value => value.id === id ? update(value) : value)), []);
  const cancelReply = useCallback(() => {
    playback.current = false;
    const reply = flight.current;
    if (!reply) return false;
    // Invalidate this response before aborting its transport. A late iterator
    // must not alter a replacement reply or another conversation's node.
    flight.current = null; reply.abort.abort();
    mutate(reply.chatId, chat => {
      const node = chat.nodes.find(item => item.id === reply.nodeId);
      return node?.status === 'thinking' || node?.status === 'streaming' ? updateNode(chat, reply.nodeId, { status: 'stopped' }) : chat;
    });
    return true;
  }, [mutate]);
  const stop = () => { if (cancelReply()) setAnnouncement('回复已停止'); setBusy(false); };
  const stopFromControl = () => {
    if (flight.current) { stop(); host?.onStop?.(); }
    else if (host?.receptionActive) host.onStop?.();
  };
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
  useEffect(() => { if (!host?.composer) setLocalDraft(''); setAttachments([]); setMenu(null); }, [activeId]);
  useEffect(() => { setEditConflict(false); }, [activeId, draft]);
  const saveScroll = useCallback(() => {
    const element = thread.current;
    if (!readingScope || !element) return;
    const value = { top: element.scrollTop, follow: follow.current, seenReply: seenReply.current,
      anchor: readingPosition && !follow.current ? visibleReadingAnchor(element) : undefined };
    parkedReading.current = readingPosition && !value.follow ? value : undefined;
    if (readingPosition) readingPosition.write(value);
    else scrollPositions.current.set(readingScope, value);
  }, [readingScope, readingPosition]);
  const restoreParkedReading = useCallback((element: HTMLDivElement) => {
    const position = parkedReading.current;
    if (!position || !element.clientHeight || document.hidden) return;
    const maximum = Math.max(0, element.scrollHeight - element.clientHeight);
    // An intentional scroll can arrive before its event. Only layout clamping
    // is safe to undo here. Keep the stored position while its row is absent.
    if (element.scrollTop !== lastScrollTop.current && (element.scrollTop !== maximum || maximum >= lastScrollTop.current)) return;
    const anchor = position.anchor;
    const row = anchor && Array.from(messageRows(element)).find(item => rowKey(item) === anchor.key || item.dataset.chatNode === anchor.key);
    let top = position.top;
    if (row && anchor) {
      const bounds = row.getBoundingClientRect();
      const offset = anchor.offset > -bounds.height && anchor.offset < element.clientHeight ? anchor.offset : 0;
      top = element.scrollTop + bounds.top - viewportTop(element) - offset;
    }
    const target = Math.max(0, Math.min(maximum, top));
    if (Math.abs(target - element.scrollTop) > 0.5) element.scrollTop = target;
    lastScrollTop.current = element.scrollTop;
  }, []);
  const followLatest = useCallback(() => {
    follow.current = true;
    setUnread(undefined);
    saveScroll();
    requestFollow.current?.();
  }, [saveScroll]);
  const pauseFollowing = (element: HTMLDivElement) => {
    if (element.scrollHeight <= element.clientHeight) return;
    if (follow.current) seenReply.current = verifiedReply?.key;
    follow.current = false;
    cancelAnimationFrame(followingFrame.current);
    followingFrame.current = 0;
    setAtBottom(false);
    saveScroll();
  };
  const replyRow = (element: HTMLDivElement) => verifiedReply && Array.from(messageRows(element))
    .find(row => row.dataset.chatNode === verifiedReply.nodeId);
  const observeReply = (element: HTMLDivElement) => {
    if (!verifiedReply || follow.current || verifiedReply.key === seenReply.current) {
      setUnread(undefined);
      return;
    }
    const row = replyRow(element);
    if (!row || document.hidden || !element.clientHeight || row.closest('[hidden], [inert]') || !verifiedReply.current()) {
      setUnread(undefined);
      return;
    }
    const offset = row.getBoundingClientRect().top - viewportTop(element);
    if (offset >= 0 && offset < element.clientHeight) {
      seenReply.current = verifiedReply.key;
      setUnread(undefined);
      saveScroll();
    } else setUnread(verifiedReply.key);
  };
  const jumpToUnread = () => {
    const element = thread.current, row = element && replyRow(element);
    if (!element || !row || !verifiedReply || unread !== verifiedReply.key || !verifiedReply.current()
      || document.hidden || !element.clientHeight || row.closest('[hidden], [inert]')) return;
    row.focus({ preventScroll: true });
    element.scrollTop += row.getBoundingClientRect().top - viewportTop(element);
    lastScrollTop.current = element.scrollTop;
    seenReply.current = verifiedReply.key;
    setUnread(undefined);
    follow.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 1;
    setAtBottom(follow.current);
    saveScroll();
  };
  const trackScroll = (element: HTMLDivElement) => {
    const top = element.scrollTop, previous = lastScrollTop.current;
    if (top === previous) return;
    lastScrollTop.current = top;
    if (parkedReading.current && top < previous && top === Math.max(0, element.scrollHeight - element.clientHeight)) return;
    // An upward move takes over immediately, even close to the latest reply.
    // While reading above it, only reaching the bottom resumes following.
    if (element.scrollHeight - top - element.clientHeight <= 1 && (top > previous || follow.current)) {
      follow.current = true;
      setAtBottom(true);
      saveScroll();
    } else pauseFollowing(element);
    observeReply(element);
  };
  useLayoutEffect(() => {
    const element = thread.current;
    if (!element) return;
    const position = readingPosition ? readingPosition.read() : readingScope ? scrollPositions.current.get(readingScope) : undefined;
    const restoredTop = position && !position.follow ? position.top : element.scrollHeight;
    follow.current = position?.follow ?? true;
    seenReply.current = position?.seenReply;
    parkedReading.current = readingPosition && position && !position.follow ? position : undefined;
    element.scrollTop = readingScope ? restoredTop : 0;
    lastScrollTop.current = element.scrollTop;
    setAtBottom(follow.current);
  }, [readingScope, readingPosition]);
  useLayoutEffect(() => { if (thread.current) restoreParkedReading(thread.current); });
  useLayoutEffect(() => {
    const element = thread.current;
    if (!element || !readingPosition) return;
    const update = () => observeReply(element);
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  });
  useLayoutEffect(() => {
    if (!thread.current) return;
    const element = thread.current;
    let observing = true;
    const advance = () => {
      followingFrame.current = 0;
      if (!observing || thread.current !== element || document.hidden) return;
      if (!follow.current) { restoreParkedReading(element); return; }
      const target = Math.max(0, element.scrollHeight - element.clientHeight);
      const distance = target - element.scrollTop;
      element.scrollTop = Math.abs(distance) <= 2 || reducedMotion ? target : element.scrollTop + distance * .3;
      lastScrollTop.current = element.scrollTop;
      saveScroll();
      if (Math.abs(target - element.scrollTop) > 1) schedule();
      else setAtBottom(true);
    };
    const schedule = () => {
      if (observing && (follow.current || parkedReading.current) && !followingFrame.current)
        followingFrame.current = requestAnimationFrame(advance);
    };
    requestFollow.current = schedule;
    const observer = new ResizeObserver(schedule);
    const column = element.firstElementChild;
    if (column) observer.observe(column);
    observer.observe(element);
    const resumeReadingPosition = () => { if (!document.hidden && parkedReading.current) schedule(); };
    document.addEventListener('visibilitychange', resumeReadingPosition);
    return () => {
      observing = false; observer.disconnect(); document.removeEventListener('visibilitychange', resumeReadingPosition);
      cancelAnimationFrame(followingFrame.current); followingFrame.current = 0; requestFollow.current = null;
    };
  }, [activeId, reducedMotion, restoreParkedReading, saveScroll]);
  const replyFocus = host?.focusReply;
  const replyReady = !!replyFocus && messages.some(message => message.id === replyFocus.nodeId);
  useLayoutEffect(() => {
    if (!replyFocus || !replyReady || focusedReply.current === replyFocus) return;
    const element = thread.current;
    const target = Array.from(element?.querySelectorAll<HTMLElement>('article[data-chat-node]') ?? [])
      .find(row => row.dataset.chatNode === replyFocus.nodeId);
    if (!element || !target) return;
    const interaction = readingInteraction.current;
    const frame = requestAnimationFrame(() => {
      if (!replyFocus.current() || thread.current !== element || !target.isConnected) return;
      focusedReply.current = replyFocus;
      const focused = target.ownerDocument.activeElement;
      if (readingInteraction.current === interaction && !target.closest('[hidden], [inert]')
        && (focused === element || focused === target.ownerDocument.body || replyFocus.acceptsRestoredFocus?.(focused))) {
        parkedReading.current = undefined;
        pauseFollowing(element);
        target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest' });
        lastScrollTop.current = element.scrollTop;
        if (!follow.current) saveScroll();
      }
      replyFocus.finish();
    });
    return () => cancelAnimationFrame(frame);
  }, [replyFocus, replyReady]);

  const run = useCallback(async (targetChat: ChatConversation, parent: string, context: AiChatMessage[], chosenModel: ChatModel) => {
    if (flight.current) return false;
    const abort = new AbortController(), id = uid();
    const reply = { abort, chatId: targetChat.id, nodeId: id }; flight.current = reply;
    const ownsReply = () => flight.current === reply && !abort.signal.aborted;
    const displayModel = host?.pendingReplyModel ?? chosenModel;
    mutate(targetChat.id, value => appendNode(value, { id, parent, role: 'assistant', content: '', model: displayModel, status: 'thinking', tools: [], sources: [] }));
    setBusy(true);
    setAnnouncement(host?.pendingReplyModel ? displayModel.name : `${chosenModel.name} is replying${respond ? '' : ' (simulated)'}`);
    followLatest();
    let endedWithStatus = false;
    try {
      const input = context.at(-1);
      host?.onReplyStarted?.(targetChat.id, id, input?.role === 'user' && input.id === parent ? parent : undefined);
      for await (const event of (respond ?? sampleResponder)(context, { signal: abort.signal, model: chosenModel, chatId: targetChat.id })) {
        if (!ownsReply()) return false;
        mutate(targetChat.id, value => {
          const message = value.nodes.find(node => node.id === id);
          return message ? updateNode(value, id, applyEvent(message, event)) : value;
        });
        if (event.type === 'error' || event.type === 'pending') {
          setAnnouncement(event.message); endedWithStatus = true; break;
        }
      }
      if (!ownsReply() || endedWithStatus) return false;
      mutate(targetChat.id, value => updateNode(value, id, { status: 'done' }));
      setAnnouncement(`Reply finished${respond ? '' : ' (simulated)'}`);
      return true;
    } catch (error) {
      if (!ownsReply()) return false;
      mutate(targetChat.id, value => updateNode(value, id, { status: 'error', error: error instanceof Error ? error.message : 'Unable to complete this reply.' }));
      setAnnouncement('Reply failed');
      return false;
    } finally {
      if (flight.current === reply) { flight.current = null; setBusy(false); }
    }
  }, [mutate, respond, host?.onReplyStarted, host?.pendingReplyModel, followLatest]);
  useEffect(() => {
    if (!autoPlay || !root.current) return;
    let played = false;
    const observer = new IntersectionObserver(entries => {
      if (played || !entries.some(entry => entry.isIntersecting)) return;
      played = true; observer.disconnect();
      const opening = currentChats.current.find(value => value.id === activeId);
      const path = opening ? visibleMessages(opening) : [];
      if (opening && path.at(-1)?.role === 'user') {
        playback.current = true;
        void (async () => {
          await run(opening, path.at(-1)!.id, path, model);
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          if (!playback.current) return;
          const current = currentChats.current.find(value => value.id === opening.id);
          const visible = current ? visibleMessages(current) : [];
          const followUp = demoHistory[0].messages[2];
          if (!current || !followUp || visible.at(-1)?.status !== 'done') return;
          const user: ChatNode = { ...followUp, parent: visible.at(-1)!.id };
          const updated = appendNode(current, user);
          mutate(current.id, () => updated);
          await run(updated, user.id, [...visible, user], model);
          playback.current = false;
        })();
      }
    });
    observer.observe(root.current);
    return () => observer.disconnect();
    // Autoplay applies only to the initial conversation, never to a history switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const send = (text = draft) => {
    if (disabled || flight.current || (!text.trim() && !attachments.length) || host?.canSend && !host.canSend(text)) return;
    playback.current = false;
    let target = chat;
    if (!target) { target = fromMessages(uid(), text.trim().slice(0, 42) || 'Attachments', []); setChats(previous => [target!, ...previous]); setActiveId(target.id); }
    const path = visibleMessages(target);
    const user: ChatNode = { id: uid(), role: 'user', parent: path.at(-1)?.id ?? ROOT,
      content: host?.preserveInput ? text : text.trim(), attachments };
    mutate(target.id, value => appendNode(value, user));
    if (!host?.composer?.retainUntilReply) setDraft('');
    setAttachments([]);
    void run(target, user.id, [...path, user], model);
    composer.current?.focus();
  };
  const consumedPrompt = useRef<string | null>(null);
  useEffect(() => {
    if (!queuedPrompt || queuedPrompt.chatId !== activeId || consumedPrompt.current === queuedPrompt.id) return;
    // Defer until the mount commits. StrictMode's rehearsal cleanup must not
    // abort the only copy of a queued automation demo before it can be retried.
    const frame = requestAnimationFrame(() => {
      consumedPrompt.current = queuedPrompt.id;
      send(queuedPrompt.text); onQueuedPromptUsed?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [queuedPrompt?.id, activeId]);
  const copy = useCallback(async (text: string) => {
    try { await navigator.clipboard.writeText(text); setAnnouncement('已复制'); }
    catch { setAnnouncement('Copy unavailable. Select the text and copy it manually.'); }
  }, []);
  const editMessage = (message: ChatNode, text: string) => {
    if (!chat || disabled || flight.current || host?.readOnly) return false;
    if (host?.editAsDraft || host?.canSend && !host.canSend(text)) {
      if ((draft && draft !== text) || host?.editAsDraft?.accept?.(message) === false) {
        if (host?.editAsDraft) { setEditConflict(true); setAnnouncement(host.editAsDraft.conflict); composer.current?.focus(); }
        return false;
      }
      changeDraft(text); composer.current?.focus(); return true;
    }
    playback.current = false;
    const edited: ChatNode = { ...message, id: uid(), content: text };
    const updated = appendNode(chat, edited);
    mutate(chat.id, () => updated);
    const context = visibleMessages(updated);
    void run(updated, edited.id, context, model);
    composer.current?.focus();
    return true;
  };
  const retry = (message: ChatNode) => {
    if (disabled || flight.current || host?.readOnly) return;
    if (host?.readReplyLabel && !host.readReplyLabel(message.id)) return;
    if (host?.onRetry) { host.onRetry(message.id); return; }
    if (host?.readReplyLabel || host?.readingPosition) return;
    playback.current = false;
    if (!chat) return;
    const path = visibleMessages(chat), index = path.findIndex(item => item.id === message.id);
    void run(chat, message.parent, path.slice(0, index), model);
  };
  const pickVersion = (message: ChatNode) => {
    if (!chat) return;
    stop(); mutate(chat.id, value => ({ ...value, choices: { ...value.choices, [message.parent]: message.id } }));
    setAnnouncement('已切换消息版本');
  };
  const feedback = (message: ChatNode, value: 'up' | 'down') => {
    if (!chat) return;
    const next = message.feedback === value ? null : value;
    mutate(chat.id, item => updateNode(item, message.id, { feedback: next }));
    onFeedback?.(message, next);
    setAnnouncement(onFeedback ? 'Feedback recorded' : '评价已保存在本地');
  };
  const switchChat = (id: string | null) => {
    saveScroll(); stop(); setActiveId(id); setMenu(null); setDraft(''); setAttachments([]); setAnnouncement(id ? 'Conversation opened' : '新对话');
    if (!id) onNewChat?.();
    composer.current?.focus();
  };
  const closeMenu = () => { const trigger = menu === 'chats' ? chatsButton : modelsButton; setMenu(null); trigger.current?.focus(); };
  return <section ref={root} className={`ai-chat ${className}`} aria-label="AI chat" style={style}
    onPointerDownCapture={() => { readingInteraction.current++; }} onKeyDownCapture={() => { readingInteraction.current++; }} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); if (menu) closeMenu(); else if (busy || host?.receptionActive) stopFromControl(); }
  }}>
    {host?.header !== false && <header className="chat-header">
      <div className="chat-menu-anchor" data-chat-menu="chats"><button ref={chatsButton} className="chat-title-button" aria-label={`最近对话，当前：${chat?.title ?? '新对话'}`} aria-expanded={menu === 'chats'} aria-haspopup="menu" aria-controls={menu === 'chats' ? menuId : undefined} onClick={() => { if (menu !== 'chats') host?.onHistory?.(); setMenu(menu === 'chats' ? null : 'chats'); }}><span>{chat?.title ?? '新对话'}</span><ChevronDown size={13} /></button>
        {menu === 'chats' && <div id={menuId} className="chat-menu chat-history-menu" role="menu" aria-label="最近对话" onKeyDown={menuKeys}><button role="menuitem" onClick={() => switchChat(null)}><SquarePen size={16} />新对话</button><div className="chat-menu-divider" role="separator" />{[...new Set(historyChats.map(item => item.group ?? '今天'))].map(group => <div role="group" aria-label={group} key={group}><span className="chat-menu-label">{group}</span>{historyChats.filter(item => (item.group ?? '今天') === group).map(item => <button type="button" key={item.id} role="menuitemradio" aria-checked={item.id === activeId} onClick={() => switchChat(item.id)}><span>{item.title}</span>{item.id === activeId && <Check size={14} />}</button>)}</div>)}</div>}
      </div>
      <div className="chat-header-end">{headerActions}<button className="chat-icon" aria-label="新对话" title="新对话" onClick={() => switchChat(null)}><SquarePen size={18} /></button></div>
    </header>}
    <div className="chat-thread-wrap"><div ref={thread} className="chat-thread" role="region" aria-label="对话记录" tabIndex={0}
      onPointerDownCapture={() => { parkedReading.current = undefined; }}
      onWheel={event => {
        readingInteraction.current++;
        if (event.ctrlKey || !event.deltaY) return;
        parkedReading.current = undefined;
        if (event.deltaY < 0) pauseFollowing(event.currentTarget);
      }}
      onTouchMove={event => { readingInteraction.current++; parkedReading.current = undefined; pauseFollowing(event.currentTarget); }} onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        const up = ['ArrowUp', 'PageUp', 'Home'].includes(event.key) || event.key === ' ' && event.shiftKey;
        if (up || ['ArrowDown', 'PageDown', 'End', ' '].includes(event.key)) parkedReading.current = undefined;
        if (up) pauseFollowing(event.currentTarget);
      }} onScroll={event => trackScroll(event.currentTarget)}>
      <div className="chat-column" key={activeId ?? 'empty'}>{messages.length ? messages.map(message => {
        const replyLabel = message.role === 'assistant' ? host?.readReplyLabel?.(message.id) : undefined;
        return <MessageTurn key={message.id} message={message} siblings={chat!.nodes.filter(item => item.parent === message.parent && item.role === message.role)}
          onVersion={pickVersion} onEdit={editMessage} onRetry={retry} onCopy={text => {
            if (!host?.canCopyMessage || host.canCopyMessage(message)) void copy(text);
          }} onFeedback={feedback} busy={busy || disabled} hosted={Boolean(host)} readOnly={host?.readOnly}
          links={!host ? 'web' : host.demoSourceLinks ? 'sources' : 'none'}
          editDraftLabel={host?.editAsDraft?.label} originalReplyLabel={replyLabel ?? host?.originalReplyLabel} stoppedLabel={host?.receptionLabels?.stopped}
          retryAvailable={!host?.readReplyLabel || Boolean(replyLabel)} readingKey={host?.readingKey?.(message.id)} renderText={host?.renderText} />;
      })
      : <div className="chat-empty"><h2>{greeting}</h2><div className="chat-suggestions">{suggestions.slice(0, 3).map(suggestion => <button key={suggestion.label} onClick={() => send(suggestion.prompt ?? suggestion.label)}>{suggestion.icon === 'database' ? <Database size={17} /> : suggestion.icon === 'search' ? <Search size={17} /> : <Zap size={17} />}<span>{suggestion.label}</span><ArrowUp size={14} /></button>)}</div></div>}</div></div>
      {!atBottom && messages.length > 0 && <button className="chat-jump" aria-label={host?.receptionLabels?.latest ?? '回到最新消息'} onClick={followLatest}><ArrowDown size={16} /></button>}
    </div>
    <div className="chat-composer-wrap"><form className="chat-composer" onSubmit={event => { event.preventDefault(); send(); }}>
      {!atBottom && verifiedReply && unread === verifiedReply.key && verifiedReply.action(jumpToUnread)}
      {host?.composerControls}
      {!!attachments.length && <div className="chat-attachments">{attachments.map(file => <span key={file.id} className="chat-file">{file.preview ? <img src={file.preview} alt="" /> : <FileText size={16} />}<span>{file.name}</span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => setAttachments(previous => previous.filter(item => item.id !== file.id))}><X size={13} /></button></span>)}</div>}
      <div className="chat-input-row"><textarea ref={composer} rows={2} disabled={disabled} maxLength={host?.maxInputLength} aria-label="消息" placeholder={placeholder} value={draft} onChange={event => { playback.current = false; changeDraft(event.target.value); }} onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
      }} /></div><div className="chat-composer-toolbar"><button type="button" className="chat-icon" aria-label="添加附件" title="附件仅保存在本地" disabled={disabled || host?.attachments === false} onClick={() => files.current?.click()}><Plus size={20} /></button><span className="chat-composer-scope">{host?.scope ?? '本地演示'}</span><div className="chat-composer-end"><div className="chat-menu-anchor" data-chat-menu="models"><button type="button" ref={modelsButton} className="chat-model-button" aria-label={`模型：${model.name}`} aria-expanded={menu === 'models'} aria-haspopup="menu" aria-controls={menu === 'models' ? menuId : undefined} onClick={() => { if (menu !== 'models') host?.onModelMenuOpen?.(); setMenu(menu === 'models' ? null : 'models'); }}><ModelMark model={model} /><span>{model.name}</span><ChevronDown size={12} /></button>
        {menu === 'models' && <div ref={modelPopup} id={menuId} className="chat-menu chat-model-menu" role="menu" tabIndex={-1} aria-label="模型"
          onKeyDown={menuKeys} onFocusCapture={() => { modelFocus.current = true; }}
          onBlurCapture={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) modelFocus.current = false; }}>
          <span className="chat-menu-label">{host?.modelMenu ?? '选择模型 · 本地演示'}</span>{availableModels.map(item => <button type="button" key={item.id} role="menuitemradio" disabled={host?.modelLocked || item.disabled} aria-checked={item.id === model.id} onClick={() => {
          if (host?.modelLocked || item.disabled || onModelChange?.(item) === false) return;
          if (host?.selectedModel === undefined) setModel(item);
          setMenu(null); setAnnouncement(`${item.name} selected`); modelsButton.current?.focus();
        }}><ModelMark model={item} /><span><strong>{item.name}</strong><small>{item.note}</small></span>{item.id === model.id && <Check size={14} />}</button>)}{host?.modelActions}</div>}
      </div><button className="chat-send" type={busy ? 'button' : 'submit'} aria-label={busy ? host?.receptionLabels?.stop ?? '停止回复' : '发送消息'} disabled={disabled || (!busy && ((!draft.trim() && !attachments.length) || Boolean(host?.sendAvailable && !host.sendAvailable(draft))))} onClick={busy ? stopFromControl : undefined}>{busy ? <Square size={13} fill="currentColor" /> : <ArrowUp size={18} />}</button></div></div>
      <input ref={files} type="file" multiple className="sr-only" disabled={disabled || host?.attachments === false} tabIndex={-1} aria-label="Choose attachments" onChange={event => {
        const picked = [...(event.target.files ?? [])].map(file => {
          const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
          if (preview) objectUrls.current.push(preview);
          return { id: uid(), name: file.name, size: file.size, type: file.type, preview };
        });
        setAttachments(previous => [...previous, ...picked]); event.target.value = ''; setAnnouncement('Files attached locally. Nothing uploaded.');
      }} />
    </form><div className="chat-notice">{editConflict && host?.editAsDraft ? host.editAsDraft.conflict
      : host?.notice ?? (disabled ? '请先在插件页启用此能力' : '本地演示 · 未连接模型与业务数据，附件不会上传')}</div></div>
    <div className="sr-only" role="status" aria-live="polite">{announcement}</div>
  </section>;
}

export default AiChat;

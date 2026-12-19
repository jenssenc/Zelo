import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import { Archive, CheckCircle2, Clock3, Info, Mail, RefreshCw, RotateCcw, Undo2 } from 'lucide-react';
import { usePrefersReducedMotion } from '@rental-os/platform-admin/source/lib/usePrefersReducedMotion';
import { useNotificationText } from '@rental-os/platform-admin/notifications';
import { MeasuredHeight } from '../shared/MeasuredHeight';
import './original.css';
import './integration.css';

export type Folder = 'Inbox' | 'Snoozed' | 'Archive';
export type Message = { id: string; sender: string; subject: string; preview: string; body: string; time: string; avatar?: string; icon?: ReactNode; restoreData?: unknown; pending?: boolean; folder: Folder; unread: boolean; category?: string; categoryLabel?: string; tone?: string };
type Exit = { token: number; message: Message; index: number; expanded: boolean };
const folders: Folder[] = ['Inbox','Snoozed','Archive'];
const c = (name: string) => `inbox-triage_${name}`;
const cls = { root:'triage__z3hrA', header:'header__bt71R', title:'titleRow__hhNXV', count:'unreadCount__sJti6', filter:'filter__NszPd', filterDot:'filterDot__xJzbw', tabs:'tabs__fJaJq', tab:'tab__N7_ZW', tabCount:'tabCount__6s5wi', indicator:'tabIndicator__scCXt', list:'list__Ew60P', panel:'panel__7WRkk', message:'message__PUpc_', open:'open__GAX2H', unread:'unread__Yi9cW', row:'row___zfLG', trigger:'trigger__d9cSf', dot:'dot__KE3C_', avatar:'avatar___u3PF', sender:'sender__MmZta', summary:'summary__gAwWj', subject:'subject__nuRkE', preview:'preview___POWC', time:'time__djkIa', quick:'quick__yKPvs', quickButton:'quickButton__TiUa3', detail:'detail__7k8ah', detailInner:'detailInner__5RrOP', actions:'detailActions__hcIWc', kbd:'kbd__PCNRq', empty:'empty__Zf5al', footer:'footer__RZvfS', status:'status__Dy0rb', statusText:'statusText__0hyMA', statusSubject:'statusSubject__D9cJf', hint:'hint__U5dnq', narrow:'hintNarrow__Wj91t', undo:'undo__RYG2j', sr:'srOnly__zCgeE' };
const k = (key: keyof typeof cls) => c(cls[key]);

export function InboxTriage({ messages, onMessageChange, onRestore, emptyText, feedback, renderDetails, renderEmpty, refresh, refreshing, renderCategory, renderUnread }: {
  messages: Message[]; onMessageChange: (message: Message, patch: { folder?: Folder; unread?: boolean }) => void;
  onRestore: (message: Message) => void; emptyText?: string; feedback?: string; renderDetails?: (message: Message) => ReactNode;
  renderEmpty?: (title: string, description: string, action: ReactNode, caughtUp: boolean) => ReactNode;
  refresh?: () => unknown; refreshing?: boolean;
  renderCategory?: (category: string, onChange: (value: string) => void) => ReactNode;
  renderUnread?: (checked: boolean, disabled: boolean, onChange: (value: boolean) => void) => ReactNode;
}) {
  const tr = useNotificationText(), reducedMotion = usePrefersReducedMotion();
  const setMessages = (updater: (previous: Message[]) => Message[]) => { for (const next of updater(messages)) { const prev = messages.find(item => item.id === next.id); if (prev && (prev.folder !== next.folder || prev.unread !== next.unread)) onMessageChange(prev, { folder: next.folder, unread: next.unread }); } };
  const [pendingOnly,setPendingOnly]=useState(false);
  const id=useId(), [folder,setFolder]=useState<Folder>('Inbox'), [unreadOnly,setUnreadOnly]=useState(false), [expanded,setExpanded]=useState<string | null>(null);
  const [last,setLast]=useState<{message:Message; destination:Folder} | null>(null), [exits,setExits]=useState<Exit[]>([]);
  const [indicator,setIndicator]=useState({left:0,width:0});
  const rows=useRef(new Map<string,HTMLButtonElement>()), tabs=useRef(new Map<Folder,HTMLButtonElement>()), tabList=useRef<HTMLDivElement>(null), heading=useRef<HTMLHeadingElement>(null), timers=useRef(new Map<number,ReturnType<typeof setTimeout>>()), sequence=useRef(0);
  const [category, setCategory] = useState('all');
  const [split, setSplit] = useState(false);
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const measure = () => setSplit(node.clientWidth >= 800);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const matches = (m: Message) => m.folder === folder && (category === 'all' || category === m.category) && (!pendingOnly || m.pending);
  const visible = messages.filter(m => matches(m) && (!unreadOnly || m.unread || m.id === expanded));
  // A preview is not a read receipt. Re-resolve the selected id against the current authorized list.
  const selected = visible.find(m => m.id === expanded) ?? (split ? visible[0] : undefined);
  const filterUnread = (checked: boolean) => { setUnreadOnly(checked); setPendingOnly(false); setExpanded(null); };
  const unread=messages.filter(m=>m.folder==='Inbox' && m.unread).length;
  useEffect(()=>{const pending=timers.current;return()=>{pending.forEach(clearTimeout);pending.clear();};},[]);
  useLayoutEffect(()=>{const parent=tabList.current, active=tabs.current.get(folder);if(!parent||!active)return;const measure=()=>{const a=active.getBoundingClientRect(), p=parent.getBoundingClientRect();setIndicator({left:a.left-p.left,width:a.width});};measure();const observer=new ResizeObserver(measure);observer.observe(parent);observer.observe(active);return()=>observer.disconnect();},[folder,messages]);
  const choose=(next:Folder)=>{setFolder(next);setUnreadOnly(false);setExpanded(null);setCategory('all');setPendingOnly(false);};
  const focusRow=(key?:string)=>requestAnimationFrame(()=>key ? rows.current.get(key)?.focus() : heading.current?.focus());
  const move=(message:Message,destination:Folder)=>{ const index=visible.findIndex(m=>m.id===message.id); const next=visible[index+1] ?? visible[index-1]; const reduced=reducedMotion; if(!reduced){const token=++sequence.current;setExits(prev=>[...prev,{token,message,index,expanded:expanded===message.id}]);timers.current.set(token,setTimeout(()=>{setExits(prev=>prev.filter(exit=>exit.token!==token));timers.current.delete(token);},700));} setLast({message,destination});setMessages(prev=>prev.map(m=>m.id===message.id?{...m,folder:destination}:m));setExpanded(null);focusRow(next?.id); };
  const undo=()=>{if(!last)return;setExits(prev=>{for(const exit of prev.filter(item=>item.message.id===last.message.id)){clearTimeout(timers.current.get(exit.token));timers.current.delete(exit.token);}return prev.filter(exit=>exit.message.id!==last.message.id);});onRestore(last.message);choose(last.message.folder);focusRow(last.message.id);setLast(null);};
  const toggle=(m:Message)=>{setExpanded(prev=>!split&&prev===m.id?null:m.id);if(m.unread)setMessages(prev=>prev.map(x=>x.id===m.id?{...x,unread:false}:x));};
  const rowKey=(event:KeyboardEvent<HTMLButtonElement>,m:Message,index:number)=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();focusRow(visible[(index+(event.key==='ArrowDown'?1:-1)+visible.length)%visible.length]?.id);} else if(event.key.toLowerCase()==='e'&&folder!=='Archive'){event.preventDefault();move(m,'Archive');}else if(event.key.toLowerCase()==='s'&&folder==='Inbox'){event.preventDefault();move(m,'Snoozed');}else if(event.key.toLowerCase()==='u'&&folder!=='Inbox'){event.preventDefault();move(m,'Inbox');}};
  const action=(m:Message,destination:Folder,compact=false)=>{const label=tr(destination==='Snoozed'?'Snooze':destination==='Archive'?'Archive':'Move to Inbox');const shortcut=destination==='Snoozed'?'S':destination==='Archive'?'E':'U';const Icon=destination==='Snoozed'?Clock3:destination==='Archive'?Archive:Undo2; return <button type="button" className={compact?k('quickButton'):'triage-action'} aria-label={compact?`${label}: ${m.subject}`:undefined} title={`${label} (${shortcut})`} onClick={()=>move(m,destination)}><Icon size={15} aria-hidden="true" />{!compact&&<>{label}<kbd className={k('kbd')}>{shortcut}</kbd></>}</button>;};
  const rendered: Array<{message:Message; exit?:Exit}> = visible.map(message=>({message}));
  exits.filter(exit=>matches(exit.message) && (!unreadOnly||exit.message.unread)).forEach(exit=>rendered.splice(Math.min(exit.index,rendered.length),0,{message:exit.message,exit}));
  function emptyFolder() {
    if (emptyText) return <p>{emptyText}</p>;
    const filtered = category !== 'all';
    const title = tr(filtered ? 'No matching messages' : pendingOnly ? 'No pending tasks' : unreadOnly ? 'No unread messages' : folder === 'Inbox' ? 'Inbox is clear' : `${folder} is empty`);
    const description = tr(filtered ? 'Try a different category or clear the filters.' : pendingOnly ? 'Tasks that need action appear here.' : unreadOnly ? 'You are all caught up.' : folder === 'Archive' ? 'Messages you archive land here.' : folder === 'Snoozed' ? 'Messages you snooze land here.' : 'Nothing needs your attention.');
    const reset = filtered || pendingOnly || unreadOnly;
    const action = (reset || folder !== 'Inbox') && <button type="button" className="triage-action" onClick={() => choose(reset ? folder : 'Inbox')}>
      {tr(filtered ? 'Clear filters' : reset ? 'Show all messages' : 'Back to inbox')}</button>;
    return renderEmpty ? renderEmpty(title, description, action, !filtered && folder === 'Inbox' && messages.some(m => m.folder === folder))
      : <><p>{title}</p><span>{description}</span>{action}</>;
  }
  const markRead = (m: Message) => <button className="triage-action" type="button" onClick={() => onMessageChange(m,{ unread: !m.unread })}><Mail size={15} />{tr(m.unread?'Mark read':'Mark unread')}</button>;
  return <section ref={root} className={`${k('root')} triage-local rental-inbox`} aria-labelledby={`${id}-heading`} data-split={split}>
    <header className="inbox-toolbar"><h2 className={k('sr')} ref={heading} id={`${id}-heading`} tabIndex={-1}>{tr('Messages')}</h2>
      <div ref={tabList} className={k('tabs')} role="tablist" aria-label={tr('Folders')}>{folders.map((f,i)=><button key={f} ref={node=>{if(node)tabs.current.set(f,node);else tabs.current.delete(f);}} id={`${id}-tab-${f}`} type="button" role="tab" aria-selected={folder===f} aria-controls={`${id}-panel`} tabIndex={folder===f?0:-1} className={k('tab')} onClick={()=>choose(f)} onKeyDown={event=>{if(event.key==='ArrowRight'||event.key==='ArrowLeft'){event.preventDefault();const next=folders[(i+(event.key==='ArrowRight'?1:-1)+folders.length)%folders.length];choose(next);tabs.current.get(next)?.focus();}}}>{tr(f)}<span className={k('tabCount')}>{messages.filter(m=>m.folder===f).length}</span></button>)}<span aria-hidden="true" className={`${k('indicator')} triage-indicator`} style={{width:indicator.width,transform:`translateX(${indicator.left}px)`}} /></div>
      <div className="inbox-commands">
        {folder==='Inbox' && <button type="button" className="triage-action" disabled={!unread} onClick={() => setMessages(prev => prev.map(m => m.folder==='Inbox' ? {...m, unread: false} : m))}><CheckCircle2 size={16}/>{tr('Mark all read')}</button>}
        {refresh && <button type="button" className="triage-action" aria-label={tr('Refresh inbox')} title={tr('Refresh inbox')} disabled={refreshing} onClick={() => refresh()}><RefreshCw size={16}/></button>}
      </div>
    </header>
    <div className="inbox-panes"><div className="inbox-browser">
    <div className="inbox-filterbar">
      {renderCategory?.(category, value => { setCategory(value); setExpanded(null); })}
      <button type="button" className="triage-action" aria-pressed={pendingOnly} onClick={()=>{setPendingOnly(!pendingOnly);setUnreadOnly(false);setExpanded(null);}}>{tr('Pending')} {messages.filter(m=>m.folder===folder&&m.pending && (category==='all' || category===m.category)).length}</button>
      {renderUnread?.(unreadOnly, folder!=='Inbox', filterUnread) ?? <button type="button" className="triage-action" aria-pressed={unreadOnly} disabled={folder!=='Inbox'} onClick={()=>filterUnread(!unreadOnly)}>{tr('Unread only')}</button>}
    </div>
    <div className="inbox-scroller"><div id={`${id}-panel`} className="inbox-panel" role="tabpanel" aria-labelledby={`${id}-tab-${folder}`}>
      {rendered.map(({message:m,exit})=>{const isOpen=exit?exit.expanded:selected?.id===m.id;const row=<div className={`${k('message')} ${isOpen?k('open'):''} ${m.unread?k('unread'):''}`}><div className={k('row')}>
        <button ref={node=>{if(!exit){if(node)rows.current.set(m.id,node);else rows.current.delete(m.id);}}} type="button" className="inbox-trigger" aria-expanded={isOpen} aria-controls={exit?undefined:split?`${id}-reader`:`${id}-detail-${m.id}`} aria-keyshortcuts={folder==='Inbox'?'S E':folder==='Archive'?'U':'U E'} onClick={()=>toggle(m)} onKeyDown={e=>rowKey(e,m,visible.findIndex(item=>item.id===m.id))}>
          <span className="uxd-symbol" data-tone={m.tone} aria-hidden="true">{m.icon}</span>
          <span className="inbox-subject"><strong>{m.subject}</strong><span>{m.preview}</span></span>
          <span className="inbox-date">{m.time}{m.unread && <span aria-label={tr('unread')} role="img"/>}</span>
        </button><div className={k('quick')}>{folder==='Inbox'?action(m,'Snoozed',true):action(m,'Inbox',true)}{folder!=='Archive'&&action(m,'Archive',true)}</div></div>
        {!split && <MeasuredHeight open={isOpen} id={exit?undefined:`${id}-detail-${m.id}`} className={k('detail')}><div className={k('detailInner')}><strong>{m.subject}</strong><p>{m.body}</p>{!exit&&renderDetails?.(m)}<div className={k('actions')}>{markRead(m)}{folder==='Inbox'?action(m,'Snoozed'):action(m,'Inbox')}{folder!=='Archive'&&action(m,'Archive')}</div></div></MeasuredHeight>}
      </div>;return exit?<div key={`exit-${exit.token}`} className="triage-exit" aria-hidden="true" inert><div>{row}</div></div>:<div key={m.id}>{row}</div>;})}
      {visible.length===0&&<div className={k('empty')}>{emptyFolder()}</div>}
    </div></div></div>
    {split && selected && <article className="inbox-reader" id={`${id}-reader`} key={selected.id} aria-label={selected.subject}>
      <header><span className="uxd-symbol" data-tone={selected.tone}>{selected.icon}</span>
        <div><strong>{selected.category==='business' ? tr('Business task') : selected.categoryLabel}</strong><small>{tr('Rental management')}　{selected.time}</small></div>
        <div className="inbox-commands">{markRead(selected)}{action(selected,folder==='Inbox'?'Snoozed':'Inbox')}{folder!=='Archive'&&action(selected,'Archive')}</div>
      </header>
      <h2>{selected.subject}{selected.pending && <small>{tr('Pending')}</small>}</h2>
      <p>{selected.body}</p>
      {renderDetails?.(selected)}
      <footer><Info size={15}/>{tr('Reading or archiving a message does not change its business status.')}</footer>
    </article>}
    </div>
    <footer className={k('footer')}><div className={k('status')} role="status" aria-live="polite">{feedback?<span>{feedback}</span>:last?<span key={`${last.message.id}-${last.destination}`} className={k('statusText')}>{tr(last.destination==='Archive'?'Archived':last.destination==='Snoozed'?'Snoozed':'Moved to inbox')} <span className={k('statusSubject')}>{last.message.subject}</span></span>:<><span className={k('hint')}>{folder==='Inbox'?<><span><kbd className={k('kbd')}>S</kbd> {tr('snooze')}</span><span><kbd className={k('kbd')}>E</kbd> {tr('archive')}</span></>:<span><kbd className={k('kbd')}>U</kbd> {tr('move to inbox')}</span>}</span><span className={k('narrow')}>{tr(folder==='Inbox'?'Open a message to snooze or archive it':'Open a message to move it')}</span></>}</div><button type="button" className={`${k('undo')} triage-action triage-undo`} disabled={!last} onClick={undo}><RotateCcw size={14} />{tr('Undo')}</button></footer>
  </section>;
}
export default InboxTriage;

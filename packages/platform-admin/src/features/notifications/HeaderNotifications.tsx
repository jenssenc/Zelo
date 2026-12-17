import { useMemo, useState } from 'react';
import { NotificationCenter } from './archive/notification-center/notification-center';
import { useNotificationText } from './locale';
import { useLocale } from "../../app/locale";
import './notifications.css';

export interface ShellNotice {
  id: string;
  title: string;
  description?: string;
  createdAt: string;
  read: boolean;
  pending?: boolean;
  priority: "high" | "normal";
  folder: "Inbox" | "Snoozed" | "Archive";
  demo?: boolean;
}
export interface ShellNotifications {
  /** 未接入来源与读取成功但没有消息分别呈现；省略兼容已接入的原宿主。 */
  available?: boolean;
  /** 把同一份未读数绑定到宿主已登记的消息页，不能授权打开该页。 */
  center?: { coreId: string; pageId: string };
  messages: readonly ShellNotice[];
  loading: boolean;
  error: boolean;
  refresh: () => unknown;
  update: (id: string, patch: { read?: boolean; folder?: ShellNotice["folder"] }) => void;
}
import type { ReactNode } from "react";

export function HeaderNotifications({ inbox, renderDetails }: { inbox: ShellNotifications; renderDetails?: (id: string) => ReactNode }) {
  const tr = useNotificationText(), { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const items = useMemo(() => inbox.available === false ? [] : [...new Map(inbox.messages.map(item => [item.id, item])).values()]
    .filter(item => item.folder === 'Inbox').map(item => ({
    id: item.id, title: `${item.demo ? `${tr('Local AI demo')} · ` : ''}${item.title}`,
    description: item.description, read: item.read, pending: item.pending,
    time: formatNoticeTime(item.createdAt, locale), tone: item.priority === 'high' ? 'warning' as const : 'info' as const,
  })), [inbox.available, inbox.messages, locale]);
  const pending = items.filter(item => item.pending).length;
  const status = inbox.available === false ? tr('No notification source is connected.') : inbox.loading ? tr('Reading messages…') : inbox.error ? tr(items.length ? 'Messages could not be refreshed.' : 'Messages could not be loaded.')
    : pending ? tr('{count} pending · Reading a message does not complete the work.', { count: pending }) : null;
  const refresh = () => { void Promise.resolve().then(() => inbox.refresh()).catch(() => undefined); };
  return <NotificationCenter key={JSON.stringify([inbox.available, inbox.center?.coreId, inbox.center?.pageId])} notifications={items} label={tr('Notifications')} open={open} onOpenChange={value => { setOpen(value); if (value && inbox.available !== false) refresh(); }}
    onRetry={inbox.available !== false && inbox.error && !inbox.loading ? refresh : undefined}
    onReadChange={(item, read) => { if (inbox.available !== false) inbox.update(item.id, { read }); }}
    onDismiss={item => { if (inbox.available !== false) inbox.update(item.id, { folder: 'Archive' }); }}
    renderDetails={inbox.available !== false && renderDetails ? item => renderDetails(item.id) : undefined}
    summaryText={status ?? undefined} emptyText={items.length === 0 ? status ?? undefined : undefined} />;
}

export function formatNoticeTime(value: string, locale: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date) : '—';
}

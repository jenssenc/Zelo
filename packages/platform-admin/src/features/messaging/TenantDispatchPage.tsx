/** 租户寄件目录消费原日志分页；仅只读查看，不提供无证据的重发或删除。 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TenantDispatchChannel, TenantDispatchQuery, TenantDispatchRow, TenantDispatchStatus } from "@rental-os/platform-contracts";
import { ChevronDown, List, Mail, MessageSquare, Table2 } from "lucide-react";
import { useLocale } from "../../app/locale";
import { resolveAdminBrandName } from "../../app/branding";
import { PageHeading, type PageHeadingProps } from "../../components/PageHeading";
import { QueryState } from "../../components/QueryState";
import { Button, DataTableText, Drawer, EmptyScene, Radio, SearchField, Select, Segmented, Table, Result } from "../../components/ui";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { isTransientRefreshError } from "../../runtime/query-errors";
import { useTenantMessagingApi } from "./client";
import { hasTenantMessagingPermission } from "./messagingAccess";
import { DispatchDetail, DispatchStatus, DISPATCH_STATUS_LABELS } from "./DispatchDetail";
import styles from "./Dispatch.module.css";

const phone = "(max-width: 639px)";
function subscribePhone(notify: () => void) {
  const media = window.matchMedia(phone);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

function ChannelMark({ channel }: { channel: TenantDispatchChannel }) {
  const { t } = useLocale();
  return <span className="uxd-symbol" role="img" data-tone={channel === "sms" ? "violet" : undefined}
    aria-label={t(channel === "email" ? "邮件" : "短信")}>
    {channel === "email" ? <Mail size={17}/> : <MessageSquare size={17}/>}
  </span>;
}

export interface TenantMessagingPageProps {
  renderHeader?: (props: Omit<PageHeadingProps, "brandName" | "icon">) => ReactNode;
  description?: string;
  businessScopeLabel?: string;
}

export function TenantDispatchPage(props: TenantMessagingPageProps) {
  const { tenant, user, sessionVerified } = useAdminSession();
  const runtime = useAdminRuntime();
  if (!sessionVerified) return <QueryState loading>{null}</QueryState>;
  if (!tenant?.tenantId || !user || !hasTenantMessagingPermission(user, "system:integration:manage")) return <Result status="403" title="403" />;
  const scope = JSON.stringify([runtime.currentSessionEpoch(), tenant.tenantId, user.id, user.tenantMembership]);
  return <DispatchWorkspace key={scope} {...props} />;
}

function DispatchWorkspace({ renderHeader, description = "查看当前租户的短信、邮件和成员邀请发送记录。", businessScopeLabel = "业务范围" }: TenantMessagingPageProps) {
  const { t, locale } = useLocale();
  const { tenant, user } = useAdminSession();
  const runtime = useAdminRuntime();
  const api = useTenantMessagingApi();
  const [query, setQuery] = useState<TenantDispatchQuery>({ page: 1, pageSize: 10 });
  const searchBox = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<TenantDispatchRow>();
  const narrow = useSyncExternalStore(subscribePhone, () => window.matchMedia(phone).matches, () => false);
  const [fullTable, setFullTable] = useState(false);
  const compact = narrow && !fullTable;
  const [statusDraft, setStatusDraft] = useState<TenantDispatchStatus | "all">();
  useEffect(() => { if (!narrow) setStatusDraft(undefined); }, [narrow]);
  const records = useQuery({ queryKey: ["tenant-dispatch", runtime.currentSessionEpoch(), tenant?.tenantId, user?.id, user?.tenantMembership, query],
    queryFn: async ({ signal }) => {
      const page = await api.dispatches(query, signal);
      if (query.sort && query.sort !== page.appliedSort) throw new Error(t("无法确认寄件排序，请恢复默认顺序。"));
      return page;
    }, retry: false, gcTime: 0 });
  const page = !records.error || isTransientRefreshError(records.error) ? records.data : undefined;
  const canSort = !!page?.appliedSort;
  const sorting = query.sort?.split(",").map(rule => {
    const [id, direction] = rule.split(":");
    return { id, desc: direction === "desc" };
  }) ?? [];
  const filtered = Boolean(query.search?.trim() || query.status || query.channel);
  const denied = (records.error as { response?: { status?: number } } | null)?.response?.status === 403;
  useEffect(() => {
    if (denied) { setSelected(undefined); setStatusDraft(undefined); }
    if (!records.isSuccess || records.isFetching || !records.data) return;
    const last = Math.max(1, Math.ceil(records.data.total / records.data.pageSize));
    if (records.data.page > last) setQuery(previous => previous === query ? { ...previous, page: last } : previous);
  }, [denied, records.isSuccess, records.isFetching, records.data, query]);
  const update = (patch: Partial<TenantDispatchQuery>) => setQuery(value => ({ ...value, ...patch, page: 1 }));
  const heading = { title: t("寄件中心"), description: t(description) };
  const search = <SearchField ref={searchBox} label={t("查找寄件")} placeholder={t("收件人、标题或关联编号")}
    value={query.search ?? ""} onValueChange={value => update({ search: value.slice(0, 100) })} />;
  const channels = <Segmented aria-label={t("寄件")} value={query.channel ?? "all"}
    onChange={value => update({ channel: value === "all" ? undefined : value as TenantDispatchChannel })}
    options={[{ value: "all", label: t("全部") }, { value: "email", label: t("邮件") }, { value: "sms", label: t("短信") }]} />;
  const statuses = [{ value: "all", label: t("全部状态") }, ...Object.entries(DISPATCH_STATUS_LABELS).map(([value, label]) => ({ value, label: t(label) }))];
  const time = new Intl.DateTimeFormat(locale, { year: narrow ? undefined : "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const retry = () => records.refetch({ throwOnError: true });
  if (denied) return <>
    {renderHeader ? renderHeader(heading) : <PageHeading {...heading} brandName={resolveAdminBrandName(tenant, user)} />}
    <QueryState loading={false} error={records.error}>{null}</QueryState>
  </>;
  return <>
    {renderHeader ? renderHeader(heading) : <PageHeading {...heading} brandName={resolveAdminBrandName(tenant, user)} />}
    {records.isError && query.sort && <Button onClick={() => update({ sort: undefined })}>{t("恢复默认顺序")}</Button>}
    {narrow && <div className={styles.phoneFilters}>
      {search}
      <div>{channels}
        <Button aria-haspopup="dialog" onClick={() => setStatusDraft(query.status ?? "all")}>
          {t(query.status ? DISPATCH_STATUS_LABELS[query.status] : "全部状态")} <ChevronDown size={14}/>
        </Button>
      </div>
    </div>}
    <Drawer open={narrow && !!statusDraft} destroyOnHidden placement="bottom" title={t("发送状态")}
      size={480} style={{ maxHeight: "90dvh" }} onClose={() => setStatusDraft(undefined)}
      footer={<div className={styles.filterActions}>
        <Button onClick={() => setStatusDraft(undefined)}>{t("取消")}</Button>
        <Button type="primary" onClick={() => { update({ status: statusDraft === "all" ? undefined : statusDraft }); setStatusDraft(undefined); }}>{t("确定")}</Button>
      </div>}>
      <Radio.Group className={styles.statusChoices} aria-label={t("发送状态")} value={statusDraft} options={statuses} onChange={event => setStatusDraft(event.target.value)} />
    </Drawer>
    <QueryState loading={false} hasData={!!page} error={page && records.error} onRetry={retry}>
      <Table<TenantDispatchRow> caption={t("寄件中心")} rowKey={row => `${row.source}:${row.id}:${row.channel}`} dataSource={page?.rows ?? []}
        remoteSort={sorting}
        fixedColumns={compact} compactRow={compact ? row => <button type="button" className={styles.mobileRow} onClick={() => setSelected(row)}>
          <ChannelMark channel={row.channel}/><span><strong>{row.subject}</strong><small>{row.recipient}</small>
            <time dateTime={row.createdAt}>{time.format(new Date(row.createdAt))}</time></span><DispatchStatus value={row.status}/>
        </button> : undefined}
        suggestedSort={{ id: "createdAt", desc: true }}
        onChange={canSort ? (_, _filters, sort, extra) => {
          if (extra.action !== "sort") return;
          const rules = (Array.isArray(sort) ? sort : [sort]).filter(item => item.order)
            .map(item => `${item.columnKey}:${item.order === "descend" ? "desc" : "asc"}`);
          update({ sort: rules.join(",") || undefined });
        } : undefined}
        locale={{ emptyText: !page && records.error ? <QueryState loading={false} error={records.error} onRetry={retry}>{null}</QueryState>
          : <EmptyScene compact scene="empty" title={t(filtered ? "没有符合条件的寄件" : "暂无寄件记录")}
          action={filtered && <Button onClick={() => {
            setQuery({ page: 1, pageSize: query.pageSize, sort: query.sort }); searchBox.current?.focus();
          }}>{t("清除筛选")}</Button>} /> }}
        toolbar={narrow ? <Button type="text" onClick={() => setFullTable(!fullTable)} icon={fullTable ? <List size={16}/> : <Table2 size={16}/>}>
          {t(fullTable ? "紧凑列表" : "完整表格")}</Button> : <>
        {search}{channels}
        <Select aria-label={t("发送状态")} value={query.status ?? "all"}
          onChange={(status: TenantDispatchStatus | "all") => update({ status: status === "all" ? undefined : status })}
          options={statuses} />
        </>}
        loading={records.isPending} refreshing={records.isFetching} onRefresh={retry} toolbarNote={false}
        pagination={{ current: query.page, pageSize: query.pageSize, total: page?.total ?? 0,
          onChange: (page, pageSize) => setQuery(value => ({ ...value, page: value.pageSize === pageSize ? page : 1, pageSize })) }} columns={[
          { title: t("寄件"), key: "subject", sorter: canSort, render: (_, row) => <div className={styles.identity}>
            <ChannelMark channel={row.channel}/><DataTableText primary={<span className={styles.subject} title={row.subject}>{row.subject}</span>} secondary={row.recipient} /></div> },
          { title: t(businessScopeLabel), key: "workspaceName", sorter: canSort, render: (_, row) => row.workspaceName ?? t("租户通知") },
          { title: t("状态"), key: "status", sorter: canSort, render: (_, row) => <DispatchStatus value={row.status} /> },
          { title: t("发送服务"), dataIndex: "provider", sorter: canSort },
          { title: t("创建时间"), key: "createdAt", sorter: canSort, render: (_, row) => <time dateTime={row.createdAt} title={new Date(row.createdAt).toLocaleString(locale)}>{time.format(new Date(row.createdAt))}</time> },
          { title: t("操作"), fixed: "right", render: (_, row) => <Button type="link" size="small" aria-label={`${t("查看详情")} ${row.subject}`} onClick={() => setSelected(row)}>{t("查看详情")}</Button> }
        ]} />
    </QueryState>
    <DispatchDetail selected={selected} onClose={() => setSelected(undefined)} businessScopeLabel={businessScopeLabel} />
  </>;
}

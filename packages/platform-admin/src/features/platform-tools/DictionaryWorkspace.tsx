/** 企业字典清单和原操作核对共用当前租户权限。离开编辑器不会撤销已发出的保存。 */
import type { AuthUser, PlatformDictionaryGroup as Group } from "@rental-os/platform-contracts";
import { useQuery } from "@tanstack/react-query";
import { Archive, Bell, BookOpen, FileCheck2, FileText, MessageSquare, Network, Plus, Tag } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "../../app/locale";
import { QueryState } from "../../components/QueryState";
import { useCompactList } from "../../components/ui/data-table/useCompactList";
import { Alert, App, Button, DataTableText, EmptyScene, ListFilters, Table, useListFilter } from "../../components/ui";
import { useAdminRuntime } from "../../runtime";
import { usePlatformToolsApi } from "./client";
import { DictionaryEditor } from "./DictionaryEditor";
import { dictionaryOperations, type DictionaryOperation } from "./dictionaryOperations";
import { canManagePlatformDictionaries } from "./platformToolsAccess";
import styles from "./Dictionary.module.css";

function forbidden(error: unknown) {
  return (error as { response?: { status?: number } } | undefined)?.response?.status === 403;
}

function DictionaryIcon({ group }: { group: Group }) {
  const kind = [group.code, group.module].join(" ").toLowerCase();
  const [Icon, tone] = /notification|notice|通知/.test(kind) ? [Bell, "violet"] as const
    : /organization|组织/.test(kind) ? [Network, "success"] as const
    : /tag|标签/.test(kind) ? [Tag, "warning"] as const
    : /archive|归档/.test(kind) ? [Archive, "neutral"] as const
    : /contact|联系/.test(kind) ? [MessageSquare, "success"] as const
    : /document|资料/.test(kind) ? [FileText, undefined] as const : [BookOpen, undefined] as const;
  return <span className="uxd-symbol" aria-hidden="true" data-tone={tone}><Icon size={17}/></span>;
}

export function DictionaryWorkspace({ user, ownerKey, reportCount }: {
  user: AuthUser; ownerKey: string; reportCount(value?: { owner: string; total: number }): void;
}) {
  const { t } = useLocale();
  const { message } = App.useApp();
  const runtime = useAdminRuntime(), api = usePlatformToolsApi();
  const epoch = runtime.currentSessionEpoch();
  const ledger = useMemo(() => dictionaryOperations(user.tenantId, user.id), [user.tenantId, user.id]);
  const [pending, setPending] = useState<DictionaryOperation[] | undefined>(() => {
    try { return ledger.read(); } catch { return undefined; }
  });
  const [checking, setChecking] = useState<string>();
  const [editor, setEditor] = useState<{ group?: Group }>();
  const [denied, setDenied] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const owner = useRef(false), flight = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    owner.current = true;
    return () => { owner.current = false; flight.current?.abort(); };
  }, []);
  const list = useQuery({ queryKey: ["platform-dictionaries", epoch, user.tenantId, user.id],
    queryFn: ({ signal }) => api.dictionaries(signal), gcTime: 0, retry: false, meta: { liveRefresh: false } });
  const filter = useListFilter(list.data, { fields: row => [row.name, row.code] });
  const { compact, toggle } = useCompactList();
  const revoked = denied || forbidden(list.error);
  const total = !revoked && list.isSuccess ? list.data.length : undefined;
  useLayoutEffect(() => {
    reportCount(total === undefined ? undefined : { owner: ownerKey, total });
    return () => reportCount(undefined);
  }, [ownerKey, total, reportCount]);
  useLayoutEffect(() => {
    if (revoked) { setEditor(undefined); flight.current?.abort(); }
  }, [revoked]);
  function current() {
    const session = runtime.getSession();
    return owner.current && epoch === runtime.currentSessionEpoch() && session.sessionVerified
      && session.user?.tenantId === user.tenantId && session.user.id === user.id
      && canManagePlatformDictionaries(session.user);
  }
  function forget(operation: DictionaryOperation) {
    try { setPending(ledger.finish(operation)); } catch { setPending(undefined); }
  }
  async function refresh() {
    const result = await list.refetch({ throwOnError: true });
    if (!current() || !result.data) throw new DOMException("Stale session", "AbortError");
    setRefreshFailed(false); setDenied(false);
    return result.data;
  }
  async function saved(operation: DictionaryOperation) {
    if (!current()) return;
    forget(operation); setEditor(undefined); message.success(t("数据字典已保存"));
    try { await refresh(); } catch { if (current()) setRefreshFailed(true); }
  }
  async function check(operation: DictionaryOperation) {
    if (!current() || revoked || flight.current) return;
    const request = new AbortController();
    flight.current = request; setChecking(operation.operationId);
    try {
      const receipt = await api.dictionaryOperation(operation.operationId, request.signal);
      if (request.signal.aborted || !current()) return;
      if (receipt?.operationId === operation.operationId && receipt.state === "committed" && receipt.code === operation.code
        && Number.isFinite(Date.parse(receipt.updatedAt))) await saved(operation);
      else message.warning(t("还未查到本次保存结果，请稍后核对。"));
    } catch (error) {
      if (request.signal.aborted || !current()) return;
      if (forbidden(error)) setDenied(true);
      else message.warning(t("读取失败，请稍后再核对原操作。"));
    } finally {
      if (flight.current === request) { flight.current = null; if (current()) setChecking(undefined); }
    }
  }
  function checkButton(operation: DictionaryOperation) {
    return <Button type="primary" icon={<FileCheck2 size={16} />} loading={checking === operation.operationId}
      disabled={!!checking} onClick={() => void check(operation)}>{t("核对原字典")}</Button>;
  }
  if (revoked) return <Alert type="warning" showIcon title={t("当前没有对应工具维护权限")}
    action={<Button onClick={() => void refresh().catch(() => message.warning(t("读取失败，请稍后再核对原操作。")))}>{t("重试")}</Button>} />;
  const disabled = !!checking || !pending || refreshFailed || list.isError || list.isFetching;
  const edit = (record: Group) => pending?.some(item => item.code === record.code) ? t("保存结果待核对")
    : <Button type="link" aria-label={t("编辑") + " · " + record.name} disabled={disabled}
        onClick={() => setEditor({ group: record })}>{t("编辑")}</Button>;
  return <>
    {!pending && <Alert type="warning" showIcon title={t("无法保留操作编号，请检查浏览器存储后重新打开。")}/>}
    {pending?.map(operation => <Alert key={operation.operationId} type="warning" showIcon
      title={`${operation.code} · ${t("保存结果待核对")}`} action={checkButton(operation)} />)}
    {refreshFailed && <Alert type="warning" showIcon title={t("字典已保存，清单尚未更新。")}
      action={<Button loading={list.isFetching} onClick={() => void refresh().catch(() => undefined)}>{t("刷新清单")}</Button>} />}
    <QueryState loading={list.isPending} error={list.error} hasData={!!list.data} onRetry={refresh}>
      <Table<Group> caption={t("数据字典")} toolbar={<ListFilters filter={filter} placeholder={t("字典名称或编码")} />}
        toolbarAction={<>{toggle}<Button icon={<Plus size={16} />} type="primary" disabled={disabled} onClick={() => setEditor({})}>{t("新增字典")}</Button></>}
        fixedColumns={compact} compactRow={compact ? record => <div className={styles.compactRow}>
          <DictionaryIcon group={record} />
          <div><strong>{record.name}</strong><small>{record.code}</small>
            <small>{record.module} · {record.items.length} {t("项")}</small>
            {record.updatedBy && <small>{t("更新人")} · {record.updatedBy}</small>}
          </div>
          <div>{edit(record)}</div>
        </div> : undefined}
        locale={{ emptyText: <EmptyScene compact scene={filter.keyword.trim() ? "search" : "empty"}
          title={t(filter.keyword.trim() ? "没有匹配的字典" : "还没有数据字典")}
          action={filter.keyword.trim() && <Button onClick={filter.clear}>{t("清除筛选")}</Button>} /> }}
        rowKey="code" onRefresh={refresh} refreshing={list.isFetching} dataSource={filter.rows} pagination={filter.pagination} columns={[
          { title: t("数据字典"), dataIndex: "name", render: (_, record) => <div className={styles.identity}><DictionaryIcon group={record}/>
            <DataTableText primary={record.name} secondary={record.code}/></div> },
          { title: t("模块"), dataIndex: "module" }, { title: t("项目数"), dataIndex: "items",
            sorter: (a, b) => a.items.length - b.items.length, render: values => values.length + " " + t("项") },
          { title: t("更新人"), dataIndex: "updatedBy" },
          { title: t("操作"), render: (_, record) => edit(record) }
        ]} />
    </QueryState>
    {editor && <DictionaryEditor original={editor.group} operator={user.displayName} current={current} refresh={refresh}
      onClose={() => setEditor(undefined)} onDenied={() => setDenied(true)} onSaved={saved} forget={forget}
      begin={code => ledger.begin(code)} onUncertain={entry => setPending(items => [...(items ?? []), entry])}
      unresolved={pending ?? []} checkButton={checkButton} />}
  </>;
}

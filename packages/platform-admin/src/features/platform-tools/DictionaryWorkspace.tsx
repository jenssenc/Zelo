/** 企业字典清单和原操作核对共用当前租户权限。离开编辑器不会撤销已发出的保存。 */
import type { AuthUser, PlatformDictionaryGroup as Group } from "@rental-os/platform-contracts";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, FileCheck2, Plus } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "../../app/locale";
import { QueryState } from "../../components/QueryState";
import { Alert, App, Button, ListFilters, Table, useListFilter } from "../../components/ui";
import { useAdminRuntime } from "../../runtime";
import { usePlatformToolsApi } from "./client";
import { DictionaryEditor } from "./DictionaryEditor";
import { dictionaryOperations, type DictionaryOperation } from "./dictionaryOperations";
import { canManagePlatformDictionaries } from "./platformToolsAccess";
import styles from "./Dictionary.module.css";

function forbidden(error: unknown) {
  return (error as { response?: { status?: number } } | undefined)?.response?.status === 403;
}

export function DictionaryWorkspace({ user }: { user: AuthUser }) {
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
  const revoked = denied || forbidden(list.error);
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
  const disabled = !!checking || !pending || refreshFailed;
  return <>
    {!pending && <Alert type="warning" showIcon title={t("无法保留操作编号，请检查浏览器存储后重新打开。")}/>}
    {pending?.map(operation => <Alert key={operation.operationId} type="warning" showIcon
      title={`${operation.code} · ${t("保存结果待核对")}`} action={checkButton(operation)} />)}
    {refreshFailed && <Alert type="warning" showIcon title={t("字典已保存，清单尚未更新。")}
      action={<Button loading={list.isFetching} onClick={() => void refresh().catch(() => undefined)}>{t("刷新清单")}</Button>} />}
    <QueryState loading={list.isPending} error={list.error} onRetry={refresh}>
      <Table<Group> toolbar={<><ListFilters filter={filter} placeholder={t("字典名称或编码")} />
        <Button icon={<Plus size={16} />} type="primary" disabled={disabled} onClick={() => setEditor({})}>{t("新增字典")}</Button></>}
        rowKey="code" onRefresh={refresh} refreshing={list.isFetching} dataSource={filter.rows} pagination={filter.pagination} columns={[
          { title: t("数据字典"), render: (_, record) => <div className={styles.identity}><span className="uxd-symbol"><BookOpen size={17}/></span>
            <span><b>{record.name}</b><br/><span className="muted">{record.code}</span></span></div> },
          { title: t("模块"), dataIndex: "module" }, { title: t("项目数"), dataIndex: "items", render: values => values.length },
          { title: t("更新人"), dataIndex: "updatedBy" },
          { title: t("操作"), render: (_, record) => pending?.some(item => item.code === record.code) ? t("保存结果待核对")
            : <Button type="link" disabled={disabled} onClick={() => setEditor({ group: record })}>{t("编辑")}</Button> }
        ]} />
    </QueryState>
    {editor && <DictionaryEditor original={editor.group} operator={user.displayName} current={current} refresh={refresh}
      onClose={() => setEditor(undefined)} onDenied={() => setDenied(true)} onSaved={saved} forget={forget}
      begin={code => ledger.begin(code)} onUncertain={entry => setPending(items => [...(items ?? []), entry])}
      unresolved={pending ?? []} checkButton={checkButton} />}
  </>;
}

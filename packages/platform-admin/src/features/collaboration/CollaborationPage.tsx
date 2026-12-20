/** 当前会话范围内的显式关联、冲突处理和每步原结果。身份变化丢弃页面状态，保留隔离的原操作标识。 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Blocks, Building2, Link2, Link2Off, ListChecks, Network, RefreshCw, SlidersHorizontal } from "lucide-react";
import { CollaborationIdSchema, SaveCollaborationMappingSchema, type CollaborationMapping, type CollaborationReference, type CollaborationRun } from "@rental-os/core-contracts/collaboration";
import { useLocale } from "../../app/locale";
import { usePlatformApplication } from "../../application-context";
import { PageHeading, QueryState, resolveAdminBrandName } from "../../shell";
import { ActionButton, Alert, Button, ConfirmAction, DataTableStatus, DataTableText, EmptyScene, Form, Input, ListSection, Result, SaveButton, Select, Switch, Table, Tabs } from "../../components/ui";
import { UnsavedChangesGuard } from "../../core";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { COLLABORATION_PAGE_PATH, canManageCollaboration, useCollaborationApi, type MappingQuery, type MappingSaveResult } from "./client";
import { AUTOMATION_PAGE_PATH, canManageAutomation } from "../automation/client";
import styles from "./Collaboration.module.css";

function formatLocalTime(value: string | null | undefined) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });
}

function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
function useCommand(failureText?: string) {
  const runtime = useAdminRuntime(), epoch = runtime.currentSessionEpoch(), text = useText();
  const pending = useRef<Promise<unknown> | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const lifetime = useRef(0), mounted = useRef(true), session = runtime.getSession();
  const subject = JSON.stringify([session.tenant?.tenantId, session.user?.tenantId, session.user?.id]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; lifetime.current += 1; }; }, []);
  const isCurrent = useCallback(() => {
    const value = runtime.getSession();
    return mounted.current && runtime.currentSessionEpoch() === epoch && value.sessionVerified && canManageCollaboration(value.user)
      && JSON.stringify([value.tenant?.tenantId, value.user?.tenantId, value.user?.id]) === subject;
  }, [epoch, runtime, subject]);
  const run = <T,>(action: (assertCurrent: () => void) => Promise<T>, accept?: (value: T) => void | Promise<void>) => {
    if (pending.current) return pending.current;
    if (!isCurrent()) return Promise.reject(new Error("session_changed"));
    const started = lifetime.current, active = () => isCurrent() && lifetime.current === started;
    const assertCurrent = () => { if (!active()) throw new Error("session_changed"); };
    setBusy(true); setError(undefined);
    const request = action(assertCurrent).then(async value => { assertCurrent(); await accept?.(value); return value; })
      .catch(error => { if (active()) setError(error instanceof Error && error.message === "mapping_input_invalid"
        ? text("请修正标出的字段；本次尚未提交。", "Correct the marked fields; this request has not been submitted.")
        : failureText ?? text("请求未完成。读取原记录核对后继续。", "The request did not finish. Read the original record before continuing.")); throw error; })
      .finally(() => { pending.current = null; if (active()) setBusy(false); });
    pending.current = request; return request;
  };
  return { busy, error, isCurrent, run };
}
function State({ value }: { value: string }) {
  const text = useText(); const labels: Record<string, [string, string]> = {
    waiting_mapping: ["待建立关联", "Needs a mapping"], mapping_conflict: ["关联冲突", "Mapping conflict"], linked: ["已关联", "Linked"],
    mapping_changed: ["关联有变化", "Mapping changed"], stopped: ["已停止", "Stopped"], unknown: ["原结果待核", "Outcome unknown"],
    success: ["已成功", "Succeeded"], succeeded: ["全部完成", "Completed"], partial: ["部分完成", "Partially completed"], pending: ["待处理", "Pending"],
    manual: ["待人工处理", "Needs attention"], not_started: ["尚未开始", "Not started"], denied: ["权限已拒绝", "Denied"], failed: ["确定失败", "Failed"],
    queued: ["等待执行", "Queued"], running: ["处理中", "Running"], waiting_approval: ["等待原批准", "Awaiting approval"], cancelled: ["已取消", "Cancelled"] };
  const tone = ["linked", "success", "succeeded"].includes(value) ? "success"
    : ["mapping_conflict", "failed", "denied"].includes(value) ? "error"
    : ["waiting_mapping", "mapping_changed", "unknown", "partial", "manual", "pending", "waiting_approval"].includes(value) ? "warning"
    : ["queued", "running"].includes(value) ? "info" : "neutral";
  return <DataTableStatus variant="soft" tone={tone}>{labels[value] ? text(...labels[value]) : value}</DataTableStatus>;
}
type MappingFields = { definition: string; sourceId: string; sourceRevision: string; sourceContainer?: string;
  targetId: string; targetRevision: string; targetContainer?: string; active: boolean; reason: string };
function readMappingOperation(key: string) {
  try { return localStorage.getItem(key); } catch { return undefined; }
}
function MappingPanel({ sourceRun }: { sourceRun?: CollaborationRun }) {
  const api = useCollaborationApi(), runtime = useAdminRuntime(), text = useText();
  const command = useCommand(text("请求未完成。", "The request did not finish."));
  const catalog = useQuery({ queryKey: ["collaboration", runtime.currentSessionEpoch(), "catalog"], queryFn: ({ signal }) => api.catalog(signal) });
  const [form] = Form.useForm<MappingFields>(), [rows, setRows] = useState<CollaborationMapping[]>([]), [editing, setEditing] = useState<CollaborationMapping>();
  const [history, setHistory] = useState<CollaborationMapping[]>([]), [message, setMessage] = useState<string>();
  const [messageTone, setMessageTone] = useState<"info" | "success" | "warning">("info");
  const [mappingPage, setMappingPage] = useState<{ query: MappingQuery; previous: Array<string | undefined>; next: string | null }>();
  const [historyPage, setHistoryPage] = useState<{ id: string; before?: number; previous: Array<number | undefined>; next: number | null }>();
  const scope = runtime.getSession(), operationScope = JSON.stringify([scope.tenant?.tenantId, scope.user?.id, "collaboration-mapping"]);
  const operationKey = `zelo:${operationScope}`;
  const [pendingOperation, setPendingOperation] = useState(() => readMappingOperation(operationKey));
  const [unconfirmedReceipt, setUnconfirmedReceipt] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const saveBlocked = pendingOperation !== null;
  useEffect(() => {
    const refresh = () => { if (command.isCurrent()) setPendingOperation(readMappingOperation(operationKey)); };
    const onStorage = (event: StorageEvent) => { if (event.key === operationKey || event.key === null) refresh(); };
    window.addEventListener("storage", onStorage);
    refresh();
    return () => window.removeEventListener("storage", onStorage);
  }, [command.isCurrent, operationKey]);
  const readPending = () => {
    const pending = readMappingOperation(operationKey);
    setPendingOperation(pending);
    if (pending === undefined) throw new Error("mapping_operation_storage_unavailable");
    return pending;
  };
  const withOperationLock = async <T,>(assertCurrent: () => void, action: () => T | Promise<T>) => {
    if (!navigator.locks) throw new Error("mapping_operation_lock_unavailable");
    return navigator.locks.request(operationKey, { mode: "exclusive" }, () => { assertCurrent(); return action(); });
  };
  const choices = catalog.data?.definitions ?? [], required = [{ required: true }];
  const references = (values: MappingFields) => {
    const definition = choices.find(value => `${value.id}@${value.version}` === values.definition), tenantId = scope.user?.tenantId;
    if (!definition || !tenantId) throw new Error("definition_unavailable");
    const source: CollaborationReference = { tenantId, coreId: definition.source.coreId, objectType: definition.source.objectType,
      objectId: values.sourceId, revision: values.sourceRevision, ...(definition.source.containerType && values.sourceContainer
        ? { container: { type: definition.source.containerType, id: values.sourceContainer } } : {}) };
    return { definition, source, target: { tenantId, coreId: definition.target.coreId, objectType: definition.target.objectType,
      objectId: values.targetId, revision: values.targetRevision, ...(definition.target.containerType && values.targetContainer
        ? { container: { type: definition.target.containerType, id: values.targetContainer } } : {}) } satisfies CollaborationReference };
  };
  const query = async () => {
    const values = await form.validateFields(["definition", "sourceId", "sourceRevision", "sourceContainer"]), { source, definition } = references(values);
    const applied = { source, definitionId: definition.id, definitionVersion: definition.version };
    return { applied, result: await api.mappings(applied) };
  };
  const releaseOperation = (id: string, assertCurrent: () => void) => {
    // 仅当前会话、当前原键接受结果；另一标签已开始的新操作不能被迟到结果清掉。
    assertCurrent();
    if (readPending() !== id) return false;
    localStorage.removeItem(operationKey); setPendingOperation(null);
    return true;
  };
  const showMapping = (mapping: CollaborationMapping, notice: string) => {
    setRows([mapping]); setMappingPage(undefined); setHistory([]); setHistoryPage(undefined);
    setMessageTone("success"); setMessage(notice);
  };
  const checkReceipt = () => command.run(async assertCurrent => {
    const id = readPending();
    if (id === null) return;
    const value = await api.receipt(id);
    assertCurrent();
    if (value.operationId !== id) throw new Error("mapping_receipt_mismatch");
    const mapping = value.mapping;
    if (value.state === "recorded" && mapping) {
      await withOperationLock(assertCurrent, () => {
        if (releaseOperation(id, assertCurrent)) showMapping(mapping, text("已核对原关联结果。可在列表中选择修正。", "Original mapping confirmed. Edit it from the list if needed."));
      });
    } else if (readPending() === id) {
      setUnconfirmedReceipt(id);
    }
  });
  const acceptPage = (applied: MappingQuery, previous: Array<string | undefined>, result: Awaited<ReturnType<typeof api.mappings>>) => {
    setRows(result.rows); setMappingPage({ query: applied, previous, next: result.nextCursor }); setMessageTone(result.conflict ? "warning" : "info");
    setMessage(result.conflict ? text("本页有多个有效关联，请核对全部页并修正多余关系。", "This page has multiple active mappings. Review all pages and correct extra mappings.")
      : text("这里只显示当前获权的一页。未见冲突不表示此来源没有其他有效关联。", "This is one authorized page. No conflict on this page does not exclude other active mappings."));
  };
  const mappingMove = (cursor: string | undefined, previous: Array<string | undefined>) => command.run(async () => {
    if (!mappingPage) throw new Error("mapping_query_unavailable");
    const applied = { ...mappingPage.query, cursor }; return { applied, result: await api.mappings(applied) };
  }, value => acceptPage(value.applied, previous, value.result));
  const historyMove = (id: string, before: number | undefined, previous: Array<number | undefined>) => command.run(
    () => api.history(id, before), value => { setHistory(value.rows); setHistoryPage({ id, before, previous, next: value.nextRevision }); });
  const save = async (values: MappingFields) => command.run(assertCurrent =>
    withOperationLock(assertCurrent, async () => {
      if (readPending() !== null) return "original_operation_pending" as const;
      const { source, target, definition } = references(values), operationId = crypto.randomUUID();
      const parsed = SaveCollaborationMappingSchema.safeParse({ operationId, id: editing?.id, expectedRevision: editing?.revision ?? 0,
        definitionId: definition.id, definitionVersion: definition.version, source, target, active: values.active, reason: values.reason });
      if (!parsed.success) {
        const fields: Record<string, keyof MappingFields> = { "source.objectId": "sourceId", "source.revision": "sourceRevision",
          "source.container.id": "sourceContainer", "target.objectId": "targetId", "target.revision": "targetRevision",
          "target.container.id": "targetContainer", reason: "reason", active: "active", definitionId: "definition" };
        form.setFields(parsed.error.issues.map(issue => ({ name: fields[issue.path.join(".")] ?? "definition",
          errors: [text("请按正式字段限制填写有效值，文本不能仅为空白。", "Enter a valid value within the field limits; text cannot be blank.")] })));
        throw new Error("mapping_input_invalid");
      }
      localStorage.setItem(operationKey, operationId); setPendingOperation(operationId);
      const result: MappingSaveResult = await api.save(parsed.data);
      if (releaseOperation(result.operationId, assertCurrent)) {
        if (result.state === "not_submitted") {
          setMessageTone("warning"); setMessage(text("本次关联确定未提交。请读取当前关联或修正对象版本，再主动保存。", "This mapping was not submitted. Read the current mapping or correct object revisions, then save explicitly."));
        } else {
          setEditing(result.mapping);
          setDirty(false);
          showMapping(result.mapping, text("关联已保存。既有协作继续保留原目标与版本。", "Mapping saved. Existing collaborations retain their original target and version."));
        }
      }
      return result;
    })).then(result => {
    if (result === "original_operation_pending") throw new Error(result);
    // 已处理的确定拒绝仍是保存失败，不能让原SaveButton将未保存草稿标为已保存。
    if (result && typeof result === "object" && "state" in result && result.state === "not_submitted") throw new Error("mapping_not_submitted");
    return result;
  });
  const edit = (row: CollaborationMapping) => { setEditing(row); setHistory([]); setHistoryPage(undefined); form.setFieldsValue({ definition: `${row.definitionId}@${row.definitionVersion}`,
    sourceId: row.source.objectId, sourceRevision: row.source.revision, sourceContainer: row.source.container?.id,
    targetId: row.target.objectId, targetRevision: row.target.revision, targetContainer: row.target.container?.id, active: row.active, reason: "" }); };
  return <div className={styles.stack}>
    <UnsavedChangesGuard dirty={dirty} busy={command.busy} />
    {command.error && <Alert type="error" title={command.error} />}{message && <Alert type={messageTone} title={message} />}
    {pendingOperation === undefined && <Alert type="warning" title={text("无法读取本机的原操作记录，暂不能保存关联。", "The original operation record is unavailable in this browser. Saving is disabled.")} />}
    {pendingOperation != null && <Alert type="warning" title={unconfirmedReceipt === pendingOperation
      ? text("原结果仍未知，请保留当前操作。", "The original result is still unknown. Keep this operation.")
      : text("关联请求结果待核，已保留原操作编号", "The original mapping request needs verification")}
      description={<ActionButton label={text("核对原结果", "Read original result")} disabled={command.busy} onAction={checkReceipt} />} />}
    <QueryState loading={catalog.isPending} error={catalog.error} onRetry={() => catalog.refetch()}>
    {choices.length === 0 ? <Alert type="info" title={text("尚无同时可用的协作Core", "No authorized Core pair is available")}
      description={text("安装双方Core并完成成员授权后，这里显示正式协作。", "Install both Cores and grant membership to see their registered collaborations.")} /> : <>
      <Alert type="info" title={text("明确选择双方对象", "Choose both objects explicitly")}
        description={text("姓名、电话或邮箱不会自动建立客户或关系。填写原对象编号和当前版本。", "Names, phone numbers and email addresses never create customers or mappings automatically. Use original IDs and current revisions.")} />
      <div className={styles.formCard}>
      <Form form={form} layout="vertical" initialValues={{ active: true, ...(sourceRun ? {
        definition: `${sourceRun.definitionId}@${sourceRun.definitionVersion}`, sourceId: sourceRun.source.objectId,
        sourceRevision: sourceRun.source.revision, sourceContainer: sourceRun.source.container?.id
      } : {}) }} disabled={command.busy} onValuesChange={() => setDirty(true)}
        onFinish={values => { if (!saveBlocked) void save(values).catch(() => undefined); }}>
        <div className={styles.fields}><Form.Item name="definition" label={text("协作", "Collaboration")} rules={required}><Select disabled={Boolean(editing) || command.busy}
          options={choices.map(value => ({ label: `${value.title} · v${value.version}`, value: `${value.id}@${value.version}` }))} /></Form.Item>
          <Form.Item name="sourceId" label={text("来源对象编号", "Source object ID")} rules={required}><Input disabled={Boolean(editing) || command.busy} /></Form.Item>
          <Form.Item name="sourceRevision" label={text("来源当前版本", "Current source revision")} rules={required}><Input /></Form.Item>
          <Form.Item name="sourceContainer" label={text("来源经营空间（适用时）", "Source workspace (when applicable)")}><Input disabled={Boolean(editing) || command.busy} /></Form.Item>
          <Form.Item name="targetId" label={text("目标客户编号", "Target customer ID")} rules={required}><Input /></Form.Item>
          <Form.Item name="targetRevision" label={text("目标当前版本", "Current target revision")} rules={required}><Input /></Form.Item>
          <Form.Item name="targetContainer" label={text("目标范围（适用时）", "Target scope (when applicable)")}><Input /></Form.Item></div>
        <Form.Item name="reason" label={text("建立或修正原因", "Reason for this mapping change")} rules={required}><Input maxLength={300} /></Form.Item>
        <Form.Item name="active" label={text("允许后续协作采用", "Allow future collaborations")} valuePropName="checked"><Switch /></Form.Item>
        <div className={styles.actions}><SaveButton form={form} disabled={saveBlocked || command.busy} onSave={save} label={text("保存显式关联", "Save mapping")} />
          <ActionButton variant="secondary" label={text("读取此来源关联", "Read source mappings")} onAction={() => command.run(query, value => {
            acceptPage(value.applied, [], value.result); })} />
          <Button disabled={saveBlocked || command.busy || dirty} onClick={() => { setEditing(undefined); form.resetFields(); setHistory([]); setHistoryPage(undefined); }}>{text("建立另一条关联", "New mapping")}</Button></div>
      </Form>
      </div>
      <ListSection title={text("显式关联", "Mappings")}><Table<CollaborationMapping> rowKey="id" dataSource={rows} pagination={false} sorting={false}
        locale={{ emptyText: <EmptyScene scene="empty" title={text("尚未读取或建立显式关联", "No explicit mappings loaded")} description={text("填写来源信息后点击“读取此来源关联”，或直接保存一条新关联。", "Read mappings for a source or save a new explicit mapping above.")} /> }}
        columns={[
        { title: text("关联编号", "Mapping ID"), dataIndex: "id", render: (value: string) => <strong className={styles.reference}>{value}</strong> },
        { title: text("来源及版本", "Source & rev"), render: (_, row) => `${row.source.objectId} · v${row.source.revision}` },
        { title: text("目标及版本", "Target & rev"), render: (_, row) => `${row.target.objectId} · v${row.target.revision}` },
        { title: text("关联版本", "Revision"), dataIndex: "revision" },
        { title: text("状态", "State"), render: (_, row) => <DataTableStatus variant="soft" tone={row.active ? "success" : "neutral"}>{row.active ? text("有效", "Active") : text("已停用", "Disabled")}</DataTableStatus> },
        { title: text("操作", "Actions"), render: (_, row) => <div className={styles.actions}><Button type="link" disabled={saveBlocked || command.busy || dirty} onClick={() => edit(row)}>{text("修正", "Edit")}</Button>
          <ActionButton variant="secondary" label={text("历史", "History")} disabled={command.busy} onAction={() => historyMove(row.id, undefined, [])} /></div> }
      ]} />{mappingPage && <div className={styles.pagerRow} aria-label={text("关联翻页", "Mapping pages")}>
        <ActionButton variant="secondary" label={text("关联上一页", "Previous mappings")} disabled={command.busy || !mappingPage.previous.length}
          onAction={() => mappingMove(mappingPage.previous.at(-1), mappingPage.previous.slice(0, -1))} />
        <ActionButton variant="secondary" label={text("关联下一页", "Next mappings")} disabled={command.busy || !mappingPage.next}
          onAction={() => mappingMove(mappingPage.next!, [...mappingPage.previous, mappingPage.query.cursor])} /></div>}</ListSection>
      {historyPage && <ListSection title={text("获权历史版本", "Authorized history")}><Table<CollaborationMapping> rowKey="revision" dataSource={history} pagination={false} sorting={false} columns={[
        { title: text("版本", "Revision"), dataIndex: "revision" }, { title: text("目标", "Target"), render: (_, row) => row.target.objectId },
        { title: text("原因", "Reason"), dataIndex: "reason" }, { title: text("操作人", "Changed by"), dataIndex: "updatedBy" },
        { title: text("时间", "Time"), dataIndex: "updatedAt", render: (value: string) => formatLocalTime(value) }
      ]} /><div className={styles.pagerRow} aria-label={text("历史翻页", "History pages")}>
        <ActionButton variant="secondary" label={text("历史上一页", "Previous history")} disabled={command.busy || !historyPage.previous.length}
          onAction={() => historyMove(historyPage.id, historyPage.previous.at(-1), historyPage.previous.slice(0, -1))} />
        <ActionButton variant="secondary" label={text("历史下一页", "Next history")} disabled={command.busy || historyPage.next === null}
          onAction={() => historyMove(historyPage.id, historyPage.next!, [...historyPage.previous, historyPage.before])} /></div></ListSection>}
    </>}
  </QueryState></div>;
}
/** 仅从原协作的受权来源读取候选；用户明确确认后仍由原服务核全局唯一性和未派发状态。 */
function RunMappings({ run, onSelected, onManage }: { run: CollaborationRun; onSelected(): Promise<void>; onManage(): void }) {
  const api = useCollaborationApi(), runtime = useAdminRuntime(), text = useText(), command = useCommand();
  const [cursors, setCursors] = useState<string[]>([]), cursor = cursors.at(-1);
  const [uncertain, setUncertain] = useState(false), submitted = useRef(false);
  const query = useQuery({ queryKey: ["collaboration", runtime.currentSessionEpoch(), "run-mappings", run.id, run.revision, cursor],
    queryFn: ({ signal }) => api.mappings({ definitionId: run.definitionId, definitionVersion: run.definitionVersion, source: run.source, cursor }, signal),
    refetchOnWindowFocus: false });
  const current = useRef({ run, page: query.data, fetching: query.isFetching });
  current.current = { run, page: query.data, fetching: query.isFetching };
  const select = (mapping: CollaborationMapping) => command.run(async assertCurrent => {
    if (submitted.current || !mapping.active || current.current.run !== run || current.current.page !== query.data || current.current.fetching)
      throw new Error("mapping_selection_changed");
    assertCurrent(); submitted.current = true;
    try { return await api.select(run.id, { revision: run.revision, mappingId: mapping.id, mappingRevision: mapping.revision }); }
    catch (error) { if (command.isCurrent()) setUncertain(true); throw error; }
  }, onSelected);
  return <ListSection title={text("可采用的关联", "Available mappings")}
    extra={<Button icon={<SlidersHorizontal size={15} />} onClick={onManage}>{text("管理关联", "Manage mappings")}</Button>}>
    {query.data?.conflict ? <p className={styles.conflictNote}><AlertTriangle size={15} aria-hidden />{text("同一来源有多个有效目标。请核实后修正或停用多余关联。", "This page contains multiple active mappings. Resolve or disable extra mappings first.")}</p>
      : <p className={styles.sectionHint}>{text("确认采用前请核对目标。若有多个有效关联，请先修正；确认时会再次核对唯一性。", "Check the target before confirming. Resolve multiple active mappings first; uniqueness is checked again when confirming.")}</p>}
    {command.error && <Alert type="error" title={command.error} />}
    {uncertain && <Alert type="warning" title={text("确认结果待核，请刷新原协作记录。当前不会再次提交关联。", "The selection is unconfirmed. Refresh the original collaboration; this page will not submit another selection.")} />}
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch()}>
      <Table<CollaborationMapping> rowKey="id" dataSource={query.data?.rows ?? []} pagination={false} sorting={false}
        locale={{ emptyText: <EmptyScene scene="empty" title={text("本页没有可见关联", "No visible mappings on this page")} description={text("可查看下一页，或先建立／修正此来源的关联。", "Check the next page or create or correct a mapping for this source.")} /> }}
        columns={[
        { title: text("关联编号", "Mapping ID"), dataIndex: "id", render: (value: string) => <strong className={styles.reference}>{value}</strong> },
        { title: text("目标对象", "Target"), render: (_, mapping) => mapping.target.objectId },
        { title: text("目标版本", "Target rev"), render: (_, mapping) => mapping.target.revision },
        { title: text("关联版本", "Mapping rev"), dataIndex: "revision" },
        { title: text("状态", "State"), render: (_, mapping) => <DataTableStatus variant="soft" tone={mapping.active ? "success" : "neutral"}>{mapping.active ? text("有效", "Active") : text("已停用", "Disabled")}</DataTableStatus> },
        { title: text("操作", "Action"), render: (_, mapping) => uncertain ? <span className={styles.mutedValue}>{text("待核对原记录", "Check original record")}</span>
          : query.data?.conflict ? <span className={styles.mutedValue}>{text("暂不可用", "Unavailable")}</span>
          : <ConfirmAction tone="neutral" label={text("采用此关联", "Use this mapping")}
          disabled={!mapping.active || command.busy || query.isFetching || uncertain || submitted.current || Boolean(query.data?.conflict)}
          onConfirm={() => select(mapping)} /> }
      ]} />
      <div className={styles.pagerRow}>
        {(cursors.length > 0 || query.data?.nextCursor) && <>
          <Button disabled={command.busy || query.isFetching || !cursors.length}
            onClick={() => setCursors(value => value.slice(0, -1))}>{text("上一页", "Previous")}</Button>
          <Button disabled={command.busy || query.isFetching || !query.data?.nextCursor}
            onClick={() => { if (query.data?.nextCursor) setCursors(value => [...value, query.data!.nextCursor!]); }}>{text("下一页", "Next")}</Button>
        </>}
        {query.data?.conflict && <Button type="primary" onClick={onManage}>{text("修正多余关联", "Resolve extra mappings")}</Button>}
      </div>
    </QueryState>
  </ListSection>;
}
function RunDetail({ id }: { id: string }) {
  const api = useCollaborationApi(), runtime = useAdminRuntime(), text = useText(), command = useCommand(), navigate = useNavigate();
  const { automationPage } = usePlatformApplication();
  const query = useQuery({ queryKey: ["collaboration", runtime.currentSessionEpoch(), "run", id], queryFn: ({ signal }) => api.detail(id, signal), refetchOnWindowFocus: false });
  const row = query.data, refresh = async () => { await query.refetch({ throwOnError: true }); };
  const executionPath = (executionId: string | null) => automationPage && canManageAutomation(runtime.getSession().user)
    && executionId && /^auto_[a-f0-9-]{36}$/u.test(executionId) ? `${AUTOMATION_PAGE_PATH}/executions/${encodeURIComponent(executionId)}` : null;
  const openMappings = () => { if (row) navigate(`${COLLABORATION_PAGE_PATH}?view=mappings&run=${encodeURIComponent(row.run.id)}`); };
  return <div className={styles.stack}>
    <div className={styles.detailToolbar}>
      <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => navigate(COLLABORATION_PAGE_PATH)}>{text("协作记录", "Collaborations")}</Button>
      <ActionButton variant="secondary" label={text("刷新原记录", "Refresh original record")} onAction={refresh} />
    </div>
    {command.error && <Alert type="error" title={command.error} />}
    <QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{row && <>
      <div className={styles.detailTitleRow}>
        <div className={styles.detailHeading}>
          <h2>{text("协作", "Collaboration")} {row.run.id}</h2>
          <State value={row.state} />
        </div>
      </div>
      <section className={styles.bridgeCard} aria-label={text("协作来源与目标", "Collaboration source and target")}>
        <div className={styles.endpoint}>
          <span className="uxd-symbol" data-tone="info"><Blocks size={18} aria-hidden /></span>
          <div className={styles.endpointBody}>
            <span className={styles.endpointLabel}>{text("来源对象", "Source object")}</span>
            <strong className={styles.endpointId}>{row.run.source.objectId}</strong>
            <span className={styles.endpointSub}>
              {[row.run.source.container?.id, `${text("版本", "Rev")} ${row.run.source.revision}`, `${text("原事件", "Event")} ${row.run.sourceEventId}`].filter(Boolean).join(" · ")}
            </span>
          </div>
        </div>
        <div className={styles.bridgeConnector}>
          <span className={`${styles.bridgeDot} ${styles.bridgeDotSource}`} aria-hidden />
          <span className={styles.bridgeLine} aria-hidden />
          <span className={row.run.mapping ? styles.bridgePill : `${styles.bridgePill} ${styles.bridgePillMuted}`}>
            {row.run.mapping ? <><Link2 size={14} aria-hidden />{row.run.mapping.id} · v{row.run.mapping.revision}</>
              : <><Link2Off size={14} aria-hidden />{text("尚未采用关联", "Not linked yet")}</>}
          </span>
          <span className={styles.bridgeLine} aria-hidden />
          <span className={row.run.mapping ? `${styles.bridgeDot} ${styles.bridgeDotLinked}` : styles.bridgeDot} aria-hidden />
        </div>
        <div className={styles.endpoint}>
          <span className="uxd-symbol" data-tone={row.run.mapping ? "success" : "neutral"}><Building2 size={18} aria-hidden /></span>
          <div className={styles.endpointBody}>
            <span className={styles.endpointLabel}>{text("目标对象", "Target object")}</span>
            <strong className={styles.endpointId}>{row.run.mapping?.target.objectId ?? text("尚未指定", "Not selected")}</strong>
            <span className={styles.endpointSub}>
              {row.run.mapping
                ? [row.run.mapping.target.container?.id, `${text("版本", "Rev")} ${row.run.mapping.target.revision}`].filter(Boolean).join(" · ")
                : text("需明确选择目标", "Select target explicitly")}
            </span>
          </div>
        </div>
      </section>
      {["partial", "unknown"].includes(row.state) && <Alert type="warning" title={text("已完成步骤保持原结果", "Completed steps keep their original results")}
        description={text("核对结果不明的原动作，或接续未派发步骤。取消和超时不表示业务已回滚。", "Check an unknown original result or continue an undispatched step. Cancellation and timeout do not prove rollback.")} />}
      {!row.run.mapping && (row.steps.some(step => step.recovery === "read_original_result")
        ? <>
            <Alert type="warning" title={text("原步骤可能已经派发，请先核对原结果。", "An original step may have been dispatched. Check its original result first.")} />
            <div className={styles.actions}><Button onClick={openMappings}>{text("建立或修正此来源关联", "Create or correct source mappings")}</Button></div>
          </>
        : <RunMappings key={`${row.run.id}:${row.run.revision}`} run={row.run} onSelected={refresh} onManage={openMappings} />)}
      <ListSection title={text("原业务步骤", "Original business steps")}><Table rowKey="stepId" dataSource={row.steps} pagination={false} sorting={false} columns={[
        { title: text("步骤", "Step"), dataIndex: "stepId", render: (value: string) => <strong>{value}</strong> },
        { title: text("状态", "State"), render: (_, step) => <State value={step.state} /> },
        { title: text("原动作键", "Original action key"), render: (_, step) => <span className={styles.reference}>{step.actionKey ?? "—"}</span> },
        { title: text("原结果", "Original result"), render: (_, step) => <span className={step.originalResult ? styles.reference : styles.mutedValue}>{step.originalResult ? `${step.originalResult.type} · ${step.originalResult.id}` : text("暂无", "None")}</span> },
        { title: text("处理", "Action"), render: (_, step) => {
          const path = executionPath(step.executionId);
          // 与原执行页使用相同的恢复入口；当前权限、次数及停派发仍由原服务核定。
          const action = !step.executionId ? null : step.recovery === "read_original_result"
            ? ["unknown", "manual", "cancel_requested"].includes(step.state) ? "reconcile" : null
            : ["manual", "waiting_approval"].includes(step.state)
              && ["dependency_unavailable", "preparation_changed", "approval_required"].includes(step.reason ?? "") ? "resume" : null;
          return path || action ? <div className={styles.actions}>
            {path && <Button type="link" onClick={() => {
              const currentPath = executionPath(step.executionId);
              if (command.isCurrent() && currentPath) navigate(currentPath);
            }}>{text("查看原执行", "View original run")}</Button>}
            {action === "reconcile" && <ActionButton variant="secondary" disabled={command.busy}
              label={text("安排原结果核对", "Schedule result check")} onAction={() => command.run(() => api.step(id, step.stepId, action), refresh)} />}
            {action === "resume" && <ConfirmAction tone="neutral" disabled={command.busy}
              label={text("接续原步骤", "Continue original step")} onConfirm={() => command.run(() => api.step(id, step.stepId, action), refresh)} />}
          </div> : <span className={styles.mutedValue}>—</span>;
        } }
      ]} /></ListSection>
      {row.run.mapping && <p className={styles.footerHint}><Link2 size={14} aria-hidden />{text("本次协作已锁定目标版本。执行结果见各原业务步骤。", "This collaboration pins the target revision. Check each original business step for execution results.")}</p>}
    </>}</QueryState>
  </div>;
}
function Overview() {
  const api = useCollaborationApi(), runtime = useAdminRuntime(), text = useText(), navigate = useNavigate(), location = useLocation();
  const params = new URLSearchParams(location.search), view = params.get("view") === "mappings" ? "mappings" : "runs";
  const sourceId = params.get("run"), validSource = CollaborationIdSchema.safeParse(sourceId);
  const [cursor, setCursor] = useState<string>();
  const source = useQuery({ queryKey: ["collaboration", runtime.currentSessionEpoch(), "mapping-source-run", sourceId],
    queryFn: ({ signal }) => api.detail(sourceId!, signal), enabled: view === "mappings" && validSource.success, refetchOnWindowFocus: false });
  const query = useQuery({ queryKey: ["collaboration", runtime.currentSessionEpoch(), "runs", cursor], queryFn: ({ signal }) => api.runs(cursor, signal), enabled: view === "runs" });
  return <>
    <div className={styles.tabsBar}>
      <Tabs className="uxd-section-tabs" activationMode="manual" activeKey={view} onChange={next => navigate(`${COLLABORATION_PAGE_PATH}?view=${next}`)}
        items={[{ key: "runs", label: text("协作记录", "Collaborations") }, { key: "mappings", label: text("业务关联", "Business mappings") }]} />
      {view === "runs" && <Button type="text" icon={<RefreshCw size={16} />} aria-label={text("刷新协作记录", "Refresh collaborations")}
        loading={query.isFetching} onClick={() => { void query.refetch(); }} />}
    </div>
    {view === "mappings" ? sourceId ? !validSource.success ? <Alert type="error" title={text("协作编号无效，请从协作列表重新进入。", "Invalid collaboration reference. Reopen it from the list.")} />
      : <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch()}>{source.data && <>
        <div><Button type="text" icon={<ArrowLeft size={16} />} onClick={() => navigate(`${COLLABORATION_PAGE_PATH}/runs/${encodeURIComponent(source.data.run.id)}`)}>{text("返回来源协作", "Back to source collaboration")}</Button></div>
        <div className={styles.sectionHead}>
          <div className={styles.sectionTitle}>
            <h2>{text("业务关联", "Business mappings")}</h2>
            <span className={styles.sectionHint}>{text("来源信息已从当前获权协作带入。明确填写目标，保存后返回协作确认采用。", "Source details come from the authorized collaboration. Choose the target explicitly, then return to confirm the mapping.")}</span>
          </div>
        </div>
        <MappingPanel key={source.data.run.id} sourceRun={source.data.run} /></>}</QueryState>
      : <>
        <div className={styles.sectionHead}>
          <div className={styles.sectionTitle}>
            <h2>{text("业务关联", "Business mappings")}</h2>
            <span className={styles.sectionHint}>{text("显式维护跨业务对象对应关系与历史修订", "Explicitly maintain cross-business object mappings and history")}</span>
          </div>
        </div>
        <MappingPanel />
      </> : <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch()}>
      <div className={styles.sectionHead}>
        <div className={styles.sectionTitle}>
          <h2>{text("协作记录", "Collaborations")}</h2>
          <span className={styles.sectionHint}>{text("按当前有权查看的来源和目标列出", "Listed by currently authorized sources and targets")}</span>
        </div>
      </div>
      <Table<CollaborationRun> rowKey="id" dataSource={query.data?.rows ?? []} pagination={false} sorting={false}
        locale={{ emptyText: <EmptyScene scene="empty" title={text("暂无协作记录", "No collaboration records")} description={text("启用跨业务协作后，当前有权查看的来源与目标协作将展示在此。", "Authorized cross-business collaboration runs will appear here.")} /> }}
        columns={[
        { title: text("来源对象", "Source object"), render: (_, row) => <span className={styles.identityCell}>
          <span className="uxd-symbol" data-tone={["waiting_mapping", "mapping_conflict"].includes(row.status) ? "violet" : "info"}><Network size={18} aria-hidden /></span>
          <DataTableText primary={row.source.objectId} secondary={`${text("协作", "Run")} ${row.id}`} />
        </span> },
        { title: text("关联目标", "Target"), render: (_, row) => row.mapping?.target.objectId
          ? <span className={styles.targetCell}><span className={styles.targetArrow} aria-hidden>→</span>{row.mapping.target.objectId}</span>
          : <span className={styles.mutedValue}>{row.status === "mapping_conflict" ? text("有多个候选", "Multiple candidates") : row.status === "waiting_mapping" ? text("待选择", "Awaiting selection") : "—"}</span> },
        { title: text("关联状态", "Mapping state"), render: (_, row) => <State value={row.status} /> },
        { title: text("更新时间", "Updated"), dataIndex: "updatedAt", render: (value: string) => formatLocalTime(value) },
        { title: text("操作", "Action"), render: (_, row) => <Button type="link" icon={<ListChecks size={15} />} onClick={() => navigate(`${COLLABORATION_PAGE_PATH}/runs/${encodeURIComponent(row.id)}`)}>{text("步骤与结果", "Steps & results")}</Button> }
      ]} />
      <div className={styles.pagerRow}><Button disabled={!cursor} onClick={() => setCursor(undefined)}>{text("返回首页", "First page")}</Button>
        <Button disabled={!query.data?.nextCursor} onClick={() => setCursor(query.data!.nextCursor!)}>{text("下一页", "Next page")}</Button></div>
    </QueryState>}</>;
}
export function CollaborationPage() {
  const { user, tenant, sessionVerified } = useAdminSession(), runtime = useAdminRuntime(), text = useText(), location = useLocation();
  const identity = JSON.stringify([runtime.currentSessionEpoch(), user?.id, user?.permissions, user?.dataScope]);
  if (!sessionVerified || !canManageCollaboration(user)) return <Result status="403" title={text("需要当前租户协作管理权限", "Current tenant collaboration permission required")} />;
  const match = location.pathname.match(/^\/settings\/collaboration\/runs\/([a-zA-Z0-9_.:-]+)$/u);
  return <div className={styles.stack} key={identity}><PageHeading brandName={resolveAdminBrandName(tenant, user)} title={text("业务协作", "Business collaboration")} />
    {match ? <RunDetail key={match[1]} id={match[1]} /> : location.pathname === COLLABORATION_PAGE_PATH ? <Overview /> : <Result status="404" title="404" />}</div>;
}

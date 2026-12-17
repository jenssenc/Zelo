/** Optional list capabilities. Domain pages choose fields and legal actions; this layer never invents writes. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FileSpreadsheet, Grid2X2, Rows3, Upload } from "lucide-react";
import { AnimatedIcon } from "../AnimatedIcon";
import { useLocale } from "../../../app/locale";
import { useBusinessUiScope } from "../BusinessUiScope";
import { Button } from "../Button";
import { App } from "../App";
import { Modal } from "../Modal";
import { Input } from "../Input";
import { Segmented } from "../Segmented";
import { CSV_LIMITS, ListPreflightError, downloadCsv, exportRows, importRecords, type ListExport, type ListImport } from "./listTransfer";
import styles from "./ListCapabilities.module.css";
import { RecordCard, type RecordCardConfig } from "./RecordCard";
import { usePrefersReducedMotion } from "../../../lib/usePrefersReducedMotion";
import { SelectionToolbar } from "../../selection-toolbar/archive/SelectionToolbar";
import "../../selection-toolbar/adapter.css";
export type ListCard<T> = RecordCardConfig<T>;
export interface ListBatchAction<T> {
  key: string; label: string; danger?: boolean; reason?: boolean;
  eligible: (row: T) => boolean;
  /** Must read current authorization, including after every await. */
  allowed: () => boolean;
  run: (row: T, reason: string) => Promise<unknown>;
  onComplete: () => Promise<unknown>;
}
type Outcome = { row: number; name: string; status: "ready" | "duplicate" | "invalid" | "success" | "failed" | "unknown" | "stopped"; error?: string };
const labels: Record<Outcome["status"], string> = { ready: "待导入", duplicate: "重复，已跳过", invalid: "校验失败", success: "已完成", failed: "操作失败", unknown: "结果待核实", stopped: "未执行" };
function OperationRows({ rows, preview }: { rows: readonly Outcome[]; preview?: boolean }) {
  const { t } = useLocale();
  return <>
    {rows.some(row => row.status === "unknown") && <div className={styles.notice} role="alert">
      {t("部分结果待核实。请先按编号核对原记录，避免重复提交。")}
    </div>}
    <div className={styles.preview} tabIndex={0} role="region" aria-label={t("逐行核对")}>
      <table><thead><tr><th>{t("行号")}</th><th>{t("编号")}</th><th>{t(preview ? "符合条件" : "结果")}</th></tr></thead>
        <tbody>{rows.map(item => <tr key={item.row}><td>{item.row || "—"}</td><td>{item.name || "—"}</td>
          <td><span className={styles.outcome} data-status={item.status}>{t(preview
            ? item.status === "ready" ? "符合条件" : "不符合条件，跳过"
            : labels[item.status])}</span>{item.error && ` · ${t(item.error)}`}</td></tr>)}</tbody>
      </table>
    </div>
  </>;
}
function requestError(error: unknown) {
  const status = (error as { response?: { status?: number } })?.response?.status;
  return { unknown: !(error instanceof ListPreflightError) && (!status || status >= 500 || status === 408), message: error instanceof Error ? error.message : "操作失败" };
}

function refreshFailed(result: unknown) {
  return Boolean(result && typeof result === "object" && "isError" in result && result.isError);
}

export function ListTransferTools<T>({ config, rows, busy, importConfig, loadExportRows }: { config?: ListExport<T>; rows: T[]; busy?: boolean; importConfig?: ListImport<unknown>; loadExportRows?: () => Promise<T[]> }) {
  const { t } = useLocale();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [importMounted, setImportMounted] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { currentIdentity: listIdentity } = useBusinessUiScope();
  const exportLocked = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  async function handleExport() {
    if (!config || busy || !rows.length || exportLocked.current) return;
    exportLocked.current = true;
    setExporting(true);
    const identity = listIdentity();
    try {
      const result = loadExportRows ? await loadExportRows() : rows;
      if (active.current && identity === listIdentity()) exportRows(config, result);
    } catch {
      if (active.current && identity === listIdentity()) message.error(t("导出失败，请重试"));
    } finally {
      exportLocked.current = false;
      setExporting(false);
    }
  }
  if (!config && !importConfig) return null;
  const exportLabel = !loadExportRows && config?.scope === "page" ? "导出本页" : "导出";
  return <div className={styles.tools}>
    {importConfig && <Button size="small" disabled={busy || !importConfig.allowed()} aria-label={t("导入")} title={t("导入")} icon={<AnimatedIcon name="upload" />} onClick={() => { setImportMounted(true); setOpen(true); }}><span className={styles.transferLabel}>{t("导入")}</span></Button>}
    {config && <Button size="small" loading={exporting} disabled={busy || exporting || !rows.length} aria-label={t(exportLabel)} title={t(exportLabel === "导出本页" ? "导出当前页" : "导出筛选结果")} icon={<AnimatedIcon name="download" />} onClick={() => void handleExport()}><span className={styles.transferLabel}>{t(exportLabel)}</span></Button>}
    {importConfig && importMounted && <ListImportDialog key={listIdentity()} open={open} config={importConfig} onClose={() => setOpen(false)} onClosed={() => setImportMounted(false)} />}
  </div>;
}

export function ListViewSwitch({ value, onChange, disabled }: { value: "list" | "cards"; onChange: (value: "list" | "cards") => void; disabled?: boolean }) {
  const { t } = useLocale();
  return <div className={styles.switch}><Segmented<"list" | "cards"> iconOnly aria-label={t("显示方式")} value={value} disabled={disabled} onChange={onChange} options={[
    { value: "list", label: <span className={styles.viewIcon} title={t("列表视图")}><Rows3 size={16} aria-hidden="true" /><span className={styles.srOnly}>{t("列表视图")}</span></span> },
    { value: "cards", label: <span className={styles.viewIcon} title={t("卡片视图")}><Grid2X2 size={16} aria-hidden="true" /><span className={styles.srOnly}>{t("卡片视图")}</span></span> },
  ]} /></div>;
}
export function ListCards<T>({ rows, config, getKey, selected, onSelect, busy, canSelect }: {
  rows: T[]; config: ListCard<T>; getKey: (row: T, index: number) => string; selected?: Set<string>;
  onSelect?: (row: T, checked: boolean, key: string) => void; busy?: boolean; canSelect?: (row: T) => boolean;
}) {
  const [activeKey, setActiveKey] = useState<string>();
  // Browsing highlights the first visible record without adding it to a bulk operation.
  const keys = rows.map((row, index) => getKey(row, index));
  const currentKey = activeKey && keys.includes(activeKey) ? activeKey : keys[0];
  return <div className={styles.grid} data-presentation={config.listing ? "product-listing" : undefined} aria-busy={busy || undefined}>
    {rows.map((row, index) => {
      const key = keys[index];
      return <RecordCard key={key} row={row} rowKey={key} config={config}
        current={config.listing ? key === currentKey : undefined} onActivate={config.listing ? () => setActiveKey(key) : undefined}
        selected={selected?.has(key) ?? false} disabled={busy || canSelect?.(row) === false}
        onSelect={onSelect ? checked => onSelect(row, checked, key) : undefined} />;
    })}
  </div>;
}

function ListImportDialog({ config, onClose, onClosed, open }: { config: ListImport<unknown>; onClose: () => void; onClosed: () => void; open: boolean }) {
  const { t } = useLocale();
  const { currentIdentity: listIdentity } = useBusinessUiScope();
  const [identity] = useState(listIdentity);
  const [items, setItems] = useState<Array<Outcome & { value?: unknown }>>([]);
  const [filename, setFilename] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [finished, setFinished] = useState(false);
  const locked = useRef(false), generation = useRef(0);
  useLayoutEffect(() => () => { generation.current++; }, [open]);
  const allowed = () => identity === listIdentity() && config.allowed();
  async function load(file?: File) {
    if (!file || !open || locked.current || !allowed()) return;
    const version = ++generation.current;
    setItems([]); setError(""); setFinished(false); setFilename(file.name);
    if (file.size > CSV_LIMITS.bytes) { setBusy(false); setError(t("文件不能超过 2MB")); return; }
    setBusy(true);
    try {
      const text = await file.text();
      if (version !== generation.current || !allowed()) return;
      const records = importRecords(text, config.fields);
      const keys = new Set(await config.existingKeys());
      if (version !== generation.current || !allowed()) return;
      setItems(records.map((record, index) => {
        try {
          const value = config.parse(record), key = config.key(value);
          if (!key) throw new Error(t("唯一编号不能为空"));
          const duplicate = keys.has(key); keys.add(key);
          return { row: index + 2, name: key, value, status: duplicate ? "duplicate" : "ready" };
        } catch (issue) { return { row: index + 2, name: "", status: "invalid", error: issue instanceof Error ? issue.message : t("格式错误") }; }
      }));
    } catch (issue) { if (version === generation.current) setError(t(issue instanceof Error ? issue.message : "读取失败")); }
    finally { if (version === generation.current) setBusy(false); }
  }
  async function submit() {
    if (!open || locked.current || busy || finished || !allowed() || items.some(item => item.status === "invalid")) return;
    locked.current = true; setBusy(true);
    const version = generation.current;
    const next = items.slice();
    try {
      const keys = new Set(await config.existingKeys());
      for (const [index, item] of next.entries()) {
        if (version !== generation.current || identity !== listIdentity()) return;
        if (item.status !== "ready") continue;
        if (!allowed()) break;
        if (keys.has(item.name)) { next[index] = { ...item, status: "duplicate" }; continue; }
        try {
          const result = await config.create(item.value);
          const skipped = result && typeof result === "object" && "skipped" in result && result.skipped === true;
          next[index] = { ...item, status: skipped ? "duplicate" : "success" };
          keys.add(item.name);
        }
        catch (issue) {
          const failure = requestError(issue);
          next[index] = { ...item, status: failure.unknown ? "unknown" : "failed", error: failure.message };
          break;
        }
        if (version !== generation.current || identity !== listIdentity()) return;
        setItems(next.slice());
      }
      if (version !== generation.current || identity !== listIdentity()) return;
      // Losing access or an unknown write ends this batch permanently.
      setItems(next.map(item => item.status === "ready" ? { ...item, status: "stopped" } : item));
      setFinished(true);
      if (allowed()) {
        const result = await config.onComplete();
        if (version === generation.current && identity === listIdentity() && refreshFailed(result)) setError(t("刷新失败，请重试"));
      }
    } catch (issue) {
      if (version === generation.current && identity === listIdentity()) setError(t(issue instanceof Error ? issue.message : "操作失败"));
    } finally {
      locked.current = false;
      if (version === generation.current) setBusy(false);
    }
  }
  const remaining = items.filter(item => item.status === "ready").length;
  const invalid = items.filter(item => item.status === "invalid").length;
  return <Modal presentation="bottom" open={open} afterClose={onClosed} title={t("导入资料")} onCancel={() => { if (!busy) onClose(); }} closable={!busy} maskClosable={!busy} keyboard={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>{t("关闭")}</Button>
    {finished ? <Button disabled={busy || !allowed()} onClick={() => { if (allowed()) downloadCsv(`${config.filename}-${t("导入结果")}`, [["row", "key", "status", "error"], ...items.map(item => [item.row, item.name, t(labels[item.status]), item.error ?? ""])]); }}>{t("下载结果")}</Button>
      : <Button type="primary" loading={busy} disabled={!allowed() || !items.some(item => item.status === "ready") || items.some(item => item.status === "invalid")} onClick={() => void submit()}>{t("确认导入")}</Button>}
  </>}>
    <div className={styles.importBody}>
      <div className={styles.fileHeader}><strong>{t("选择 CSV 文件")}</strong>
        <Button size="small" icon={<AnimatedIcon name="download" />} disabled={busy || !allowed()} onClick={() => downloadCsv(config.filename, [config.fields.map(field => field.key)])}>{t("下载模板")}</Button>
      </div>
      <label className={styles.file} data-picked={!!filename || undefined} data-invalid={!!error && !items.length || undefined}>
        {filename ? <FileSpreadsheet aria-hidden size={20}/> : <Upload aria-hidden size={20}/>}
        <strong>{filename || t("选择 CSV 文件")}</strong>
        {filename && !finished && !busy && <span>{t("重新选择")}</span>}
        <input aria-label={t("选择 CSV 文件")} type="file" accept=".csv,text/csv" disabled={busy || finished || !allowed()}
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void load(file); }} />
      </label>
      <div className={styles.meta}>{t("仅新增，重复项跳过。CSV，最多 500 条、2MB。")}</div>
      <div className={styles.meta}>{t("重复项以提交时核验为准。")}</div>
      <div className={styles.meta}>{config.fields.map(field => `${field.key}: ${t(field.label)}${field.required ? " *" : ""}${field.example ? ` (${field.example})` : ""}`).join(" · ")}</div>
      {error && <div role="alert" className={styles.error}>{error}</div>}
      {busy && !finished && <progress className={styles.progress} aria-label={t("导入资料")}
        max={items.length || 1} value={items.length ? items.length - remaining : undefined}/>}
      {!!items.length && <><div role="status">{!finished && <>{t("可导入")} {remaining} · </>}{t("已完成")} {items.filter(item => item.status === "success").length} · {t("跳过")} {items.filter(item => item.status === "duplicate").length}</div>
        {invalid > 0 && <div className={styles.error} role="alert">{t("校验失败")} {invalid} · {t("请修正文件后重新选择")}</div>}
        <OperationRows rows={items}/></>}
    </div>
  </Modal>;
}

export function ListSelectionBar<T>({ rows, clear, config, actions = [], busy, onSelectPage, onRefresh }: {
  rows: T[]; clear: () => void; config?: ListExport<T>; actions?: ListBatchAction<T>[]; busy?: boolean;
  onSelectPage?: () => void; onRefresh?: () => unknown;
}) {
  const { t } = useLocale();
  const { currentIdentity: listIdentity, selectionCommand } = useBusinessUiScope();
  const reduced = usePrefersReducedMotion();
  const [action, setAction] = useState<ListBatchAction<T>>(), [reason, setReason] = useState("");
  const [actionOpen, setActionOpen] = useState(false);
  const [actionRows, setActionRows] = useState<T[]>([]);
  const [reviewed, setReviewed] = useState<readonly boolean[]>([]);
  const [running, setRunning] = useState(false), [results, setResults] = useState<Outcome[]>([]);
  const [refreshError, setRefreshError] = useState(false);
  const [identity] = useState(listIdentity);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = () => mounted.current && identity === listIdentity();
  const locked = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = barRef.current, host = bar?.parentElement;
    if (!bar || !host) return;
    const measure = () => host.style.setProperty("--rental-list-bulk-bar-height", `${bar.getBoundingClientRect().height}px`);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(bar);
    return () => { observer?.disconnect(); host.style.removeProperty("--rental-list-bulk-bar-height"); };
  }, [rows.length]);
  const owner = useId(), latestClear = useRef(clear);
  latestClear.current = clear;
  useEffect(() => {
    const changed = (event: Event) => { if ((event as CustomEvent<string>).detail !== owner) latestClear.current(); };
    window.addEventListener("rental-list-selection-owner", changed);
    return () => window.removeEventListener("rental-list-selection-owner", changed);
  }, [owner]);
  useEffect(() => { if (rows.length) window.dispatchEvent(new CustomEvent("rental-list-selection-owner", { detail: owner })); }, [rows.length, owner]);
  async function execute() {
    if (!action || !actionOpen || busy || results.length || locked.current || !current() || !action.allowed() || action.reason && !reason.trim()) return;
    locked.current = true; setRunning(true);
    const outcomes: Outcome[] = [];
    let stopped = false;
    try {
      for (const [index, row] of actionRows.entries()) {
        if (!current()) return;
        if (!stopped && !action.allowed()) stopped = true;
        const name = String(config?.fields[0]?.value(row) ?? index + 1);
        if (stopped || !reviewed[index] || !action.eligible(row)) {
          outcomes.push({ row: index + 1, name, status: "stopped" });
          continue;
        }
        try { await action.run(row, reason.trim()); outcomes.push({ row: index + 1, name, status: "success" }); }
        catch (issue) {
          const failure = requestError(issue);
          outcomes.push({ row: index + 1, name, status: failure.unknown ? "unknown" : "failed", error: failure.message });
          stopped = true;
        }
      }
      if (!current()) return;
      setResults(outcomes);
      // A refresh failure must never replace the outcomes of dispatched rows.
      if (action.allowed()) await refreshResults(() => action.onComplete());
    } catch {
      if (!current()) return;
      setResults([...outcomes, { row: 0, name: t("批量操作"), status: "failed" }]);
    } finally {
      locked.current = false;
      if (current()) setRunning(false);
    }
  }
  async function refreshResults(read: () => unknown) {
    try {
      const result = await read();
      if (current()) setRefreshError(refreshFailed(result));
    } catch {
      if (current()) setRefreshError(true);
    }
  }
  async function retryRefresh() {
    if (!onRefresh || !current() || locked.current || busy || !action?.allowed()) return;
    locked.current = true; setRunning(true);
    try { await refreshResults(onRefresh); }
    finally {
      locked.current = false;
      if (current()) setRunning(false);
    }
  }
  return <>
    <div ref={barRef} data-list-selection-bar="" className={`${styles.selectionHost} rental-selection-toolbar`}>
      <SelectionToolbar count={rows.length} countPrefix={`${t("已选择")} `} toolbarLabel={t("批量操作")} clearLabel={t("清除选择")}
        busy={busy || running} clearDisabled={running} reducedMotion={reduced} onClear={() => {
          const host = barRef.current?.parentElement;
          const returnFocus = barRef.current?.contains(document.activeElement);
          clear();
          if (returnFocus) requestAnimationFrame(() => host?.querySelector<HTMLElement>('button[role="checkbox"]:not(:disabled), input[type="checkbox"]:not(:disabled)')?.focus({ preventScroll: true }));
        }} actions={[
          ...(onSelectPage ? [{ label: t("选择当前页"), disabled: busy || running, onClick: onSelectPage }] : []),
          ...(selectionCommand ? [{ label: selectionCommand.label, icon: <AnimatedIcon name="ai" />, disabled: busy || running, onClick: () => {
            const host = barRef.current?.parentElement;
            if (host) selectionCommand.run(host, rows.length);
          } }] : []),
          ...(config ? [{ label: t("导出所选"), icon: <AnimatedIcon name="download" />, disabled: busy || running, onClick: () => exportRows(config, rows) }] : []),
          ...actions.filter(item => item.allowed()).map(item => ({ label: t(item.label), destructive: item.danger,
            disabled: busy || running || !rows.some(item.eligible),
            onClick: () => { setAction(item); setActionOpen(true); setActionRows([...rows]); setReviewed(rows.map(row => item.eligible(row))); setReason(""); setResults([]); setRefreshError(false); } }))
        ]} />
    </div>
    {action && <Modal open={actionOpen} afterClose={() => setAction(undefined)} title={t(action.label)} closable={!running} maskClosable={!running} keyboard={!running} onCancel={() => { if (!running) setActionOpen(false); }} footer={<>
      <Button disabled={running} onClick={() => setActionOpen(false)}>{t("关闭")}</Button>
      {!!results.length && <Button disabled={running} onClick={() => downloadCsv(t("批量操作结果"), [["row", "key", "status", "error"], ...results.map(item => [item.row, item.name, t(labels[item.status]), item.error ?? ""])])}>{t("下载结果")}</Button>}
      {refreshError && onRefresh && <Button loading={running} disabled={busy || !action.allowed()} icon={<AnimatedIcon name="refresh" />} onClick={() => void retryRefresh()}>{t("刷新表格")}</Button>}
      {!results.length && <Button type="primary" danger={action.danger} loading={running} disabled={busy || !action.allowed() || !actionRows.some((row, i) => reviewed[i] && action.eligible(row)) || action.reason && !reason.trim()} onClick={() => void execute()}>{t("确认")}</Button>}
    </>}><div className={styles.importBody}>{!results.length && <div>{t("符合条件")} {actionRows.filter((row, i) => reviewed[i] && action.eligible(row)).length} / {actionRows.length}</div>}
      {refreshError && <div role="alert" className={styles.error}>{t("刷新失败，请重试")}</div>}
      {action.reason && <Input.TextArea aria-label={t("操作原因")} placeholder={t("操作原因")} value={reason} disabled={running || !!results.length} maxLength={500} onChange={event => setReason(event.target.value)} />}
      {!!results.length && <div role="status">{t("已完成")} {results.filter(item => item.status === "success").length} / {actionRows.length}</div>}
      <OperationRows preview={!results.length} rows={results.length ? results : actionRows.map((row, index) => ({
        row: index + 1, name: String(config?.fields[0]?.value(row) ?? t("第 {index} 条", { index: index + 1 })),
        status: reviewed[index] && action.eligible(row) ? "ready" : "stopped",
      }))}/>
    </div></Modal>}
  </>;
}

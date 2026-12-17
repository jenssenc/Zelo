/** 原票据工作台集中预检及逐票登记，使用公共文件、表单和原操作恢复；不触发匹配或开票。 */
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { Alert, Button, Form, UnsavedChangesGuard, useCoreForm, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, ConfirmAction, DataTableMoney, FileUpload, FormSection, Table, downloadCsv, type FileUploadItem } from "@rental-os/platform-admin/ui";
import { InvoiceAttachment } from "../../src/invoices/contracts";
import { InvoiceImportPreview, InvoiceImportRow } from "../../src/invoices/external-import/contracts";
import { enterpriseOperationFailure } from "../operations";
import { invoicePath, permit, useInvoiceNavigation, type InvoiceAdminFiles } from "./shared";
import { invoiceImportTemplate, parseInvoiceImportCsv, type ImportedInvoice } from "./external-import-csv";
import { useInvoiceImportSave } from "./external-import-save";
type Preview = { result: InvoiceImportPreview; inputs: unknown[] };
export function ExternalInvoiceImportPanel({ enterpriseId, files }: { enterpriseId: string; files?: InvoiceAdminFiles }) {
  const { request } = useCoreRequest(), { can, navigate } = useInvoiceNavigation(), [form] = Form.useForm<Record<string, never>>(), save = useInvoiceImportSave(enterpriseId);
  const [file, setFile] = useState<{ name: string; rows: ImportedInvoice[] }>(), [selectedFiles, setSelectedFiles] = useState<FileUploadItem[]>([]),
    [preview, setPreview] = useState<Preview>(), [reading, setReading] = useState(false), [error, setError] = useState<unknown>();
  const lifetime = useRef(new AbortController()), generation = useRef(0), uploaded = useRef(new WeakMap<File, z.infer<typeof InvoiceAttachment>>());
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller; generation.current++; uploaded.current = new WeakMap();
    setFile(undefined); setSelectedFiles([]); setPreview(undefined); setReading(false); setError(undefined);
    return () => controller.abort();
  }, [request, enterpriseId, files]);
  const locked = !can("invoices:register") || !files || !save.ready || save.busy || Boolean(save.pending);
  const lockedRef = useRef(locked); lockedRef.current = locked;
  const editor = useCoreForm({ form, permissions: permit("invoices:register"), disabled: locked || reading || !file, onSave: async () => {
    if (!file || !files) throw new Error("请先选择票据明细及其真实原票文件");
    const currentGeneration = generation.current, signal = lifetime.current.signal, uploads = uploaded.current, inputs: unknown[] = [];
    const current = () => { signal.throwIfAborted(); if (currentGeneration !== generation.current || lockedRef.current) throw new Error("票据范围已变化，请重新预检"); };
    setPreview(undefined); setError(undefined);
    const selected = new Map<string, File>();
    for (const item of selectedFiles) {
      if (selected.has(item.file.name)) throw new Error("所选原票文件不能同名，请先核对每张票的唯一文件");
      selected.set(item.file.name, item.file);
    }
    for (const item of file.rows) {
      current();
      if (item.error) { inputs.push({ importError: item.error }); continue; }
      const check = InvoiceImportRow.omit({ attachments: true }).safeParse(Object.fromEntries(Object.entries(item.row).filter(([key]) => key !== "attachments")));
      if (!check.success) { inputs.push(item.row); continue; }
      if (!item.attachmentNames.length || item.attachmentNames.length > 20 || new Set(item.attachmentNames).size !== item.attachmentNames.length)
        throw new Error(`票据${check.data.identityNumber}须选择1至20个不重复的原票文件`);
      const attachments: z.infer<typeof InvoiceAttachment>[] = [];
      for (const name of item.attachmentNames) {
        const original = selected.get(name); if (!original) throw new Error(`票据${check.data.identityNumber}缺少文件：${name}`);
        let attachment = uploads.get(original);
        if (!attachment) { attachment = InvoiceAttachment.parse(await files.upload(original, { enterpriseId, signal })); current(); uploads.set(original, attachment); }
        attachments.push(attachment);
      }
      inputs.push({ ...check.data, attachments });
    }
    current();
    const result = InvoiceImportPreview.parse(await request(invoicePath(enterpriseId, "external-import/preview"), { method: "post", data: { rows: inputs }, signal })); current();
    if (result.enterpriseId !== enterpriseId || result.rows.length !== inputs.length || result.rows.some((row, index) => row.row !== index + 1)) throw new Error("票据预检结果与原文件范围不符");
    setPreview({ inputs, result });
  } });
  const busy = locked || reading || editor.busy, completed = Boolean(preview && preview.result.rows.every(row => row.state === "existing")),
    readyRows = preview?.result.rows.filter(row => row.state === "ready") ?? [], invalid = preview?.result.rows.some(row => row.state === "invalid" || row.state === "conflict");
  const clear = () => { generation.current++; setFile(undefined); setPreview(undefined); setError(undefined); editor.markClean(); };
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={Boolean(file && !completed || save.pending)} busy={reading || editor.busy || save.busy} />
    <FormSection title="批量登记真实票据">
      <Alert type="info" title="先核原票，再逐票登记" description="一行对应原票一行明细，同票各行须重复完整票面资料。金额按原票填写，原费用编号和文件名以分号分隔；有差异的真实票先保留待核，登记不会自动完成匹配或释放开票占用。" />
      {!files && <Alert type="warning" title="公共文件服务尚未接入" description="接入原票文件上传及读取后可办理导入。" />}
      <ActionButton label="下载真实票据CSV模板" intent="download" disabled={busy} onAction={async () => { downloadCsv("真实票据明细", invoiceImportTemplate()); }} />
      <FileUpload value={[]} multiple={false} accept=".csv,text/csv" maxSize={1048576} disabled={busy} label="选择票据明细CSV" description="最多500行明细、200张票、1MB；保留整票与逐行价税金额。"
        onChange={async selected => {
          clear(); const next = selected[0], currentGeneration = generation.current, signal = lifetime.current.signal;
          if (!next || lockedRef.current) { setReading(false); return; } setReading(true);
          try {
            if (!/\.csv$/i.test(next.file.name) || next.file.size > 1048576) throw new Error("请选择不超过1MB的CSV文件");
            const rows = parseInvoiceImportCsv(await next.file.text()); signal.throwIfAborted();
            if (currentGeneration === generation.current && !lockedRef.current) setFile({ name: next.file.name, rows });
          } catch (failure) { if (!signal.aborted && currentGeneration === generation.current) setError(failure); }
          finally { if (!signal.aborted && currentGeneration === generation.current) setReading(false); }
        }} />
      <FileUpload value={selectedFiles} multiple disabled={busy} label="选择真实原票文件" description="文件名须与CSV一致；公共文件服务核实原归属和内容摘要。"
        onChange={value => { generation.current++; setSelectedFiles(value); setPreview(undefined); setError(undefined); }} />
      {reading && <Alert type="info" title="正在读取票据明细" />}
      {file && <Alert type="info" title={`${file.name} · ${file.rows.length}张票据`} />}
      {file?.rows.some(row => row.error) && <Alert type="warning" title="文件中存在需修正的票据" description={file.rows.filter(row => row.error).slice(0, 10).map(row => `文件行${row.sourceLines.join("、")}：${row.error}`).join("；")} />}
      <ActionButton label="上传原票并预检全部明细" intent="review" disabled={busy || !file} onAction={async () => { await editor.submit({}); }} />
      {Boolean(error || editor.error || save.failure) && <Alert type="error" title="批量登记尚未完成" description={error instanceof Error ? error.message : enterpriseOperationFailure(editor.error || save.failure)} />}
      {save.pending && <><Alert type="warning" title="原票登记结果待核，已停止后续登记" description={`操作号：${save.pending}。只查询原结果，不重新提交。`} />
        <ActionButton label="读取原登记结果" intent="review" disabled={save.busy} onAction={async () => { await save.reconcile(); setPreview(undefined); }} /></>}
      {preview && <><Table rowKey="row" dataSource={preview.result.rows} pagination={{ pageSize: 10 }} columns={[
        { title: "张", dataIndex: "row" }, { title: "真实票号", render: (_, row) => row.identityNumber ?? "待修正" },
        { title: "未税／税额／含税", render: (_, row) => row.amounts ? <DataTableMoney formatted={`${row.amounts.net} / ${row.amounts.tax} / ${row.amounts.gross} CNY`} /> : "尚未核明" },
        { title: "预检及登记结果", render: (_, row) => row.messages.join("；") },
        { title: "原票据", render: (_, row) => row.recordId ? <Button onClick={() => navigate("invoice-detail", { enterpriseId, kind: "books", recordId: row.recordId! })}>查看办理</Button> : "尚未登记" }
      ]} />
        <ConfirmAction key={generation.current} tone="neutral" label={`登记${readyRows.length}张真实票据`} prompt="确认按预检结果逐票登记？" doneLabel="本批票据已登记"
          disabled={busy || invalid || !readyRows.length} onConfirm={async () => {
            const selected = readyRows, signal = lifetime.current.signal;
            await save.save(selected.map(row => ({ operationId: row.operationId, sourceFingerprint: row.sourceFingerprint, row: preview.inputs[row.row - 1] })), (index, receipt) => {
              signal.throwIfAborted(); const result = receipt.invoice;
              const recordId = result.kind === "book" ? result.value.id : result.kind === "observation" ? result.value.bookId : null;
              if (result.kind !== "book" && result.kind !== "observation") throw new Error("原收据未返回该票据登记结果");
              setPreview(current => current ? { ...current, result: { ...current.result, rows: current.result.rows.map(row => row.row === selected[index].row
                ? { ...row, state: "existing", recordId, messages: [result.kind === "observation" ? "已保留本方原票及同号待核差异" : "已取得原票据账簿，匹配及查验另行办理"] } : row) } } : current);
            });
          }} />
        {completed && <Alert type="success" title="本批票据均已取得原记录" description="请沿原票据办理匹配、差异核实及税务事实。" />}
      </>}
      {file && <Button disabled={busy} onClick={clear}>清空本批明细</Button>}
    </FormSection>
  </Form>;
}

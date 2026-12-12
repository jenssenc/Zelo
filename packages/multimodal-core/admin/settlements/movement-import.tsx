/** 原收付工作台内的银行凭证导入；批次先预检，逐行返回原待核收据。 */
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Form, Input, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, ConfirmAction, FileUpload, FormSection, Table, downloadCsv } from "@rental-os/platform-admin/ui";
import type { MovementImportPreview, MovementImportRow } from "../../src/settlements/movement-import/contracts";
import { enterpriseOperationFailure } from "../operations";
import { permit, SettlementDirectorySelect, useSettlementNavigation } from "./shared";
import { movementImportTemplate, parseMovementImportCsv } from "./movement-import-csv";
import { useMovementImportSave } from "./movement-import-save";
type Scope = Pick<MovementImportRow, "accountId" | "counterpartyId" | "kind"> & { businessKind?: "transport" | "service"; businessId?: string };
type Preview = { result: MovementImportPreview; inputs: unknown[] };
const display = (value: unknown) => typeof value === "string" ? value : "待修正";
export function MovementImportPanel({ enterpriseId }: { enterpriseId: string }) {
  const { request } = useCoreRequest(), { can, navigate } = useSettlementNavigation(), [form] = Form.useForm<Scope>(), save = useMovementImportSave(enterpriseId);
  const [file, setFile] = useState<{ name: string; rows: Record<string, unknown>[] }>(), [preview, setPreview] = useState<Preview>(), [error, setError] = useState<unknown>(), [reading, setReading] = useState(false);
  const lifetime = useRef(new AbortController()), generation = useRef(0), kind: Scope["kind"] | undefined = Form.useWatch("kind", form);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller; generation.current++;
    setPreview(undefined); setFile(undefined); setReading(false); setError(undefined);
    return () => controller.abort();
  }, [request]);
  const locked = !can("settlements:money") || !save.ready || save.busy;
  const lockedRef = useRef(locked); lockedRef.current = locked;
  const editor = useCoreForm({ form, permissions: permit("settlements:money"), disabled: locked || reading || !file, onSave: async values => {
    const activeFile = file, currentGeneration = generation.current, signal = lifetime.current.signal;
    if (!activeFile) throw new Error("请先选择银行凭证文件");
    if (Boolean(values.businessKind) !== Boolean(values.businessId?.trim())) throw new Error("原业务类型和编号须同时填写或同时留空");
    const inputs = activeFile.rows.map(row => ({ ...row, accountId: values.accountId, counterpartyId: values.counterpartyId, kind: values.kind,
      currency: "CNY", business: values.businessKind && values.businessId ? { kind: values.businessKind, id: values.businessId.trim() } : null }));
    const result = await save.preview(inputs, signal);
    signal.throwIfAborted(); if (currentGeneration !== generation.current) throw new Error("导入资料已变化，请重新预检");
    setError(undefined); setPreview({ result, inputs });
  } });
  const busy = locked || editor.busy || reading, readyRows = preview?.result.rows.filter(row => row.state === "ready") ?? [];
  const recoveryLocked = !can("settlements:read") || !save.ready || save.busy || editor.busy || reading;
  const invalid = Boolean(preview?.result.rows.some(row => row.state === "invalid" || row.state === "conflict"));
  const completed = Boolean(preview && preview.result.rows.every(row => row.state === "existing"));
  const resetPreview = () => { generation.current++; setPreview(undefined); setError(undefined); };
  return <><Form form={form} layout="vertical" {...editor.formProps} onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); resetPreview(); }}>
    <UnsavedChangesGuard dirty={Boolean(file && !completed || save.pending)} busy={save.busy || editor.busy || reading} />
    <FormSection title="导入银行凭证">
      <Alert type="info" title="先预检，再保存待核凭证" description="同一批次选择一个账户、往来主体和收付方向。保存不代表到账，仍须逐笔核实；冲突行不会覆盖原记录。" />
      <Form.Item name="kind" label="收付方向" rules={[{ required: true }]}><Select disabled={busy} options={[{ value: "receipt", label: "收款" }, { value: "payment", label: "付款" }]} onChange={() => form.setFieldValue("counterpartyId", null)} /></Form.Item>
      <Form.Item name="accountId" label="本企业已核账户" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind="account" disabled={busy} /></Form.Item>
      <Form.Item name="counterpartyId" label={kind === "payment" ? "原供应商" : "原客户"} rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind={kind === "payment" ? "carrier" : "customer"} disabled={busy || !kind} /></Form.Item>
      <Form.Item name="businessKind" label="关联原业务类型（可留空）"><Select disabled={busy} allowClear options={[{ value: "transport", label: "运输合同" }, { value: "service", label: "独立服务" }]} /></Form.Item>
      <Form.Item name="businessId" label="关联原业务编号（可留空）"><Input disabled={busy} /></Form.Item>
      <ActionButton label="下载CSV模板" intent="download" disabled={busy} onAction={async () => { downloadCsv("银行凭证", movementImportTemplate()); }} />
      <FileUpload value={[]} multiple={false} accept=".csv,text/csv" maxSize={1048576} disabled={busy} label="选择银行凭证CSV"
        description="最多500行、1MB。金额不可留空；时间须有明确时区，例如2026-12-05T09:30:00+08:00。"
        onChange={async files => {
          const selected = files[0], signal = lifetime.current.signal; resetPreview(); setFile(undefined); const currentGeneration = generation.current;
          if (!selected || lockedRef.current) return; setReading(true);
          try { if (!/\.csv$/i.test(selected.file.name) || selected.file.size > 1048576) throw new Error("请选择不超过1MB的CSV文件");
            const rows = parseMovementImportCsv(await selected.file.text()); signal.throwIfAborted();
            if (currentGeneration === generation.current && !lockedRef.current) setFile({ name: selected.file.name, rows });
          } catch (failure) { if (!signal.aborted && currentGeneration === generation.current) setError(failure); }
          finally { if (!signal.aborted && currentGeneration === generation.current) setReading(false); }
        }} />
      {reading && <Alert type="info" title="正在读取凭证明细" />}
      {file && <Alert type="info" title={`${file.name} · ${file.rows.length}行`} />}
      <ActionButton label="预检全部明细" intent="review" disabled={busy || !file} onAction={async () => { await editor.submit(await form.validateFields()); }} />
      {Boolean(error || editor.error || save.failure) && <Alert type="error" title="导入尚未完成" description={error instanceof Error ? error.message : enterpriseOperationFailure(editor.error || save.failure)} />}
      {preview && <><Table rowKey="row" dataSource={preview.result.rows} pagination={{ pageSize: 10 }} columns={[
        { title: "行", dataIndex: "row" }, { title: "银行原流水号", render: (_, row) => row.sourceReference ?? display(file?.rows[row.row - 1]?.sourceReference) },
        { title: "金额（元）", render: (_, row) => display(file?.rows[row.row - 1]?.amount) },
        { title: "逐行结果", render: (_, row) => row.messages.join("；") },
        { title: "原记录", render: (_, row) => row.recordId ? <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "movements", recordId: row.recordId! })}>查看款项</Button> : "尚未保存" }
      ]} />
        <ConfirmAction key={generation.current} tone="neutral" label={`保存${readyRows.length}行待核凭证`} prompt="确认逐行保存这些银行凭证？" doneLabel="本批待核凭证已保存"
          disabled={busy || Boolean(save.pending) || invalid || !readyRows.length} onConfirm={async () => {
            const original = preview, selected = readyRows;
            await save.save(selected.map(row => ({ operationId: row.operationId, sourceFingerprint: row.sourceFingerprint, row: original.inputs[row.row - 1] })), (index, receipt) => {
              if (receipt.settlement.kind !== "movement") throw new Error("原收据未返回款项"); const recordId = receipt.settlement.value.id, rowNumber = selected[index].row;
              setPreview(current => current === undefined ? current : { ...current, result: { ...current.result, rows: current.result.rows.map(row => row.row === rowNumber
                ? { ...row, state: "existing", recordId, messages: ["已保存待核凭证；尚未确认到账"] } : row) } });
            });
          }} />
        {completed && <Alert type="success" title="本批来源均已取得原记录" description="请到原款项查看当前状态并办理到账核实。" />}
      </>}
      {file && <Button disabled={busy} onClick={() => { resetPreview(); setFile(undefined); editor.markClean(); }}>清空本批文件</Button>}
    </FormSection>
  </Form>
    {save.pending && <FormSection title="核对原导入结果">
      <Alert type="warning" title="原行结果待核，已停止后续保存" description={`操作号：${save.pending}。原办理人可按当前读取权限回读原结果；文件预检仍需当前导入权限。`} />
      <ActionButton label="回读原导入结果" intent="review" disabled={recoveryLocked} onAction={async () => {
        await save.reconcile(); setPreview(undefined);
      }} />
    </FormSection>}
  </>;
}

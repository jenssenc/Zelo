/** 原费用工作台内逐行预检并准备草稿；复用原操作恢复，确认应收应付另行办理。 */
import { useLayoutEffect, useRef, useState } from "react";
import { Alert, Button, Form, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ActionButton, ConfirmAction, DataTableMoney, FileUpload, FormSection, Table, downloadCsv } from "@rental-os/platform-admin/ui";
import { ChargeImportPreview, ChargeImportRow } from "../../src/settlements/charge-import/contracts";
import { enterpriseOperationFailure } from "../operations";
import { directionLabels, permit, useSettlementNavigation } from "./shared";
import { chargeImportTemplate, feeSourceLabels, parseChargeImportCsv } from "./charge-import-csv";
import { useChargeImportSave } from "./charge-import-save";
export function ChargeImportPanel({ enterpriseId }: { enterpriseId: string }) {
  const { queryKey } = useCoreRequest(), session = useCoreSession();
  return <ChargeImportEditor key={JSON.stringify([queryKey, session.data?.tenantId, session.data?.subjectId, enterpriseId])} enterpriseId={enterpriseId} />;
}
function ChargeImportEditor({ enterpriseId }: { enterpriseId: string }) {
  const { request } = useCoreRequest(), session = useCoreSession(), { can, navigate } = useSettlementNavigation(),
    [form] = Form.useForm<Record<string, never>>(), operation = useChargeImportSave(enterpriseId);
  const [file, setFile] = useState<{ name: string; rows: Record<string, unknown>[] }>(), [preview, setPreview] = useState<ChargeImportPreview>(), [error, setError] = useState<unknown>(),
    [reading, setReading] = useState(false), [saving, setSaving] = useState(false);
  const lifetime = useRef(new AbortController()), generation = useRef(0), inFlight = useRef(false);
  useLayoutEffect(() => {
    const controller = new AbortController(); lifetime.current = controller; generation.current++;
    setFile(undefined); setPreview(undefined); setError(undefined); setReading(false); setSaving(false); inFlight.current = false;
    return () => controller.abort();
  }, [request]);
  const readable = Boolean(session.data?.tenantId) && session.isCurrent("multimodal") && can("settlements:read"),
    writable = readable && can("settlements:prepare"), scope = useRef({ request, session, readable, writable });
  scope.current = { request, session, readable, writable };
  useLayoutEffect(() => { if (!readable) { ++generation.current; setPreview(undefined); setError(undefined); } }, [readable]);
  const requireCurrent = (signal: AbortSignal, expected: number, write = false) => {
    signal.throwIfAborted();
    if (generation.current !== expected || scope.current.request !== request || !scope.current.session.isCurrent("multimodal")
      || !scope.current.readable || write && !scope.current.writable) throw new DOMException("本批费用来源或权限已变化", "AbortError");
  };
  const locked = !writable || !operation.ready || operation.busy || Boolean(operation.pending) || saving;
  const lockedRef = useRef(locked); lockedRef.current = locked;
  const editor = useCoreForm({ form, permissions: permit("settlements:prepare"), disabled: locked || reading || !file, onSave: async () => {
    if (!file || lockedRef.current) throw new Error("请先核对费用来源文件及当前权限");
    const currentGeneration = generation.current, signal = lifetime.current.signal, rows = file.rows; setPreview(undefined); setError(undefined);
    const result = await operation.preview(rows, signal); requireCurrent(signal, currentGeneration, true);
    setPreview(result);
  } });
  const busy = locked || editor.busy || reading, readyRows = preview?.rows.filter(row => row.state === "ready") ?? [], invalid = Boolean(preview?.rows.some(row => row.state === "invalid" || row.state === "conflict"));
  const completed = Boolean(preview && preview.rows.every(row => row.state === "existing"));
  const clear = () => { generation.current++; setFile(undefined); setPreview(undefined); setError(undefined); editor.markClean(); };
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={Boolean(file && !completed || operation.pending)} busy={saving || editor.busy || reading || operation.busy} />
    <FormSection title="批量准备实际费用">
      <Alert type="info" title="金额沿原交易及计价快照" description="文件只提供来源类型、业务编号、费用行编号和核对依据。先预检全部明细，再逐行准备草稿；草稿尚未确认为应收应付。" />
      {!readable && <Alert type="warning" title="当前不可读取费用来源" description="请恢复原企业读取权限后重新预检；待核操作号仍保留。" />}
      <ActionButton label="下载费用来源CSV模板" intent="download" disabled={busy} onAction={async () => { downloadCsv("实际费用来源", chargeImportTemplate()); }} />
      <FileUpload value={[]} multiple={false} accept=".csv,text/csv" maxSize={1048576} disabled={busy} label="选择费用来源CSV"
        description={`最多500行、1MB。来源类型：${Object.values(feeSourceLabels).join("、")}。`}
        onChange={async files => {
          if (lockedRef.current) return;
          clear(); const selected = files[0], currentGeneration = generation.current, signal = lifetime.current.signal;
          if (!selected || lockedRef.current) { setReading(false); return; } setReading(true);
          try { if (!/\.csv$/i.test(selected.file.name) || selected.file.size > 1048576) throw new Error("请选择不超过1MB的CSV文件");
            const rows = parseChargeImportCsv(await selected.file.text()); requireCurrent(signal, currentGeneration, true);
            if (!lockedRef.current) setFile({ name: selected.file.name, rows });
          } catch (failure) { if (!signal.aborted && currentGeneration === generation.current) setError(failure); }
          finally { if (!signal.aborted && currentGeneration === generation.current) setReading(false); }
        }} />
      {reading && <Alert type="info" title="正在读取费用来源" />}
      {readable && file && <Alert type="info" title={`${file.name} · ${file.rows.length}行`} />}
      <ActionButton label="预检全部费用来源" intent="review" disabled={busy || !file} onAction={async () => { await editor.submit({}); }} />
      {readable && Boolean(error || editor.error || operation.failure) && <Alert type="error" title="批量准备尚未完成" description={error instanceof Error ? error.message : enterpriseOperationFailure(editor.error || operation.failure)} />}
      {readable && operation.pending && <><Alert type="warning" title="原行结果待核，已停止后续准备" description={`操作号：${operation.pending}。只查询原结果，不重新提交。`} />
        <ActionButton label="读取原准备结果" intent="review" disabled={!operation.ready || operation.busy || saving || reading || editor.busy} onAction={async () => {
          const signal = lifetime.current.signal, currentGeneration = generation.current;
          await operation.reconcile(); requireCurrent(signal, currentGeneration); setPreview(undefined);
        }} /></>}
      {readable && operation.receipt?.settlement.kind === "charge" && <><Alert type="success" title="已取得原费用准备收据" description="原结果可回查；继续导入须重新预检当前来源。账务确认仍须另行办理。" />
        <Button onClick={() => {
          requireCurrent(lifetime.current.signal, generation.current);
          if (operation.receipt?.settlement.kind === "charge") navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: operation.receipt.settlement.value.id });
        }}>查看原费用</Button></>}
      {readable && preview && <><Table<ChargeImportPreview["rows"][number]> rowKey="row" dataSource={preview.rows} pagination={{ pageSize: 10 }} columns={[
        { title: "行", key: "row", dataIndex: "row" }, { title: "原来源", key: "source", render: (_, row) => row.value ? `${feeSourceLabels[row.value.source.kind]} · ${row.value.source.id} · ${row.value.source.lineId}` : "待修正" },
        { title: "费用", key: "charge", render: (_, row) => row.value ? `${row.value.chargeName} · ${directionLabels[row.value.direction]}` : "尚未核明" },
        { title: "未税／税额／含税", key: "amounts", render: (_, row) => row.value ? <DataTableMoney formatted={`${row.value.amounts.net} / ${row.value.amounts.tax} / ${row.value.amounts.gross} CNY`} /> : "尚未核明" },
        { title: "逐行结果", key: "messages", render: (_, row) => row.messages.join("；") },
        { title: "原费用", key: "existing", render: (_, row) => row.value?.existing ? <Button disabled={!readable} onClick={() => {
          requireCurrent(lifetime.current.signal, generation.current); navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: row.value!.existing!.id });
        }}>查看办理</Button> : "尚未准备" }
      ]} />
        <ConfirmAction key={generation.current} tone="neutral" label={`准备${readyRows.length}行费用草稿`} prompt="确认按这些原来源准备费用草稿？" doneLabel="本批费用草稿已准备"
          disabled={busy || invalid || !readyRows.length} onConfirm={async () => {
            if (inFlight.current || lockedRef.current || !file) throw new Error("当前批次不可重复提交");
            const signal = lifetime.current.signal, currentGeneration = generation.current, selected = readyRows, inputs = file.rows;
            requireCurrent(signal, currentGeneration, true); inFlight.current = true; setSaving(true);
            try {
              for (const row of selected) {
                requireCurrent(signal, currentGeneration, true);
                try {
                  const input = ChargeImportRow.parse(inputs[row.row - 1]);
                  const receipt = await operation.save({ ...input, sourceFingerprint: row.value!.sourceFingerprint });
                  requireCurrent(signal, currentGeneration); if (receipt.settlement.kind !== "charge") throw new Error("原收据未返回该费用");
                  const charge = receipt.settlement.value;
                  if (charge.source.kind !== input.source.kind || charge.source.id !== input.source.id || charge.source.lineId !== input.source.lineId || charge.sourceFingerprint !== row.value!.sourceFingerprint)
                    throw new Error("原费用收据与预检来源不符");
                  setPreview(current => current ? { ...current, rows: current.rows.map(value => value.row === row.row ? { ...value, state: "existing",
                    value: { ...value.value!, existing: { id: charge.id, revision: charge.revision, state: charge.state } }, messages: [charge.state === "draft" ? "已准备费用草稿，尚未确认账务" : "已关联同来源原费用"] } : value) } : current);
                } catch (failure) {
                  if (!signal.aborted && currentGeneration === generation.current && scope.current.readable) setPreview(current => current ? { ...current, rows: current.rows.map(value => value.row === row.row
                    ? { ...value, state: "invalid", messages: ["该行尚未完成，请核对原结果及当前依据后重新预检"] } : value) } : current);
                  throw failure;
                }
              }
            } finally { if (!signal.aborted) { inFlight.current = false; setSaving(false); } }
          }} />
        {completed && <Alert type="success" title="本批来源均已取得原费用" description="实际账务确认与收入确认仍须分别沿原入口办理。" />}
      </>}
      {readable && file && <Button disabled={busy} onClick={clear}>清空本批文件</Button>}
    </FormSection>
  </Form>;
}

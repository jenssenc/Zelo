/** 本运单最小交出材料；实际交出只留待核，未知锁定原命令，货主实收另行确认。 */
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { ExceptionsReceiptLookup, ExceptionsReceiptSchema } from "../../src/exceptions/contracts";
import { RecordReverseReturnHandover, ReverseReturnSending, ReverseReturnSendingRecord } from "../../src/exceptions/reverse-return-contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { at, dateField, destination, ExceptionsFeedback, noteField, permit, useExceptionsNavigation } from "./shared";
type Row = typeof ReverseReturnSending["_output"]["rows"][number];
type Values = { occurredAt?: string; handedOverBy?: string; identityEvidence?: string; evidence?: string };
export function ReverseReturnHandoverPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  return <Sending key={JSON.stringify([...queryKey, params.enterpriseId, params.waybillId])} />;
}
function Sending() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, waybillId } = params, { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: [...queryKey, "reverse-return-sending", enterpriseId, waybillId, offset], enabled: can("exceptions:read"),
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = ReverseReturnSending.parse(await request(`/enterprises/${enterpriseId}/transport-reverse-returns/waybills/${waybillId}/sending`, { signal, params: { offset, limit: 20 } }));
      if (value.enterpriseId !== enterpriseId || value.waybillId !== waybillId) throw new Error("原保管企业或逆向运单不符"); return value;
    } });
  return <CorePage title="最终退回交出" summary="记录实际交出后，等待货主核实指定接收人已收回货物。" actions={[
    { id: "back", kind: "navigate", label: "原运单", slot: "navigation", to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: waybillId }) }
  ]}>
    {!can("exceptions:read") ? <Alert type="info" title="需要原异常读取权限" /> : <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      <ListSection title="货主已接受的退回方案"><Table<Row> rowKey="id" dataSource={query.data?.rows ?? []} pagination={false} columns={[
        { title: "最终接收人", dataIndex: "receiver" },
        { title: "本批货物", key: "cargo", render: (_, row) => row.lines.map(line => line.title + " " + line.quantity + " " + line.unit).join("、") },
        { title: "状态", key: "state", render: (_, row) => row.handover ? "已交出，待货主核实" : "待实际交出" },
        { title: "操作", key: "action", render: (_, row) => <Button disabled={!can("exceptions:confirm") && !row.handover} onClick={() => navigate("exceptions-reverse-return-handover-detail", { enterpriseId, waybillId, recordId: row.id })}>核对交出</Button> }
      ]} /><Button disabled={offset === 0 || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button>
        <Button disabled={!query.data || offset + 20 >= query.data.total || query.isFetching} onClick={() => setOffset(offset + 20)}>下一页</Button>
      </ListSection></QueryState>}
  </CorePage>;
}
export function ReverseReturnHandoverDetailPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  return <Handover key={JSON.stringify([...queryKey, params.enterpriseId, params.waybillId, params.recordId])} />;
}
function Handover() {
  const { params } = useExceptionsNavigation(), { enterpriseId, waybillId, recordId } = params, { request, queryKey } = useCoreRequest();
  const { can } = useExceptionsNavigation(), [form] = Form.useForm<Values>(), original = useRef<RecordReverseReturnHandover | undefined>(undefined);
  const operation = useMultimodalOriginalOperation({ module: "reverse-return-handover", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current, result = receipt.records[0];
    if (!command || receipt.action !== "handover_reverse_return" || receipt.actorEnterpriseId !== enterpriseId || receipt.records.length !== 1
      || result.kind !== "disposition" || result.id !== recordId || result.revision !== command.expectedRevision + 1 || result.state !== "accepted")
      throw new Error("原交出结果与本次完整命令不符"); return receipt;
  }, lookup: ExceptionsReceiptLookup.parse, identity: value => ({ id: recordId, tenantId: value.tenantId, enterpriseId: value.actorEnterpriseId }),
  recovery: { command: input => { const command = RecordReverseReturnHandover.parse(input); original.current = command; return command; },
    lookup: (request, operationId, input) => { const command = RecordReverseReturnHandover.parse(input);
      if (command.operationId !== operationId) throw new Error("原交出操作号不符");
      return request("/enterprises/" + enterpriseId + "/transport-reverse-returns/" + recordId + "/observe", { method: "post", data: command, retryAuthentication: false }); } }
  }, recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "reverse-return-sending-record", enterpriseId, recordId], enabled: can("exceptions:read") && operation.ready && !operation.unknown && !operation.receipt,
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = ReverseReturnSendingRecord.parse(await request("/enterprises/" + enterpriseId + "/transport-reverse-returns/" + recordId + "/sending-preparation", { signal }));
      if (value.id !== recordId || value.waybillId !== waybillId) throw new Error("原退回方案不符"); return value;
    } }), row = query.data;
  const blocked = !row || query.isFetching || Boolean(query.error) || !can("exceptions:confirm") || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || Boolean(row?.handover),
    editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked, onSave: values => operation.execute(
      "/enterprises/" + enterpriseId + "/transport-reverse-returns/" + recordId + "/handover", RecordReverseReturnHandover.parse({ ...values, operationId: crypto.randomUUID(), expectedRevision: row!.revision })) });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原运单", slot: "navigation",
    to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: waybillId }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原交出", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); if (result) editor.markClean(); return result; } });
  else if (row && !row.handover && !operation.receipt) actions.push({ id: "save", kind: "command", label: "确认已实际交出", permissions: permit("exceptions:confirm"),
    disabled: blocked, pending: editor.busy, emphasis: "primary", confirmation: "确认本批货物已交给约定接收人。提交后仍待货主核实收回。", execute: () => form.validateFields().then(editor.submit) });
  return <Form form={form} layout="vertical" disabled={blocked || editor.busy} onValuesChange={editor.formProps.onValuesChange} onFinish={editor.formProps.onFinish}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="核对并记录实际交出" actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending && !operation.unknown && !operation.receipt} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{row && <ListSection title="原退回范围"><RecordFacts items={[{ key: "receiver", label: "指定接收人", value: row.receiver },
        { key: "authority", label: "接收依据", value: row.authorityEvidence, wide: true }, ...row.lines.map(line => ({ key: line.positionId, label: line.title, value: line.quantity + " " + line.unit }))]} /></ListSection>}</QueryState>
      {row?.handover ? <Alert type="info" title="本批已记录交出，等待货主核实收回" description={at(row.handover.actual.occurredAt) + "；" + row.handover.actual.evidence} />
        : row && !operation.receipt && <ListSection title="实际交出依据">{dateField(["occurredAt"], "实际交出时间", blocked)}
          {noteField(["handedOverBy"], "现场交出人", blocked)}{noteField(["identityEvidence"], "交出人身份及授权依据", blocked)}{noteField(["evidence"], "实际交出原件及核对依据", blocked)}</ListSection>}
    </CorePage>
  </Form>;
}

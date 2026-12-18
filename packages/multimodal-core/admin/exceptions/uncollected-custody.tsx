/** 本方原运单的未提货卸货和节点交出入口；整单方案仍由合同企业办理。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ExecuteDisposition, ExceptionsReceiptLookup, ExceptionsReceiptSchema, UncollectedCustodyWork } from "../../src/exceptions/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { UncollectedUnloadFields, uncollectedUnloadMeasurements } from "./fields";
import { dateField, destination, exceptionReceiptPath, ExceptionsFeedback, noteField, permit, useExceptionsNavigation } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { planUnit } from "../transport-plans/shared";
import { ShortCode, columnRole } from "../list-ui";

type Work = typeof UncollectedCustodyWork["_output"];
type Values = Record<string, unknown>;
const api = (enterpriseId: string) => "/enterprises/" + encodeURIComponent(enterpriseId);
function useOriginalWork(enabled = true) {
  const { params } = useExceptionsNavigation(), { enterpriseId, deliveryId } = params, { request, queryKey } = useCoreRequest();
  return useQuery({ queryKey: [...queryKey, "uncollected-custody-work", enterpriseId, deliveryId], enabled,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const work = UncollectedCustodyWork.parse(await request(api(enterpriseId) + "/transport-deliveries/" + encodeURIComponent(deliveryId) + "/uncollected-work", { signal }));
      if (work.enterpriseId !== enterpriseId || work.deliveryId !== deliveryId) throw new Error("原待办与本方未提货批次不符");
      return work;
    } });
}

export function UncollectedCustodyPage() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, deliveryId } = params, query = useOriginalWork();
  const work = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const ready = work.allowed && work.active && !query.error && !query.isFetching && !query.isPlaceholderData;
  return <CorePage title="本方未提货退运待办" actions={[
    { id: "back", kind: "navigate", label: "原未提货批次", slot: "navigation", to: destination("exceptions-detail", { enterpriseId, kind: "delivery", recordId: deliveryId }) }
  ]}><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    <ListSection title="待实际卸货"><Table<Work["unloads"][number]> rowKey="id" pagination={false} dataSource={query.data?.unloads ?? []} columns={[
      { title: "原处置方案", key: "plan", ...columnRole.primary(168), render: (_, row) => <ShortCode value={row.id} /> },
      { title: "方案版本", dataIndex: "revision", ...columnRole.compact(92) },
      { title: "货物与数量", key: "lines", ...columnRole.text(238), render: (_, row) => row.lines.map(line => `${line.title} ${line.quantity} ${planUnit(line.unit)}`).join("、") },
      { title: "办理", key: "actions", ...columnRole.actions(147), render: (_, row) => <Button disabled={!ready || !can("exceptions:confirm")} onClick={() => navigate("exceptions-uncollected-unload", { enterpriseId, deliveryId, recordId: row.id })}>登记原站卸货</Button> }
    ]} /></ListSection>
    <ListSection title="已接受委托的节点交出"><Table<Work["handoffs"][number]> rowKey="commissionId" pagination={false} dataSource={query.data?.handoffs ?? []} columns={[
      { title: "原退运委托", key: "commission", ...columnRole.primary(183), render: (_, row) => <ShortCode value={row.commissionId} /> },
      { title: "接收企业编号", key: "supplier", ...columnRole.code(180), render: (_, row) => <ShortCode value={row.supplierEnterpriseId} /> },
      { title: "办理", key: "actions", ...columnRole.actions(147), render: (_, row) => <Button disabled={!ready || !can("handovers:manage") || !can("handovers:read")} onClick={() => navigate("handovers-prepare", { enterpriseId, kind: "pickup_handover", sourceId: row.commissionId })}>准备节点交出</Button> }
    ]} /></ListSection>
  </QueryState></CorePage>;
}

export function UncollectedUnloadPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  return <Unload key={JSON.stringify([...queryKey, params.enterpriseId, params.deliveryId, params.recordId])} />;
}

function Unload() {
  const { params, can } = useExceptionsNavigation(), { enterpriseId, deliveryId, recordId } = params, [form] = Form.useForm<Values>();
  const work = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const operation = useMultimodalOriginalOperation({ module: "uncollected-unload", receipt: input => {
    const value = ExceptionsReceiptSchema.parse(input), result = value.records[0];
    if (value.actorEnterpriseId !== enterpriseId || value.action !== "execute_uncollected_unload" || value.records.length !== 1
      || result.kind !== "disposition" || result.id !== recordId || result.state !== "executed") throw new Error("原卸货收据不属于当前待办");
    return value;
  }, lookup: ExceptionsReceiptLookup.parse, identity: receipt => ({ id: recordId, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
  recovery: { lookup: (request, operationId) => request(exceptionReceiptPath(enterpriseId, operationId)) } }, recordId, enterpriseId);
  const query = useOriginalWork(operation.ready && !operation.unknown && !operation.receipt), row = query.data?.unloads.find(value => value.id === recordId),
    disabled = !work.allowed || !work.active || !row || query.isFetching || query.isPlaceholderData || Boolean(query.error) || !can("exceptions:confirm") || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled, onSave: async values => {
    if (disabled || !row) throw new Error("本批已变更，请重新核对待办");
    return operation.execute(api(enterpriseId) + "/transport-dispositions/" + encodeURIComponent(recordId) + "/uncollected-unload",
      ExecuteDisposition.parse({ operationId: crypto.randomUUID(), expectedRevision: row.revision, occurredAt: values.occurredAt, evidence: values.evidence,
        counterpartyReceipt: { signedBy: values.signedBy, signedAt: values.signedAt, identityEvidence: values.identityEvidence, evidence: values.counterpartyEvidence },
        uncollectedUnloadMeasurements: uncollectedUnloadMeasurements(row.lines, values.uncollectedUnload) }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "本方退运待办", slot: "navigation",
    to: destination("exceptions-uncollected-custody", { enterpriseId, deliveryId }) }];
  if (operation.unknown) actions.push({ id: "read", kind: "command", label: "核对原卸货", execute: async () => { const result = await operation.reconcile(); if (result) editor.markClean(); return result; } });
  else if (work.allowed && work.active && can("exceptions:confirm") && row && !operation.receipt) actions.push({ id: "save", kind: "command", label: "登记实际卸货", permissions: permit("exceptions:confirm"), emphasis: "primary",
    disabled: disabled || editor.busy, pending: editor.busy, confirmation: "货物卸到原到站节点后仍由本企业保管。接收方核实交接之前不可领用。",
    execute: async () => { const result = await form.validateFields().then(editor.submit); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="原受托方登记原站卸货" actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending && operation.ready && !operation.unknown && !operation.receipt} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {row && <ListSection title="现场卸货与计量"><Alert type="info" title="方案指定交货人" description={row.signer} />
          {dateField(["occurredAt"], "实际到站卸货时间", disabled)}{noteField(["signedBy"], "现场原件署名", disabled)}{dateField(["signedAt"], "现场实际签署时间", disabled)}
          {noteField(["identityEvidence"], "原交货人身份及授权依据", disabled)}{noteField(["counterpartyEvidence"], "现场签署原件依据", disabled)}
          <UncollectedUnloadFields lines={row.lines} disabled={disabled} />{noteField(["evidence"], "实际卸货依据", disabled)}
        </ListSection>}
        {!row && query.data && !operation.receipt && !operation.unknown && <Alert type="info" title="当前没有这笔待卸货方案" description="原方案或执行状态已改变，请回本方退运待办重新核对。" />}
      </QueryState>
    </CorePage>
  </Form>;
}

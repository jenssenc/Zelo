/** 平台后台沿原授权、同号箱货收据与管理范围登记整箱实际开拆。 */
import type { ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { Checkbox, FormSection } from "@rental-os/platform-admin/ui";
import type { Delivery } from "../../src/exceptions/contracts";
import { ContainerReceiptLookup, ContainerReceiptSchema, type ContainerReceipt } from "../../src/handovers/containers/contracts";
import { DeliveredUnpackingList, type DeliveredUnpackingSummary } from "../../src/handovers/delivered-unpacking/contracts";
import { dateField, noteField, textField } from "../transport-resources/fields";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, options, permit, useTransportNavigation } from "../transport-resources/shared";

const pageId = "delivered-unpacking-admin";
const state = { authorized: "等候现场作业", expired: "授权已过期", revoked: "授权已撤回", unpacked: "已实际开箱" };
const conditions = { intact: "货况外观完好", damaged: "发现货损", needs_review: "货况待核" };
export function deliveredUnpackingAdminActions(enterpriseId: string, delivery: Pick<Delivery, "id" | "state" | "signature" | "wholeBoxTransfer">): CoreAdminPageAction<unknown>[] {
  if (delivery.state !== "confirmed" || delivery.signature?.method !== "customer_platform" || !delivery.wholeBoxTransfer) return [];
  return [{ id: "delivery-unpacking", kind: "navigate", label: "查看开箱授权与办理", permissions: permit("handovers:read"),
    to: destination(pageId, { enterpriseId, deliveryId: delivery.id }) }];
}
function DeliveredUnpackingPage() {
  const { params: { enterpriseId, deliveryId } } = useTransportNavigation(), { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, pageId, enterpriseId, deliveryId], queryFn: async ({ signal }) => {
    const list = DeliveredUnpackingList.parse(await request(`/enterprises/${enterpriseId}/deliveries/${deliveryId}/unpacking`, { signal }));
    if (list.rows.some(row => row.delivery.id !== deliveryId || row.workerEnterpriseId !== enterpriseId)) throw new Error("不能核对原开箱授权");
    return list;
  } });
  return <CorePage title="签收后开箱" actions={[{ id: "back", kind: "navigate", label: "原签收", slot: "navigation",
    to: destination("exceptions-detail", { enterpriseId, kind: "delivery", recordId: deliveryId }) }]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {query.data?.rows.length ? query.data.rows.map(row => <Work key={`${enterpriseId}:${deliveryId}:${row.id}`} enterpriseId={enterpriseId}
        row={row} refresh={() => query.refetch({ throwOnError: true })} />) : <Alert type="info" title="本企业没有该批次的开箱授权" />}
    </QueryState>
  </CorePage>;
}
type Fields = { occurredAt: string; seal?: string; condition: string; fullyUnpacked: boolean; evidence: string };
function Work({ enterpriseId, row, refresh }: { enterpriseId: string; row: DeliveredUnpackingSummary; refresh: () => Promise<unknown> }) {
  const [form] = Form.useForm<Fields>(), { can } = useTransportNavigation();
  const operation = useMultimodalOriginalOperation<ContainerReceipt>({ module: "delivered-unpacking", receipt: input => {
    const result = ContainerReceiptSchema.parse(input);
    if (result.action !== "unpack_container" || result.records.some(record => record.kind !== "binding")) throw new Error("返回的不是原开箱收据");
    return result;
  }, lookup: ContainerReceiptLookup.parse, identity: result => ({ id: row.id, tenantId: result.tenantId, enterpriseId: result.enterpriseId }),
  recovery: { lookup: (request, operationId) => request(`/enterprises/${enterpriseId}/containers/operations/${operationId}`) } }, row.id, enterpriseId);
  const allowed = row.status === "authorized" && can("handovers:manage"), blocked = !allowed || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: blocked, onSave: async fields => {
    if (fields.fullyUnpacked !== true) throw new Error("请先确认已现场移出全部原箱货物");
    await operation.execute(`/enterprises/${enterpriseId}/delivered-unpacking/${row.id}/record`, { ...fields, node: row.node, seal: fields.seal?.trim() || null, expectedRevision: row.revision });
  } });
  return <FormSection title={`${row.box.registry} ${row.box.identifier} · ${state[row.status]}`}>
    <p>授权有效至：{at(row.validUntil)}；依据：{row.authorizationEvidence}</p>
    {row.resultEvidence && <p>{row.occurredAt && `${at(row.occurredAt)} · `}{row.condition && `${conditions[row.condition]} · `}{row.resultEvidence}</p>}
    <Form form={form} layout="vertical" {...editor.formProps}>
      <UnsavedChangesGuard dirty={!operation.receipt && (editor.dirty || operation.unknown)} busy={operation.busy || editor.busy} />
      {operation.unknown && <Alert type="warning" title="原结果待核" description={`保留原操作号 ${operation.operationId}`} action={
        <Button disabled={operation.busy} onClick={() => void operation.reconcile().catch(() => undefined)}>查原收据</Button>} />}
      {!operation.unknown && Boolean(editor.error || operation.failure) && <Alert type="error" title="本次办理未完成" description={transportOperationFailure(editor.error || operation.failure)} />}
      {operation.receipt && <Alert type="success" title="原开箱已记录" action={
        <Button onClick={() => void refresh().catch(() => undefined)}>读取最新状态</Button>} />}
      {allowed && !operation.receipt && <>
        {dateField(["occurredAt"], "实际开箱时间", blocked)}{textField(["seal"], "开箱前所见封志（无则留空）", 160, blocked, false)}
        <Form.Item name="condition" label="现场货况" rules={[{ required: true }]}><Select options={options(conditions)} disabled={blocked} /></Form.Item>
        <Form.Item name="fullyUnpacked" valuePropName="checked"><Checkbox disabled={blocked}>已在原交付地点现场移出全部原箱清单货物</Checkbox></Form.Item>
        {noteField(["evidence"], "现场开箱和移出凭据", blocked)}
        <Button disabled={blocked || editor.busy} onClick={() => form.submit()}>登记实际开箱</Button>
      </>}
    </Form>
  </FormSection>;
}
export function deliveredUnpackingPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: pageId, path: "/exceptions/enterprises/:enterpriseId/deliveries/:deliveryId/unpacking", title: "签收后开箱", parent: "exceptions",
    permissions: permit("handovers:read"), component: DeliveredUnpackingPage }];
}

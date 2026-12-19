/** 只按原子单读取、登记原号查询；成功/到账分别显示，失应答恢复唯一operations。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordDetailStack } from "@rental-os/platform-admin/ui";
import { Id, OriginalPaymentSummary, RequestPaymentRecovery } from "../../../src/integrations/payments/contracts";
import { at, destination, merchantPath, noteField, PaymentFeedback, paymentStates, permit, usePaymentNavigation, usePaymentOperation } from "./shared";
type Values = { evidence?: string };
export function PaymentOriginalPage() { const { params } = usePaymentNavigation(), { queryKey } = useCoreRequest(); return <Original key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} bindingId={Id.parse(params.bindingId)} itemId={Id.parse(params.itemId)} />; }
function Original({ enterpriseId, bindingId, itemId }: { enterpriseId: string; bindingId: string; itemId: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = usePaymentNavigation(), [form] = Form.useForm<Values>(), operation = usePaymentOperation(enterpriseId, bindingId, itemId);
  const query = useQuery({ queryKey: [...queryKey, "payment-original", enterpriseId, bindingId, itemId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = OriginalPaymentSummary.parse(await request(`${merchantPath(enterpriseId, bindingId)}/items/${itemId}`, { signal }));
    if (value.reference.enterpriseId !== enterpriseId || value.reference.bindingId !== bindingId || value.reference.itemId !== itemId) throw new Error("原收款子单与页面不符"); return value;
  } });
  const current = query.error || query.isFetching ? undefined : query.data, disabled = !current || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || !can("payment-integrations:recover");
  const editor = useCoreForm({ form, permissions: permit("payment-integrations:recover"), disabled, onSave: async (values: Values) => {
    if (disabled) throw new Error("当前不能登记查单"); return operation.execute(`${merchantPath(enterpriseId, bindingId)}/recover`, RequestPaymentRecovery.parse({ operationId: crypto.randomUUID(), itemId, evidence: values.evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原企业商户", slot: "navigation", to: destination("payment-merchant-detail", { enterpriseId, bindingId }) }];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原查单办理", disabled: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else {
    actions.push({ id: "refresh", kind: "command", label: "读取原单结果", disabled: operation.busy || editor.busy, confirmation: editor.dirty ? "清除未提交依据并读取原单？" : undefined,
      execute: async () => { await query.refetch({ throwOnError: true }); if (operation.receipt) operation.prepareNext(); form.resetFields(); editor.markClean(); } });
    if (!operation.receipt) actions.push({ id: "query", kind: "command", label: "申请原号查单", emphasis: "primary", permissions: permit("payment-integrations:recover"), disabled, pending: editor.busy,
      confirmation: "确认登记原商户、原配置、原号的查询任务？", execute: async () => editor.submit(await form.validateFields()) });
  }
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={editor.formProps.onValuesChange}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="原号查单" status={current ? paymentStates[current.state] : undefined} onBack={() => navigate("payment-merchant-detail", { enterpriseId, bindingId })}
      header={<CorePage<Values> title="原号查单" actions={actions}>{null}</CorePage>}>
      <PaymentFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{current && <RecordDetailStack>
        {["unknown", "processing"].includes(current.state) && <Alert type="warning" title="原渠道结果仍待核" description="保留原商户、配置、操作号及占额；不能重新创建收款。" />}
        <ListSection title="原付款子单"><p>子单 {itemId} · 总单 {current.reference.orderId} · 版本 {current.orderRevision}</p>
          <p>金额 {current.reference.binding.amount} {current.reference.binding.currency}</p><p>原商户号 {current.reference.binding.merchantId} · 商户订单号 {current.reference.binding.merchantOrderNo}</p>
          <p>原派发操作 {current.reference.dispatchOperationId}</p><p>配置 {current.reference.binding.configurationId} · {current.reference.binding.configurationVersion}</p>
          <p>外部交易 {current.externalReference ?? "尚未核定"} · 渠道付款确认 {at(current.paymentConfirmedAt)}</p><p>银行到账登记 {at(current.settlementRecordedAt)}</p>
        </ListSection>
        {!operation.unknown && !operation.receipt && can("payment-integrations:recover") && <ListSection title="本次查询依据">{noteField(["evidence"], "查单原因", disabled || editor.busy)}</ListSection>}
        <ListSection title="最近100项原渠道证据"><Table dataSource={current.evidence} rowKey="id" pagination={false} columns={[
          { title: "证据引用", dataIndex: "id" }, { title: "来源", render: (_, row) => row.origin === "query" ? "原号查询" : "验签回调" },
          { title: "原事件", dataIndex: "eventId" }, { title: "已验事实", render: (_, row) => row.fact ? paymentStates[row.fact.state] : "证据不完整，原结果待核" },
          { title: "待核原因", render: (_, row) => row.reason ?? "以原付款服务最终处理为准" }, { title: "记录时间", render: (_, row) => at(row.receivedAt) }
        ]} /></ListSection>
      </RecordDetailStack>}</QueryState>
    </RecordDetailLayout>
  </Form>;
}

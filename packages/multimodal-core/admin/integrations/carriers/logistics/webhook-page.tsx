/** 原号和固定窗口查询；人工受理沿原MM20写入，查询本身不发送或改变业务。 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ZodError } from "zod";
import { Alert, CorePage, Form, Input, QueryState, Select, useCorePageHost, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import { CarrierWebhookManagementRequest } from "../../../../src/integrations/carrier-webhook-management/contracts";
import { CarrierWebhookOriginalResult } from "../../../../src/integrations/carrier-webhook-results/contracts";
import { CarrierWebhookOperatorHistoryRequest, CarrierWebhookOperatorHistoryRead } from "../../../../src/integrations/carrier-logistics/webhook-read-contracts";
import { CARRIER_WEBHOOK_SUBSCRIPTION } from "../../../../src/integrations/carrier-webhooks/subscription";
import { CarrierWebhookResultView } from "./webhook-result";
import { CarrierWebhookHistoryView } from "./webhook-history-view";
import { carrierWebhookPresentation } from "./webhook-presentation";
import { carrierWebhookHistoryPresentation } from "./webhook-history-presentation";
import { CommunicationReceipt, CommunicationReceiptLookup } from "../../../../src/communications/contracts";
import { useMultimodalOriginalOperation } from "../../../transport-resources/operation";
import { CommunicationFeedback, destination, permit } from "../../../communications/shared";

type Kind = "original" | "history";
type Selection = { kind: "original"; request: CarrierWebhookManagementRequest }
  | { kind: "history"; request: CarrierWebhookOperatorHistoryRequest };
type Value = CarrierWebhookOriginalResult | CarrierWebhookOperatorHistoryRead;
interface Inputs {
  contractId?: string; commissionId?: string; fields?: string[]; deliveryId?: string; eventId?: string;
  targetVersion?: number; from?: string; cutoffAt?: string; cursor?: string; limit?: number;
}
const routeSchema = CarrierWebhookManagementRequest.pick({ enterpriseId: true, connectionId: true });
const fieldLabels: Record<string, string> = { orderId: "原合同号", recordId: "原委托号", revision: "原修订", state: "平台委托状态",
  enterpriseId: "签发企业号", requesterUserId: "原客户号", actorEnterpriseId: "原办理企业号", supplierEnterpriseId: "受托企业号" };
const numeric = (value: unknown) => value === "" || value == null ? undefined : Number(value);

export function CarrierWebhookPage() {
  const { params } = useCorePageHost(), { queryKey } = useCoreRequest();
  const route = routeSchema.safeParse({ enterpriseId: params?.enterpriseId, connectionId: params?.connectionId });
  if (!route.success) return <CorePage title="标准Webhook核对">
    <Alert type="warning" title="当前查询入口缺少准确范围" description="请从已登记的企业标准Webhook连接入口进入。" />
  </CorePage>;
  return <Page key={JSON.stringify([queryKey, route.data])} {...route.data} />;
}

function Page({ enterpriseId, connectionId }: { enterpriseId: string; connectionId: string }) {
  const { request, queryKey } = useCoreRequest(), client = useQueryClient(), [form] = Form.useForm<Inputs>();
  const supportOperation = useMultimodalOriginalOperation<CommunicationReceipt>({ module: `carrier-webhook-support:${connectionId}`,
    receipt(input) {
      const value = CommunicationReceipt.parse(input);
      if (value.communications.kind !== "support" || value.communications.action !== "create" || value.communications.revision !== 1)
        throw new Error("返回的收据不是本次工单创建结果");
      return value;
    }, lookup: input => CommunicationReceiptLookup.parse(input),
    identity: value => ({ id: value.communications.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId })
  }, undefined, enterpriseId);
  const watched: Inputs | undefined = Form.useWatch([], { form, preserve: true });
  const [kind, setKind] = useState<Kind>("original"), [applied, setApplied] = useState<Selection>();
  const [requested, setRequested] = useState<{ key: string; dataKey: string }>(), [busy, setBusy] = useState(false);
  const attempt = useRef(0), inFlight = useRef(false), mode = useRef(kind), prefix = useRef(JSON.stringify(queryKey));
  mode.current = kind; prefix.current = JSON.stringify(queryKey);
  useEffect(() => () => { attempt.current++; }, []);

  const parse = (mode: Kind, values: Inputs): Selection => {
    const common = { enterpriseId, connectionId, contractId: values.contractId, commissionId: values.commissionId, fields: values.fields };
    return mode === "original" ? { kind: mode, request: CarrierWebhookManagementRequest.parse({ ...common,
      deliveryId: values.deliveryId, eventId: values.eventId, targetVersion: values.targetVersion }) }
      : { kind: mode, request: CarrierWebhookOperatorHistoryRequest.parse({ ...common, from: values.from, cutoffAt: values.cutoffAt,
        cursor: values.cursor || undefined, limit: values.limit }) };
  };
  const keyFor = (value?: Selection) => [...queryKey, "carrier-standard-webhook-read", value ?? null];
  const currentSelection = () => { try { return parse(mode.current, form.getFieldsValue(true)); } catch { return undefined; } };
  let draft: Selection | undefined;
  try { draft = parse(kind, watched ?? form.getFieldsValue(true)); } catch { /* 缺原引用只保留输入，不猜号或发起查询。 */ }

  const readHttp = async (value: Selection, signal: AbortSignal): Promise<Value> => {
    const { enterpriseId: _enterprise, connectionId: _connection, ...data } = value.request;
    const raw = await request(`/enterprises/${encodeURIComponent(enterpriseId)}/carrier-webhooks/${encodeURIComponent(connectionId)}/${value.kind}`,
      { method: "post", signal, data });
    if (value.kind === "original") {
      const result = CarrierWebhookOriginalResult.parse(raw);
      carrierWebhookPresentation(value.request, result); return result;
    }
    const result = CarrierWebhookOperatorHistoryRead.parse(raw);
    carrierWebhookHistoryPresentation(value.request, result); return result;
  };
  const query = useQuery<Value>({ queryKey: keyFor(applied), enabled: false, retry: false, placeholderData: undefined,
    meta: { liveRefresh: false }, queryFn: ({ signal }) => {
      if (!applied) throw new Error("请先填写完整原查询范围");
      return readHttp(applied, signal);
    } });

  const clear = () => {
    attempt.current++; inFlight.current = false; setApplied(undefined); setRequested(undefined); setBusy(false);
  };
  const read = async (value: Selection) => {
    if (value.request.enterpriseId !== enterpriseId || value.request.connectionId !== connectionId)
      throw new Error("原查询不属于当前企业标准Webhook连接");
    if (inFlight.current) throw new Error("原结果正在读取，请稍后核对");
    // 下一页和行内原号来自冻结视图的真实引用，写回输入后仍按同一完整请求核对。
    const selected: Selection = value.kind === "original"
      ? { kind: value.kind, request: CarrierWebhookManagementRequest.parse(value.request) }
      : { kind: value.kind, request: CarrierWebhookOperatorHistoryRequest.parse(value.request) };
    const run = ++attempt.current, fixedPrefix = JSON.stringify(queryKey), scopeKey = JSON.stringify(keyFor(selected));
    mode.current = selected.kind; setKind(selected.kind);
    form.setFieldsValue({ ...selected.request, fields: [...selected.request.fields] });
    setApplied(selected); setRequested(undefined); inFlight.current = true; setBusy(true);
    try {
      const fresh = await client.fetchQuery<Value>({ queryKey: keyFor(selected), retry: false, staleTime: 0,
        meta: { liveRefresh: false }, queryFn: ({ signal }) => readHttp(selected, signal) });
      const current = currentSelection();
      if (run !== attempt.current || prefix.current !== fixedPrefix || !current || JSON.stringify(keyFor(current)) !== scopeKey)
        throw new Error("查询范围已变化，请按当前范围重新读取");
      setRequested({ key: scopeKey, dataKey: JSON.stringify(fresh) });
    } finally {
      if (run === attempt.current) { inFlight.current = false; setBusy(false); }
    }
  };
  const submit = async () => {
    const run = attempt.current, fixedPrefix = prefix.current, fixedKind = mode.current;
    const values = await form.validateFields();
    if (run !== attempt.current || prefix.current !== fixedPrefix || mode.current !== fixedKind)
      throw new Error("查询范围已变化，请按当前范围重新读取");
    try { await read(parse(fixedKind, values)); }
    catch (error) {
      if (error instanceof ZodError) {
        const names = ["contractId", "commissionId", "fields", "deliveryId", "eventId", "targetVersion", "from", "cutoffAt", "cursor", "limit"] as const;
        form.setFields(names.map(name => ({ name, errors: error.issues.filter(issue => issue.path[0] === name).map(issue => issue.message) }))
          .filter(field => field.errors.length > 0));
      }
      throw error;
    }
  };
  const scopeKey = JSON.stringify(keyFor(applied)), current = Boolean(applied && draft && JSON.stringify(keyFor(draft)) === scopeKey);
  const waiting = busy || query.isFetching, visible = current && requested?.key === scopeKey && query.isSuccess
    && JSON.stringify(query.data) === requested.dataKey && !waiting && !query.error && !query.isPlaceholderData;
  // 独立卸载结果区，避免共享过渡在刷新、失败或范围变化时短暂保留旧事实。
  const resultKey = `${scopeKey}:${visible ? "ready" : "hidden"}`;
  const acceptSupport = async () => {
    const selected = currentSelection();
    if (!visible || !selected || selected.kind !== "original" || JSON.stringify(keyFor(selected)) !== requested?.key)
      throw new Error("请先按当前范围核对原投递结果");
    const { enterpriseId: _enterprise, connectionId: _connection, ...data } = selected.request;
    return supportOperation.execute(`/enterprises/${encodeURIComponent(enterpriseId)}/carrier-webhooks/${encodeURIComponent(connectionId)}/support`, data);
  };
  return <CorePage title="标准Webhook核对" summary="传输、接收方处理与平台委托分别核对；未知结果只读取原引用。" actions={[
    { id: "read", kind: "command", label: kind === "original" ? "查询原结果" : "查询原窗口", emphasis: "primary", disabled: waiting, execute: submit },
    ...(supportOperation.unknown ? [{ id: "support-original", kind: "command" as const, label: "核对原工单", disabled: supportOperation.busy,
      execute: supportOperation.reconcile }] : supportOperation.receipt ? [{ id: "support-detail", kind: "navigate" as const, label: "查看工单",
      to: destination("support-detail", { recordId: supportOperation.receipt.communications.id }) }] : [
      { id: "support-create", kind: "command" as const, label: "转客服核对", permissions: permit("support:create"),
        disabled: !supportOperation.ready || supportOperation.busy || !visible || applied?.kind !== "original", execute: acceptSupport }
    ])
  ]}>
    <CommunicationFeedback operation={supportOperation} />
    <Tabs className="uxd-section-tabs" activeKey={kind} items={[{ key: "original", label: "原号核对" }, { key: "history", label: "历史窗口" }]} onChange={value => {
      if (value !== "original" && value !== "history") return;
      clear(); mode.current = value; setKind(value);
    }} />
    <Form form={form} layout="vertical" initialValues={{ fields: ["orderId"], limit: 20 }} onValuesChange={clear}>
      <FormSection title="查询范围">
        <RecordFacts items={[{ key: "enterprise", label: "当前企业号", value: enterpriseId },
          { key: "connection", label: "标准Webhook连接号", value: connectionId }]} />
        <Form.Item name="contractId" label="原合同号" rules={[{ required: true }]}><Input placeholder="填写原合同号" /></Form.Item>
        <Form.Item name="commissionId" label="原委托号" rules={[{ required: true }]}><Input placeholder="填写原委托号" /></Form.Item>
        <Form.Item name="fields" label="核对字段" rules={[{ required: true }]}><Select mode="multiple"
          options={CARRIER_WEBHOOK_SUBSCRIPTION.fields.map(value => ({ value, label: fieldLabels[value] ?? value }))} /></Form.Item>
      </FormSection>
      {kind === "original" ? <FormSection title="原投递引用">
        <Form.Item name="deliveryId" label="原投递号" rules={[{ required: true }]}><Input placeholder="填写原投递号" /></Form.Item>
        <Form.Item name="eventId" label="源事件号" rules={[{ required: true }]}><Input placeholder="填写源事件号" /></Form.Item>
        <Form.Item name="targetVersion" label="原目标版本" rules={[{ required: true }]} normalize={numeric}><Input type="number" min={1} step={1} /></Form.Item>
      </FormSection> : <FormSection title="固定历史窗口" description="时间须包含时区，窗口最多31日；翻页与重读保留原截止。">
        <Form.Item name="from" label="起始时间" rules={[{ required: true }]}><Input placeholder="例如 2026-12-08T00:00:00+08:00" /></Form.Item>
        <Form.Item name="cutoffAt" label="固定截止时间" rules={[{ required: true }]}><Input placeholder="填写包含时区的固定截止时间" /></Form.Item>
        <Form.Item name="limit" label="每页条数" rules={[{ required: true }]} normalize={numeric}><Input type="number" min={1} max={99} step={1} /></Form.Item>
        <Form.Item name="cursor" label="原游标（可选）"><Input maxLength={160} /></Form.Item>
      </FormSection>}
    </Form>
    {!applied && <Alert type="info" title="请填写原查询依据" description={kind === "original"
      ? "填写原合同、委托、投递号、源事件号及原目标版本后读取，不重新发送。"
      : "填写原合同、委托和固定时间窗口后读取，缺依据保持待核。"} />}
    {applied && current && <QueryState key={resultKey} transitionKey={resultKey} loading={waiting} error={query.error} onRetry={() => read(applied)}>
      {applied.kind === "original" ? <CarrierWebhookResultView request={applied.request} scopeKey={scopeKey}
        value={visible ? CarrierWebhookOriginalResult.parse(query.data) : undefined} valueScopeKey={visible ? requested?.key : undefined} busy={waiting}
        readOriginal={value => read({ kind: "original", request: value })} />
        : <CarrierWebhookHistoryView request={applied.request} scopeKey={scopeKey}
          value={visible ? CarrierWebhookOperatorHistoryRead.parse(query.data) : undefined} valueScopeKey={visible ? requested?.key : undefined} busy={waiting}
          readHistory={value => read({ kind: "history", request: value })} readOriginal={value => read({ kind: "original", request: value })} />}
    </QueryState>}
  </CorePage>;
}

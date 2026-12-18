/** 出站读取使用原会话和公共查询组件；只回读持久结果，不提供发送、重试或厂商调用。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, Input, QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection, Table } from "@rental-os/platform-admin/ui";
import { OutboundOriginal, OutboundOriginalRequest, OutboundPage, OutboundRequest, type OutboundView } from "../../../../src/integrations/carrier-logistics/outbound-contracts";
import { OutboundCommandOriginal, OutboundCommandOriginalRequest, OutboundCommandPage, type OutboundCommandView } from "../../../../src/integrations/carrier-logistics/command-contracts";
import type { LogisticsAnchor } from "../../../../src/integrations/carrier-logistics/contracts";
import { confirmedLogisticsRead, LogisticsAnchorSelect, LogisticsBusinessResultView, logisticsPath, OriginalTransportButton } from "./shared";
const stateLabels: Record<string, string> = { queued: "已入队", waiting_approval: "等待批准", running: "执行中", success: "作业成功", failed: "作业失败", denied: "已拒绝", retry_wait: "等待原作业重试",
  unknown: "结果待核", manual: "待人工核对", cancelled: "已取消", cancel_requested: "已请求取消", skipped: "已跳过", received: "技术已收到", not_received: "技术未收到", unavailable: "缺少原结果",
  pending_approval: "等待原批准", accepted: "业务已受理", completed: "业务已完成", rejected: "业务已拒绝", needs_review: "业务待核" };
const status = (value: string) => stateLabels[value] ?? value;

function outboundOriginalTransport(result: ReturnType<typeof OutboundOriginal.parse> | ReturnType<typeof OutboundCommandOriginal.parse> | undefined) {
  if (result?.status !== "recorded" || !result.value) return;
  const row = result.value;
  if ("operationId" in row) {
    // 命令读口已复核原目标；只在原业务终态回该对象核对，待核继续使用原号。
    if (row.recovery !== "none" || row.business !== "completed" && row.business !== "rejected"
      || row.job?.originalOperationId !== row.operationId) return;
  } else if (row.recovery !== "manual_review" || !row.sourceOperationId) return;
  return { type: row.objectType, id: row.objectId };
}

export function CarrierOutboundPanel({ enterpriseId, connectionId, revision, anchor, readAllowed, mode = "events" }: {
  enterpriseId: string; connectionId: string; revision: number; anchor?: LogisticsAnchor; readAllowed: boolean; mode?: "events" | "commands";
}) {
  const commands = mode === "commands", originalRequest = commands ? OutboundCommandOriginalRequest : OutboundOriginalRequest;
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm(), [input, setInput] = useState<ReturnType<typeof OutboundRequest.parse>>(),
    [originalInput, setOriginalInput] = useState<ReturnType<typeof originalRequest.parse>>();
  const historyAllowed = readAllowed && input?.connectionRevision === revision;
  const originalAllowed = readAllowed && originalInput?.connectionRevision === revision;
  const history = useQuery({ queryKey: [...queryKey, "carrier-outbound-history", mode, enterpriseId, connectionId, input], enabled: historyAllowed, retry: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const page = (commands ? OutboundCommandPage : OutboundPage).parse(await request(`${logisticsPath(enterpriseId, connectionId)}/${commands ? "outbound-commands" : "outbound"}`, { method: "post", data: input, signal }));
      if (page.rows.some(row => row.connectionId !== connectionId)) throw new Error("返回的出站记录不属于本次连接");
      return page;
    } });
  const original = useQuery({ queryKey: [...queryKey, "carrier-outbound-original", mode, enterpriseId, connectionId, originalInput], enabled: originalAllowed, retry: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const query = originalInput?.query;
      const expected = query ? (commands ? ("operationId" in query ? query.operationId : undefined) : ("outboxId" in query ? query.outboxId : undefined)) : undefined;
      if (!expected) throw new Error("请先指定原出站编号");
      const result = (commands ? OutboundCommandOriginal : OutboundOriginal).parse(await request(`${logisticsPath(enterpriseId, connectionId)}/${commands ? "outbound-command-original" : "outbound-original"}`, { method: "post", data: originalInput, signal }));
      const returnedId = "operationId" in result ? result.operationId : result.outboxId;
      if (returnedId !== expected || (result.status === "recorded") !== Boolean(result.value)
        || result.value && (result.value.id !== expected || result.value.connectionId !== connectionId
          || "operationId" in result.value && result.value.operationId !== expected)) throw new Error("返回的结果与本次连接或原出站编号不符");
      return result;
    } });
  const data = historyAllowed ? confirmedLogisticsRead(history) : undefined;
  const value = originalAllowed ? confirmedLogisticsRead(original) : undefined;
  const busy = !readAllowed || history.isFetching || original.isFetching;
  const originalTransport = !busy ? outboundOriginalTransport(value) : undefined;
  return <Form form={form} layout="vertical" initialValues={{ anchor }} onValuesChange={() => { setInput(undefined); setOriginalInput(undefined); }}>
    <FormSection title={commands ? "命令出站的原结果" : "原出站事件与作业结果"}>
      {commands && <p>查询已保存的原命令与结果。命令已保存不代表已发送；尚无结果时保留原号，继续核对原作业。</p>}
      <Form.Item name="anchor" label="原合同或受托段" rules={[{ required: true }]}><LogisticsAnchorSelect enterpriseId={enterpriseId} connectionId={connectionId} disabled={busy} /></Form.Item>
      <Form.Item name="from" label="历史开始时间（含时区）" rules={[{ required: true }]}><Input placeholder="2026-12-01T00:00:00+08:00" disabled={busy} /></Form.Item>
      <Form.Item name="cutoffAt" label="截止时间（最多31日，留空取当前时间）"><Input placeholder="2026-12-06T00:00:00+08:00" disabled={busy} /></Form.Item>
      <ActionButton label="查询原出站" disabled={busy} onAction={async () => {
        const values = await form.validateFields(["anchor", "from", "cutoffAt"]);
        const next = OutboundRequest.parse({ connectionRevision: revision, query: { anchor: values.anchor, from: values.from, cutoffAt: values.cutoffAt || undefined, limit: 20 } });
        setOriginalInput(undefined);
        if (JSON.stringify(next) === JSON.stringify(input)) await history.refetch({ throwOnError: true }); else setInput(next);
      }} />
      <Form.Item name="originalId" label={commands ? "原命令操作号" : "原出站记录号"}><Input disabled={busy} /></Form.Item>
      <ActionButton label="按原号核对" disabled={busy} onAction={async () => {
        const values = await form.validateFields(["anchor", "originalId"]);
        const next = originalRequest.parse({ connectionRevision: revision, query: { anchor: values.anchor, [commands ? "operationId" : "outboxId"]: values.originalId } });
        if (JSON.stringify(next) === JSON.stringify(originalInput)) await original.refetch({ throwOnError: true }); else setOriginalInput(next);
      }} />
      {input && <QueryState loading={history.isPending || history.isFetching} error={history.error} onRetry={() => history.refetch({ throwOnError: true })}>{data && <>
        <Alert type={data.window.complete ? "info" : "warning"} title={data.window.complete ? commands ? "已保存的命令来源窗口完整" : "当前持久窗口完整" : "原来源缺失或窗口超过上限"}
          description={`截止 ${data.window.cutoffAt}；获权记录 ${data.window.total ?? "未知"}；水位 ${data.window.watermark ?? "未取得"}。作业状态和外部业务结果分别核对。`} />
        <Table<OutboundView | OutboundCommandView> rowKey="id" dataSource={data.rows} pagination={false} columns={[
          { title: "原对象", render: (_, row) => <>{row.objectType}<br />{row.objectId} · r{row.objectRevision}</> },
          { title: "原作业", render: (_, row) => row.job ? <>{status(row.job.state)} · 尝试 {row.job.attempt}<br />{row.job.id}</> : "尚未绑定作业" },
          { title: "技术接收", render: (_, row) => status(row.technical) }, { title: "业务核对结果", render: (_, row) => status(row.business) },
          { title: "原号核对", render: (_, row) => <ActionButton label="读取原结果" disabled={busy} onAction={async () => {
            const next = originalRequest.parse({ connectionRevision: revision, query: { anchor: input.query.anchor, [commands ? "operationId" : "outboxId"]: row.id } });
            if (JSON.stringify(next) === JSON.stringify(originalInput)) await original.refetch({ throwOnError: true }); else setOriginalInput(next);
          }} /> }
        ]} />
        <Button disabled={busy || !data.window.nextCursor} onClick={() => setInput(current => current && ({ ...current, query: { ...current.query, cutoffAt: data.window.cutoffAt, cursor: data.window.nextCursor! } }))}>下一页出站历史</Button>
      </>}</QueryState>}
      {originalInput && <QueryState loading={original.isPending || original.isFetching} error={original.error} onRetry={() => original.refetch({ throwOnError: true })}>{value && <>
        <Alert type={value.status === "recorded" ? "info" : "warning"} title={value.status === "recorded" ? "已读取原出站" : "原出站不可见或来源缺失"}
          description={value.value ? `原记录 ${value.value.id}；${status(value.value.technical)}；${status(value.value.business)}。${value.value.issues.join("；")}` : "保留原记录号，补齐来源后再核对。"} />
        {value.value && <><p>原作业号：{value.value.job?.id ?? "未绑定"}；原操作号：{value.value.job?.originalOperationId ?? "未取得"}；原结果时间：{value.value.resultRecordedAt ?? "未知"}。核对不会重新发送。</p>
          <p>原作业原因：{value.value.job?.reason ?? ("reason" in value.value ? value.value.reason : null) ?? "未取得"}；当前恢复方式：{value.value.recovery === "read_original_result" ? "只查询原结果" : value.value.recovery === "manual_review" ? "回原业务人工核对" : "原业务结果已确定"}。</p>
          {value.value.job?.originalReferenceSource === "persisted_outbound_result" && <p>原操作号来自已持久的出站结果；作业结果引用尚未写回，继续核对原作业。</p>}
          {value.value.job?.originalReferenceSource === "persisted_outbound_request" && <p>原操作号来自发送前保存的原请求；尚未取得作业结果引用，请保留此原号。</p>}
          <LogisticsBusinessResultView label="远端原业务结果" value={value.value.remoteBusiness} />
          <LogisticsBusinessResultView label="本地原业务结果" value={value.value.localBusiness} />
          {originalTransport && <OriginalTransportButton row={originalTransport} scope={{ enterpriseId, anchor: originalInput.query.anchor }} />}
        </>}
      </>}</QueryState>}
    </FormSection>
  </Form>;
}

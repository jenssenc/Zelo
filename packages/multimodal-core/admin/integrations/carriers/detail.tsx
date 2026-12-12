/** 当前连接、主办责任、原在途及交换引用同源呈现；技术交接不显示为业务成功。 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection, RecordDetailLayout, RecordDetailStack } from "@rental-os/platform-admin/ui";
import { Id } from "../../../src/enterprise-contracts";
import { CarrierAdoptManual, CarrierConnectionAction, CarrierDetail, CarrierReceiptLookup } from "../../../src/integrations/carriers/contracts";
import { dateField, noteField, textField } from "./fields";
import { at, CarrierFeedback, connectionPath, destination, directions, domains, permit, sides, states, useCarrierNavigation, useCarrierOperation } from "./shared";
type Values = { evidence?: string; manual?: boolean; switchProof?: unknown };
export function CarrierDetailPage() {
  const { params } = useCarrierNavigation(), { queryKey } = useCoreRequest(); return <Detail key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={Id.parse(params.connectionId)} />;
}
function Detail({ enterpriseId, id }: { enterpriseId: string; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useCarrierNavigation(), [form] = Form.useForm<Values>(), [basis, setBasis] = useState<number>(), operation = useCarrierOperation(enterpriseId, id);
  const [originalId, setOriginalId] = useState<string>(), [originalDraft, setOriginalDraft] = useState(""), queryClient = useQueryClient();
  const originalOptions = (operationId?: string, connectionRevision?: number) => ({ queryKey: [...queryKey, "carrier-original", enterpriseId, id, connectionRevision, operationId], staleTime: 0, retry: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const selectedId = Id.parse(operationId);
      const result = CarrierReceiptLookup.parse(await request(`${connectionPath(enterpriseId, id)}/operations/${selectedId}`, { signal }));
      if (result.status === "recorded" && (result.receipt.operationId !== selectedId || result.receipt.connectionId !== id || result.receipt.enterpriseId !== enterpriseId)) throw new Error("原结果归属不符"); return result;
    } });
  const query = useQuery({ queryKey: [...queryKey, "carrier-detail", enterpriseId, id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = CarrierDetail.parse(await request(connectionPath(enterpriseId, id), { signal })); if (result.connection.id !== id || result.connection.enterpriseId !== enterpriseId) throw new Error("连接与原页面不符"); return result;
  } });
  const detail = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined, connection = detail?.connection, active = connection?.state === "active";
  const original = useQuery({ ...originalOptions(originalId, connection?.revision), enabled: false });
  const originalData = detail && can("carrier-integrations:read") && original.isSuccess && original.fetchStatus === "idle" && !original.isPlaceholderData ? original.data : undefined;
  const business = originalData?.status === "recorded" ? originalData.receipt.business : undefined;
  const originalOrderId = business?.state === "completed" && business.originalOperationId === originalId && business.originalReference?.type === "order"
    ? Id.safeParse(business.originalReference.id) : undefined;
  const changed = basis !== undefined && connection !== undefined && basis !== connection.revision;
  const manualEligible = Boolean(connection?.enabledAt && !active && connection.authorities.length && connection.authorities.every(group => group.mode === "platform" && group.rules.every(rule => [rule.authority, rule.creates, rule.approves, rule.confirms, rule.corrects].every(side => side === "platform") && rule.platformAccess === "edit")));
  const disabled = !detail || changed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt), verb = active ? "停用连接" : "核验并启用连接";
  const editor = useCoreForm({ form, permissions: permit("carrier-integrations:operate"), disabled: disabled || !can("carrier-integrations:operate"), onSave: async (values: Values) => {
    if (!connection || disabled) throw new Error("当前连接不可办理");
    if (values.manual) return operation.execute(`${connectionPath(enterpriseId, id)}/adopt-manual`, CarrierAdoptManual.parse({ operationId: crypto.randomUUID(), expectedRevision: connection.revision, evidence: values.evidence, switchProof: values.switchProof }));
    return operation.execute(`${connectionPath(enterpriseId, id)}/${active ? "disable" : "enable"}`, CarrierConnectionAction.parse({ operationId: crypto.randomUUID(), expectedRevision: connection.revision, evidence: values.evidence }));
  } });
  const readDisabled = !detail || query.isFetching || operation.busy || editor.busy || editor.dirty || operation.unknown || changed;
  const readOriginal = async (value: string) => {
    const nextId = Id.parse(value.trim());
    if (disabled || readDisabled || original.isFetching || !can("carrier-integrations:read"))
      throw new Error("当前无法核对本连接的原操作，请重读连接和读取权限");
    // 最近入站表只是显示窗口；原操作号的企业、连接与领域读权仍由原读口逐次核定。
    setOriginalDraft(nextId);
    // 每次沿原会话查询键重读；按钮等待真实请求，原号相同也不能沿用旧业务结果。
    setOriginalId(nextId);
    return queryClient.fetchQuery(originalOptions(nextId, connection?.revision));
  };
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "企业连接", slot: "navigation", to: destination("carrier-enterprise", { enterpriseId }) },
    { id: "logistics", kind: "navigate", label: "运输执行", slot: "navigation", permissions: permit("carrier-integrations:read"), disabled: readDisabled,
      to: destination("carrier-logistics", { enterpriseId, connectionId: id }) },
    { id: "exchange-review", kind: "navigate", label: "差异核对", slot: "navigation", permissions: permit("carrier-integrations:read"), disabled: readDisabled,
      to: destination("carrier-logistics-review", { enterpriseId, connectionId: id }) }
  ];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理", disabled: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else {
    actions.push({ id: "refresh", kind: "command", label: "读取当前连接", disabled: operation.busy || editor.busy || editor.dirty || !operation.ready,
      execute: async () => { await query.refetch({ throwOnError: true }); if (operation.receipt) operation.prepareNext(); form.resetFields(); setBasis(undefined); editor.markClean(); } });
    if (!operation.receipt) {
      if (editor.dirty) actions.push({ id: "clear", kind: "command", label: "清除本次输入", disabled: operation.busy || editor.busy, confirmation: "清除尚未提交的办理依据？", execute: async () => { form.resetFields(); setBasis(undefined); editor.markClean(); } });
      if (!active) actions.push({ id: "edit", kind: "navigate", label: "修改连接草稿", permissions: permit("carrier-integrations:manage"), disabled, to: destination("carrier-edit", { enterpriseId, connectionId: id }) });
      if (manualEligible) actions.push({ id: "manual", kind: "command", label: "核对后切回人工主办", permissions: permit("carrier-integrations:operate"), disabled, pending: editor.busy,
        confirmation: "确认原在途和未知已核清，并按此责任版本切回本平台人工办理？外部连接继续停用。", execute: async () => editor.submit({ ...await form.validateFields(), manual: true }) });
      actions.push({ id: "activate", kind: "command", label: verb, permissions: permit("carrier-integrations:operate"), emphasis: active ? undefined : "primary", disabled: disabled || !active && detail?.readiness.status !== "ready", pending: editor.busy,
        confirmation: active ? "确认停止此连接的新调用？已发出的原操作仍须沿原目标核对。" : "确认按当前连接版本、主办责任及企业授权启用？", confirmTone: active ? "danger" : undefined, execute: async () => editor.submit(await form.validateFields()) });
    }
  }
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={(...values) => { setBasis(value => value ?? connection?.revision); editor.formProps.onValuesChange?.(...values); }}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={connection?.name ?? "承运商连接"} status={connection ? states[connection.state] : undefined} onBack={() => navigate("carrier-enterprise", { enterpriseId })}
      header={<CorePage<Values> title={connection?.name ?? "承运商连接"} actions={actions}>{null}</CorePage>}>
      <CarrierFeedback operation={operation} error={editor.error} />
      {changed && <Alert type="warning" title="原连接版本已变化" description="本次依据未提交，请清除输入并重新核对当前资料。" />}
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{detail && connection && <RecordDetailStack>
        {detail.readiness.status === "not_connected" && <Alert type="warning" title="所选业务尚未接通" description={`${detail.readiness.reasons.join("；")}。原业务继续沿本平台人工入口办理。`} />}
        {!operation.receipt && !operation.unknown && can("carrier-integrations:operate") && <ListSection title={verb}>{noteField(["evidence"], "本次办理依据", disabled || editor.busy)}</ListSection>}
        {!operation.receipt && !operation.unknown && can("carrier-integrations:operate") && manualEligible && <FormSection title="切回人工的本次核对依据">
          {textField(["switchProof", "watermark"], "准确原水位", 160, disabled, false)}{dateField(["switchProof", "reconciledAt"], "实际对账时间", disabled, false)}{noteField(["switchProof", "responsibilityEvidence"], "双方责任和新授权", disabled, false)}
        </FormSection>}
        <ListSection title="当前连接依据"><p>{connection.provider} · {connection.environment === "test" ? "测试" : "正式"} · {directions[connection.direction]} · API {connection.apiVersion}</p>
          <p>连接版本 {connection.revision} · 映射版本 {connection.mappingVersion} · 责任人 {connection.ownerUserId}</p><p>来源系统 {connection.sourceSystem} · 服务身份 {connection.serviceIdentityId ?? "未配置"}</p>
          <p>静态目标 {connection.target ? `${connection.target.id} · v${connection.target.version}` : "未配置"} · 每分钟 {connection.perMinute} 次 · 超时 {connection.timeoutSeconds} 秒</p>
          <p>历史起点 {at(connection.historyFrom)} · 更新 {at(connection.updatedAt)}</p><p>停用方案：{connection.stopPlan}</p><p>登记依据：{connection.evidence}</p>
          <p>范围：{connection.scope.mode === "enterprise" ? "当前受权企业范围" : "仅选定范围"}；客户 {connection.scope.customers.join("、") || "未指定"}；项目 {connection.scope.projects.join("、") || "未指定"}；合同 {connection.scope.contracts.join("、") || "未指定"}</p>
        </ListSection>
        <ListSection title="已声明能力"><Table dataSource={connection.capabilities} rowKey={row => `${row.operation}:${row.version}`} pagination={false} columns={[
          { title: "能力", render: (_, row) => `${row.operation} · v${row.version}` }, { title: "领域", render: (_, row) => domains[row.domain] }, { title: "字段", render: (_, row) => row.fields.join("、") },
          { title: "实际接点", render: (_, row) => { const item = detail.readiness.operations.find(item => item.operation === row.operation && item.version === row.version); return item?.available ? "接点已登记，调用时复权" : item?.reason ?? "未接通"; } }
        ]} /></ListSection>
        <ListSection title="逐字段主办和责任"><Table dataSource={connection.authorities.flatMap(group => group.rules.map((rule, index) => ({ ...rule, domain: group.domain, mode: group.mode, key: `${group.domain}:${index}` })))} rowKey="key" pagination={false} columns={[
          { title: "领域／动作", render: (_, row) => `${domains[row.domain]} · ${row.operation}` }, { title: "字段", render: (_, row) => row.fields.join("、") }, { title: "主办", render: (_, row) => sides[row.authority] },
          { title: "创建／审批／确认／纠错", render: (_, row) => [row.creates, row.approves, row.confirms, row.corrects].map(side => sides[side]).join("／") },
          { title: "平台办理", render: (_, row) => ({ edit: "原领域编辑", read_only: "只读", request: "申请" })[row.platformAccess] }, { title: "责任依据", dataIndex: "evidence" }
        ]} /></ListSection>
        <ListSection title="原在途与切换水位"><Alert type={detail.switching.complete && !detail.switching.pending.length ? "info" : "warning"} title={detail.switching.complete ? "已取得本次原操作核对范围" : "原在途核对尚不完整"} description={`水位 ${detail.switching.watermark ?? "未取得"}；核对时间 ${at(detail.switching.checkedAt)}。unknown 不改号、不换目标重做。`} />
          <Table dataSource={detail.switching.pending} rowKey="operationId" pagination={false} columns={[{ title: "原操作", dataIndex: "operationId" }, { title: "待核原因", dataIndex: "reason" }]} />
          {connection.switchProof && <p>最近切换：{connection.switchProof.watermark} · {at(connection.switchProof.reconciledAt)} · {connection.switchProof.responsibilityEvidence}</p>}
        </ListSection>
        <ListSection title="外部对象映射（前100项）">{!active && <Button disabled={disabled || !can("carrier-integrations:manage")} onClick={() => navigate("carrier-mapping", { enterpriseId, connectionId: id, mappingId: "new" })}>登记对象映射</Button>}
          <Table dataSource={detail.mappings} rowKey="id" pagination={false} columns={[{ title: "对象类型", dataIndex: "objectType" }, { title: "外部原号", dataIndex: "externalId" }, { title: "本地原对象", dataIndex: "localId" }, { title: "映射／对象版本", render: (_, row) => `${row.mappingVersion}／${row.localRevision}` }, { title: "状态", render: (_, row) => states[row.state] },
            { title: "操作", render: (_, row) => <Button disabled={disabled || !can("carrier-integrations:manage")} onClick={() => navigate("carrier-mapping", { enterpriseId, connectionId: id, mappingId: row.id })}>查看映射</Button> }]} />
        </ListSection>
        <ListSection title="按原操作号核对">
          <Form.Item label="原交换操作号"><Input aria-label="原交换操作号" value={originalDraft} maxLength={64} placeholder="输入本连接的原操作号"
            disabled={disabled || readDisabled || original.isFetching || !can("carrier-integrations:read")} onChange={event => { setOriginalDraft(event.target.value); setOriginalId(undefined); }} /></Form.Item>
          <ActionButton label="查询原操作结果" disabled={disabled || readDisabled || original.isFetching || !originalDraft.trim() || !can("carrier-integrations:read")}
            onAction={() => readOriginal(originalDraft)} />
          <ActionButton label="按物流原号核对" disabled={disabled || readDisabled || original.isFetching || !Id.safeParse(originalDraft.trim()).success || !can("carrier-integrations:read")}
            onAction={async () => {
              if (disabled || readDisabled || original.isFetching || !can("carrier-integrations:read")) throw new Error("当前连接不可读取原物流结果");
              navigate("carrier-logistics-original", { enterpriseId, connectionId: id, operationId: Id.parse(originalDraft.trim()) });
            }} />
          <p>可核对本连接的历史原操作号；最近列表只显示50项。查询不会重新办理或发送，未知结果继续保留原号。</p>
          {originalId && <QueryState loading={original.isPending || original.isFetching} error={original.error} onRetry={() => readOriginal(originalId)}>{originalData && (originalData.status === "unavailable"
            ? <Alert type="info" title="暂未取得可读原结果" description="保留原操作号，沿原领域核对；不能改号重新办理。" />
            : <><p>原操作 {originalData.receipt.operationId} · 技术收件已记录 · 业务状态：{({ pending_approval: "待原审批", accepted: "已受理，未完成", completed: "业务已完成", rejected: "已拒绝", unknown: "原结果未知", needs_review: "原待办待核", unavailable: "未接通" })[originalData.receipt.business?.state ?? "unavailable"]}</p>
              <p>受理 {at(originalData.receipt.business?.acceptedAt)} · 完成 {at(originalData.receipt.business?.completedAt)}</p><Table dataSource={originalData.receipt.business?.records ?? []} rowKey={row => `${row.type}:${row.id}`} pagination={false} columns={[{ title: "原对象", render: (_, row) => `${row.type} · ${row.id}` }, { title: "原版本", dataIndex: "revision" }, { title: "领域状态", dataIndex: "state" }]} />
              {originalOrderId?.success && can("orders:read") && <ActionButton label="查看原合同" disabled={readDisabled || original.isFetching} onAction={async () => {
                if (readDisabled || original.isFetching || !can("carrier-integrations:read") || !can("orders:read") || !originalOrderId?.success) throw new Error("当前原合同不可读取");
                navigate("orders-detail", { enterpriseId, kind: "order", recordId: originalOrderId.data });
              }} />}</>)}</QueryState>}
        </ListSection>
        <ListSection title="最近50项入站引用"><Table dataSource={detail.inbox} rowKey="id" pagination={false} columns={[{ title: "原操作", dataIndex: "operationId" }, { title: "外部请求", dataIndex: "externalRequestId" }, { title: "处理", render: (_, row) => ({ applied: "已交原领域，完成结果读原收据", needs_review: "原待办待核", loop_suppressed: "已抑制循环并待核" })[row.disposition] }, { title: "原因", render: (_, row) => row.reason ?? "无交换层差异" }, { title: "接收时间", render: (_, row) => at(row.receivedAt) },
          { title: "原结果", render: (_, row) => <ActionButton label="按当前读权核对" disabled={disabled || readDisabled || original.isFetching || !can("carrier-integrations:read")} onAction={() => readOriginal(row.operationId)} /> }]} />
        </ListSection>
        <ListSection title="最近50项出站引用"><Table dataSource={detail.outbox} rowKey="id" pagination={false} columns={[{ title: "原事件", dataIndex: "eventId" }, { title: "原目标版本", render: (_, row) => `${row.target.id} · v${row.target.version}` }, { title: "交接", render: (_, row) => row.disposition === "ready" ? "已交原作业，业务结果待原结果核对" : `未发送：${row.reason}` }, { title: "原执行／作业", render: (_, row) => `${row.executionId ?? "未登记"}／${row.jobId ?? "未登记"}` }]} /></ListSection>
      </RecordDetailStack>}</QueryState>
    </RecordDetailLayout></Form>;
}

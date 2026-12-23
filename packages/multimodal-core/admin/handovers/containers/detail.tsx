/** 箱货详情和合法动作使用公共确认与当前原版本；已装货箱不因授权时段结束自动释放。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useEnterpriseWorkAccess } from "../../directory-shared";
import { Alert } from "@rental-os/platform-admin/core";
import { Button, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts, SearchField, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { EnterprisePage } from "@rental-os/multimodal-core/contracts";
import { ChangeContainerSeal, ContainerAction, ContainerRecordSchema, OfferContainerGrant, UnpackContainer } from "../../../src/handovers/containers/contracts";
import { WaybillRecordSchema } from "../../../src/waybills/contracts";
import { containerUsageAction } from "../container-usage";
import { columnRole, InlineControls, ShortCode, StatusPill, TabularText } from "../../list-ui";
import { readRailwayTrackingCorrection, readRailwayTrackingResultOrigin } from "../../waybills/railway-tracking-correction";
import { at, ContainerFeedback, dateField, destination, kinds, noteField, options, permit, ReferenceSelect, states, textField, useContainerNavigation, useContainerOperation } from "./shared";

const containerTone = (state: string): DataTableStatusTone => {
  if (["active", "accepted", "packed", "recorded"].includes(state)) return "success";
  if (["offered", "unpacked"].includes(state)) return "info";
  if (["retired", "rejected", "revoked"].includes(state)) return "error";
  return "neutral";
};
type Values = Record<string, unknown>;
export function ContainerDetailPage() { const { params } = useContainerNavigation(); return <Detail key={`${params.enterpriseId}:${params.kind}:${params.recordId}`} />; }
function EnterpriseChoice({ value, onChange, disabled, exclude }: { value?: string; onChange?: (value: string) => void; disabled: boolean; exclude: string }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0);
  const [input, setInput] = useState(""), [search, setSearch] = useState("");
  const [selection, setSelection] = useState<{ value: string; label: string }>();
  const query = useQuery({ queryKey: [...queryKey, "container-grant-enterprise", exclude, search, offset], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { state: "active", search: search || undefined, offset, limit: 20 } })) });
  const choices = (query.error || query.isPlaceholderData ? [] : query.data?.rows ?? []).filter(row => row.id !== exclude && row.state === "active").map(row => ({ value: row.id, label: row.legalName }));
  if (selection && selection.value === value && !choices.some(row => row.value === value)) choices.push(selection);
  return <><InlineControls>
    <SearchField label="接收企业" placeholder="企业名称或信用代码" value={input} onValueChange={setInput} onSearch={next => { setSearch(next.trim().slice(0, 160)); setOffset(0); }} />
    <Select aria-label="选择接收企业" value={value} onChange={next => { setSelection(choices.find(row => row.value === next)); onChange?.(next); }} disabled={disabled || query.isFetching || Boolean(query.error)} options={choices} />
    {(offset > 0 || (query.data?.total ?? 0) > 20) && <><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页企业</Button><Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页企业</Button></>}</InlineControls>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
function Detail() {
  const { params, can, navigate } = useContainerNavigation(), { enterpriseId, kind, recordId } = params, { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>(), [action, setAction] = useState<string>(), operation = useContainerOperation(recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "container-detail", enterpriseId, kind, recordId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = ContainerRecordSchema.parse(await request(`/enterprises/${enterpriseId}/containers/records/${kind}/${recordId}`, { signal }));
    if (result.kind !== kind || result.value.id !== recordId) throw new Error("原箱货对象不符"); return result;
  } }), record = query.error || query.isPlaceholderData ? undefined : query.data, available: Record<string, string> = {};
  const { allowed, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const [actionRevision, setActionRevision] = useState<number>();
  const changed = !!(action && record && actionRevision !== record.value.revision);
  const writable = allowed && can("handovers:manage");
  if (writable && record) {
    if (record.kind === "container" && record.value.enterpriseId === enterpriseId) {
      if (active && record.value.state === "draft" && record.value.source.confirmation === "confirmed" && record.value.source.confirmedAt) available.activate = "启用箱档案";
      if (record.value.state === "active") {
        if (active) available.grant = "发出用箱授权";
        available.seal = "登记封志变更";
        available.retire = "退役集装箱";
      }
    }
    if (record.kind === "grant") {
      if (record.value.receiverEnterpriseId === enterpriseId && record.value.state === "offered") {
        if (active) available.accept = "接受授权";
        available.reject = "拒绝授权";
      }
      if (record.value.enterpriseId === enterpriseId && ["offered", "accepted"].includes(record.value.state)) available.revoke = "撤回原授权";
    }
    if (record.kind === "binding" && record.value.operatorEnterpriseId === enterpriseId && record.value.state === "packed") available.unpack = "确认实际拆箱";
  }
  const scopeKey = JSON.stringify([queryKey, session.data?.tenantId, session.data?.subjectId, enterpriseId, kind, recordId]);
  const canReadTrip = () => session.isCurrent("multimodal") && can("handovers:read") && can("waybills:read")
    && query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData && record?.kind === "tracking"
    && record.value.tenantId === session.data?.tenantId && record.value.enterpriseId === enterpriseId && record.value.operatorEnterpriseId === enterpriseId
    && record.value.target.kind === "trip"
    && operation.ready && !operation.busy && !operation.unknown && !operation.receipt;
  const canCorrect = () => writable && canReadTrip() && record?.kind === "tracking" && record.value.state === "recorded";
  const correctionLive = useRef({ active: true, scopeKey, request, record, canCorrect, canReadTrip });
  correctionLive.current = { ...correctionLive.current, scopeKey, request, record, canCorrect, canReadTrip };
  useEffect(() => { correctionLive.current.active = true; return () => { correctionLive.current.active = false; }; }, []);
  const correctionTrip = useQuery({ queryKey: [...queryKey, "tracking-railway-target", enterpriseId, recordId, record?.value.revision], enabled: canReadTrip(),
    staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!canReadTrip() || record?.kind !== "tracking") throw new Error("当前无法核对原轨迹趟次");
      const input = await request(`/enterprises/${enterpriseId}/transport-execution/trip/${encodeURIComponent(record.value.target.id)}`, { signal });
      if (!correctionLive.current.active || correctionLive.current.scopeKey !== scopeKey || correctionLive.current.record !== record || !correctionLive.current.canReadTrip())
        throw new Error("原轨迹趟次读取期间身份或选择已变化");
      const target = WaybillRecordSchema.parse(input);
      if (target.kind !== "trip" || target.value.id !== record.value.target.id || target.value.tenantId !== session.data?.tenantId || target.value.enterpriseId !== enterpriseId)
        throw new Error("原轨迹趟次与当前企业不符");
      return target.value.assignment.mode === "rail" ? target.value : null;
    } });
  const railwayTarget = canReadTrip() && correctionTrip.isSuccess && correctionTrip.fetchStatus === "idle" && !correctionTrip.isPlaceholderData ? correctionTrip.data : undefined;
  const railwayCorrectionAvailable = !!railwayTarget && canCorrect();
  const blocked = !writable || changed || !record || query.isFetching || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: blocked, onSave: async () => {
    if (blocked || !record || !action || !available[action] || actionRevision !== record.value.revision) throw new Error("企业岗位或记录已变化，请重新核对");
    const values = form.getFieldsValue(true), operationId = crypto.randomUUID(), base = { operationId, expectedRevision: record.value.revision, evidence: values.evidence };
    if (record.kind === "container") {
      if (action === "grant") return operation.execute(`/enterprises/${enterpriseId}/container-grants`, OfferContainerGrant.parse({ ...values, operationId, containerId: recordId, expectedContainerRevision: record.value.revision }));
      if (action === "seal") return operation.execute(`/enterprises/${enterpriseId}/container-seals`, ChangeContainerSeal.parse({ ...values, operationId, containerId: recordId, expectedContainerRevision: record.value.revision, previousSeal: values.previousSeal || null, seal: values.seal || null }));
      return operation.execute(`/enterprises/${enterpriseId}/containers/${recordId}/${action}`, ContainerAction.parse(base));
    }
    if (record.kind === "grant") return operation.execute(`/enterprises/${enterpriseId}/container-grants/${recordId}/${action}`, ContainerAction.parse(base));
    return operation.execute(`/enterprises/${enterpriseId}/container-bindings/${recordId}/unpack`, UnpackContainer.parse({ ...values, ...base, seal: values.seal || null }));
  } });
  const disabled = blocked || editor.busy, actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "箱货工作台", slot: "navigation", to: destination("containers-enterprise", { enterpriseId }) }];
  if (record?.kind === "container" && record.value.enterpriseId === enterpriseId) {
    const usage = containerUsageAction(enterpriseId, record.value.id);
    if (usage.kind === "navigate") actions.push({ ...usage, disabled: disabled || editor.dirty });
  }
  if (writable && active && !operation.unknown && !operation.receipt && record?.kind === "container" && record.value.enterpriseId === enterpriseId && record.value.state !== "retired") actions.push({ id: "edit", kind: "navigate", label: "修改箱档案", disabled: disabled || editor.dirty, permissions: permit("handovers:manage"), to: destination("containers-edit", { enterpriseId, recordId, mode: "container" }) });
  if (action && !operation.unknown && !operation.receipt) actions.push({ id: "clear", kind: "command", label: "取消本次操作", disabled: editor.busy || operation.busy,
    confirmation: editor.dirty ? "放弃本次未保存的输入？" : undefined, execute: async () => { setAction(undefined); setActionRevision(undefined); form.resetFields(); editor.markClean(); } });
  if (railwayTarget && record?.kind === "tracking") {
    for (const target of ["trip", ...(record.value.correctionOfId ? ["previous"] : [])] as Array<"trip" | "previous">) actions.push({
      id: `tracking-origin-${target}`, kind: "command", label: target === "trip" ? "原铁路趟次" : "更正前原事件", slot: "navigation",
      disabled: editor.dirty || editor.busy, permissions: permit("handovers:read"), execute: async () => {
        const isCurrent = () => correctionLive.current.active && correctionLive.current.scopeKey === scopeKey
          && correctionLive.current.request === request && correctionLive.current.record === record && correctionLive.current.canReadTrip() && !editor.dirty && !editor.busy;
        if (!isCurrent() || !session.data) throw new Error("当前原轨迹或来源读取权限已变化");
        const origin = await readRailwayTrackingResultOrigin(request, { tenantId: session.data.tenantId, enterpriseId, recordId }, record.value, target, isCurrent);
        if (!isCurrent()) throw new Error("原轨迹来源读取期间身份或范围已变化");
        if (origin.kind === "trip") navigate("waybills-detail", { enterpriseId, kind: "trip", recordId: origin.id });
        else navigate("containers-detail", { enterpriseId, kind: "tracking", recordId: origin.id });
      }
    });
  }
  if (railwayCorrectionAvailable) actions.push({ id: "correct-railway-tracking", kind: "command", label: "更正铁路原轨迹", permissions: permit("handovers:manage"), disabled: editor.dirty || editor.busy,
    execute: async () => {
      const isCurrent = () => correctionLive.current.active && correctionLive.current.scopeKey === scopeKey
        && correctionLive.current.request === request && correctionLive.current.record === record && correctionLive.current.canCorrect() && !editor.dirty && !editor.busy;
      if (!isCurrent() || record?.kind !== "tracking" || !session.data) throw new Error("当前原轨迹或更正读取权限已变化");
      const source = await readRailwayTrackingCorrection(request, { tenantId: session.data.tenantId, enterpriseId, recordId }, isCurrent);
      if (!isCurrent() || source.point.revision !== record.value.revision) throw new Error("原轨迹版本已变化，请重读后办理");
      navigate("containers-edit", { enterpriseId, recordId, mode: "railway_tracking_correction" });
    } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); editor.markClean(); } });
  else if (action && available[action]) actions.push({ id: "act", kind: "command", label: available[action], disabled, pending: editor.busy, permissions: permit("handovers:manage"), emphasis: "primary",
    confirmation: `确认${available[action]}？请按真实对象、数量及发生时间核对原依据。`, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  const title = record ? (record.kind === "container" || record.kind === "binding" ? `${kinds[record.kind]} · ${record.value.identifier}` : kinds[record.kind]) : "箱货详情";
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={title} onBack={() => navigate("containers-enterprise", { enterpriseId })}
      header={<CorePage<Values> title={title} actions={actions}>{null}</CorePage>}>
      <ContainerFeedback operation={operation} error={editor.error} /><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{record && <>
        <RecordFacts items={[
          { key: "state", label: "状态", value: "state" in record.value ? <StatusPill tone={containerTone(record.value.state)}>{states[record.value.state]}</StatusPill> : "已登记" },
          { key: "updated", label: "更新时间", value: at(record.value.updatedAt) },
          { key: "record", label: "记录编号", value: record.value.id }, { key: "version", label: "版本", value: record.value.revision },
        ]} />
        {record.kind === "container" && <RecordFacts items={[{ key: "number", label: "箱号", value: `${record.value.registry} ${record.value.identifier}` }, { key: "type", label: "箱型", value: record.value.containerType },
          { key: "owner", label: "箱主", value: record.value.ownerLegalName }, { key: "control", label: "管理方式", value: record.value.controlBasis === "owned" ? "自有" : "合同使用" },
          { key: "capacity", label: "额定载重 / 容积", value: `${record.value.maximumWeightTonnes} 吨 / ${record.value.maximumVolumeM3} 立方米` }, { key: "teu", label: "标准箱位", value: `${record.value.teu} TEU` },
          { key: "from", label: "可用起始", value: at(record.value.availableFrom) }, { key: "until", label: "可用截止", value: at(record.value.availableUntil) },
          { key: "source", label: "来源", value: `${record.value.source.provider} · ${at(record.value.source.observedAt)}` }, { key: "evidence", label: "使用依据", value: record.value.controlEvidence, wide: true }]} />}
        {record.kind === "binding" && <><RecordFacts items={[{ key: "box", label: "原箱", value: `${record.value.identifier} · ${record.value.containerType}` }, { key: "packed", label: "实际装箱", value: at(record.value.packedAt) }, { key: "unpacked", label: "实际拆箱", value: at(record.value.unpackedAt) },
          { key: "contract", label: "合同编号", value: `MM-${record.value.orderId}` },
          { key: "seal", label: "装箱 / 拆箱封志", value: `${record.value.sealAtPacking ?? "无"} / ${record.value.unpackedAt ? record.value.sealAtUnpacking ?? "无" : "未拆箱"}` },
          { key: "packing", label: "装箱凭据", value: record.value.packingEvidence, wide: true }, { key: "unpacking", label: "拆箱凭据", value: record.value.unpackingEvidence, wide: true }]} />
          <ListSection title="装箱货物"><Table rowKey="positionId" pagination={false} dataSource={record.value.cargo} columns={[
            { title: "原货物", dataIndex: "lineId", ...columnRole.primary(180), render: value => <ShortCode value={value} /> },
            { title: "数量", key: "quantity", ...columnRole.code(124), render: (_, row) => <TabularText>{`${row.quantity} ${row.unit}`}</TabularText> },
            { title: "净重（吨）", dataIndex: "weightTonnes", ...columnRole.compact(104), render: value => <TabularText>{value ?? "—"}</TabularText> },
            { title: "体积（立方米）", dataIndex: "volumeM3", ...columnRole.compact(112), render: value => <TabularText>{value ?? "—"}</TabularText> }
          ]} /></ListSection></>}
        {record.kind === "grant" && <RecordFacts items={[
          { key: "direction", label: "本方角色", value: record.value.enterpriseId === enterpriseId ? "授权方" : "接收方" }, { key: "box", label: "箱档案编号", value: record.value.containerId },
          { key: "issuer", label: "授权企业编号", value: record.value.enterpriseId }, { key: "receiver", label: "接收企业编号", value: record.value.receiverEnterpriseId },
          { key: "from", label: "授权开始", value: at(record.value.from) }, { key: "until", label: "授权截止", value: at(record.value.until) },
          { key: "issued", label: "发出时间", value: at(record.value.offeredAt) }, { key: "decision", label: "回应时间", value: at(record.value.decidedAt) },
          { key: "evidence", label: "授权依据", value: record.value.evidence, wide: true }, { key: "decisionEvidence", label: "回应依据", value: record.value.decisionEvidence, wide: true }]} />}
        {record.kind === "seal" && <RecordFacts items={[
          { key: "box", label: "箱档案编号", value: record.value.containerId }, { key: "related", label: "关联装箱", value: `${record.value.bindingIds.length} 笔` },
          { key: "seal", label: "原封志 / 新封志", value: `${record.value.previousSeal ?? "无"} / ${record.value.seal ?? "已拆封"}` }, { key: "time", label: "发生时间", value: at(record.value.occurredAt) },
          { key: "reason", label: "变更原因", value: record.value.reason, wide: true }, { key: "evidence", label: "凭据", value: record.value.evidence, wide: true }]} />}
        {record.kind === "tracking" && <RecordFacts items={[
          { key: "target", label: ({ container: "箱档案编号", trip: "趟次编号", resource: "资源编号" })[record.value.target.kind], value: record.value.target.id },
          { key: "method", label: "采集方式", value: record.value.sourceMethod === "manual" ? "人工登记" : "单证导入" },
          { key: "grade", label: "轨迹质量", value: ({ reported: "已上报", verified: "已核实", suspect: "存疑", invalid: "无效" })[record.value.quality] },
          { key: "node", label: "节点编号", value: record.value.node?.id },
          { key: "source", label: "来源 / 事件号", value: `${record.value.provider} · ${record.value.originalEventId}` }, { key: "occurred", label: "实际采集", value: at(record.value.occurredAt) },
          { key: "received", label: "实际接收", value: at(record.value.receivedAt) }, { key: "point", label: "原坐标", value: record.value.coordinates ? `${record.value.coordinates.latitude}, ${record.value.coordinates.longitude} · ${record.value.coordinates.system}` : "无坐标" },
          { key: "quality", label: "质量依据", value: record.value.qualityEvidence, wide: true }, { key: "evidence", label: "原凭据", value: record.value.evidence, wide: true }]} />}
      </>}</QueryState>
      {canReadTrip() && <QueryState loading={correctionTrip.isPending || correctionTrip.isFetching} error={correctionTrip.error}
        onRetry={() => correctionTrip.refetch({ throwOnError: true })}>{null}</QueryState>}
      {changed && !operation.unknown && !operation.receipt && <Alert type="warning" title="记录已更新，请核对后重新选择操作" />}
      {!operation.unknown && !operation.receipt && Object.keys(available).length > 0 && <ListSection title="本次办理"><Select aria-label="箱货动作" placeholder="请选择箱货办理动作" value={action} disabled={disabled || editor.dirty} options={options(available)} onChange={next => { setAction(next); setActionRevision(record?.value.revision); form.resetFields(); editor.markClean(); }} />
        {action === "grant" && <><Form.Item name="receiverEnterpriseId" label="接收授权企业" rules={[{ required: true }]}><EnterpriseChoice disabled={disabled} exclude={enterpriseId} /></Form.Item>{dateField(["from"], "授权开始", disabled)}{dateField(["until"], "授权结束", disabled)}</>}
        {action === "seal" && <>{textField(["previousSeal"], "原封志（无则留空）", 160, disabled, false)}{textField(["seal"], "新封志（拆除则留空）", 160, disabled, false)}{dateField(["occurredAt"], "实际换封时间", disabled)}{noteField(["reason"], "换封原因", disabled)}</>}
        {action === "unpack" && <>{dateField(["unpackedAt"], "实际拆箱时间", disabled)}<Form.Item name="node" label="实际拆箱节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="拆箱节点" disabled={disabled} /></Form.Item>{textField(["seal"], "拆箱所见封志（无则留空）", 160, disabled, false)}</>}
        {action && noteField(["evidence"], "办理凭据", disabled)}
      </ListSection>}
    </RecordDetailLayout></Form>;
}

/** 资料、原版本与明确发布动作共用公共详情骨架；原收据独立呈现，读取失败不把已保存操作改为失败。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, Input, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import { DecideTransportRecord, TransportPage, TransportRecordSchema, type TransportAction, type TransportRecord, type TransportReference } from "../../src/transport-resources/contracts";
import { ActionPanel, columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, TabularText } from "../list-ui";
import { useTransportOperation, transportOperationFailure } from "./operation";
import { actionLabels, capacityLabels, confirmationLabels, listDestination, destination, kindLabels, modeLabels, nodeLabels, permit, resourceLabels, sourceLabels, TransportStatus, unitLabels, useTransportNavigation } from "./shared";

const referenceLabel = (value: TransportReference | null) => value ? `${value.id} · v${value.version}` : "未关联";
export function TransportFacts({ record, current = false }: { record: TransportRecord; current?: boolean }) {
  const data = record.data, { navigate } = useTransportNavigation();
  const reference = (value: TransportReference) => (
    <RowActions>
      <ShortCode value={value.id} />
      <TabularText>{`v${value.version}`}</TabularText>
      <RowAction onClick={() => navigate("transport-detail", { recordId: value.id })}>查看当前资料</RowAction>
    </RowActions>
  );
  return <RecordDetailStack>
    {!current && <ListSection title="资料范围"><RecordFacts items={[
      { key: "kind", label: "类别", value: kindLabels[record.kind] }, { key: "owner", label: "发布归属", value: record.enterpriseId ? <ShortCode value={record.enterpriseId} /> : "市级公共资料" },
      { key: "version", label: "本次版本", value: <TabularText>{`v${record.revision}`}</TabularText> }, { key: "published", label: "对外发布版本", value: record.publishedVersion ? `v${record.publishedVersion}` : "尚未发布或已撤回" },
      { key: "updated", label: "资料更新时间", value: shortAt(record.updatedAt) }, { key: "decision", label: "本版本办理依据", value: record.decisionEvidence ?? "草稿保存", wide: true }
    ]} /></ListSection>}
    {data.kind === "node" && <ListSection title="节点作业资料"><RecordFacts items={[
      { key: "type", label: "节点类型", value: nodeLabels[data.nodeType] }, { key: "modes", label: "支持方式", value: data.modes.map(mode => modeLabels[mode]).join("、") },
      { key: "region", label: "区域", value: data.region }, { key: "address", label: "位置", value: data.address, wide: true },
      { key: "operator", label: "运营方", value: data.operatorName }, { key: "hours", label: "作业时段", value: data.operatingHours },
      { key: "handling", label: "装卸条件", value: data.handlingConditions, wide: true },
      { key: "coordinates", label: "已有坐标", value: data.latitude === null ? "未提供" : `${data.latitude}, ${data.longitude}（${data.coordinateSystem}）` }
    ]} /></ListSection>}
    {(data.kind === "reference_route" || data.kind === "service_route") && <ListSection title="运输段及节点原版本">
      <Table dataSource={data.legs} rowKey={row => `${row.from.id}:${row.to.id}`} pagination={false} columns={[
        { title: "起点", key: "from", ...columnRole.primary(210), render: (_, row) => reference(row.from) },
        { title: "终点", key: "to", ...columnRole.primary(210), render: (_, row) => reference(row.to) },
        { title: "方式", key: "mode", ...columnRole.compact(84), render: (_, row) => modeLabels[row.mode] },
        { title: "运输 / 作业（分）", key: "time", ...columnRole.code(132), render: (_, row) => <TabularText>{`${row.travelMinutes ?? "待核"} / ${row.handlingMinutes ?? "待核"}`}</TabularText> },
        { title: "距离（km）", key: "distance", ...columnRole.compact(96), render: (_, row) => <TabularText>{row.distanceKm ?? "待核"}</TabularText> }
      ]} />
    </ListSection>}
    {data.kind === "service_route" && <ListSection title="对外服务"><RecordFacts items={[
      { key: "reference", label: "公共参考版本", value: referenceLabel(data.referenceRoute), wide: true }, { key: "area", label: "服务范围", value: data.serviceArea, wide: true },
      { key: "period", label: "有效期", value: `${shortAt(data.validFrom)} 至 ${shortAt(data.validUntil)}`, wide: true },
      { key: "lead", label: "服务时效（分钟）", value: data.leadTimeMinutes ?? "待核" }, { key: "pricing", label: "对外报价规则", value: referenceLabel(data.pricingRule) },
      { key: "services", label: "附加服务", value: data.additionalServices.join("、") || "未提供" }
    ]} /></ListSection>}
    {data.kind === "resource" && <ListSection title="资源经营与资格事实"><RecordFacts items={[
      { key: "type", label: "资源类型", value: resourceLabels[data.resourceType] }, { key: "identity", label: "登记体系及编号", value: `${data.registry} / ${data.identifier}` },
      { key: "owner", label: "经营关系", value: { owned: "本企业自有", contracted: "合作或签约", reported: "外部申报" }[data.controlBasis] },
      { key: "operator", label: "合作主体", value: data.operatorPartyId ?? "本企业" }, { key: "control", label: "经营依据", value: data.controlEvidence, wide: true },
      { key: "spec", label: "资源规格", value: data.specification, wide: true }, { key: "qualification", label: "资格凭证", value: data.qualificationEvidence, wide: true },
      { key: "expiry", label: "资格截止", value: shortAt(data.qualificationValidUntil) }, { key: "window", label: "可用时段", value: `${shortAt(data.availableFrom)} 至 ${shortAt(data.availableUntil)}`, wide: true }
    ]} /></ListSection>}
    {data.kind === "schedule" && <ListSection title="班期事实"><RecordFacts items={[
      { key: "mode", label: "方式与编号", value: `${modeLabels[data.mode]} / ${data.code}` }, { key: "carrier", label: "承运主体", value: data.carrierPartyId ?? "本企业" },
      { key: "from", label: "发运节点", value: reference(data.from), wide: true }, { key: "to", label: "到达节点", value: reference(data.to), wide: true },
      { key: "departure", label: "计划发运", value: shortAt(data.departureAt) }, { key: "arrival", label: "计划到达", value: shortAt(data.arrivalAt) }, { key: "cutoff", label: "截单／截港", value: shortAt(data.cutoffAt) },
      { key: "basis", label: "能力来源", value: capacityLabels[data.capacityBasis] }, { key: "share", label: "采购份额凭证", value: data.shareReference ?? "未提供" },
      { key: "movement", label: "班期状态", value: { planned: "计划班期", delayed: "已知晚点", cancelled: "承运方已确认取消" }[data.movementState] },
      { key: "visibility", label: "可见范围", value: data.visibility === "public" ? "公共审核后公开" : "企业内部" },
      { key: "resources", label: "资源原版本", value: data.resourceRefs.map(referenceLabel).join("；") || "未关联", wide: true }
    ]} /></ListSection>}
    {(data.kind === "resource" || data.kind === "schedule") && <ListSection title="原版本容量">
      <p>各单位独立核算；当前占用和外部订舱确认须由原调度办理。</p>
      <Table dataSource={data.capacities} rowKey="unit" pagination={false} columns={[
        { title: "单位", key: "unit", ...columnRole.primary(160), render: (_, row) => unitLabels[row.unit] },
        { title: "申报总量或份额", key: "declared", ...columnRole.code(148), render: (_, row) => <TabularText>{row.declared ?? "未知"}</TabularText> },
        { title: "已确认容量", key: "confirmed", ...columnRole.code(148), render: (_, row) => <TabularText>{row.confirmed ?? "尚无确认"}</TabularText> }
      ]} />
    </ListSection>}
    <ListSection title="货物条件"><RecordFacts items={[
      { key: "cargo", label: "适用货物", value: data.limits.cargoDescription, wide: true }, { key: "weight", label: "最大重量（吨）", value: data.limits.maximumWeightTonnes ?? "待核" },
      { key: "volume", label: "最大体积（立方米）", value: data.limits.maximumVolumeM3 ?? "待核" }, { key: "containers", label: "箱型", value: data.limits.containerTypes.join("、") || "未提供" },
      { key: "danger", label: "危险品", value: { not_supported: "不支持", subject_to_verification: "须核实专项资格", supported: "已登记支持凭证" }[data.limits.dangerousGoods] },
      { key: "temperature", label: "温控要求", value: data.limits.temperatureRequirements || "未提供" }, { key: "basis", label: "条件依据", value: data.limits.evidence, wide: true }
    ]} /></ListSection>
    <ListSection title="来源和确认"><RecordFacts items={[
      { key: "origin", label: "来源类型", value: sourceLabels[record.source.origin] }, { key: "provider", label: "资料提供方", value: record.source.provider },
      { key: "time", label: "资料取得时间", value: shortAt(record.source.observedAt) }, { key: "confirmation", label: "真实确认", value: confirmationLabels[record.source.confirmation] },
      { key: "confirmedAt", label: "确认时间", value: shortAt(record.source.confirmedAt) }, { key: "reference", label: "外部确认或凭证号", value: record.source.externalReference ?? "未提供" },
      { key: "evidence", label: "来源依据", value: record.source.evidence, wide: true }, { key: "connection", label: "外部实时接口", value: "未接入" }
    ]} /></ListSection>
  </RecordDetailStack>;
}

type DecisionValues = { evidence: string; action?: TransportAction };
export function TransportDetailPage() {
  const { params, can, navigate } = useTransportNavigation(), { recordId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "transport-detail", recordId], queryFn: async ({ signal }) => TransportRecordSchema.parse(await request(`/transport-resources/${recordId}`, { signal })), meta: { liveRefresh: false } });
  const operation = useTransportOperation(recordId), record = operation.receipt?.record ?? (query.error ? undefined : query.data);
  const [tab, setTab] = useState("facts"), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [selected, setSelected] = useState<TransportRecord>();
  const key = [...queryKey, "transport-versions", recordId, offset, limit], history = useQuery({ queryKey: key, enabled: tab === "versions", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => TransportPage.parse(await request(`/transport-resources/${recordId}/versions`, { params: { offset, limit }, signal })) });
  const [form] = Form.useForm<DecisionValues>();
  const unavailable = !record || Boolean(query.error) || query.isFetching || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || tab !== "facts";
  const editor = useCoreForm({ form, disabled: unavailable, onSave: async (values: DecisionValues) => {
    if (!record || !values.action) throw new Error("请选择具体办理动作");
    const body = DecideTransportRecord.parse({ action: values.action, evidence: values.evidence, expectedRevision: record.revision, operationId: crypto.randomUUID() });
    const path = values.action === "approve" || values.action === "reject" ? `/transport-resources/${record.id}/review`
      : record.enterpriseId ? `/enterprises/${record.enterpriseId}/transport-resources/${record.id}/actions` : `/public-transport-resources/${record.id}/actions`;
    return operation.execute(path, body);
  } });
  const actions: CoreAdminPageAction<DecisionValues>[] = [{ id: "back", kind: "navigate", label: record ? "返回" + kindLabels[record.kind] : "线路与运力", slot: "navigation", to: record ? listDestination(record) : destination("transport") }];
  const writePermission = record?.enterpriseId ? "transport:manage" : "transport-public:manage";
  if (record && !["in_review", "deleted"].includes(record.state)) actions.push({ id: "edit", kind: "navigate", label: record.state === "draft" ? "编辑草稿" : "创建新版本", permissions: permit(writePermission), disabled: operation.unknown || operation.busy,
    to: destination("transport-edit", { owner: record.enterpriseId ?? "public", kind: record.kind, recordId: record.id }) });
  const decisions: TransportAction[] = record?.state === "draft" ? [record.enterpriseId && (record.kind === "service_route" || record.data.kind === "schedule" && record.data.visibility === "public") ? "submit_review" : "publish", "delete_draft"] : [];
  if (record?.state === "in_review") decisions.push("approve", "reject");
  if (record && (record.publishedVersion || record.state === "in_review")) decisions.push("withdraw");
  const permitted = decisions.filter(action => can(action === "approve" || action === "reject" ? "transport-public:review" : record?.enterpriseId ? "transport:publish" : "transport-public:manage"));
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", emphasis: "primary", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt && record?.state !== "deleted") actions.push({ id: "reload", kind: "command", label: "读取当前版本继续办理", pending: query.isFetching,
    execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean(); } });
  else if (!operation.receipt) for (const action of permitted) actions.push({ id: action, kind: "command", label: actionLabels[action], pending: operation.busy || editor.busy,
    disabled: unavailable, permissions: permit(action === "approve" || action === "reject" ? "transport-public:review" : record?.enterpriseId ? "transport:publish" : "transport-public:manage"),
    confirmation: `确认${actionLabels[action]}？请核对版本、来源和办理依据。`, danger: action === "delete_draft" || action === "withdraw", confirmTone: action === "delete_draft" ? "danger" : "neutral",
    execute: async () => { const values = await form.validateFields(); const result = await editor.submit({ ...values, action }); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange} initialValues={{ evidence: "" }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={record?.title ?? "运输资源资料"} onBack={() => { const back = record ? listDestination(record) : destination("transport"); navigate(back.pageId, back.params); }} status={record && <TransportStatus state={record.state} />}
      facts={record ? [
        { key: "kind", label: "资料类别", value: kindLabels[record.kind] },
        { key: "owner", label: "发布归属", value: record.enterpriseId ? <ShortCode value={record.enterpriseId} /> : "市级公共资料" },
        { key: "version", label: "版本 / 对外发布", value: <TabularText>{`v${record.revision} / ${record.publishedVersion ? `v${record.publishedVersion}` : "未发布"}`}</TabularText> },
        { key: "updated", label: "资料更新时间", value: <TabularText>{shortAt(record.updatedAt)}</TabularText> }
      ] : undefined}
      header={<CorePage<DecisionValues> title={record?.title ?? "运输资源资料"} actions={actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} onChange={setTab} items={[{ key: "facts", label: "资料与办理" }, { key: "versions", label: "版本历史" }]} />}>{null}</CorePage>}>
      {operation.receipt && <Alert type="success" title="办理已记录" description={`已保存版本 ${operation.receipt.record.revision}，本次原收据可继续核对。`} />}
      {operation.unknown && <Alert type="warning" title="原结果待核对" description={`操作号 ${operation.operationId}；不要换号重复办理。`} />}
      {!operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="本次办理未保存" description={transportOperationFailure(operation.failure || editor.error)} />}
      {tab === "facts" ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{record && <RecordDetailStack>
        <TransportFacts record={record} current />
        {record.decisionEvidence && <ListSection title="本版本办理依据"><RecordFacts items={[{ key: "decision", label: "办理结论", value: record.decisionEvidence, wide: true }]} /></ListSection>}
        {!operation.receipt && permitted.length > 0 && <ActionPanel title="办理依据"><Form.Item name="evidence" label="核对材料与结论" rules={[{ required: true }, { max: 2000 }]}>
          <Input.TextArea disabled={unavailable || editor.busy} maxLength={2000} placeholder="发布、审核、撤回或删除前填写" /></Form.Item></ActionPanel>}
      </RecordDetailStack>}</QueryState> : <RecordDetailStack>
        <MultimodalList<TransportRecord> query={history} queryKey={key} rowKey="revision" caption="版本历史" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
          { title: "版本", dataIndex: "revision", ...columnRole.compact(80), render: value => <TabularText>{`v${value}`}</TabularText> },
          { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => <TransportStatus state={row.state} /> },
          { title: "记录时间", key: "at", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
          { title: "办理依据", key: "evidence", ...columnRole.primary(240), render: (_, row) => row.decisionEvidence ?? "草稿保存" },
          { title: "操作", ...columnRole.actions(104), render: (_, row) => <RowActions><RowAction onClick={() => setSelected(row)}>查看原版本</RowAction></RowActions> }
        ]} />
        {selected && <ListSection title={`原始版本 v${selected.revision}`}><p>历史快照仅供核对，不覆盖当前资料。</p><TransportFacts record={selected} /></ListSection>}
      </RecordDetailStack>}
    </RecordDetailLayout>
  </Form>;
}

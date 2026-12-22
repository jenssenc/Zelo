/** 原检查、维修及恢复事实按版本展示；公共确认只调用明确业务动作，未知时仍只核对原收据。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, DataTableText, Form, Input, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs, type DataTableStatusTone, type RecordFact } from "@rental-os/platform-admin/ui";
import { DecideSafetyRecord, SafetyPage, SafetyRecordSchema, safetyTarget, type SafetyAction, type SafetyRecord } from "../../src/resource-safety/contracts";
import type { TransportReference } from "../../src/transport-resources/contracts";
import { ActionPanel, columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { confirmationLabels, modeLabels, sourceLabels } from "../transport-resources/shared";
import { dateField } from "../transport-resources/fields";
import { SafetyReferenceSelect } from "./fields";
import { InspectionMaterialFacts, inspectionMaterialColumns } from "./inspection-materials";
import { at, destination, permit, safetyActionLabels, safetyKindLabels, safetyOperationFailure, SafetyStatus, useSafetyNavigation, useSafetyOperation } from "./shared";

const reference = (value: TransportReference | null) => value ? `${value.id} · 版本 ${value.version}` : "未关联";
const outcomeLabels = { passed: "原标准检查通过", needs_review: "待复核或缺数据", failed: "原标准检查不合格" };
const outcomeTone: Record<keyof typeof outcomeLabels, DataTableStatusTone> = { passed: "success", needs_review: "warning", failed: "error" };
function SafetyFacts({ record }: { record: SafetyRecord }) {
  const data = record.data, target = safetyTarget(data), items: RecordFact[] = [
    { key: "kind", label: "资料类型", value: safetyKindLabels[record.kind] }, { key: "owner", label: "归属", value: record.enterpriseId ? `企业 ${record.enterpriseId}` : "公共资料" },
    { key: "version", label: "版本", value: record.revision }, { key: "active", label: "生效版本", value: record.activeVersion ?? "未生效或已停用" },
    { key: "target", label: "原对象", value: target ? reference(target.reference) : "规则或标准", wide: true }, { key: "at", label: "资料更新时间", value: at(record.updatedAt) },
    { key: "decision", label: "本次办理依据", value: record.decisionEvidence ?? "草稿保存", wide: true }
  ];
  const add = (key: string, label: string, value: RecordFact["value"], wide = false) => items.push({ key, label, value, wide });
  if (data.kind === "standard") {
    add("purpose", "标准用途", data.purpose === "cargo_quality" ? "货物质量检验" : "资源安全检查"); add("cargo", "适用货类", data.cargoCategories.join("、") || "未限定货类");
    add("modes", "运输方式", data.modes.map(mode => modeLabels[mode]).join("、") || "场站检查"); add("sampling", "抽样方式", data.samplingMethod, true);
    add("valid", "有效期", `${at(data.validFrom)} 至 ${at(data.validUntil)}`, true); add("authority", "标准依据", data.authorityEvidence, true);
  }
  if (data.kind === "equipment") {
    add("registry", "设备登记身份", `${data.registry} / ${data.identifier}`); add("category", "类别", { handling: "装卸作业", storage: "仓储设施", monitoring: "监控设备", safety: "安全设施", other: "其他" }[data.category]);
    add("operator", "责任主体", data.operatorName); add("specification", "规格与用途", data.specification, true); add("operating", "经营与维护依据", data.operatingEvidence, true);
  }
  if (data.kind === "plan") {
    add("standard", "原标准", reference(data.standard), true); add("due", "计划登记到期", at(data.nextDueAt)); add("interval", "复检周期（天）", data.intervalDays ?? "无固定周期");
    add("ownerUser", "负责人", data.ownerUserId); add("instruction", "检查安排", data.instruction, true);
  }
  if (data.kind === "inspection") {
    add("plan", "原检查计划", reference(data.plan), true); add("performed", "实际检查时间", at(data.performedAt)); add("person", "实际检查责任方", data.performedBy);
    add("party", "责任主体档案", data.responsiblePartyId ?? "所属企业或公共责任方"); add("professional", "专业凭证依据", data.professionalEvidence, true);
  }
  if (data.kind === "maintenance") {
    add("failed", "原缺陷检查", reference(data.failedInspection), true); add("severity", "严重程度", { low: "低", medium: "中", high: "高", critical: "严重" }[data.severity]);
    add("defect", "缺陷或维修事项", data.defect, true); add("ownerUser", "负责人", data.ownerUserId); add("window", "计划停用时段", `${at(data.plannedFrom)} 至 ${at(data.plannedUntil)}`, true);
    add("emergency", "应急处置计划", data.emergencyPlan, true); add("started", "实际开始", at(data.startedAt)); add("completed", "实际完成", at(data.completedAt));
    add("completion", "完成证据", data.completionEvidence ?? "尚未登记", true); add("reviewed", "复核恢复时间", at(data.reviewedAt));
    add("inspection", "恢复检查原版本", reference(data.reviewInspection), true); add("reviewEvidence", "复核依据", data.reviewEvidence ?? "尚未复核", true);
  }
  if (data.kind === "unavailability") {
    add("from", "限制开始", at(data.from)); add("until", "预计结束", at(data.plannedUntil)); add("reason", "限制原因", data.reason, true);
    add("ownerUser", "负责人", data.ownerUserId); add("released", "实际解除", data.releasedAt ? at(data.releasedAt) : "尚未解除，不随计划到期自动恢复"); add("releaseEvidence", "解除依据", data.releaseEvidence ?? "尚未登记", true);
  }
  if (data.kind === "driver_work") {
    add("phase", "工作阶段", data.phase === "actual" ? "实际记录" : "计划安排"); add("activity", "活动", { driving: "驾驶", work: "其他工作", rest: "休息" }[data.activity]);
    add("window", "起止时段", `${at(data.from)} 至 ${at(data.until)}`, true); add("verified", "来源核实", data.verified ? "已登记核验凭证" : "尚未核验");
    add("verifier", "核验人", data.verifier ?? "未提供"); add("verification", "核验依据", data.verificationEvidence ?? "未提供", true);
  }
  if (data.kind === "training") {
    add("course", "课程", data.course); add("instructor", "培训责任方", data.instructor); add("participants", "参加人员", data.participants.join("、"), true);
    add("held", "实际培训时间", at(data.heldAt)); add("until", "证明截止", at(data.validUntil)); add("proof", "课程与签到证明", data.proof, true);
  }
  if (data.kind === "driver_policy") {
    add("duty", "24小时最大工作分钟", data.maximumDutyMinutes24h); add("driving", "24小时最大驾驶分钟", data.maximumDrivingMinutes24h);
    add("rest", "任务前连续休息分钟", data.minimumRestMinutesBeforeDuty); add("window", "规则有效期", `${at(data.validFrom)} 至 ${at(data.validUntil)}`, true); add("basis", "适用规则依据", data.authorityEvidence, true);
  }
  return <RecordDetailStack><ListSection title="安全事实"><RecordFacts items={items} /></ListSection>
    {data.kind === "standard" && <ListSection title="原标准项目"><Table rowKey="code" dataSource={data.criteria} pagination={false} columns={[
      { title: "项目", key: "title", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={row.title} secondary={row.code} /> },
      { title: "单位", dataIndex: "unit", ...columnRole.compact(84) },
      { title: "合格阈值", key: "range", ...columnRole.code(152), render: (_, row) => <TabularText>{row.valueType === "pass_fail" ? "明确通过 / 不通过" : `${row.minimum ?? "无下限"} 至 ${row.maximum ?? "无上限"}`}</TabularText> },
      { title: "采样要求", key: "sampling", ...columnRole.text(168), render: (_, row) => `${row.required ? "必检" : "选检"} · 至少 ${row.samplesRequired} 个有效样本` },
      { title: "方法", dataIndex: "method", ...columnRole.text(160) }
    ]} /></ListSection>}
    {data.kind === "inspection" && <ListSection title="检验值与计算结果">
      <Alert type={data.evaluation?.outcome === "failed" ? "error" : data.evaluation?.outcome === "passed" ? "success" : "warning"}
        title={data.evaluation ? outcomeLabels[data.evaluation.outcome] : "草稿尚未登记实际检查结果"} description="判定只对应原标准与实际输入，不表示软件完成过实物检测。" />
      <Table rowKey="code" dataSource={data.observations} pagination={false} columns={[
        { title: "项目编码", dataIndex: "code", ...columnRole.code(116), render: value => <TabularText>{value}</TabularText> },
        { title: "单位", dataIndex: "unit", ...columnRole.compact(80) },
        { title: "原样本", key: "values", ...columnRole.text(156), render: (_, row) => <TabularText>{row.values.map(value => value === "pass" ? "通过" : value === "fail" ? "不通过" : value ?? "未取得").join("、")}</TabularText> },
        { title: "采样依据", dataIndex: "evidence", ...columnRole.primary(200) },
        { title: "原标准判断", key: "outcome", ...columnRole.text(196), render: (_, row) => {
          const finding = data.evaluation?.findings.find(value => value.code === row.code);
          if (!finding) return <StatusPill tone="neutral">未登记结果</StatusPill>;
          return <DataTableText primary={<StatusPill tone={outcomeTone[finding.outcome]}>{outcomeLabels[finding.outcome]}</StatusPill>} secondary={finding.reasons.join("；") || undefined} />;
        } }, ...inspectionMaterialColumns(record.materialDraft)]} />
    </ListSection>}
    {data.kind === "inspection" && <InspectionMaterialFacts material={record.materialDraft} />}
    <ListSection title="来源与确认"><RecordFacts items={[
      { key: "source", label: "来源类别", value: sourceLabels[record.source.origin] }, { key: "provider", label: "提供方", value: record.source.provider }, { key: "observed", label: "取得时间", value: at(record.source.observedAt) },
      { key: "confirm", label: "真实确认", value: confirmationLabels[record.source.confirmation] }, { key: "confirmedAt", label: "确认时间", value: at(record.source.confirmedAt) },
      { key: "external", label: "外部凭证编号", value: record.source.externalReference ?? "未提供" }, { key: "evidence", label: "来源依据", value: record.source.evidence, wide: true },
      { key: "connection", label: "外部设备与专业系统", value: "未接入" }
    ]} /></ListSection>
  </RecordDetailStack>;
}

type Decision = { evidence: string; occurredAt: string | null; reviewInspection: TransportReference | null; action?: SafetyAction };
export function SafetyDetailPage() {
  const { params, can, navigate } = useSafetyNavigation(), { request, queryKey } = useCoreRequest(), recordId = params.recordId;
  const query = useQuery({ queryKey: [...queryKey, "safety-detail", recordId], queryFn: async ({ signal }) => SafetyRecordSchema.parse(await request(`/resource-safety/${recordId}`, { signal })), meta: { liveRefresh: false } });
  const operation = useSafetyOperation(recordId), record = operation.receipt?.safety ?? (query.error ? undefined : query.data), [form] = Form.useForm<Decision>();
  const [tab, setTab] = useState("facts"), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [selected, setSelected] = useState<SafetyRecord>();
  const key = [...queryKey, "safety-versions", recordId, offset, limit], history = useQuery({ queryKey: key, enabled: tab === "history", meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    SafetyPage.parse(await request(`/resource-safety/${recordId}/versions`, { params: { offset, limit }, signal })) });
  const unavailable = !record || Boolean(query.error) || query.isFetching || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || tab !== "facts";
  const editor = useCoreForm({ form, disabled: unavailable, onSave: async (values: Decision) => {
    if (!record || !values.action) throw new Error("请选择明确安全办理动作");
    const body = DecideSafetyRecord.parse({ ...values, occurredAt: values.occurredAt ?? null, reviewInspection: values.reviewInspection ?? null, expectedRevision: record.revision, operationId: crypto.randomUUID() });
    return operation.execute(`/resource-safety/${recordId}/${["review", "release"].includes(values.action) ? "review" : "actions"}`, body);
  } });
  const configurable = record && ["standard", "equipment", "plan", "driver_policy"].includes(record.kind), target = record ? safetyTarget(record.data) : undefined;
  const choices: SafetyAction[] = record?.state === "draft" ? [configurable || ["maintenance", "unavailability"].includes(record.kind) ? "activate" : "record", "delete_draft"] : [];
  if (configurable && record?.activeVersion) choices.push("retire");
  if (record?.kind === "maintenance") { if (record.state === "active") choices.push("start"); if (record.state === "in_progress") choices.push("complete"); if (record.state === "completed") choices.push("review"); }
  if (record?.kind === "unavailability" && record.state === "active") choices.push("release");
  const permitted = choices.filter(action => can(["review", "release"].includes(action) ? "resource-safety:review" : "resource-safety:manage"));
  const needsTime = permitted.some(action => ["start", "complete", "review", "release"].includes(action));
  const actions: CoreAdminPageAction<Decision>[] = [{ id: "back", kind: "navigate", label: "返回安全资料", slot: "navigation", to: record ? destination("resource-safety-list", { owner: record.enterpriseId ?? "public", kind: record.kind }) : destination("resource-safety") }];
  if (record && (configurable || record.state === "draft") && record.state !== "deleted") actions.push({ id: "edit", kind: "navigate", label: "编辑资料草稿", permissions: permit("resource-safety:manage"), disabled: operation.unknown || operation.busy,
    to: destination("resource-safety-edit", { owner: record.enterpriseId ?? "public", kind: record.kind, recordId }) });
  if (target?.kind === "transport") actions.push({ id: "readiness", kind: "navigate", label: "核对安全及运输影响", permissions: [...permit("resource-safety:read"), ...permit("transport:read")],
    to: destination("resource-safety-gate", { resourceId: target.reference.id }) });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", emphasis: "primary", pending: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt && record?.state !== "deleted") actions.push({ id: "reload", kind: "command", label: "读取当前事实继续办理", pending: query.isFetching,
    execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean(); } });
  else if (!operation.receipt) for (const action of permitted) actions.push({ id: action, kind: "command", label: safetyActionLabels[action], disabled: unavailable,
    permissions: permit(["review", "release"].includes(action) ? "resource-safety:review" : "resource-safety:manage"), pending: operation.busy || editor.busy,
    confirmation: `确认${safetyActionLabels[action]}？请核对原版本、实际时间及责任方凭证。`, danger: ["retire", "delete_draft"].includes(action),
    execute: async () => {
      const values = await form.validateFields();
      const result = await editor.submit({ ...values, action, occurredAt: ["start", "complete", "review", "release"].includes(action) ? values.occurredAt : null,
        reviewInspection: action === "review" ? values.reviewInspection : null }); editor.markClean(); return result;
    } });
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange} initialValues={{ evidence: "", occurredAt: null, reviewInspection: null }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={record?.title ?? "安全资料"} onBack={() => record ? navigate("resource-safety-list", { owner: record.enterpriseId ?? "public", kind: record.kind }) : navigate("resource-safety")} status={record && <SafetyStatus state={record.state} />}
      facts={record ? [
        { key: "kind", label: "资料类型", value: safetyKindLabels[record.kind] },
        { key: "owner", label: "归属", value: record.enterpriseId ? <ShortCode value={record.enterpriseId} /> : "公共资料" },
        { key: "version", label: "当前 / 生效版本", value: <TabularText>{`v${record.revision} / ${record.activeVersion ? `v${record.activeVersion}` : "未生效"}`}</TabularText> },
        { key: "updated", label: "资料更新时间", value: <TabularText>{shortAt(record.updatedAt)}</TabularText> }
      ] : undefined}
      header={<CorePage<Decision> title={record?.title ?? "安全资料"} actions={actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} onChange={setTab} items={[{ key: "facts", label: "事实与办理" }, { key: "history", label: "原版本历史" }]} />}>{null}</CorePage>}>
      {operation.receipt && <Alert type="success" title="原安全办理已记录" description={`版本 ${operation.receipt.safety.revision} 的结果已保存。`} />}
      {operation.unknown && <Alert type="warning" title="原办理结果待核对" description={`保留操作号 ${operation.operationId}，不换号重做。`} />}
      {!operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="本次办理未保存" description={safetyOperationFailure(operation.failure || editor.error)} />}
      {tab === "facts" ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{record && <RecordDetailStack>
        {!operation.receipt && permitted.length > 0 && <ActionPanel title="本次办理依据" description="启用、记录、维修进展与复核前须填写责任方凭证及实际发生时间。"><Form.Item name="evidence" label="责任方凭证与本次处理依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={unavailable || editor.busy} maxLength={2000} /></Form.Item>
          {needsTime && dateField(["occurredAt"], "实际开始、完成或复核时间", unavailable || editor.busy)}
          {permitted.includes("review") && <Form.Item name="reviewInspection" label="维修完成后的通过检查" rules={[{ required: true }]}><SafetyReferenceSelect enterpriseId={record.enterpriseId} kind="inspection" state="recorded" disabled={unavailable || editor.busy} /></Form.Item>}
        </ActionPanel>}<SafetyFacts record={record} />
      </RecordDetailStack>}</QueryState> : <RecordDetailStack>
        <MultimodalList<SafetyRecord> query={history} queryKey={key} rowKey="revision" caption="原版本历史" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
          { title: "版本", dataIndex: "revision", ...columnRole.compact(80), render: value => <TabularText>{`v${value}`}</TabularText> },
          { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => <SafetyStatus state={row.state} /> },
          { title: "记录时间", key: "at", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
          { title: "办理依据", key: "decisionEvidence", ...columnRole.primary(240), render: (_, row) => row.decisionEvidence ?? "草稿保存" },
          { title: "操作", ...columnRole.actions(104), render: (_, row) => <RowActions><RowAction onClick={() => setSelected(row)}>查看原事实</RowAction></RowActions> }
        ]} />{selected && <ListSection title={`原版本 v${selected.revision}`}><SafetyFacts record={selected} /></ListSection>}
      </RecordDetailStack>}
    </RecordDetailLayout>
  </Form>;
}

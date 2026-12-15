/** 各安全资料在同一模块表单办理；草稿不能手填检查通过、维修完成或恢复事实。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { EnterpriseSchema } from "@rental-os/multimodal-core/contracts";
import { SaveSafetyRecord, SafetyKind, SafetyRecordSchema } from "../../src/resource-safety/contracts";
import { DirectorySelect, ReferenceSelect, dateField, linesField, noteField, numericField, textField } from "../transport-resources/fields";
import { confirmationLabels, modeLabels, sourceLabels } from "../transport-resources/shared";
import { AssigneeSelect, CriteriaFields, ObservationFields, SafetyReferenceSelect, SafetyTargetSelect } from "./fields";
import { destination, options, permit, safetyKindLabels, safetyOperationFailure, useSafetyNavigation, useSafetyOperation } from "./shared";

type Values = Record<string, unknown>;
function initialData(kind: SafetyKind, ownerUserId?: string): Values {
  const data: Values = kind === "standard" ? { purpose: "resource_safety", cargoCategories: [], modes: [], criteria: [], samplingMethod: "", validFrom: null, validUntil: null, authorityEvidence: "" }
    : kind === "equipment" ? { node: null, category: undefined, registry: "", identifier: "", specification: "", operatorName: "", operatingEvidence: "" }
    : kind === "plan" ? { target: null, standard: null, nextDueAt: null, intervalDays: null, ownerUserId, instruction: "" }
    : kind === "inspection" ? { target: null, plan: null, performedAt: null, performedBy: "", responsiblePartyId: null, professionalEvidence: "", observations: [], evaluation: null }
    : kind === "maintenance" ? { target: null, failedInspection: null, severity: undefined, defect: "", ownerUserId, plannedFrom: null, plannedUntil: null, emergencyPlan: "",
      startedAt: null, completedAt: null, completionEvidence: null, reviewedAt: null, reviewedBy: null, reviewInspection: null, reviewEvidence: null }
    : kind === "unavailability" ? { target: null, from: null, plannedUntil: null, reason: "", ownerUserId, releasedAt: null, releaseEvidence: null }
    : kind === "driver_work" ? { driver: null, phase: "planned", activity: undefined, from: null, until: null, verified: false, verifier: null, verificationEvidence: null }
    : kind === "training" ? { node: null, course: "", instructor: "", participants: [], heldAt: null, validUntil: null, proof: "" }
    : { maximumDutyMinutes24h: null, maximumDrivingMinutes24h: null, minimumRestMinutesBeforeDuty: null, validFrom: null, validUntil: null, authorityEvidence: "" };
  return { kind, ...data };
}
export function SafetyEditorPage() {
  const { params } = useSafetyNavigation(), parsed = SafetyKind.safeParse(params.kind);
  if (!parsed.success) return <CorePage><Alert type="error" title="安全资料类型不可用" description="请从安全维护入口重新选择。" /></CorePage>;
  if (params.owner === "public" && parsed.data === "driver_work") return <CorePage actions={[{ id: "back", kind: "navigate", label: "选择物流企业", to: destination("resource-safety") }]}><Alert type="info" title="请在驾驶员所属物流企业登记工作记录" /></CorePage>;
  return <SafetyEditor key={`${params.owner}:${params.kind}:${params.recordId}`} kind={parsed.data} />;
}
function SafetyEditor({ kind }: { kind: SafetyKind }) {
  const { params, can } = useSafetyNavigation(), enterpriseId = params.owner === "public" ? null : params.owner, isNew = params.recordId === "new";
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>(), initialized = useRef(false);
  const query = useQuery({ queryKey: [...queryKey, "safety-editor", params.recordId], enabled: !isNew, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = SafetyRecordSchema.parse(await request(`/resource-safety/${params.recordId}`, { signal, responseFormat: "raw-json" }));
    if (value.enterpriseId !== enterpriseId || value.kind !== kind) throw new Error("原安全资料归属不符"); return value;
  } });
  const subject = useQuery({ queryKey: [...queryKey, "safety-enterprise", enterpriseId], enabled: Boolean(enterpriseId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => EnterpriseSchema.parse(await request(`/enterprises/${enterpriseId}`, { signal })) });
  const previous = query.data, operation = useSafetyOperation(isNew ? undefined : params.recordId, enterpriseId);
  const unavailable = !isNew && (!previous || query.isFetching || Boolean(query.error)) || Boolean(enterpriseId && (!subject.data || subject.isFetching || subject.error));
  const editableKind = ["standard", "equipment", "plan", "driver_policy"].includes(kind), readOnly = !can("resource-safety:manage") || Boolean(previous && (previous.state === "deleted" || previous.state !== "draft" && !editableKind));
  const editor = useCoreForm({ form, permissions: permit("resource-safety:manage"), disabled: unavailable || readOnly || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt),
    onSave: async values => {
      if (unavailable || readOnly) throw new Error("当前资料不可编辑");
      const parsed = SaveSafetyRecord.parse({ ...values, data: { ...(previous?.data ?? initialData(kind, session.data?.subjectId)), ...(values.data as Values) }, enterpriseId,
        ...(isNew ? {} : { id: params.recordId }), expectedRevision: previous?.revision ?? 0, operationId: crypto.randomUUID() });
      return operation.execute("/resource-safety", parsed);
    } });
  const disabled = unavailable || readOnly || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready;
  useEffect(() => {
    if (initialized.current || unavailable || operation.unknown || !session.data) return;
    form.setFieldsValue(previous ? { title: previous.title, data: previous.data, source: previous.source } : { title: "", data: initialData(kind, session.data.subjectId),
      source: { origin: undefined, method: "manual", provider: "", observedAt: null, evidence: "", externalReference: null, confirmation: "unconfirmed", confirmedAt: null } });
    initialized.current = true; editor.markClean();
  }, [unavailable, previous, kind, operation.unknown, session.data]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回资料", slot: "navigation", to: isNew
    ? destination("resource-safety-list", { owner: params.owner, kind }) : destination("resource-safety-detail", { recordId: params.recordId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", emphasis: "primary", pending: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "saved", kind: "navigate", label: "查看保存结果", emphasis: "primary", to: destination("resource-safety-detail", { recordId: operation.receipt.safety.id }) });
  else actions.push({ id: "save", kind: "save", intent: "save", label: "保存安全资料草稿", permissions: permit("resource-safety:manage"), emphasis: "primary", form, onSave: editor.submit, disabled });
  const select = (name: string[], label: string, labels: Record<string, string>) => <Form.Item key={name.join(".")} name={name} label={label} rules={[{ required: true }]}><Select disabled={disabled} options={options(labels)} /></Form.Item>;
  const nullable = (name: string[], label: string, max: number) => <Form.Item key={name.join(".")} name={name} label={label} normalize={value => value ? String(value).trim() : null} rules={[{ max }]}><Input disabled={disabled} maxLength={max} /></Form.Item>;
  const target = <Form.Item name={["data", "target"]} label="检查或维护对象" rules={[{ required: true }]}><SafetyTargetSelect enterpriseId={enterpriseId} disabled={disabled || kind === "inspection"} /></Form.Item>;
  const owner = <Form.Item name={["data", "ownerUserId"]} label="负责人" rules={[{ required: true }]}><AssigneeSelect enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>;
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={`${isNew ? "新增" : "编辑"}${safetyKindLabels[kind]}`} summary={enterpriseId ? subject.data?.legalName : "公共场站与安全资料"} actions={actions}>
      <QueryState loading={!isNew && query.isPending || Boolean(enterpriseId && subject.isPending)} error={query.error || subject.error} onRetry={async () => {
        if (!isNew) await query.refetch({ throwOnError: true }); if (enterpriseId) await subject.refetch({ throwOnError: true }); }}>{null}</QueryState>
      {operation.receipt && <Alert type="success" title="安全草稿已保存" description="正式启用、检查登记及维修复核在资料页分别办理。" />}
      {operation.unknown && <Alert type="warning" title="原结果待核对" description={`请保留原操作号 ${operation.operationId}，核清前不能重提。`} />}
      {!operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="本次资料未保存" description={safetyOperationFailure(operation.failure || editor.error)} />}
      <FormSection title="安全资料">{textField(["title"], "名称", 160, disabled)}<Form.Item name={["data", "kind"]} hidden><Input /></Form.Item>
        {kind === "standard" && <>{select(["data", "purpose"], "标准用途", { resource_safety: "运载资源或场站安全", cargo_quality: "按货类质量检验" })}
          {linesField(["data", "cargoCategories"], "适用货类", disabled)}<Form.Item name={["data", "modes"]} label="适用运输方式"><Select disabled={disabled} mode="multiple" showSearch={false} options={options(modeLabels)} /></Form.Item>
          {textField(["data", "samplingMethod"], "抽样方式", 1000, disabled)}{dateField(["data", "validFrom"], "标准生效", disabled)}{dateField(["data", "validUntil"], "标准截止", disabled, false)}
          {noteField(["data", "authorityEvidence"], "标准或责任方依据", disabled)}
        </>}
        {kind === "equipment" && <><Form.Item name={["data", "node"]} label="所在公共场站" rules={[{ required: true }]}><ReferenceSelect kind="node" label="场站" disabled={disabled} /></Form.Item>
          {select(["data", "category"], "设备类别", { handling: "装卸作业", storage: "仓储设施", monitoring: "监控设备", safety: "安全设施", other: "其他" })}
          {textField(["data", "registry"], "登记体系", 80, disabled || !isNew)}{textField(["data", "identifier"], "设备唯一编号", 120, disabled || !isNew)}
          {textField(["data", "specification"], "规格与用途", 1000, disabled)}{textField(["data", "operatorName"], "经营或责任主体", 160, disabled)}{noteField(["data", "operatingEvidence"], "设备经营与维护依据", disabled)}
        </>}
        {kind === "plan" && <>{target}<Form.Item name={["data", "standard"]} label="原检查标准" rules={[{ required: true }]}><SafetyReferenceSelect kind="standard" enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
          {dateField(["data", "nextDueAt"], "下次检查到期", disabled)}{numericField(["data", "intervalDays"], "检查周期（天，无固定周期留空）", disabled)}{owner}{noteField(["data", "instruction"], "检查安排与责任要求", disabled)}
        </>}
        {kind === "inspection" && <><Form.Item name={["data", "plan"]} label="执行的原计划" rules={[{ required: true }]}><SafetyReferenceSelect kind="plan" enterpriseId={enterpriseId} disabled={disabled}
          onSelected={value => { if (value.data.kind === "plan") form.setFieldValue(["data", "target"], value.data.target); }} /></Form.Item>{target}
          {dateField(["data", "performedAt"], "实际检查时间", disabled)}{textField(["data", "performedBy"], "实际检查人员或责任方", 160, disabled)}
          {enterpriseId && <Form.Item name={["data", "responsiblePartyId"]} label="外部责任主体" extra="本企业责任人员检查时留空。"><DirectorySelect kind="carrier" enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>}
          {noteField(["data", "professionalEvidence"], "责任方资格与专业检查凭证", disabled)}
          <Alert type="info" title="按真实检验值判定" description="船舶、铁路、航空等专业结论由有资质责任方提供；软件只保留凭证和调度限制。" />
        </>}
        {kind === "maintenance" && <>{target}<Form.Item name={["data", "failedInspection"]} label="原失败检查"><SafetyReferenceSelect kind="inspection" state="recorded" enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
          {select(["data", "severity"], "严重程度", { low: "低", medium: "中", high: "高", critical: "严重" })}{noteField(["data", "defect"], "缺陷或维护事项", disabled)}{owner}
          {dateField(["data", "plannedFrom"], "计划停用开始", disabled)}{dateField(["data", "plannedUntil"], "计划维修截止", disabled)}{noteField(["data", "emergencyPlan"], "应急及影响处置计划", disabled)}
        </>}
        {kind === "unavailability" && <>{target}{dateField(["data", "from"], "限制开始", disabled)}{dateField(["data", "plannedUntil"], "预计结束（不会自动解除）", disabled, false)}
          {noteField(["data", "reason"], "停用原因与依据", disabled)}{owner}</>}
        {kind === "driver_work" && <><Form.Item name={["data", "driver"]} label="原驾驶员资源" rules={[{ required: true }]}><ReferenceSelect kind="resource" enterpriseId={enterpriseId ?? undefined} label="驾驶员" resourceType="road_driver" disabled={disabled} /></Form.Item>
          {select(["data", "phase"], "记录阶段", { planned: "计划安排", actual: "实际工作或休息" })}{select(["data", "activity"], "活动类型", { driving: "驾驶", work: "其他工作", rest: "休息" })}
          {dateField(["data", "from"], "时段开始", disabled)}{dateField(["data", "until"], "时段结束", disabled)}
          <Form.Item name={["data", "verified"]} label="是否已有真实核验" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: false, label: "尚未核验" }, { value: true, label: "已有核验凭证" }]} /></Form.Item>
          {nullable(["data", "verifier"], "核验人或提供方", 160)}{nullable(["data", "verificationEvidence"], "工作记录核验依据", 2000)}
        </>}
        {kind === "training" && <><Form.Item name={["data", "node"]} label="培训所属场站" rules={[{ required: true }]}><ReferenceSelect kind="node" label="场站" disabled={disabled} /></Form.Item>
          {textField(["data", "course"], "课程", 160, disabled)}{textField(["data", "instructor"], "培训人员或机构", 160, disabled)}{linesField(["data", "participants"], "参加人员姓名或人员编号", disabled)}
          {dateField(["data", "heldAt"], "实际培训时间", disabled)}{dateField(["data", "validUntil"], "证明有效期截止", disabled, false)}{noteField(["data", "proof"], "课程、签到与证明依据", disabled)}
        </>}
        {kind === "driver_policy" && <>{numericField(["data", "maximumDutyMinutes24h"], "滚动24小时最大工作分钟", disabled)}{numericField(["data", "maximumDrivingMinutes24h"], "滚动24小时最大驾驶分钟", disabled)}
          {numericField(["data", "minimumRestMinutesBeforeDuty"], "任务前最少连续休息分钟", disabled)}{dateField(["data", "validFrom"], "规则生效", disabled)}{dateField(["data", "validUntil"], "规则截止", disabled, false)}
          {noteField(["data", "authorityEvidence"], "适用规则、授权与核验依据", disabled)}
        </>}
      </FormSection>
      {kind === "standard" && <CriteriaFields disabled={disabled} />}{kind === "inspection" && <ObservationFields disabled={disabled} />}
      <FormSection title="来源与确认" description="未连接外部设备或专业检查系统；凭证登记不表示软件执行过实物检查。">
        {select(["source", "origin"], "来源类别", sourceLabels)}{select(["source", "method"], "取得方式", { manual: "人工登记", document_import: "依据来源凭证录入" })}
        {textField(["source", "provider"], "资料提供方", 160, disabled)}{dateField(["source", "observedAt"], "资料取得时间", disabled)}{noteField(["source", "evidence"], "来源凭证与依据", disabled)}
        {nullable(["source", "externalReference"], "外部确认或凭证号", 160)}{select(["source", "confirmation"], "确认状态", confirmationLabels)}{dateField(["source", "confirmedAt"], "实际确认时间", disabled, false)}
      </FormSection>
    </CorePage>
  </Form>;
}

/** 各资源类型共用一次草稿保存；日期、数量和版本采用原合同，发布与审核另走明确业务动作。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { EnterpriseSchema } from "@rental-os/multimodal-core/contracts";
import { MULTIMODAL_TRANSPORT_HTTP as HTTP } from "../../src/transport-resources/http";
import { SaveTransportRecord, TransportKind, TransportRecordSchema } from "../../src/transport-resources/contracts";
import { CapacityFields, DirectorySelect, LimitsFields, ReferenceSelect, RouteFields, dateField, linesField, noteField, numericField, textField } from "./fields";
import { useTransportOperation, transportOperationFailure } from "./operation";
import { capacityLabels, confirmationLabels, destination, kindLabels, listDestination, modeLabels, nodeLabels, options, permit, resourceLabels, sourceLabels, useTransportNavigation } from "./shared";

type Values = Record<string, unknown>;
const initialData = (kind: TransportKind): Values => {
  const common = { kind, limits: { cargoDescription: "", maximumWeightTonnes: null, maximumVolumeM3: null, containerTypes: [], dangerousGoods: "subject_to_verification", temperatureRequirements: "", evidence: "" } };
  const specific = kind === "node" ? { nodeType: undefined, region: "", address: "", modes: [], operatorName: "", operatingHours: "", handlingConditions: "", latitude: null, longitude: null, coordinateSystem: null }
    : kind === "reference_route" ? { legs: [] }
    : kind === "service_route" ? { referenceRoute: null, legs: [], serviceArea: "", validFrom: null, validUntil: null, leadTimeMinutes: null, pricingRule: null, additionalServices: [] }
    : kind === "resource" ? { resourceType: undefined, registry: "", identifier: "", operatorPartyId: null, controlBasis: undefined, controlEvidence: "", qualificationEvidence: "", qualificationValidUntil: null, specification: "", capacities: [], availableFrom: null, availableUntil: null }
    : { mode: undefined, code: "", carrierPartyId: null, from: null, to: null, departureAt: null, arrivalAt: null, cutoffAt: null, resourceRefs: [], capacities: [], capacityBasis: undefined, shareReference: null, movementState: "planned", visibility: "internal" };
  return { ...common, ...specific };
};
export function TransportEditorPage() {
  const { params } = useTransportNavigation(), parsed = TransportKind.safeParse(params.kind);
  if (!parsed.success) return <CorePage><Alert type="error" title="资料类型不可用" description="请从线路与运力入口重新选择。" /></CorePage>;
  return <TransportEditor key={`${params.owner}:${params.kind}:${params.recordId}`} kind={parsed.data} />;
}
function TransportEditor({ kind }: { kind: TransportKind }) {
  const { params, can } = useTransportNavigation(), { owner, recordId } = params, enterpriseId = owner === "public" ? null : owner;
  const { request, queryKey } = useCoreRequest(), isNew = recordId === "new", [form] = Form.useForm<Values>(), initialized = useRef(false);
  const permission = enterpriseId ? "transport:manage" : "transport-public:manage";
  const query = useQuery({ queryKey: [...queryKey, "transport-editor", recordId], enabled: !isNew, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = TransportRecordSchema.parse(await request(`/transport-resources/${recordId}`, { signal }));
      if (value.kind !== kind || value.enterpriseId !== enterpriseId) throw new Error("原资料归属不符，请从列表重新进入"); return value;
    } });
  const subject = useQuery({ queryKey: [...queryKey, "transport-owner", enterpriseId], enabled: Boolean(enterpriseId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => EnterpriseSchema.parse(await request(`/enterprises/${enterpriseId}`, { signal })) });
  const operation = useTransportOperation(isNew ? undefined : recordId, enterpriseId), previous = query.data, resourceType = Form.useWatch(["data", "resourceType"], form);
  const unavailable = !isNew && (!previous || query.isFetching || Boolean(query.error)) || Boolean(enterpriseId && (!subject.data || subject.isFetching || subject.error));
  const readOnly = !can(permission) || previous?.state === "in_review" || previous?.state === "deleted" || Boolean(subject.data && subject.data.state !== "active");
  const save = async (values: Values) => {
    if (unavailable || readOnly) throw new Error("当前资料不可编辑");
    const parsed = SaveTransportRecord.parse({ ...values, enterpriseId, ...(isNew ? {} : { id: recordId }), expectedRevision: previous?.revision ?? 0, operationId: crypto.randomUUID() });
    const { operationId: _operationId, enterpriseId: _enterpriseId, ...body } = parsed;
    const route = enterpriseId ? HTTP.transportSaveEnterprise : HTTP.transportSavePublic;
    return operation.execute(`/${route.path.replace(":enterpriseId", encodeURIComponent(enterpriseId ?? ""))}`, route.body.parse({ ...body, operationId: parsed.operationId }));
  };
  const editor = useCoreForm({ form, onSave: save, permissions: permit(permission), disabled: unavailable || readOnly || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt) });
  const disabled = unavailable || readOnly || operation.busy || editor.busy || !operation.ready || operation.unknown || Boolean(operation.receipt);
  useEffect(() => {
    if (initialized.current || unavailable || operation.unknown) return;
    form.setFieldsValue(previous ? { title: previous.title, data: previous.data, source: previous.source }
      : { title: "", data: initialData(kind), source: { origin: undefined, method: "manual", provider: "", observedAt: null, evidence: "", externalReference: null, confirmation: "unconfirmed", confirmedAt: null } });
    initialized.current = true; editor.markClean();
  }, [previous, unavailable, kind, operation.unknown]);
  const back = isNew ? listDestination({ enterpriseId, kind }) : destination("transport-detail", { recordId });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回资料", slot: "navigation", to: back }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", emphasis: "primary", pending: operation.busy,
    execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (operation.receipt) actions.push({ id: "saved", kind: "navigate", label: "查看保存结果", emphasis: "primary", to: destination("transport-detail", { recordId: operation.receipt.record.id }) });
  else actions.push({ id: "save", kind: "save", label: "保存资源草稿", intent: "save", emphasis: "primary", form, onSave: editor.submit, permissions: permit(permission), disabled });
  const select = (name: (string | number)[], label: string, labels: Record<string, string>, required = true, locked = false) => <Form.Item key={name.join(".")} name={name} label={label} rules={[{ required }]}>
    <Select disabled={disabled || locked} options={options(labels)} /></Form.Item>;
  const nullable = (name: string[], label: string, max: number) => <Form.Item key={name.join(".")} name={name} label={label} normalize={value => value ? String(value).trim() : null} rules={[{ max }]}>
    <Input disabled={disabled} maxLength={max} /></Form.Item>;
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={`${isNew ? "新增" : "编辑"}${kindLabels[kind]}`} actions={actions} summary={enterpriseId ? subject.data?.legalName : "市级公共资料"}>
      <QueryState loading={!isNew && query.isPending || Boolean(enterpriseId && subject.isPending)} error={query.error || subject.error}
        onRetry={async () => { if (!isNew) await query.refetch({ throwOnError: true }); if (enterpriseId) await subject.refetch({ throwOnError: true }); }}>{null}</QueryState>
      {operation.receipt && <Alert type="success" title="草稿已保存" description="原结果已记录，可进入资料页核对版本并办理发布。" />}
      {operation.unknown && <Alert type="warning" title="原提交结果待核对" description={`保留操作号 ${operation.operationId}；核清前不能重新提交。`} />}
      {!operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="草稿未保存" description={transportOperationFailure(operation.failure || editor.error)} />}
      <FormSection title="基本资料">{textField(["title"], "名称", 160, disabled)}<Form.Item hidden name={["data", "kind"]}><Input /></Form.Item>
        {kind === "node" && <>{select(["data", "nodeType"], "节点类型", nodeLabels)}{textField(["data", "region"], "区域", 160, disabled)}{textField(["data", "address"], "详细位置", 500, disabled)}
          <Form.Item name={["data", "modes"]} label="支持运输方式" rules={[{ required: true }]}><Select disabled={disabled} mode="multiple" showSearch={false} options={options(modeLabels)} /></Form.Item>
          {textField(["data", "operatorName"], "运营方", 160, disabled)}{textField(["data", "operatingHours"], "作业时段", 500, disabled)}{textField(["data", "handlingConditions"], "装卸条件", 1000, disabled)}
          {numericField(["data", "latitude"], "纬度", disabled, false)}{numericField(["data", "longitude"], "经度", disabled, false)}
          <Form.Item name={["data", "coordinateSystem"]} label="坐标系" normalize={value => value ?? null}><Select disabled={disabled} allowClear options={options({ WGS84: "WGS84", GCJ02: "GCJ02", BD09: "BD09" })} /></Form.Item>
        </>}
        {kind === "service_route" && <><Form.Item name={["data", "referenceRoute"]} label="采用公共参考线路"><ReferenceSelect kind="reference_route" label="参考线路" disabled={disabled} /></Form.Item>
          {textField(["data", "serviceArea"], "承接起讫及服务区域", 1000, disabled)}{dateField(["data", "validFrom"], "服务生效", disabled)}{dateField(["data", "validUntil"], "服务截止", disabled)}
          {numericField(["data", "leadTimeMinutes"], "对外服务时效（分钟）", disabled)}
          <Form.Item name={["data", "pricingRule"]} label="对外销售报价规则" extra="未关联时须另行询价，不显示价格承诺。"><DirectorySelect kind="pricing" enterpriseId={enterpriseId!} disabled={disabled} /></Form.Item>
          {linesField(["data", "additionalServices"], "可选附加服务", disabled)}
        </>}
        {kind === "resource" && <><Form.Item name={["data", "resourceType"]} label="资源类别" rules={[{ required: true }]}><Select disabled={disabled || !isNew} options={options(resourceLabels)}
          onChange={next => { if (next !== "rail_wagon") form.setFieldValue(["data", "railWagon"], undefined); }} /></Form.Item>
          {resourceType === "rail_wagon" && textField(["data", "railWagon", "wagonType"], "责任方已核铁路车种", 160, disabled)}
          {textField(["data", "registry"], "登记体系或发证地区", 80, disabled || !isNew)}{textField(["data", "identifier"], "车号／设备号／资格号／配额编号", 120, disabled || !isNew)}
          {select(["data", "controlBasis"], "经营关系", { owned: "本企业自有", contracted: "合作或签约资源", reported: "外部申报资料" })}
          <Form.Item name={["data", "operatorPartyId"]} label="合作经营主体" extra="本企业自有留空；合作或申报资源关联既有承运商。"><DirectorySelect kind="carrier" enterpriseId={enterpriseId!} disabled={disabled} /></Form.Item>
          {noteField(["data", "controlEvidence"], "所有权或经营授权依据", disabled)}{textField(["data", "specification"], "资源规格", 1000, disabled)}
          {noteField(["data", "qualificationEvidence"], "资格凭证及提供方", disabled)}{dateField(["data", "qualificationValidUntil"], "资格资料有效期截止", disabled, false)}
          {dateField(["data", "availableFrom"], "可用时段开始", disabled)}{dateField(["data", "availableUntil"], "可用时段结束", disabled)}
        </>}
        {kind === "schedule" && <>{select(["data", "mode"], "运输方式", modeLabels)}{textField(["data", "code"], "班列／航次／航班／车辆任务编号", 120, disabled)}
          <Form.Item name={["data", "carrierPartyId"]} label="合作承运商" extra="本企业自营留空。"><DirectorySelect kind="carrier" enterpriseId={enterpriseId!} disabled={disabled} /></Form.Item>
          <Form.Item name={["data", "from"]} label="发运节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="发运节点" disabled={disabled} /></Form.Item>
          <Form.Item name={["data", "to"]} label="到达节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="到达节点" disabled={disabled} /></Form.Item>
          {dateField(["data", "departureAt"], "计划发运", disabled)}{dateField(["data", "arrivalAt"], "计划到达", disabled)}{dateField(["data", "cutoffAt"], "截单／截港", disabled, false)}
          <Form.Item name={["data", "resourceRefs"]} label="引用真实资源版本"><ReferenceSelect kind="resource" enterpriseId={enterpriseId!} label="资源" disabled={disabled} multiple /></Form.Item>
          {select(["data", "capacityBasis"], "容量依据", capacityLabels)}{nullable(["data", "shareReference"], "已确认采购份额凭证号", 160)}
          {select(["data", "movementState"], "班期事实", { planned: "计划班期", delayed: "已知晚点", cancelled: "承运方已确认取消" })}
          {select(["data", "visibility"], "信息可见范围", { internal: "企业内部", public: "提交审核后公开" })}
        </>}
      </FormSection>
      {(kind === "reference_route" || kind === "service_route") && <RouteFields disabled={disabled} />}
      {(kind === "resource" || kind === "schedule") && <CapacityFields disabled={disabled} />}
      <LimitsFields disabled={disabled} />
      <FormSection title="来源与确认" description="外部接口当前未接入。人工取得的资料和确认须保留来源及时间；发布不等于运力预留。">
        {select(["source", "origin"], "来源类别", sourceLabels)}{select(["source", "method"], "取得方式", { manual: "人工登记", document_import: "从来源凭证录入" })}
        {textField(["source", "provider"], "资料提供方", 160, disabled)}{dateField(["source", "observedAt"], "资料取得时间", disabled)}
        {noteField(["source", "evidence"], "资料编号、核验结果与依据", disabled)}{nullable(["source", "externalReference"], "外部确认或凭证编号", 160)}
        {select(["source", "confirmation"], "真实确认状态", confirmationLabels)}{dateField(["source", "confirmedAt"], "实际确认时间", disabled, false)}
      </FormSection>
    </CorePage>
  </Form>;
}

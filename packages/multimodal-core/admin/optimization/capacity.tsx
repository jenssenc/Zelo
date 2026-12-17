/** 普通容量查询消费同源观察服务，沿原企业、资源和安全规则选择器；不准备写操作。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, Form, ListSection, Select, useCoreForm, useCoreRequest } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { EnterprisePage, type Enterprise } from "@rental-os/multimodal-core/contracts";
import { CapacityObservation, CapacityObservationQuery } from "../../src/optimization/capacity-contracts";
import { ReferenceSelect, dateField } from "../transport-resources/fields";
import { SafetyReferenceSelect } from "../resource-safety/fields";
import { modeLabels, unitLabels } from "../transport-resources/shared";
import { transportOperationFailure } from "../transport-resources/operation";
import { at, destination, options, permit, useOptimizationNavigation } from "./shared";
function Home() {
  const { can, navigate } = useOptimizationNavigation(), { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "capacity-enterprises", offset, limit], query = useQuery({ queryKey: key, enabled: can("enterprise:read"), queryFn: async ({ signal }) =>
    EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { offset, limit } })) });
  return <CorePage title="容量与安全查询" summary="按原资源版本核对时间、单位和当前占用。">{can("enterprise:read") ? <CoreList<Enterprise> query={query} queryKey={key} rowKey="id"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "企业", dataIndex: "legalName" }, { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("capacity-observation-query", { enterpriseId: row.id })}>查询容量与安全</Button> }
    ]} /> : <Alert type="info" title="当前需要企业目录读取权限" />}</CorePage>;
}
function QueryPage() { const { params } = useOptimizationNavigation(); return <Query key={params.enterpriseId} />; }
function Query() {
  const { params, can } = useOptimizationNavigation(), { enterpriseId } = params, { request } = useCoreRequest();
  const [form] = Form.useForm<Record<string, unknown>>(), [kind, setKind] = useState<"resource" | "schedule">("resource"), [result, setResult] = useState<CapacityObservation>();
  const editor = useCoreForm({ form, permissions: permit("optimization:read"), onSave: async values => {
    setResult(undefined);
    const input = CapacityObservationQuery.parse({ target: values.target, mode: values.mode, unit: values.unit, from: values.from, until: values.until,
      ...(values.driverPolicy ? { driverPolicy: values.driverPolicy } : {}) });
    const next = CapacityObservation.parse(await request(`/enterprises/${enterpriseId}/capacity-observation`, { method: "post", data: input }));
    if (next.enterpriseId !== enterpriseId || JSON.stringify(next.request) !== JSON.stringify(input)) throw new Error("原容量观察与本次查询不符");
    setResult(next); editor.markClean(); return next;
  } });
  const mode = Form.useWatch("mode", form), disabled = editor.busy || !can("transport:read"), stateLabels = { eligible: "当前条件可核", blocked: "不可用于新安排", needs_review: "待核" };
  return <Form form={form} layout="vertical" {...editor.formProps} onValuesChange={(...args) => { setResult(undefined); editor.formProps.onValuesChange?.(...args); }}>
    <CorePage title="资源时段容量与安全" summary="剩余货载、实体占用和安全限制分别核对；实际安排仍需原业务确认。" actions={[
      { id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("capacity-observation") },
      { id: "observe", kind: "save", label: "查询当前容量", form, onSave: editor.submit, disabled, permissions: permit("optimization:read"), emphasis: "primary" }
    ]}>
      {!can("transport:read") && <Alert type="info" title="当前需要原运输资源读取权限" />}
      {Boolean(editor.error) && <Alert type="error" title="本次未取得容量结果" description={transportOperationFailure(editor.error)} />}
      <Form.Item label="查询对象"><Select value={kind} disabled={editor.busy} options={options({ resource: "实体资源", schedule: "班期确认份额" })} onChange={(value: "resource" | "schedule") => {
        setKind(value); form.setFieldsValue({ target: null, driverPolicy: null }); setResult(undefined);
      }} /></Form.Item>
      {can("transport:read") && <Form.Item name="target" label={kind === "resource" ? "原资源版本" : "原班期版本"} rules={[{ required: true }]}>
        <ReferenceSelect key={kind} kind={kind} enterpriseId={enterpriseId} label={kind === "resource" ? "资源" : "班期"} disabled={disabled} />
      </Form.Item>}
      <Form.Item name="mode" label="运输方式" rules={[{ required: true }]}><Select disabled={disabled} options={options(modeLabels)} /></Form.Item>
      <Form.Item name="unit" label="容量单位" rules={[{ required: true }]}><Select disabled={disabled} options={options({ ...unitLabels, exclusive: "实体独占" })} /></Form.Item>
      {dateField(["from"], "查询开始", disabled)}{dateField(["until"], "查询结束", disabled)}
      {mode === "road" && can("resource-safety:read") && <Form.Item name="driverPolicy" label="驾驶员工时规则（查询驾驶员时选择）">
        <SafetyReferenceSelect enterpriseId={enterpriseId} kind="driver_policy" disabled={disabled} />
      </Form.Item>}
      {result && <><ListSection title="当前查询结果"><RecordFacts items={[
        { key: "target", label: "原对象", value: `${result.title} · 版本 ${result.target.version}` }, { key: "state", label: "结论", value: stateLabels[result.state] },
        { key: "unit", label: "单位", value: result.request.unit === "exclusive" ? "实体独占" : unitLabels[result.request.unit] },
        { key: "confirmed", label: "确认容量", value: result.confirmed ?? "待核" }, { key: "occupied", label: "有效占用", value: result.occupied },
        { key: "remaining", label: "账面剩余", value: result.remaining ?? "待核" }, { key: "available", label: "当前条件下可用", value: result.available ?? "待核" },
        { key: "exclusive", label: "实体趟次占用", value: result.exclusiveOccupied ? "已有占用；共载请查询原趟次" : "未发现有效独占" },
        { key: "safety", label: "安全核对", value: `${stateLabels[result.safety.state]} · ${result.safety.resourceCount}项资源` },
        { key: "time", label: "观察时间", value: at(result.evaluatedAt) }, { key: "source", label: "原来源时间", value: at(result.sourceObservedAt) }
      ]} />{result.issues.length > 0 && <Alert type="warning" title="当前限制与待核事项" description={`${result.issues.join("；")}${result.issueCount > result.issues.length ? `；另有${result.issueCount - result.issues.length}项，须回原资源安全资料核对` : ""}`} />}</ListSection>
        <ListSection title="原货物限制"><RecordFacts items={[
          { key: "cargo", label: "适用货物", value: result.limits.cargoDescription }, { key: "weight", label: "重量上限（吨）", value: result.limits.maximumWeightTonnes ?? "未提供" },
          { key: "volume", label: "体积上限（立方米）", value: result.limits.maximumVolumeM3 ?? "未提供" },
          { key: "dangerous", label: "危险品", value: ({ supported: "有支持依据", not_supported: "不支持", subject_to_verification: "待专项核对" })[result.limits.dangerousGoods] },
          { key: "temperature", label: "温控条件", value: result.limits.temperatureRequirements || "未提供" }, { key: "containers", label: "箱型", value: result.limits.containerTypes.join("、") || "未提供" }
        ]} /></ListSection></>}
    </CorePage></Form>;
}
export function capacityObservationPages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "capacity-observation", path: "/capacity-observation", title: "容量与安全", menu: { order: 22 }, permissions: permit("optimization:read"), component: Home },
  { id: "capacity-observation-query", path: "/capacity-observation/:enterpriseId", title: "资源时段容量与安全", parent: "capacity-observation", permissions: permit("optimization:read"), component: QueryPage }
]; }

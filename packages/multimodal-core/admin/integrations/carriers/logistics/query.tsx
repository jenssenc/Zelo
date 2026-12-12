/** 选择实际合同/委托后发原只读请求；查询页保留截止/水位，翻页不自动换窗口。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { Id } from "../../../../src/enterprise-contracts";
import { LogisticsPage, LogisticsQuery, LogisticsRequest, type LogisticsAnchor } from "../../../../src/integrations/carrier-logistics/contracts";
import { confirmedLogisticsRead, currentLogisticsAllows, destination, kindLabels, LogisticsAnchorSelect, logisticsPath, LogisticsRecords, LogisticsWindowSummary, useCarrierNavigation, useLogisticsCatalog } from "./shared";
export function CarrierLogisticsPage() {
  const { params } = useCarrierNavigation(), { queryKey } = useCoreRequest();
  return <Page key={JSON.stringify([params, queryKey])} enterpriseId={Id.parse(params.enterpriseId)} connectionId={Id.parse(params.connectionId)} />;
}
export function CarrierLogisticsPanel(props: { enterpriseId: string; connectionId: string; anchor?: LogisticsAnchor }) {
  const { queryKey } = useCoreRequest(); return <Page key={JSON.stringify([queryKey, props])} {...props} />;
}
function Page({ enterpriseId, connectionId, anchor }: { enterpriseId: string; connectionId: string; anchor?: LogisticsAnchor }) {
  const { request, queryKey } = useCoreRequest(), catalog = useLogisticsCatalog(enterpriseId, connectionId), [form] = Form.useForm(),
    mode = Form.useWatch("mode", form), kind = Form.useWatch("kind", form),
    [applied, setApplied] = useState<ReturnType<typeof LogisticsRequest.parse>>(), [pages, setPages] = useState<Array<string | undefined>>([undefined]), [pageIndex, setPageIndex] = useState(0);
  const key = [...queryKey, "carrier-logistics", enterpriseId, connectionId, applied, pages[pageIndex]], query = useQuery({ queryKey: key, enabled: Boolean(applied), retry: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = applied!;
      const result = LogisticsPage.parse(await request(`${logisticsPath(enterpriseId, connectionId)}/query`, { method: "post", signal,
        data: { ...value, query: { ...value.query, cursor: pages[pageIndex] } } }));
      const expected = value.query.anchor, actual = result.window.anchor;
      if (actual.kind !== expected.kind || actual.id !== expected.id || actual.revision !== expected.revision)
        throw new Error("返回的记录不属于本次原合同或委托");
      return result;
    } });
  const current = confirmedLogisticsRead(catalog);
  const allowed = applied && currentLogisticsAllows(current, `logistics.${applied.query.mode}.read`, applied);
  const data = allowed ? confirmedLogisticsRead(query) : undefined;
  const definition = current?.capabilities.find(cap => cap.operation === `logistics.${mode ?? "current"}.read`);
  const bookingPermitted = Boolean(definition?.fields.includes("booking_id"));
  const changed = Boolean(applied && current && !allowed);
  const submit = async () => {
    const values = await form.validateFields();
    if (!current || !definition || catalog.isFetching || catalog.error) throw new Error("当前连接能力不可用");
    const input = LogisticsQuery.parse({ ...values, anchor: values.anchor, limit: 20, from: values.from || undefined, cutoffAt: values.cutoffAt || undefined, id: values.id || undefined });
    if (input.kind === "railway_booking" && !bookingPermitted) throw new Error("当前连接尚未获准读取铁路请车记录");
    const next = LogisticsRequest.parse({ connectionRevision: current.revision, fields: definition.fields, query: input });
    if (pageIndex === 0 && JSON.stringify(next) === JSON.stringify(applied)) await query.refetch({ throwOnError: true });
    else { setApplied(next); setPages([undefined]); setPageIndex(0); }
  };
  return <CorePage title="运输执行查询" summary="仅查看此连接获权合同或真实受托段。数量与状态来自原业务记录。" actions={[
    { id: "back", kind: "navigate", label: "连接办理", slot: "navigation", to: destination("carrier-detail", { enterpriseId, connectionId }) },
    { id: "original", kind: "navigate", label: "原号与差异核对", to: destination("carrier-logistics-review", { enterpriseId, connectionId }) },
    { id: "query", kind: "command", label: "读取原记录", emphasis: "primary", disabled: !definition || kind === "railway_booking" && !bookingPermitted || catalog.isFetching || query.isFetching, execute: submit }
  ]}>
    <QueryState loading={catalog.isPending || catalog.isFetching} error={catalog.error} onRetry={() => catalog.refetch({ throwOnError: true })}>{current && <p>连接版本 {current.revision} · 当前获权能力 {current.capabilities.map(cap => cap.operation).join("、") || "尚未配置"}</p>}</QueryState>
    {changed && <Alert type="warning" title="连接版本或读取范围已变化" description="保留本次输入，请重新读取当前能力和原记录。" />}
    {!definition && current && <Alert type="info" title="当前模式尚未授权" description="由本企业负责人在原连接管理中登记真实读取能力。" />}
    {kind === "railway_booking" && <Alert type={bookingPermitted ? "info" : "warning"} title="铁路大宗请车"
      description={bookingPermitted ? "仅列原合同或受托段的请车记录。未关联请车依据的班期，请回原业务按号核对。" : "当前读取方式尚未获得铁路请车记录的授权，请选择其他业务记录。"} />}
    <Form form={form} layout="vertical" initialValues={{ mode: "current", kind: "waybill", anchor }} onValuesChange={() => {
      setApplied(undefined); setPages([undefined]); setPageIndex(0);
    }}>
      <FormSection title="当前查询范围">
        <Form.Item name="anchor" label="原合同或受托段" rules={[{ required: true }]}><LogisticsAnchorSelect enterpriseId={enterpriseId} connectionId={connectionId} disabled={query.isFetching} /></Form.Item>
        <Form.Item name="kind" label="业务记录" rules={[{ required: true }]}><Select options={Object.entries(kindLabels)
          .filter(([value]) => value !== "railway_booking" || bookingPermitted).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="mode" label="读取方式" rules={[{ required: true }]}><Select options={[{ value: "current", label: "截止时当前版本" }, { value: "history", label: "历史修订／增量" }]} /></Form.Item>
        {mode === "history" && <Form.Item name="from" label="起始时间（含时区，窗口最多31日）" rules={[{ required: true }]}><Input placeholder="2026-12-01T00:00:00+08:00" /></Form.Item>}
        <Form.Item name="cutoffAt" label="截止时间（可留空采用服务端当前时间）"><Input placeholder="2026-12-05T00:00:00+08:00" /></Form.Item>
        <Form.Item name="id" label="指定原对象号（可选）"><Input /></Form.Item>
      </FormSection>
    </Form>
    {applied && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{data && <>
      <LogisticsWindowSummary window={data.window} /><LogisticsRecords rows={data.rows}
        originalTransport={{ enterpriseId, anchor: data.window.anchor }} />
      <Button disabled={query.isFetching || pageIndex === 0} onClick={() => setPageIndex(value => value - 1)}>上一页</Button>
      <Button disabled={query.isFetching || !data.window.nextCursor} onClick={() => {
        if (!data.window.nextCursor) return;
        setApplied(value => value && ({ ...value, query: { ...value.query, cutoffAt: data.window.cutoffAt } }));
        setPages(value => [...value.slice(0, pageIndex + 1), data.window.nextCursor!]); setPageIndex(value => value + 1);
      }}>下一页</Button>
    </>}</QueryState>}
  </CorePage>;
}

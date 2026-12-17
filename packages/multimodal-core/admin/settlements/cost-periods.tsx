/** 从原应付费用办理期间归属，使用既有财务表单和原号核对。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import dayjs, { type Dayjs } from "dayjs";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, DatePicker, FormSection, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { ChargeSchema, SettlementId, type Charge } from "../../src/settlements/contracts";
import { ConfirmCostPeriods, CostPeriodLookup, CostPeriodReceipt, CostPeriodView } from "../../src/settlements/cost-periods/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { destination, permit, settlementPath, useSettlementNavigation } from "./shared";

const pageId = "settlement-cost-periods";
const commandFields = ConfirmCostPeriods.omit({ operationId: true });
type Values = {
  timeZone: string; decisionReference: string; accountingBasis: string; evidence: string;
  lines: { source: string; window: [Dayjs, Dayjs]; cost: string; deductibleTax: string }[];
};
const sourceKey = (row: Pick<CostPeriodView["sources"][number], "sourceKind" | "sourceId">) => `${row.sourceKind}:${row.sourceId}`;
const money = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
const localTime = (value: string) => dayjs(value).format("YYYY-MM-DD HH:mm:ss Z");
function signedAmount(input: string) {
  const value = input?.trim();
  if (!value || !/^-?(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(value)) throw new Error("请按原凭据填写金额，调减填负数，最多两位小数");
  const [whole, fraction = ""] = value.split(".");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}

export function CostPeriodPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <CostPeriodEditor key={JSON.stringify([queryKey, params])} />;
}

function CostPeriodEditor() {
  const { params, can } = useSettlementNavigation(), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const enterpriseId = SettlementId.parse(params.enterpriseId), chargeId = SettlementId.parse(params.chargeId), tenantId = session.data?.tenantId;
  const readable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read"), writable = readable && can("settlements:cost");
  const scope = useRef({ readable, writable, tenantId }); scope.current = { readable, writable, tenantId };
  const path = settlementPath(enterpriseId, `charges/${chargeId}/cost-periods`);
  const [form] = Form.useForm<Values>(), [baseline, setBaseline] = useState<CostPeriodView>();
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const query = useQuery({ queryKey: [...queryKey, "cost-periods", enterpriseId, chargeId], enabled: readable,
    staleTime: 0, refetchOnMount: "always", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = CostPeriodView.parse(await request(path, { signal }));
      if (!scope.current.readable || value.tenantId !== scope.current.tenantId || value.enterpriseId !== enterpriseId || value.chargeId !== chargeId
        || value.latest && (value.latest.tenantId !== value.tenantId || value.latest.enterpriseId !== enterpriseId || value.latest.chargeId !== chargeId))
        throw new Error("期间归属资料与当前原费用或读取权限不一致");
      return value;
    } });
  const current = readable && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" ? query.data : undefined;
  const operation = useMultimodalOriginalOperation<CostPeriodReceipt>({ module: "cost-periods", receipt(input) {
    const value = CostPeriodReceipt.parse(input);
    if (!scope.current.readable || value.tenantId !== scope.current.tenantId || value.enterpriseId !== enterpriseId
      || value.value.tenantId !== value.tenantId || value.value.enterpriseId !== enterpriseId || value.value.chargeId !== chargeId
      || value.operationId !== value.value.operationId) throw new Error("原核准收据与当前费用或会话不一致");
    return value;
  }, lookup: input => CostPeriodLookup.parse(input), identity: receipt => ({ id: receipt.value.chargeId, tenantId: receipt.tenantId,
    enterpriseId: receipt.enterpriseId, subjectId: receipt.value.approvedBy }),
  recovery: { lookup: (read, id) => {
    if (!scope.current.readable) throw new Error("当前没有读取原核准的权限");
    return read(`${path}/operations/${id}`);
  } } }, chargeId, enterpriseId);
  const receipt = readable ? operation.receipt : undefined;
  const changed = Boolean(baseline && current && (baseline.sourceFingerprint !== current.sourceFingerprint || baseline.latest?.id !== current.latest?.id));
  const locked = !writable || !current?.taxConfirmation || !baseline || changed || operation.busy || operation.unknown || !operation.ready || Boolean(receipt);
  const editor = useCoreForm({ form, permissions: permit("settlements:cost"), disabled: locked,
    async onSave(input) {
      if (locked || !baseline || !current?.taxConfirmation || !scope.current.writable) throw new Error("请重新核对原费用、抵扣及当前核准版本");
      const sources = new Map(current.sources.map(row => [sourceKey(row), row]));
      const lines = input.lines.map(line => {
        const source = sources.get(line.source), [from, until] = line.window ?? [];
        if (!source || !from?.isValid() || !until?.isValid() || from.valueOf() >= until.valueOf())
          throw new Error("请选择原费用或调整，并填写有效的起止时间");
        return { sourceId: source.sourceId, sourceKind: source.sourceKind, from: from.toISOString(), until: until.toISOString(),
          timeZone: input.timeZone, cost: signedAmount(line.cost), deductibleTax: signedAmount(line.deductibleTax) };
      });
      return operation.execute(path, commandFields.parse({ previousId: baseline.latest?.id ?? null, sourceFingerprint: baseline.sourceFingerprint,
        decisionReference: input.decisionReference, accountingBasis: input.accountingBasis, evidence: input.evidence, lines }));
    } });

  const load = (view: CostPeriodView) => {
    const latest = view.latest;
    const lines: Values["lines"] = latest?.lines.map(row => ({ source: sourceKey(row), window: [dayjs(row.from), dayjs(row.until)],
      cost: row.cost, deductibleTax: row.deductibleTax })) ?? [];
    const assigned = new Set(lines.map(line => line.source));
    form.resetFields();
    form.setFieldsValue({ timeZone: latest?.lines[0]?.timeZone ?? localZone, accountingBasis: latest?.accountingBasis,
      lines: [...lines, ...view.sources.filter(row => !assigned.has(sourceKey(row))).map(row => ({ source: sourceKey(row) }))] });
    setBaseline(view);
    editor.markClean();
  };
  useEffect(() => { if (!baseline && current) load(current); }, [baseline, current]);
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "返回原应付费用", slot: "navigation", to: destination("settlement-detail", { enterpriseId, kind: "charges", recordId: chargeId }) },
    { id: "refresh", kind: "command", label: "刷新费用与核准", slot: "tools", intent: "refresh", permissions: permit("settlements:read"),
      disabled: !readable || editor.busy || operation.busy, execute: () => query.refetch({ throwOnError: true }) }
  ];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原确认结果", intent: "review", permissions: permit("settlements:read"),
    disabled: !readable || !operation.ready || operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (receipt || changed) actions.push({ id: "reload", kind: "command", label: receipt ? "载入已保存核准" : "载入当前原账",
    intent: "refresh", permissions: permit("settlements:read"), disabled: !readable || !operation.ready || operation.busy || editor.busy,
    ...(changed && editor.dirty && !receipt ? { confirmation: { default: "载入当前原账会替换尚未保存的期间归属填写，是否继续？" } } : {}),
    execute: async () => {
      const { data } = await query.refetch({ throwOnError: true });
      if (!scope.current.readable || !data || receipt && (data.latest?.revision ?? 0) < receipt.value.revision)
        throw new Error("尚未取得当前核准版本，请刷新后核对");
      operation.prepareNext(); load(data);
    } });
  else if (current?.taxConfirmation && writable) actions.push({ id: "confirm", kind: "save", label: baseline?.latest ? "确认更正版本" : "确认成本期间",
    emphasis: "primary", permissions: permit("settlements:cost"), disabled: locked, form, onSave: editor.submit });

  const visible = current ?? (readable && !query.error && !query.isPlaceholderData ? query.data : undefined);
  const latest = receipt?.value ?? visible?.latest;
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="确认采购成本期间" actions={actions}>
      {!readable && <Alert type="warning" title="当前没有读取本企业成本期间的权限" />}
      {readable && <QueryState loading={query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {readable && query.fetchStatus === "paused" && <Alert type="info" title="读取已暂停，连接恢复后请重新核对原账" />}
      {operation.unknown && <Alert type="warning" title="成本期间确认结果待核对" description="按原操作号核对后再继续办理。" />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="本次归属未能确认" description={transportOperationFailure(operation.failure || editor.error)} />}
      {receipt && <Alert type="success" title={`已保存成本期间核准第 ${receipt.value.revision} 版`} />}
      {changed && !receipt && <Alert type="warning" title="原费用、抵扣或期间核准已有变化" description="本次填写已保留。请核对当前原账后再确认。" />}
      {visible && <>
        <FormSection title="原应付费用及已核成本">
          <RecordFacts items={[
            { key: "charge", label: "费用", value: visible.chargeName },
            { key: "cost", label: "累计成本", value: visible.cost === null ? "待核实" : money(visible.cost) },
            { key: "tax", label: "原累计可抵扣税额", value: visible.taxConfirmation ? money(visible.taxConfirmation.deductibleTax) : "待核实" }
          ]} />
          {visible.missing.length > 0 && <Alert type="warning" title="需先核实原采购依据" description={visible.missing.join("；")} />}
        </FormSection>
        <ListSection title="原费用及调整"><Table rowKey={sourceKey} pagination={false} dataSource={visible.sources} columns={[
          { title: "原记录", dataIndex: "name" }, { title: "发生时间", dataIndex: "occurredAt", render: localTime },
          { title: "含税金额", dataIndex: "gross", render: money }, { title: "原税额", dataIndex: "tax", render: money }
        ]} /></ListSection>
        {latest && <ListSection title={`核准第 ${latest.revision} 版`}>
          <RecordFacts items={[
            { key: "reference", label: "财务核准单号", value: latest.decisionReference },
            { key: "at", label: "确认时间", value: localTime(latest.approvedAt) },
            { key: "basis", label: "成本归属口径", value: latest.accountingBasis, wide: true },
            { key: "evidence", label: "核准凭据", value: latest.evidence, wide: true }
          ]} />
          <Table rowKey={row => `${sourceKey(row)}:${row.from}:${row.until}`} pagination={false} dataSource={latest.lines} columns={[
            { title: "原记录", render: (_, row) => latest.sources.find(source => sourceKey(source) === sourceKey(row))?.name },
            { title: "期间（起至止）", render: (_, row) => `${localTime(row.from)} 至 ${localTime(row.until)}` },
            { title: "归属成本", dataIndex: "cost", render: money }, { title: "归属可抵扣额", dataIndex: "deductibleTax", render: money }
          ]} />
        </ListSection>}
        {writable && !receipt && baseline && <>
          <FormSection title="期间口径与凭据">
            <Form.Item name="timeZone" label="报表业务时区" extra="使用财务报表的时区标识，例如 Asia/Shanghai。" rules={[{ required: true }]}><Input disabled={locked} maxLength={80} /></Form.Item>
            <Form.Item name="decisionReference" label="本次财务核准单号及行号" rules={[{ required: true }]}><Input disabled={locked} maxLength={160} /></Form.Item>
            <Form.Item name="accountingBasis" label="归属口径" rules={[{ required: true }]}><Input disabled={locked} maxLength={500} /></Form.Item>
            <Form.Item name="evidence" label="原财务凭据及本次说明" rules={[{ required: true }]}><Input.TextArea disabled={locked} maxLength={2000} rows={3} /></Form.Item>
          </FormSection>
          <Form.List name="lines">{(fields, controls) => <FormSection title="逐笔归属成本及抵扣"
            description="按原账填写各期间成本和抵扣。调减填负数，明确无抵扣时填 0。每笔原费用或调整都需分完。">
            {fields.map(field => <FormSection key={field.key} title={`归属行 ${field.name + 1}`}>
              <Form.Item name={[field.name, "source"]} label="关联原费用或调整" rules={[{ required: true }]}><Select disabled={locked}
                options={baseline.sources.map(row => ({ value: sourceKey(row), label: `${row.name} · ${localTime(row.occurredAt)} · CNY ${row.gross}` }))} /></Form.Item>
              <Form.Item name={[field.name, "window"]} label={`成本期间（${localZone}）`} extra="截止时间不包含在本期。" rules={[{ required: true }]}>
                <DatePicker.RangePicker showTime disabled={locked} />
              </Form.Item>
              <Form.Item name={[field.name, "cost"]} label="本期成本（元）" rules={[{ required: true }]}><Input disabled={locked} inputMode="decimal" maxLength={28} /></Form.Item>
              <Form.Item name={[field.name, "deductibleTax"]} label="本期可抵扣税额（元）" rules={[{ required: true }]}><Input disabled={locked} inputMode="decimal" maxLength={28} /></Form.Item>
              <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除归属行</Button>
            </FormSection>)}
            <Button disabled={locked || fields.length >= 600} onClick={() => controls.add()}>新增归属行</Button>
          </FormSection>}</Form.List>
        </>}
      </>}
    </CorePage>
  </Form>;
}

export function costPeriodPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: pageId, path: "/enterprises/:enterpriseId/settlements/charges/:chargeId/cost-periods", title: "确认采购成本期间",
    parent: "settlements-enterprise", permissions: permit("settlements:read"), component: CostPeriodPage }];
}
export const createPages = costPeriodPages;
export function costPeriodAction(enterpriseId: string, input: Charge): Extract<CoreAdminPageAction<unknown>, { kind: "navigate" }> | undefined {
  const value = ChargeSchema.parse(input);
  if (value.enterpriseId !== enterpriseId || value.direction !== "payable" || value.state !== "confirmed" || value.source.kind === "claim" || value.claim) return;
  return { id: "cost-periods", kind: "navigate", label: "确认成本期间", permissions: permit("settlements:read"),
    to: destination(pageId, { enterpriseId, chargeId: value.id }) };
}

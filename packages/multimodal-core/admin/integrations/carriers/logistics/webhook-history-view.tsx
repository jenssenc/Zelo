/** 普通标准Webhook历史视图；宿主供给原获权读取和范围键，不新建HTTP、会话、发送或页面注册。 */
import { Alert } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import type { CarrierWebhookOperatorHistoryRead, CarrierWebhookOperatorHistoryRequest } from "../../../../src/integrations/carrier-logistics/webhook-history-operator";
import type { CarrierWebhookManagementRequest } from "../../../../src/integrations/carrier-webhook-management/contracts";
import { carrierWebhookHistoryPresentation, type CarrierWebhookHistoryRow } from "./webhook-history-presentation";

export function CarrierWebhookHistoryView({ request, value, scopeKey, valueScopeKey, busy = false, readHistory, readOriginal }: {
  request: CarrierWebhookOperatorHistoryRequest; value?: CarrierWebhookOperatorHistoryRead;
  /** 原会话/权限及完整查询（含分页）的键；只防串显，不授予读取权。 */
  scopeKey: string; valueScopeKey?: string; busy?: boolean;
  readHistory?: (request: CarrierWebhookOperatorHistoryRequest) => Promise<void>;
  readOriginal?: (request: CarrierWebhookManagementRequest) => Promise<void>;
}) {
  const current = Boolean(scopeKey) && scopeKey === valueScopeKey;
  const model = current && value ? carrierWebhookHistoryPresentation(request, value) : undefined;
  return <FormSection title="标准Webhook原历史">
    {!current && value && <Alert type="warning" title="当前读取范围已变化" description="旧历史结果已隐藏，请按当前范围重新读取。" />}
    {!value && <Alert type="info" title="原历史尚未读取" description="按原合同、连接、字段和固定时间窗口核对。" />}
    {model && <>
      <Alert type={model.complete ? "info" : "warning"} title={model.title} description={model.description} />
      {model.facts.length > 0 && <RecordFacts items={model.facts} />}
      {model.rows.length > 0 && <Table<CarrierWebhookHistoryRow> rowKey="id" dataSource={model.rows} pagination={false}
        expandable={{ rowExpandable: row => Boolean(row.facts), expandedRowRender: row => row.facts && <>
          <RecordFacts items={row.facts.references} />
          <FormSection title="原传输"><RecordFacts items={row.facts.transport} /></FormSection>
          <FormSection title="原接收回执"><RecordFacts items={row.facts.reception} /></FormSection>
          <FormSection title="平台原委托"><RecordFacts items={row.facts.source} /></FormSection>
        </> }} columns={[
        { title: "原对象与投递", render: (_, row) => <>{row.object}<br />{row.id}<br />源事件 {row.eventId} · 目标版本 {row.targetVersion}</> },
        { title: "传输", dataIndex: "transport" }, { title: "接收方处理", dataIndex: "reception" }, { title: "平台原委托", dataIndex: "platform" },
        { title: "原号核对", render: (_, row) => row.original && readOriginal
          ? <ActionButton label="读取原结果" intent="review" disabled={busy || !scopeKey} onAction={() => readOriginal({ ...row.original!, fields: [...row.original!.fields] })} />
          : "沿原窗口继续核对" }
      ]} />}
      {model.next && readHistory && <ActionButton label="下一页" intent="next" disabled={busy || !scopeKey || !model.complete}
        onAction={() => readHistory({ ...model.next!, fields: [...model.next!.fields] })} />}
    </>}
    {readHistory ? <ActionButton label="重读原窗口" intent="refresh" disabled={busy || !scopeKey}
      onAction={() => readHistory(model?.recovery ?? { ...request, fields: [...request.fields] })} />
      : <Alert type="info" title="当前不能读取原历史" description="保留原查询范围，取得读取依据后再核对。" />}
  </FormSection>;
}

/** 物流草稿显示原发生材料和完整趟次范围；历史来源与本次已核来源分别命名，不推断货物已交付。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { TransportEventDraft, TransportEventSource } from "../../src/waybills/event-drafts/contracts";
import { transportOperationFailure } from "../transport-resources/operation";
import { at, modeLabels, waybillStates } from "./shared";

export const eventKindLabels = { depart: "实际发运", arrive: "实际到达" };
export const eventDraftStateLabels = { draft: "待核草稿", withdrawn: "已撤回", submitted: "已提交物流事实" };
export function EventSourceFacts({ source, title }: { source: TransportEventSource; title: string }) {
  return <ListSection title={title}><RecordFacts items={[
    { key: "trip", label: "原趟次", value: `${source.trip.number} · 修订 ${source.trip.revision}` },
    { key: "mode", label: "运输方式", value: modeLabels[source.trip.mode] },
    { key: "state", label: "来源时趟次状态", value: waybillStates[source.trip.state] },
    { key: "scope", label: "影响范围", value: `整趟 ${source.affected.length} 张运单` }
  ]} /><Table rowKey="id" pagination={{ pageSize: 20 }} dataSource={source.affected} columns={[
    { title: "本方运单", key: "waybill", render: (_, value) => `${value.number} · 修订 ${value.revision}` },
    { title: "来源时状态", dataIndex: "state", render: value => waybillStates[value] ?? value },
    { title: "原货物数量", key: "cargo", render: (_, value) => value.cargo.map(line => `${line.title} ${line.quantity} ${line.unit}`).join("、") },
    { title: "合同与计划", key: "basis", render: (_, value) => `合同 ${value.orderId} · 修订 ${value.orderRevision}；计划版本 ${value.planVersion} · 修订 ${value.planRevision}` },
    { title: "执行依据", key: "execution", render: (_, value) => value.commission ? `原委托版本 ${value.commission.version} · 修订 ${value.commission.revision}` : "本方直接合同" },
    { title: "共享项目", key: "project", render: (_, value) => value.projectId ? `${value.projectId} · 修订 ${value.projectRevision}` : "原单合同范围" }
  ]} /></ListSection>;
}
export function EventDraftFacts({ value }: { value: TransportEventDraft }) {
  return <ListSection title="原发生材料"><RecordFacts items={[
    { key: "kind", label: "事件", value: eventKindLabels[value.kind] },
    { key: "state", label: "材料状态", value: eventDraftStateLabels[value.state] },
    { key: "time", label: "报告的发生时间", value: at(value.occurrence.occurredAt) },
    { key: "location", label: "发生地点", value: value.locationDescription, wide: true },
    { key: "source", label: "记录来源", value: value.occurrence.source === "direct_record" ? "现场直接登记" : "外部原凭证" },
    { key: "reference", label: "原事件或凭证", value: value.occurrence.originalReference },
    { key: "evidence", label: "发生依据", value: value.occurrence.evidence, wide: true },
    { key: "note", label: "待核说明", value: value.note, wide: true },
    { key: "revision", label: "材料修订", value: value.revision },
    { key: "saved", label: "保存时间", value: at(value.updatedAt) },
    ...(value.withdrawalEvidence ? [{ key: "withdraw", label: "撤回依据", value: value.withdrawalEvidence, wide: true }] : []),
    ...(value.submission ? [{ key: "submitted", label: "实际提交时间", value: at(value.submission.submittedAt) },
      { key: "operation", label: "原办理号", value: value.submission.operationId },
      { key: "confirmation", label: "人工确认依据", value: value.submission.evidence, wide: true }] : [])
  ]} /></ListSection>;
}
export function EventOperationFeedback({ operation, title, error }: { operation: { receipt?: { operationId: string }; unknown: boolean;
  operationId?: string; failure?: unknown }; title: string; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title={title} description={`原办理 ${operation.receipt.operationId} 已记录。`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核对" description={`保留办理号 ${operation.operationId}，核清前不能改号重新提交。${operation.failure ? transportOperationFailure(operation.failure) : ""}`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次办理未保存" description={transportOperationFailure(operation.failure || error)} />}</>;
}

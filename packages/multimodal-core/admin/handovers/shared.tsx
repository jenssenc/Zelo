/** 交接后台参加原页面、会话、请求和操作恢复；一个收据可含交接与存储多个对象。 */
import { Alert, Table } from "@rental-os/platform-admin/core";
import type { DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { HandoversReceiptLookup, HandoversReceiptSchema, type HandoverRecord, type HandoverRecordKind } from "../../src/handovers/contracts";
import { columnRole, RowAction, RowActions, StatusPill, TabularText } from "../list-ui";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { useTransportNavigation } from "../transport-resources/shared";
import { unitLabels as transportUnitLabels } from "../transport-resources/shared";
import { CargoQuantityUnit } from "../../src/orders/contracts";
import { Id } from "../../src/enterprise-contracts";
import { fixed } from "../../src/billing/decimal";
import { sumQuantity } from "../../src/transport-plans/rules";
export { at, destination, options, permit, modeLabels, useTransportNavigation as useHandoverNavigation } from "../transport-resources/shared";
export const unitLabels = { ...transportUnitLabels, container: "箱" };
export const cargoUnitOptions = CargoQuantityUnit.options.map(value => ({ value, label: unitLabels[value] }));
export const kinds: Record<HandoverRecordKind, string> = { pickup_handover: "接回节点交出", handover: "货物交接", quality: "检验与隔离", station: "场站经营能力", stay: "存储预留", task: "场站作业" };
export const createLabels: Record<HandoverRecordKind, string> = {
  pickup_handover: "登记接回交出", handover: "登记交接", quality: "登记检验", station: "新增场站", stay: "预留库位", task: "安排作业",
};
export const states: Record<string, string> = { draft: "草稿", submitted: "待接收方确认", confirmed: "已确认实收", rejected: "已拒绝", withdrawn: "已撤回", correction_requested: "待确认更正", reversed: "已反向更正",
  recorded: "已记录", active: "已启用", suspended: "已停用", reserved: "已预留", received: "已实收占用", released: "已释放", scheduled: "已排程", accepted: "已接单", running: "作业中", paused: "已暂停", completed: "已完成", cancelled: "已取消" };
export const processes = { unload: "卸货", sort: "分拣", pack: "打包", load: "装车", rework: "返工" };
export const taskEvents = { accept: "接单", start: "开工", pause: "暂停", resume: "复工", progress: "登记进度", complete: "完工", cancel: "取消" };
export const conditions = { intact: "完好", damaged: "破损", needs_review: "待核" };
export const differences = { none: "无差异", measurement: "计量差异", reasonable_loss: "合理损耗", shortage: "短少", damage: "破损", excess: "超收待核", needs_review: "待复核" };
export const recordTitle = (record: HandoverRecord) => record.kind === "station" ? record.value.title : record.kind === "task" ? `${processes[record.value.process]}作业` : record.kind === "stay" ? `存储 · ${record.value.locationCode}` : kinds[record.kind];
export function handoverStatus(record: HandoverRecord, enterpriseId: string) {
  const value = record.value;
  if (value.state !== "submitted" || !("receiverEnterpriseId" in value)) return states[value.state] ?? value.state;
  if ("receiverPartyId" in value && value.receiverPartyId) return "待核外部接收";
  return value.receiverEnterpriseId === enterpriseId ? "待本方接收" : "待对方接收";
}
export function handoverRole(record: HandoverRecord, enterpriseId: string) {
  if (record.kind === "station") return "经营方";
  const value = record.value;
  return [
    value.enterpriseId === enterpriseId && "合同方",
    value.operatorEnterpriseId === enterpriseId && ("receiverEnterpriseId" in value ? "交出方" : "办理方"),
    "receiverEnterpriseId" in value && value.receiverEnterpriseId === enterpriseId && !("receiverPartyId" in value && value.receiverPartyId) && "接收方",
  ].filter(Boolean).join("、") || "—";
}
export const capacityText = (rows: readonly { unit: "tonne" | "m3" | "teu"; quantity: string }[]) =>
  rows.map(row => `${row.quantity} ${unitLabels[row.unit]}`).join("、");

// 作业单只有一种计量单位。交接行可能来自不同货物，不能直接相加。
export function handoverProgress(record: HandoverRecord): [string, string] {
  if (record.kind === "station") return [capacityText(record.value.storage), `${record.value.handling.length} 项作业能力`];
  if (record.kind === "stay") {
    const value = record.value;
    return [`预留 ${capacityText(value.reservedCapacity)}`, value.state === "released" ? "已释放" : value.occupiedCapacity.length
      ? `占用 ${capacityText(value.occupiedCapacity)}` : value.receivedAt ? "占用量待核" : "尚未入库"];
  }
  if (record.kind === "task") {
    const value = record.value;
    const total = (rows: { quantity: string }[]) => fixed(sumQuantity(rows, row => row.quantity), 6, "down").replace(/\.?0+$/, "") + " " + unitLabels[value.unit];
    return [`计划 ${total(value.lines)}`, value.completed.length ? `已报 ${total(value.completed)}` : "暂无实绩"];
  }
  if (record.kind === "quality") {
    const value = record.value;
    return [value.evaluation ? ({ passed: "通过", failed: "不通过", needs_review: "待复核" })[value.evaluation.outcome] : "尚未评定",
      ({ not_evaluated: "未评估", not_required: "无需隔离", logical_hold: "隔离中", released_after_recheck: "复检放行" })[value.isolation]];
  }
  const value = record.value;
  const differences = value.accepted.filter(line => line.difference !== "none").length;
  return [`${value.lines.length} 项交出`, value.accepted.length ? `${value.accepted.length} 项实收 · ${differences} 项差异`
    : value.state === "rejected" || value.state === "withdrawn" ? "无实收" : "实收待核"];
}
export const recordPath = (enterpriseId: string, kind: HandoverRecordKind, id: string) => `/enterprises/${Id.parse(enterpriseId)}/handovers/${kind}/${Id.parse(id)}`;
export function useHandoverOperation(enterpriseId: string, kind: HandoverRecordKind, recordId?: string) {
  return useMultimodalOriginalOperation({ module: `handovers:${kind}`, receipt: HandoversReceiptSchema.parse, lookup: HandoversReceiptLookup.parse,
    identity: receipt => {
      const target = receipt.records.find(ref => ref.kind === kind && (!recordId || ref.id === recordId));
      if (!target) throw new Error("原收据没有当前办理对象");
      return { id: target.id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId };
    } }, recordId, enterpriseId);
}
const handoverReceiptTone = (state: string): DataTableStatusTone => {
  if (["confirmed", "recorded", "active", "received", "completed"].includes(state)) return "success";
  if (["submitted", "correction_requested", "reserved", "scheduled", "accepted", "running", "paused"].includes(state)) return "warning";
  if (["rejected", "withdrawn", "reversed", "suspended", "cancelled"].includes(state)) return "error";
  return "neutral";
};
export function HandoverFeedback({ operation, error }: { operation: ReturnType<typeof useHandoverOperation>; error?: unknown }) {
  const { navigate } = useTransportNavigation();
  return <>{operation.unknown && <Alert type="warning" title="原结果待核对" description={`保留原操作 ${operation.operationId}；核清前不重新提交。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次办理未完成" description={transportOperationFailure(operation.failure || error)} />}
    {operation.receipt && <><Alert type="success" title="原办理已记录" description={`操作 ${operation.receipt.operationId}。以下为本次全部对象，详情读取各自当前状态。`} />
      <Table dataSource={operation.receipt.records} rowKey={row => `${row.kind}:${row.id}`} pagination={false} columns={[
        { title: "对象", key: "kind", ...columnRole.primary(160), render: (_, ref) => kinds[ref.kind] },
        { title: "原版本", dataIndex: "revision", ...columnRole.compact(84), render: value => <TabularText>{`v${value}`}</TabularText> },
        { title: "原状态", key: "state", ...columnRole.status(112), render: (_, ref) => <StatusPill tone={handoverReceiptTone(ref.state)}>{states[ref.state] ?? ref.state}</StatusPill> },
        { title: "操作", ...columnRole.actions(116), render: (_, ref) => <RowActions><RowAction onClick={() => navigate("handovers-detail", { enterpriseId: operation.receipt!.enterpriseId, kind: ref.kind, recordId: ref.id })}>读取当前资料</RowAction></RowActions> }
      ]} /></>}
  </>;
}

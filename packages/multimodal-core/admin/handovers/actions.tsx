/** 具体命令严格消费原28路由；显示条件只提示角色和状态，服务端仍逐次复核原关系与岗位。 */
import type { z } from "zod";
import { Alert, Button, Form, Select } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import type { HandoverRecord } from "../../src/handovers/contracts";
import { MULTIMODAL_HANDOVERS_HTTP as handovers } from "../../src/handovers/http";
import { MULTIMODAL_STATIONS_HTTP as stations } from "../../src/handovers/station-http";
import { CargoFields, dateField, noteField, quantityField, textField } from "./fields";
export type HandoverCommand = { id: string; label: string; route: { path: string; permission: string; body: z.ZodTypeAny }; signature?: boolean; receiptTime?: boolean; occurrence?: boolean; progress?: boolean; dangerous?: boolean };
export function availableCommands(record: HandoverRecord, enterpriseId: string, userId: string | undefined, can: (permission: string) => boolean): HandoverCommand[] {
  const commands: HandoverCommand[] = [], own = record.value.operatorEnterpriseId === enterpriseId;
  const add = (id: string, label: string, route: HandoverCommand["route"], flags: Partial<HandoverCommand> = {}) => { if (can(route.permission)) commands.push({ id, label, route, ...flags }); };
  if (record.kind === "handover") {
    const value = record.value, receiver = value.receiverEnterpriseId === enterpriseId, external = value.receiverPartyId !== null;
    const secondActor = external || Boolean(userId && userId !== (value.state === "correction_requested" ? value.reversalRequestedBy : value.submittedBy));
    if (own && value.state === "draft") add("submit", "提交交出并冻结", handovers.handoversSubmit);
    if (own && value.state === "submitted") add("withdraw", "撤回待确认交接", handovers.handoversWithdraw, { dangerous: true });
    if (receiver && secondActor && value.state === "submitted") {
      add("confirm", "确认本次实收", handovers.handoversConfirm, { signature: external, receiptTime: true });
      add("reject", "拒绝本次交接", handovers.handoversReject, { signature: external, dangerous: true });
    }
    if (own && value.state === "confirmed") add("request-reversal", "申请反向更正", handovers.handoversRequestReversal, { dangerous: true });
    if (own && value.state === "correction_requested") add("withdraw-reversal", "撤回更正申请", handovers.handoversWithdrawReversal, { dangerous: true });
    if (receiver && secondActor && value.state === "correction_requested") {
      add("reverse", "确认反向更正", handovers.handoversReverse, { signature: external, dangerous: true });
      add("reject-reversal", "拒绝反向更正", handovers.handoversRejectReversal, { signature: external, dangerous: true });
    }
  } else if (record.kind === "quality" && own && record.value.state === "draft") add("record", "登记检验并核隔离", handovers.cargoQualityRecord);
  else if (record.kind === "station" && own) {
    if (record.value.state === "draft") add("activate", "启用经营能力", stations.stationsActivate);
    if (record.value.state === "active") add("suspend", "停用新增排程", stations.stationsSuspend, { dangerous: true });
  } else if (record.kind === "stay" && own) {
    if (record.value.state === "draft") add("reserve", "核容量并预留", stations.stationStaysReserve);
    if (["reserved", "received"].includes(record.value.state)) add("release", "核原责任后释放预留", stations.stationStaysRelease, { dangerous: true });
  } else if (record.kind === "task" && own) {
    const state = record.value.state, assigned = Boolean(userId && record.value.assignedUserIds.includes(userId));
    if (state === "draft") add("schedule", "提交人员设备排程", stations.stationTasksSchedule);
    if (assigned) {
      if (state === "scheduled") add("accept", "实际作业人接单", stations.stationTasksAccept, { occurrence: true });
      if (state === "accepted") add("start", "开始作业", stations.stationTasksStart, { occurrence: true });
      if (state === "paused") add("resume", "恢复作业", stations.stationTasksResume, { occurrence: true });
      if (state === "running") {
        add("progress", "登记本次处理量", stations.stationTasksProgress, { occurrence: true, progress: true });
        add("complete", "登记完成", stations.stationTasksComplete, { occurrence: true, progress: true });
        add("pause", "暂停作业", stations.stationTasksPause, { occurrence: true });
      }
    }
    if (["scheduled", "accepted", "running", "paused"].includes(state)) add("cancel", "取消未执行余量", stations.stationTasksCancel, { occurrence: true, dangerous: true });
  }
  return commands;
}
export function commandPayload(command: HandoverCommand, record: HandoverRecord, values: Record<string, unknown>) {
  return command.route.body.parse({ operationId: crypto.randomUUID(), expectedRevision: record.value.revision, evidence: values.evidence,
    ...(record.kind === "handover" && ["confirm", "reject", "reverse", "reject-reversal"].includes(command.id) ? { externalSignature: command.signature ? values.externalSignature : null } : {}),
    ...(command.receiptTime ? { receivedAt: values.receivedAt, lines: values.lines } : {}), ...(command.occurrence ? { occurredAt: values.occurredAt } : {}),
    ...(command.progress ? { completed: values.completed ?? [] } : {}) }) as Record<string, unknown>;
}
export function CommandFields({ command, record, disabled }: { command?: HandoverCommand; record: HandoverRecord; disabled: boolean }) {
  if (!command) return null;
  return <>{command.receiptTime && <>{dateField(["receivedAt"], "实际接收时间", disabled)}<CargoFields accepted measured disabled={disabled} /><Alert type="info" title="确认前先核卸货实绩" description="每份实收须已有对应卸货完成记录；短少与破损分别保留原差异和隔离。" /></>}
    {command.signature && <FormSection title="未入驻方本次真实签署">{textField(["externalSignature", "signedBy"], "实际签署人", 160, disabled)}{dateField(["externalSignature", "signedAt"], "真实签署时间", disabled)}{noteField(["externalSignature", "evidence"], "外部原签署凭证", disabled)}</FormSection>}
    {command.occurrence && dateField(["occurredAt"], "实际发生时间", disabled)}
    {command.progress && record.kind === "task" && <FormSection title="本次新增实际处理量" description="填写本次实际完成量，不能把历史累计量再次填入。全部实绩此前已记录时，可不新增行直接登记完成。"><Form.List name="completed">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`实绩 ${item.name + 1}`}><Form.Item name={[item.name, "positionId"]} label="原指派货物" rules={[{ required: true }]}><Select disabled={disabled} options={record.value.lines.map(line => ({ value: line.positionId, label: `${line.positionId} · 指派 ${line.quantity} · 已记录 ${record.value.completed.find(v => v.positionId === line.positionId)?.quantity ?? "无"}` }))} /></Form.Item>{quantityField([item.name, "quantity"], "本次新增处理量", disabled)}<Button disabled={disabled} onClick={() => remove(item.name)}>移除本项</Button></FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({})}>添加本次实绩</Button></>}</Form.List></FormSection>}
    {noteField(["evidence"], "本次办理依据", disabled)}
  </>;
}

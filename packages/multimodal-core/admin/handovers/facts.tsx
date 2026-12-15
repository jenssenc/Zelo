/** 详情只呈现原服务事实和版本，既不减算差异，也不将缺样、缺容量或未接硬件显示成通过。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import type { HandoverRecord } from "../../src/handovers/contracts";
import type { CargoMeasurement } from "../../src/transport-plans/contracts";
import { columnRole, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { at, conditions, differences, handoverProgress, handoverRole, handoverStatus, modeLabels, processes, taskEvents, unitLabels } from "./shared";
export const factItems = (value: Record<string, unknown>) => Object.entries(value).map(([label, value]) => ({ key: label, label, value: value == null ? "—" : String(value), wide: String(value ?? "").length > 48 }));
export const refText = (ref: { id: string; version: number } | null | undefined) => ref ? `${ref.id} · 版本 ${ref.version}` : "未提供";
function Measurement({ value }: { value: CargoMeasurement }) {
  return <RecordFacts items={factItems({ "毛重": value.gross, "皮重": value.tare, "净重": value.net, "称重单位": unitLabels[value.weightUnit], "体积（立方米）": value.volumeM3,
    "计量时间": at(value.measuredAt), "来源": value.source, "原计量号": value.externalReference, "计量证据": value.evidence })} />;
}
export function HandoverFacts({ record, enterpriseId }: { record: HandoverRecord; enterpriseId: string }) {
  const value = record.value;
  return <RecordDetailStack>
    <ListSection title={record.kind === "station" ? "经营能力" : record.kind === "task" ? "作业进度" : record.kind === "stay" ? "库位占用" : record.kind === "quality" ? "检验结果" : "货物交接"}>
      <RecordFacts items={factItems({
        ...("receiverLegalName" in value && { "接收方": value.receiverLegalName, "交出时间": at(value.occurredAt) }),
        ...(record.kind === "stay" && { "库位": record.value.locationCode, "实际入库": at(record.value.receivedAt) }),
        ...(record.kind === "task" && { "工序": processes[record.value.process], "计划结束": at(record.value.until) }),
        "状态": handoverStatus(record, enterpriseId), "本方角色": handoverRole(record, enterpriseId),
        [record.kind === "station" ? "仓储与作业" : "业务进度"]: handoverProgress(record).join(" · "),
        ...(value.orderId && { "合同编号": `MM-${value.orderId}` }), "记录编号": value.id,
      })} />
    </ListSection>
    {record.kind === "handover" && <><ListSection title="交出与接收关系"><RecordFacts items={factItems({ "运单": record.value.waybillId, "交出依据运单版本": record.value.waybillRevision,
      "交接节点": refText(record.value.node), "原存储预留": record.value.stationStayId, "接收企业": record.value.receiverEnterpriseId, "真实接收方": record.value.receiverLegalName,
      "下一段委托": record.value.receiverCommissionId, "外部接收主体": record.value.receiverPartyId, "实际交出": at(record.value.occurredAt), "提交人": record.value.submittedBy, "提交时间": at(record.value.submittedAt),
      "实际实收": at(record.value.receivedAt), "确认人": record.value.decidedBy, "确认时间": at(record.value.decidedAt), "交出依据": record.value.evidence, "接收依据": record.value.decisionEvidence,
      "原冻结引用": record.value.holdIds.join("、") || "无", "原数量移动": record.value.movementId, "实收位置": record.value.destinationPositionIds.join("、") || "尚未实收", "结果运单版本": record.value.resultWaybillRevision })} /></ListSection>
      <ListSection title="逐行交出与实收"><Table dataSource={record.value.lines} rowKey="positionId" pagination={false} columns={[
        { title: "原位置", dataIndex: "positionId", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
        { title: "交出版本", dataIndex: "expectedRevision", ...columnRole.compact(84), render: value => <TabularText>{`v${value}`}</TabularText> },
        { title: "交出量", dataIndex: "quantity", ...columnRole.compact(96), render: value => <TabularText>{value}</TabularText> },
        { title: "交出货况", key: "condition", ...columnRole.status(96), render: (_, row) => <StatusPill tone={row.condition === "intact" ? "success" : row.condition === "damaged" ? "error" : "warning"}>{conditions[row.condition]}</StatusPill> },
        { title: "实际接收量", key: "accepted", ...columnRole.compact(108), render: (_, row) => <TabularText>{record.value.accepted.find(v => v.positionId === row.positionId)?.acceptedQuantity ?? "尚未确认"}</TabularText> },
        { title: "差异判定", key: "diff", ...columnRole.status(112), render: (_, row) => { const found = record.value.accepted.find(v => v.positionId === row.positionId); return found ? <StatusPill tone={found.difference === "none" ? "success" : found.difference === "damage" || found.difference === "shortage" ? "error" : "warning"}>{differences[found.difference]}</StatusPill> : <StatusPill tone="neutral">尚未确认</StatusPill>; } }
      ]} /></ListSection>
      {record.value.lines.map(line => <ListSection key={line.positionId} title={`交出计量 · ${line.positionId}`}><Measurement value={line.measurement} /><p>{line.evidence}</p>{line.containerMarks.length > 0 && <p>原箱封引用：{line.containerMarks.map(mark => `${mark.containerId} / ${mark.seal ?? "无封志"}`).join("；")}</p>}</ListSection>)}
      {record.value.accepted.map(line => <ListSection key={line.positionId} title={`实收计量 · ${line.positionId}`}><Measurement value={line.measurement} /><p>{line.evidence}</p></ListSection>)}
      {record.value.photos.length > 0 && <ListSection title="原照片依据">{record.value.photos.map((value, i) => <p key={i}>{value}</p>)}</ListSection>}
      {record.value.externalSignature && <ListSection title="原外部签署"><RecordFacts items={factItems({ "签署人": record.value.externalSignature.signedBy, "签署时间": at(record.value.externalSignature.signedAt), "凭证": record.value.externalSignature.evidence })} /></ListSection>}
      <ListSection title="更正记录"><RecordFacts items={factItems({ "更正状态": record.value.reversalDecision, "申请人": record.value.reversalRequestedBy, "申请时间": at(record.value.reversalRequestedAt), "更正依据": record.value.reversalEvidence,
        "反向移动": record.value.reversedMovementId, "外部更正签署": record.value.reversalSignature?.signedBy, "更正签署时间": at(record.value.reversalSignature?.signedAt), "更正签署凭证": record.value.reversalSignature?.evidence })} /></ListSection>
    </>}
    {record.kind === "quality" && <><ListSection title="检验与隔离"><RecordFacts items={factItems({ "原货物位置": record.value.positionId, "检验依据版本": record.value.positionRevision, "本次检验量": record.value.quantity,
      "运输方式": modeLabels[record.value.mode], "标准": refText(record.value.standard), "实际检验人": record.value.performedBy, "检验时间": at(record.value.performedAt), "记录时间": at(record.value.recordedAt),
      "前次检验": record.value.previousQualityId, "原检验链": record.value.rootQualityId, "来源隔离": record.value.sourceHoldId, "隔离引用": record.value.holdId,
      "隔离状态": ({ not_evaluated: "尚未判定", not_required: "本次不要求隔离", logical_hold: "逻辑隔离", released_after_recheck: "原隔离经复检释放" })[record.value.isolation], "依据": record.value.evidence })} />
      <Alert type="info" title="实测与隔离分开" description="检验结论与隔离由原服务决定；返工不自动解冻，机械剔除尚未接通。" /></ListSection>
      <ListSection title="真实样本"><Table dataSource={record.value.observations} rowKey="code" pagination={false} columns={[
        { title: "项目", dataIndex: "code", ...columnRole.code(120), render: value => <TabularText>{value}</TabularText> },
        { title: "单位", dataIndex: "unit", ...columnRole.compact(84) },
        { title: "样本", key: "values", ...columnRole.text(160), render: (_, row) => <TabularText>{row.values.map(v => v ?? "未取得").join("、")}</TabularText> },
        { title: "依据", dataIndex: "evidence", ...columnRole.primary(220) }
      ]} /></ListSection>
      <ListSection title="检验判定">{record.value.evaluation ? <><Alert type={record.value.evaluation.outcome === "passed" ? "success" : record.value.evaluation.outcome === "failed" ? "error" : "warning"} title={({ passed: "原标准检验通过", failed: "原标准检验不通过", needs_review: "待复核" })[record.value.evaluation.outcome]} />
        <Table dataSource={record.value.evaluation.findings} rowKey="code" pagination={false} columns={[
          { title: "项目", dataIndex: "code", ...columnRole.code(120), render: value => <TabularText>{value}</TabularText> },
          { title: "结论", key: "outcome", ...columnRole.status(96), render: (_, row) => <StatusPill tone={row.outcome === "passed" ? "success" : row.outcome === "failed" ? "error" : "warning"}>{({ passed: "通过", failed: "不通过", needs_review: "待核" })[row.outcome]}</StatusPill> },
          { title: "原因", key: "reasons", ...columnRole.primary(240), render: (_, row) => row.reasons.join("；") || "—" }
        ]} /></> : <p>草稿尚未形成检验结论。</p>}</ListSection></>}
    {record.kind === "station" && <><ListSection title="经营档案"><RecordFacts items={factItems({ "场站名称": record.value.title, "公共节点": refText(record.value.node), "联系人": record.value.contact,
      "经营依据": record.value.operatingEvidence, "本次依据": record.value.evidence })} /></ListSection>
      <ListSection title="经营窗口"><Table dataSource={record.value.windows} rowKey={row => `${row.from}:${row.until}`} pagination={false} columns={[
        { title: "开始", key: "from", ...columnRole.dateTime(160), render: (_, row) => <TabularText>{shortAt(row.from)}</TabularText> },
        { title: "结束", key: "until", ...columnRole.dateTime(160), render: (_, row) => <TabularText>{shortAt(row.until)}</TabularText> }
      ]} /></ListSection>
      <ListSection title="存储能力"><Table dataSource={record.value.storage} rowKey="unit" pagination={false} columns={[
        { title: "维度", key: "unit", ...columnRole.primary(160), render: (_, row) => unitLabels[row.unit] },
        { title: "容量", dataIndex: "quantity", ...columnRole.code(132), render: value => <TabularText>{value}</TabularText> }
      ]} /></ListSection>
      <ListSection title="小时处理能力"><Table dataSource={record.value.handling} rowKey={row => `${row.process}:${row.unit}`} pagination={false} columns={[
        { title: "工序", key: "process", ...columnRole.primary(140), render: (_, row) => processes[row.process] },
        { title: "单位", key: "unit", ...columnRole.compact(96), render: (_, row) => unitLabels[row.unit] },
        { title: "每小时", dataIndex: "perHour", ...columnRole.code(120), render: value => <TabularText>{value}</TabularText> }
      ]} /></ListSection></>}
    {record.kind === "stay" && <><ListSection title="存储关系"><RecordFacts items={factItems({ "场站": record.value.stationId, "场站依据版本": record.value.stationRevision, "节点": refText(record.value.node), "运单": record.value.waybillId,
      "下一段委托": record.value.receiverCommissionId, "货位": record.value.locationCode, "预留开始": at(record.value.from), "预计离库": at(record.value.until), "实收时间": at(record.value.receivedAt), "实际释放": at(record.value.releasedAt),
      "原交接": record.value.handoverId, "实收位置": record.value.positionIds.join("、") || "尚未实收", "依据": record.value.evidence })} /><Alert type="info" title="预留与实收分别记录" description="预计离库时间到达不会自动释放容量；接收确认与实收占用沿同一次原交接提交。" /></ListSection>
      <ListSection title="预留维度"><Table dataSource={record.value.reservedCapacity} rowKey="unit" pagination={false} columns={[
        { title: "维度", key: "unit", ...columnRole.primary(160), render: (_, row) => unitLabels[row.unit] },
        { title: "预留量", dataIndex: "quantity", ...columnRole.code(128), render: value => <TabularText>{value}</TabularText> },
        { title: "已实测占用", key: "occupied", ...columnRole.code(128), render: (_, row) => <TabularText>{record.value.occupiedCapacity.find(v => v.unit === row.unit)?.quantity ?? "尚未实收"}</TabularText> }
      ]} /></ListSection></>}
    {record.kind === "task" && <><ListSection title="作业与排程"><RecordFacts items={factItems({ "场站": record.value.stationId, "依据版本": record.value.stationRevision, "存储任务": record.value.stayId, "工序": processes[record.value.process], "单位": unitLabels[record.value.unit],
      "装车运单": record.value.outboundWaybillId, "返工检验": record.value.qualityId, "排程开始": at(record.value.from), "排程结束": at(record.value.until), "优先级": record.value.priority,
      "实际指派成员": record.value.assignedUserIds.join("、"), "设备原版本": record.value.equipment.map(refText).join("；"), "培训原版本": record.value.training.map(refText).join("；"), "前序任务": record.value.predecessorIds.join("、") || "无", "依据": record.value.evidence })} />
      {record.value.scheduleStatus === "overrun" && <Alert type="warning" title="实绩超出原排程" description={record.value.scheduleIssues.join("；")} />}</ListSection>
      <ListSection title={`作业量（${unitLabels[record.value.unit]}）`}><Table dataSource={record.value.lines} rowKey="positionId" pagination={false} columns={[
        { title: "原位置", dataIndex: "positionId", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
        { title: "依据版本", dataIndex: "expectedRevision", ...columnRole.compact(84), render: value => <TabularText>{`v${value}`}</TabularText> },
        { title: "指派量", dataIndex: "quantity", ...columnRole.compact(100), render: value => <TabularText>{value}</TabularText> },
        { title: "已记录累计量", key: "completed", ...columnRole.primary(140), render: (_, row) => <TabularText>{record.value.completed.find(v => v.positionId === row.positionId)?.quantity ?? "尚无实绩记录"}</TabularText> }
      ]} /></ListSection>
      <ListSection title="原安全核验">{record.value.safetyReview ? <RecordFacts items={factItems({ "核验时间": at(record.value.safetyReview.evaluatedAt), "资格版本": record.value.safetyReview.qualifications.map(v => `${v.id} / ${v.revision}`).join("；"), "设备依据": record.value.safetyReview.equipmentEvidence.map(refText).join("；"), "节点状态": ({ eligible: "可用", blocked: "不可用", needs_review: "待核" })[record.value.safetyReview.node.state], "节点核验原因": record.value.safetyReview.node.reasons.join("；") || "无补充原因" })} /> : <p>尚未提交资源排程核验。</p>}</ListSection>
      <ListSection title="作业记录"><Table dataSource={record.value.occurrences} rowKey="operationId" pagination={false} columns={[
        { title: "动作", key: "action", render: (_, row) => taskEvents[row.action], ...columnRole.compact(96) },
        { title: "发生时间", key: "occurredAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.occurredAt)}</TabularText> },
        { title: "记录时间", key: "recordedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.recordedAt)}</TabularText> },
        { title: "实际成员", dataIndex: "userId", ...columnRole.code(136), render: value => <ShortCode value={value} /> },
        { title: "原依据", dataIndex: "evidence", ...columnRole.primary(200) }
      ]} /></ListSection></>}
    <ListSection title="办理记录"><RecordFacts items={factItems({ "版本": value.revision, "当前企业": enterpriseId,
      ...(value.orderId && { "合同企业": value.enterpriseId }), "经办企业": value.operatorEnterpriseId,
      "创建人": value.createdBy, "创建时间": at(value.createdAt), "更新人": value.updatedBy, "更新时间": at(value.updatedAt) })} /></ListSection>
  </RecordDetailStack>;
}

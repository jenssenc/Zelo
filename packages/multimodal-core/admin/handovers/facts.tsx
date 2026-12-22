/** 详情只呈现原服务事实和版本，既不减算差异，也不将缺样、缺容量或未接硬件显示成通过。 */
import { handoverCommission, isReverseHandoverExecution } from "../../src/handovers/execution-contracts";
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import type { HandoverRecord } from "../../src/handovers/contracts";
import type { CargoMeasurement } from "../../src/transport-plans/contracts";
import { at, conditions, differences, handoverProgress, handoverRole, handoverStatus, modeLabels, processes, taskEvents, unitLabels } from "./shared";
import { ProjectTransferFacts } from "./project-facts";
import { RecordedWeighingFacts } from "./weighing/facts";
import { InspectionMaterialFacts, inspectionMaterialColumns } from "../resource-safety/inspection-materials";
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
    {record.kind === "pickup_handover" && <>
      {record.value.correction && <ListSection title="原节点交接更正"><RecordFacts items={factItems({ "申请人": record.value.correction.requestedBy,
        "申请时间": at(record.value.correction.requestedAt), "申请依据": record.value.correction.requestEvidence,
        "处理": { requested: "待对方确认", rejected: "已拒绝", withdrawn: "已撤回", reversed: "已反向更正" }[record.value.correction.decision],
        "答复人": record.value.correction.decidedBy, "答复时间": at(record.value.correction.decidedAt), "答复依据": record.value.correction.decisionEvidence,
        "申请操作": record.value.correction.requestOperationId, "答复操作": record.value.correction.decisionOperationId, "原反向移动": record.value.correction.movementId })} />
        <Alert type="info" title="原实收和更正分别保留" description="申请、拒绝或撤回不移动货物；双方确认后只冲回尚无下游领用的原实收量。" /></ListSection>}
<ListSection title="节点保管交接"><RecordFacts items={factItems({ "交接节点": refText(record.value.node),
      "实际接收企业": record.value.receiverLegalName, "原接受委托": handoverCommission(record.value.receiverExecution)?.id, "原接回": isReverseHandoverExecution(record.value.receiverExecution) ? record.value.receiverExecution.pickupId : undefined,
      "原计划版本": record.value.receiverExecution.planVersion, "实际交出": at(record.value.occurredAt), "交出办理人": record.value.submittedBy,
      "实际接收": at(record.value.receivedAt), "接收办理人": record.value.decidedBy, "交出操作": record.value.submissionOperationId, "接收或结束操作": record.value.decisionOperationId,
      "保管移动": record.value.movementId, "办理依据": record.value.decisionEvidence ?? record.value.evidence })} /></ListSection>
      <ListSection title="逐来源交出与实收"><Table dataSource={record.value.lines} rowKey="positionId" pagination={false} columns={[
        { title: "原位置", dataIndex: "positionId" }, { title: "交出量", dataIndex: "quantity" }, { title: "货况", render: (_, line) => conditions[line.condition] },
        { title: "实收", render: (_, line) => record.value.accepted.find(row => row.positionId === line.positionId)?.acceptedQuantity ?? "待确认" },
        { title: "差异", render: (_, line) => { const received = record.value.accepted.find(row => row.positionId === line.positionId); return received ? differences[received.difference] : "待确认"; } }
      ]} /></ListSection><Alert type="info" title="保管接续与运输分开" description="双方确认仅转移本次实收量，后续分派、装载和发运按原委托继续办理。" /></>}
    {record.kind === "handover" && <><ListSection title="交出与接收关系"><RecordFacts items={factItems({ "运单": record.value.waybillId, "交出依据运单版本": record.value.waybillRevision,
      "交接节点": refText(record.value.node), ...(record.value.directTarget ? { "直接过驳下段运单": record.value.directTarget.waybillId,
        "下段原版本": record.value.directTarget.revision } : { "原存储预留": record.value.stationStayId }),
      "接收企业": record.value.receiverEnterpriseId, "真实接收方": record.value.receiverLegalName,
      "下一段委托": record.value.receiverCommissionId, "外部接收主体": record.value.receiverPartyId, "实际交出": at(record.value.occurredAt), "提交人": record.value.submittedBy, "提交时间": at(record.value.submittedAt),
      "实际实收": at(record.value.receivedAt), "确认人": record.value.decidedBy, "确认时间": at(record.value.decidedAt), "交出依据": record.value.evidence, "接收依据": record.value.decisionEvidence,
      "原冻结引用": record.value.holdIds.join("、") || "无", "原数量移动": record.value.movementId, "实收位置": record.value.destinationPositionIds.join("、") || "尚未实收", "结果运单版本": record.value.resultWaybillRevision })} /></ListSection>
      <ListSection title="逐行交出与实收"><Table dataSource={record.value.lines} rowKey="positionId" pagination={false} columns={[
        { title: "原位置", dataIndex: "positionId" }, { title: "交出版本", dataIndex: "expectedRevision" }, { title: "交出量", dataIndex: "quantity" }, { title: "交出货况", render: (_, row) => conditions[row.condition] },
        { title: "实际接收量", render: (_, row) => record.value.accepted.find(v => v.positionId === row.positionId)?.acceptedQuantity ?? "尚未确认" },
        { title: "差异判定", render: (_, row) => { const found = record.value.accepted.find(v => v.positionId === row.positionId); return found ? differences[found.difference] : "尚未确认"; } }
      ]} /></ListSection>
      {record.value.lines.map(line => <ListSection key={line.positionId} title={`交出计量 · ${line.positionId}`}><Measurement value={line.measurement} /><p>{line.evidence}</p>{line.containerMarks.length > 0 && <p>原箱封引用：{line.containerMarks.map(mark => `${mark.containerId} / ${mark.seal ?? "无封志"}`).join("；")}</p>}</ListSection>)}
      {record.value.accepted.map(line => <ListSection key={line.positionId} title={`实收计量 · ${line.positionId}`}><Measurement value={line.measurement} /><p>{line.evidence}</p></ListSection>)}
      {record.value.wholeBoxTransfer && <ListSection title="未开箱的整箱交接">
        <p>按原装箱清单交接，箱内未逐件核验。</p>
        {record.value.wholeBoxTransfer.boxes.map(box => <ListSection key={box.container.id} title={`${box.sent.registry} ${box.sent.identifier}`}>
          <RecordFacts items={factItems({ "原箱型": box.containerType, "原TEU": box.teu, "交出所见封志": box.sent.seal ?? "无封志",
            "交出外观": conditions[box.sent.exterior], "交出依据": box.sent.evidence,
            "接收所见封志": box.received ? box.received.seal ?? "无封志" : "待独立核对", "接收外观": box.received ? conditions[box.received.exterior] : "待独立核对",
            "接收依据": box.received?.evidence })} />
          {box.received?.measurement && <Measurement value={box.received.measurement} />}
        </ListSection>)}
      </ListSection>}
      <RecordedWeighingFacts rows={record.value.weighingComparisons ?? []} />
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
      <ListSection title={record.value.materialDraft ? "原样本与材料字段" : "真实样本"}><Table dataSource={record.value.observations} rowKey="code" pagination={false} columns={[{ title: "项目", dataIndex: "code" }, { title: "单位", dataIndex: "unit" },
        { title: "样本", render: (_, row) => row.values.map(v => v ?? "未取得").join("、") }, { title: "依据", dataIndex: "evidence" }, ...inspectionMaterialColumns(record.value.materialDraft)]} /></ListSection>
      <InspectionMaterialFacts material={record.value.materialDraft} />
      <ListSection title="检验判定">{record.value.evaluation ? <><p>{({ passed: "通过", failed: "不通过", needs_review: "待复核" })[record.value.evaluation.outcome]}</p>
        <Table dataSource={record.value.evaluation.findings} rowKey="code" pagination={false} columns={[{ title: "项目", dataIndex: "code" }, { title: "结论", render: (_, row) => ({ passed: "通过", failed: "不通过", needs_review: "待核" })[row.outcome] }, { title: "原因", render: (_, row) => row.reasons.join("；") }]} /></> : <p>草稿尚未形成检验结论。</p>}</ListSection></>}
    {record.kind === "station" && <><ListSection title="经营档案"><RecordFacts items={factItems({ "场站名称": record.value.title, "公共节点": refText(record.value.node), "联系人": record.value.contact,
      "经营依据": record.value.operatingEvidence, "本次依据": record.value.evidence })} /></ListSection>
      <ListSection title="经营窗口"><Table dataSource={record.value.windows} rowKey={row => `${row.from}:${row.until}`} pagination={false} columns={[{ title: "开始", render: (_, row) => at(row.from) }, { title: "结束", render: (_, row) => at(row.until) }]} /></ListSection>
      <ListSection title="存储能力"><Table dataSource={record.value.storage} rowKey="unit" pagination={false} columns={[{ title: "维度", render: (_, row) => unitLabels[row.unit] }, { title: "容量", dataIndex: "quantity" }]} /></ListSection>
      <ListSection title="小时处理能力"><Table dataSource={record.value.handling} rowKey={row => `${row.process}:${row.unit}`} pagination={false} columns={[{ title: "工序", render: (_, row) => processes[row.process] }, { title: "单位", render: (_, row) => unitLabels[row.unit] }, { title: "每小时", dataIndex: "perHour" }]} /></ListSection></>}
    {record.kind === "stay" && <><ListSection title="存储关系"><RecordFacts items={factItems({ "场站": record.value.stationId, "场站依据版本": record.value.stationRevision, "节点": refText(record.value.node), "运单": record.value.waybillId,
      "下一段委托": record.value.receiverCommissionId, "货位": record.value.locationCode, "预留开始": at(record.value.from), "预计离库": at(record.value.until), "实收时间": at(record.value.receivedAt), "实际释放": at(record.value.releasedAt),
      "共同储位原箱": record.value.sharedBox && refText(record.value.sharedBox.container),
      "原交接": record.value.handoverId, "实收位置": record.value.positionIds.join("、") || "尚未实收", "依据": record.value.evidence })} /><Alert type="info" title="预留与实收分别记录" description={record.value.sharedBox ? "同一到达趟次的实体箱只占用一份容量。每票保留自己的实收位置，所有份额实际离库前仍保留共同容量。" : "预计离库时间到达不会自动释放容量；接收确认与实收占用沿同一次原交接提交。"} /></ListSection>
      <ListSection title="预留维度"><Table dataSource={record.value.reservedCapacity} rowKey="unit" pagination={false} columns={[{ title: "维度", render: (_, row) => unitLabels[row.unit] }, { title: "预留量", dataIndex: "quantity" }, { title: "已实测占用", render: (_, row) => record.value.occupiedCapacity.find(v => v.unit === row.unit)?.quantity ?? (record.value.sharedBox && record.value.receivedAt ? "随同箱实收记录" : "尚未实收") }]} /></ListSection></>}
    {record.kind === "task" && <><ListSection title="作业与排程"><RecordFacts items={factItems({ "场站": record.value.stationId, "依据版本": record.value.stationRevision, "存储任务": record.value.stayId, "工序": processes[record.value.process], "单位": unitLabels[record.value.unit],
      "装车运单": record.value.outboundWaybillId, "返工检验": record.value.qualityId, "排程开始": at(record.value.from), "排程结束": at(record.value.until), "优先级": record.value.priority,
      "实际指派成员": record.value.assignedUserIds.join("、"), "设备原版本": record.value.equipment.map(refText).join("；"), "培训原版本": record.value.training.map(refText).join("；"), "前序任务": record.value.predecessorIds.join("、") || "无", "依据": record.value.evidence })} />
      {record.value.scheduleStatus === "overrun" && <Alert type="warning" title="实绩超出原排程" description={record.value.scheduleIssues.join("；")} />}</ListSection>
      <ListSection title={`作业量（${unitLabels[record.value.unit]}）`}><Table dataSource={record.value.lines} rowKey="positionId" pagination={false} columns={[{ title: "原位置", dataIndex: "positionId" }, { title: "依据版本", dataIndex: "expectedRevision" }, { title: "指派量", dataIndex: "quantity" },
        { title: "已记录累计量", render: (_, row) => record.value.completed.find(v => v.positionId === row.positionId)?.quantity ?? "尚无实绩记录" }]} /></ListSection>
      <ListSection title="原安全核验">{record.value.safetyReview ? <RecordFacts items={factItems({ "核验时间": at(record.value.safetyReview.evaluatedAt), "资格版本": record.value.safetyReview.qualifications.map(v => `${v.id} / ${v.revision}`).join("；"), "设备依据": record.value.safetyReview.equipmentEvidence.map(refText).join("；"), "节点状态": ({ eligible: "可用", blocked: "不可用", needs_review: "待核" })[record.value.safetyReview.node.state], "节点核验原因": record.value.safetyReview.node.reasons.join("；") || "无补充原因" })} /> : <p>尚未提交资源排程核验。</p>}</ListSection>
      <ListSection title="作业记录"><Table dataSource={record.value.occurrences} rowKey="operationId" pagination={false} columns={[{ title: "动作", key: "action", render: (_, row) => taskEvents[row.action] }, { title: "发生时间", render: (_, row) => at(row.occurredAt) }, { title: "记录时间", render: (_, row) => at(row.recordedAt) }, { title: "实际成员", dataIndex: "userId" }, { title: "原依据", dataIndex: "evidence" }]} /></ListSection></>}
    {"projectTransfer" in value && value.projectTransfer && <ProjectTransferFacts value={value.projectTransfer} />}
    <ListSection title="办理记录"><RecordFacts items={factItems({ "版本": value.revision, "当前企业": enterpriseId,
      ...(value.orderId && { "合同企业": value.enterpriseId }), "经办企业": value.operatorEnterpriseId,
      "创建人": value.createdBy, "创建时间": at(value.createdAt), "更新人": value.updatedBy, "更新时间": at(value.updatedAt) })} /></ListSection>
  </RecordDetailStack>;
}

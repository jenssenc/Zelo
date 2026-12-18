/** 货物检验按原MM18标准和样本计算；复检只释放同一来源隔离，不推定机械剔除或赔付。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal } from "../billing/decimal";
import { MultimodalError } from "../contracts";
import { evaluateInspection } from "../resource-safety/rules";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive } from "../transport-plans/rules";
import type { HandoversContext } from "./ports";
import { HandoverAction, QualitySchema, SaveQuality, type Quality } from "./contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import { INSPECTION_MATERIAL_DOCUMENT_BINDING, InspectionMaterialDocumentBasis, InspectionMaterialDocumentTarget, inspectionMaterialDocumentBusinessId } from "../resource-safety/material-document-contracts";
import type { HandoverCargoTransactions } from "./ledger";
import { projectInspectionSourceIn } from "./project-quality/source";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { InspectionMaterialDraft } from "../resource-safety/material-contracts";
import { CargoInspectionMaterialPreparation } from "./material-preparation-contracts";

export class HandoverQuality {
  constructor(readonly workflow: HandoversWorkflow, readonly cargo: HandoverCargoTransactions) {}
  private async source(context: HandoversContext, enterpriseId: string, orderId: string, positionId: string) {
    const order = await this.workflow.order(context, orderId);
    if (order.projectScope) return { order, ...await projectInspectionSourceIn(this.workflow, context, enterpriseId, order, positionId) };
    const position = await context.store.transportPlans.get("position", positionId);
    if (!position || position.tenantId !== context.access.tenantId || position.orderId !== order.id || position.enterpriseId !== order.enterpriseId || position.location.kind !== "node") handoverDenied("检验只能读取原合同节点实存货物");
    if (enterpriseId !== order.enterpriseId) {
      const handovers = await context.store.handovers.records(order.id, "handover");
      const received = handovers.find(value => ["confirmed", "correction_requested"].includes(value.state) && value.receiverEnterpriseId === enterpriseId && value.destinationPositionIds.includes(positionId));
      if (!received) handoverDenied("非整单企业仅能检验经原交接获收的货物");
      await this.workflow.receiver(context, order.id, received!.node, enterpriseId, received!.receiverCommissionId);
    }
    return { order, position: position!, project: null, modes: [], receivedAt: null };
  }
  private async standard(context: HandoversContext, quality: Quality) {
    const source = await this.source(context, quality.operatorEnterpriseId, quality.orderId, quality.positionId), { order, position } = source;
    const standard = await context.store.resourceSafety.version(quality.standard), current = await context.store.resourceSafety.get(quality.standard.id);
    const line = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === position.lineId && value.unit === position.unit) : undefined;
    if (!standard || !current || standard.tenantId !== context.access.tenantId || current.tenantId !== context.access.tenantId
      || standard.enterpriseId !== null && standard.enterpriseId !== quality.operatorEnterpriseId || current.activeVersion !== quality.standard.version
      || standard.state !== "active" || standard.data.kind !== "standard" || standard.data.purpose !== "cargo_quality"
      || standard.data.modes.length > 0 && !standard.data.modes.includes(quality.mode)
      || !line || !standard.data.cargoCategories.includes(line.category) || Date.parse(standard.data.validFrom) > Date.parse(quality.performedAt)
      || standard.data.validUntil && Date.parse(standard.data.validUntil) < Date.parse(quality.performedAt)) planConflict("须使用适用本货类、实际检验时间及受权主体的有效原检验标准");
    if (source.project) {
      if (!source.modes.includes(quality.mode) || !source.receivedAt || Date.parse(quality.performedAt) > this.workflow.clock().getTime()
        || Date.parse(quality.performedAt) < Date.parse(source.receivedAt)) planConflict("项目检验方式和采样时间须沿本位置原实际接收事实");
      return { order, position, standard: standard! };
    }
    const movements = await context.store.transportPlans.records(order.id, "movement"), incoming = movements.filter(value => value.to.some(row => row.positionId === position.id));
    const receivedAt = incoming.reduce((latest, value) => Math.max(latest, Date.parse(value.occurredAt)), -Infinity);
    if (!incoming.length || Date.parse(quality.performedAt) > this.workflow.clock().getTime() || Date.parse(quality.performedAt) < receivedAt) planConflict("检验时间须沿原实际接收事实，不用系统补录时间冒充采样时间");
    const received = (await context.store.handovers.records(order.id, "handover")).find(value => ["confirmed", "correction_requested"].includes(value.state) && value.destinationPositionIds.includes(position.id));
    if (received) {
      const task = await this.workflow.waybill(context, received.waybillId); if (task.waybill.mode !== quality.mode) planConflict("检验方式不符原实际入站运单");
    } else {
      const plans = await context.store.transportPlans.records(order.id, "plan");
      if (position.location.kind !== "node" || !plans.some(plan => plan.state === "confirmed" && plan.flows.some(flow => flow.cargo.some(row => row.lineId === position.lineId)
        && plan.segments.some(segment => segment.id === flow.segmentId && segment.mode === quality.mode && position.location.kind === "node"
          && segment.from.id === position.location.node.id && segment.from.version === position.location.node.version)))) planConflict("原计划未提供本位置适用的运输方式");
    }
    return { order, position, standard: standard! };
  }
  /** 文件定位沿真实检验及录入企业；读权沿原办理／合同企业关系，新增文件只在原未确认草稿阶段。 */
  async materialDocumentBasisIn(context: HandoversContext, input: unknown, write: boolean): Promise<InspectionMaterialDocumentBasis> {
    const target = InspectionMaterialDocumentTarget.parse(input), record = await this.workflow.get(context, "quality", target.id);
    if (target.kind !== "cargo" || record.operatorEnterpriseId !== target.recordedEnterpriseId || record.tenantId !== context.access.tenantId)
      return handoverDenied("检验文件须绑定原货物检验与实际录入企业");
    if (write) await this.materialPreparationIn(context, target.recordedEnterpriseId, record.id, record.revision);
    else {
      let allowed = false;
      for (const reader of new Set([record.operatorEnterpriseId, record.enterpriseId])) {
        try { await this.workflow.assertReadIn(context, { kind: "quality", value: record }, reader); allowed = true; break; }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      if (!allowed) return handoverDenied("当前没有该原检验的企业读取关系");
    }
    return InspectionMaterialDocumentBasis.parse({ target, record: { id: record.id, revision: record.revision, state: record.state },
      binding: { ...INSPECTION_MATERIAL_DOCUMENT_BINDING, businessId: inspectionMaterialDocumentBusinessId(target) },
      requiresCurrentFileAuthority: true, requiresCurrentModelUseAuthority: true });
  }
  /** 原待核检验与保管位置均复权；标准仍沿原方式、货类及真实采样时间，不把材料识别当专业评估。 */
  async materialPreparationIn(context: HandoversContext, enterpriseId: string, id: string, expectedRevision: number): Promise<ReturnType<typeof CargoInspectionMaterialPreparation.parse>> {
    await this.workflow.enterprise(context, enterpriseId, "handovers:inspect", true);
    const record = await this.workflow.get(context, "quality", id);
    await this.workflow.assertReadIn(context, { kind: "quality", value: record }, enterpriseId);
    expectPlanRevision(record, expectedRevision);
    if (record.state !== "draft" || record.operatorEnterpriseId !== enterpriseId || record.evaluation !== null) planConflict("只能向本企业原未确认检验草稿填写材料字段");
    const { position, standard } = await this.standard(context, record);
    expectPlanRevision(position, record.positionRevision);
    const reference = { id: position.id, revision: position.revision, lineId: position.lineId, unit: position.unit };
    return CargoInspectionMaterialPreparation.parse({ record, position: reference, standard,
      basisHash: requestFingerprint([record, position, standard]) });
  }
  materialPreparation(principal: CorePrincipal, enterpriseId: string, id: string, expectedRevision: number) {
    return this.workflow.execution.run({ principal, permission: "handovers:inspect", purpose: "business", write: false }, (store, access) =>
      this.materialPreparationIn(this.workflow.context(principal, { store, access }), enterpriseId, id, expectedRevision));
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveQuality.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:inspect", "save_quality", command.id ?? command.positionId, command,
      context => this.saveDraftIn(context, enterpriseId, command));
  }
  /** 原T14核准的结构化材料参加原save_quality；普通保存DTO不接受材料证明，确认／隔离仍另办。 */
  saveMaterial(principal: CorePrincipal, enterpriseId: string, input: unknown, materialInput: unknown) {
    const command = SaveQuality.parse(input), material = InspectionMaterialDraft.parse(materialInput), { workflow } = this;
    if (!command.id) planConflict("材料须选择本企业原检验草稿");
    return workflow.change(principal, enterpriseId, "handovers:inspect", "save_quality", command.id!, { ...command, materialDraft: material }, async context => {
      const basis = await this.materialPreparationIn(context, enterpriseId, command.id!, command.expectedRevision);
      if (material.basisHash !== basis.basisHash || material.template.id !== basis.standard.id || material.template.version !== basis.standard.revision)
        planConflict("原检验草稿、保管位置或模板已变化，请重新核材料");
      const old = basis.record;
      const { observations: _old, ...before } = SaveQuality.parse({ operationId: command.operationId, id: old.id,
        expectedRevision: command.expectedRevision, expectedPositionRevision: old.positionRevision, orderId: old.orderId,
        positionId: old.positionId, quantity: old.quantity, mode: old.mode, standard: old.standard, observations: old.observations,
        performedAt: old.performedAt, performedBy: old.performedBy, evidence: old.evidence,
        previousQualityId: old.previousQualityId, sourceHoldId: old.sourceHoldId });
      const { observations: _next, ...after } = command;
      if (requestFingerprint(before) !== requestFingerprint(after)) planConflict("材料只能填写检验字段，不能改货物、数量、采样人、时间或原隔离");
      return this.saveDraftIn(context, enterpriseId, command, material);
    });
  }
  private async saveDraftIn(context: HandoversContext, enterpriseId: string, command: ReturnType<typeof SaveQuality.parse>, material?: ReturnType<typeof InspectionMaterialDraft.parse>) {
      const { workflow } = this;
      const { order, position } = await this.source(context, enterpriseId, command.orderId, command.positionId); expectPlanRevision(position, command.expectedPositionRevision);
      const previous = command.id ? await workflow.get(context, "quality", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.operatorEnterpriseId !== enterpriseId || previous.positionId !== position.id || previous.orderId !== order.id)) planConflict("只能编辑本企业同份货物的检验草稿");
      positive(command.quantity, position.unit);
      const predecessor = command.previousQualityId ? await workflow.get(context, "quality", command.previousQualityId) : null, stamp = workflow.stamp(context, previous);
      let sourceHoldId = command.sourceHoldId, isolationSourceId = stamp.id, rootQualityId = stamp.id;
      if (predecessor) {
        if (predecessor.state !== "recorded" || predecessor.operatorEnterpriseId !== enterpriseId || predecessor.orderId !== order.id || predecessor.positionId !== position.id || predecessor.evaluation?.outcome === "passed"
          || !predecessor.holdId || compare(decimal(predecessor.quantity), decimal(command.quantity)) !== 0 || Date.parse(command.performedAt) <= Date.parse(predecessor.performedAt)) planConflict("复检须沿未通过的原检验同份隔离量，并保留后续真实采样时间");
        if (sourceHoldId && sourceHoldId !== predecessor.holdId) planConflict("复检不能更换原隔离");
        sourceHoldId = predecessor.holdId; isolationSourceId = predecessor.isolationSourceId; rootQualityId = predecessor.rootQualityId;
      } else if (sourceHoldId) {
        const hold = order.projectScope ? await context.store.transportPlans.projects.get("hold", sourceHoldId) : await context.store.transportPlans.get("hold", sourceHoldId);
        if (!hold || hold.tenantId !== context.access.tenantId || hold.positionId !== position.id || !hold.sourceId || (order.projectScope
          ? !("projectId" in hold) || hold.projectId !== order.projectScope.projectId || hold.contractId !== order.id || hold.responsibleEnterpriseId !== enterpriseId
          : !("orderId" in hold) || hold.orderId !== order.id)) planConflict("只能接续本合同实际保管位置的原交接隔离");
        const handover = await workflow.get(context, "handover", hold!.sourceId!);
        if (!["confirmed", "correction_requested"].includes(handover.state) || handover.receiverEnterpriseId !== enterpriseId || !handover.destinationPositionIds.includes(position.id) || !handover.holdIds.includes(sourceHoldId)) handoverDenied("货物隔离不是本接收方的原交接结果");
        if (order.projectScope && (handover.reverseTransfer?.receiver.orderId ?? handover.projectTransfer?.receiver.orderId) !== order.id) handoverDenied("项目隔离不属于本接收合同");
        isolationSourceId = hold!.sourceId!;
      }
      const value = QualitySchema.parse({ ...stamp, enterpriseId: order.enterpriseId, operatorEnterpriseId: enterpriseId, orderId: order.id, state: "draft",
        positionId: position.id, positionRevision: position.revision, quantity: command.quantity, mode: command.mode, standard: command.standard, observations: command.observations,
        performedAt: command.performedAt, performedBy: command.performedBy, evidence: command.evidence, previousQualityId: command.previousQualityId,
        rootQualityId, sourceHoldId, isolationSourceId, evaluation: null, holdId: null, recordedAt: null, isolation: "not_evaluated", externalConnection: "not_connected",
        ...(material ? { materialDraft: material } : {}) });
      await this.standard(context, value); await context.store.handovers.save({ kind: "quality", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_quality", { kind: "quality", value });
  }
  record(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandoverAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:inspect", "record_quality", id, command, async context => {
      const previous = await workflow.get(context, "quality", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft" || previous.operatorEnterpriseId !== enterpriseId) handoverDenied("只能确认本企业的原检验草稿");
      const { order, standard } = await this.standard(context, previous), siblings = await context.store.handovers.records(order.id, "quality");
      if (previous.previousQualityId && siblings.some(value => value.state === "recorded" && value.previousQualityId === previous.previousQualityId)) planConflict("原检验已有后继复检，不能并行释放同份隔离");
      if (!previous.previousQualityId && previous.sourceHoldId && siblings.some(value => value.state === "recorded" && value.sourceHoldId === previous.sourceHoldId)) planConflict("该份原隔离已有检验记录，后续须沿原检验复检链办理");
      const evaluation = evaluateInspection(standard.data, previous.observations);
      if (previous.sourceHoldId && evaluation.outcome === "passed") await workflow.enterprise(context, enterpriseId, "handovers:confirm", true);
      const holdId = await this.cargo.inspectIn(context, order, previous, evaluation.outcome === "passed");
      const value: Quality = { ...previous, ...workflow.stamp(context, previous), state: "recorded", evaluation, holdId, recordedAt: workflow.clock().toISOString(),
        evidence: command.evidence, isolation: evaluation.outcome !== "passed" ? "logical_hold" : previous.sourceHoldId ? "released_after_recheck" : "not_required" };
      await context.store.handovers.save({ kind: "quality", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "record_quality", { kind: "quality", value });
      await workflow.event(context, receipt, "cargo_quality_recorded", { kind: "quality", value }, command.evidence); return receipt;
    });
  }
}

/** 双磅在原交接事务内核文件、发生时间及原合同；只补原交接快照，不另建货物、损失或操作账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { compare, decimal, exact } from "../../billing/decimal";
import { Id } from "../../enterprise-contracts";
import { orderMeasurementTolerance } from "../../orders/measurement-tolerances";
import type { CargoMeasurement } from "../../transport-plans/contracts";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import type { Handover, HandoverAcceptedLine, SaveHandover } from "../contracts";
import type { HandoversWorkflow } from "../context";
import type { HandoverCargoTransactions } from "../ledger";
import type { HandoversContext } from "../ports";
import { HandoverWeighingComparison, HandoverWeighingPreview, OriginWeighingTicket, WeighingDocumentLocator, WeighingDocumentStatus,
  type WeighingComparison } from "./contracts";
import { PreviewHandoverWeighing } from "./preview-contracts";
import { compareWeighingTickets } from "./rules";

type SaveLines = z.infer<typeof SaveHandover>["lines"];
export class HandoverWeighings {
  constructor(readonly workflow: HandoversWorkflow, readonly cargo: HandoverCargoTransactions) {}
  private complete(measurement: CargoMeasurement) {
    if (measurement.gross === null || measurement.tare === null || measurement.net === null) planConflict("双磅登记须分别提供原毛重、皮重及净重，不能用缺项或零替代");
  }
  private async sourceIn(context: HandoversContext, handover: Handover) {
    const source = await this.workflow.waybill(context, handover.waybillId), facts = await this.workflow.cargoFacts(context, handover.orderId);
    if (source.order.id !== handover.orderId || source.waybill.operatorEnterpriseId !== handover.operatorEnterpriseId
      || source.segment.to.id !== handover.node.id || source.segment.to.version !== handover.node.version) planConflict("双磅必须沿本交接的原运单、交出企业及到达节点");
    return { ...source, facts };
  }
  private locator(handover: Handover, positionId: string, lineId: string, stage: "origin" | "arrival", receiptFileId?: string): WeighingDocumentLocator {
    return WeighingDocumentLocator.parse({ tenantId: handover.tenantId, orderId: handover.orderId, handoverId: handover.id, waybillId: handover.waybillId,
      positionId, lineId, stage, recordedEnterpriseId: stage === "origin" ? handover.operatorEnterpriseId : handover.receiverEnterpriseId,
      receiptFileId: receiptFileId ?? null });
  }
  private async documentIn(context: HandoversContext, handover: Handover, locator: WeighingDocumentLocator, original?: OriginWeighingTicket): Promise<WeighingDocumentStatus> {
    const missing = (status: "not_connected" | "unavailable", evidence: string) => WeighingDocumentStatus.parse({ locator, status, proof: null, evidence });
    if (!locator.receiptFileId) return missing("unavailable", "原历史或本次输入没有本阶段磅单文件引用，说明文字不能替代原件");
    if (!this.workflow.dependencies.weighingDocuments) return missing("not_connected", "原交接磅单文件场景与同事务读取参加者尚未接入");
    const value = WeighingDocumentStatus.parse(await this.workflow.dependencies.weighingDocuments.readIn(context, handover, locator));
    if (JSON.stringify(value.locator) !== JSON.stringify(locator)) planConflict("原磅单文件参加者返回了其他交接、位置、阶段或录入企业");
    if (value.status !== "available") {
      if (value.proof !== null) planConflict("不可用的磅单文件不能携带成功摘要");
      return value;
    }
    if (!value.proof || value.proof.fileId !== locator.receiptFileId) planConflict("原磅单文件引用与实际内容摘要不一致");
    if (original && JSON.stringify(value.proof) !== JSON.stringify(original.document)) return missing("unavailable", "原发磅单内容或版本已变化，不能用当前文件冒充已提交快照");
    return value;
  }
  private available(value: WeighingDocumentStatus) {
    if (value.status !== "available" || !value.proof) planConflict(value.evidence);
    return value.proof;
  }
  private disposition(comparison: WeighingComparison, unit: string, offered: string, accepted: string) {
    const shortage = compare(decimal(accepted), decimal(offered)) < 0,
      discrepancy = comparison.netDifferenceKg !== null && comparison.netDifferenceKg !== "0";
    if (discrepancy && comparison.assessment !== "within_contract_tolerance" && (!['kg', 'tonne'].includes(unit) || !shortage)) return "requires_destination_review" as const;
    return shortage ? "original_shortage_hold" as const : "none" as const;
  }
  async originsIn(context: HandoversContext, handover: Handover, inputs: SaveLines): Promise<Handover["lines"]> {
    if (!inputs.some(line => line.originWeighing)) return handover.lines;
    if (!await context.store.handovers.get("handover", handover.id)) planConflict("请先保存本交接草稿，再沿原交接文件场景登记原发磅单");
    if (new Set(inputs.map(line => line.positionId)).size !== inputs.length) planConflict("原发磅单不能重复引用同一交出位置");
    const source = await this.sourceIn(context, handover), result: Handover["lines"] = [];
    if (!source.waybill.departedAt) planConflict("原发磅单须有本运单真实起运时间");
    for (const line of handover.lines) {
      const input = inputs.find(value => value.positionId === line.positionId)?.originWeighing;
      if (!input) { result.push(line); continue; }
      const position = source.facts.positions.find(value => value.id === line.positionId);
      if (!position) planConflict("原发磅单货物不属于本交接原位置");
      this.complete(input.measurement); this.cargo.measure(position, line.quantity, input.measurement, source.waybill.departedAt);
      compareWeighingTickets(position.lineId, input.measurement, input.measurement, orderMeasurementTolerance(source.order, position.lineId));
      const document = this.available(await this.documentIn(context, handover, this.locator(handover, position.id, position.lineId, "origin", input.receiptFileId)));
      result.push({ ...line, originWeighing: OriginWeighingTicket.parse({ ...input, document }) });
    }
    return result;
  }
  async assertOriginsIn(context: HandoversContext, handover: Handover) {
    if (!handover.lines.some(line => line.originWeighing)) return;
    const source = await this.sourceIn(context, handover);
    if (!source.waybill.departedAt) planConflict("本交接缺少原实际起运时间");
    for (const line of handover.lines) {
      if (!line.originWeighing) continue;
      const position = source.facts.positions.find(value => value.id === line.positionId);
      if (!position) planConflict("原发磅单位置已无法核对");
      this.complete(line.originWeighing.measurement); this.cargo.measure(position, line.quantity, line.originWeighing.measurement, source.waybill.departedAt);
      this.available(await this.documentIn(context, handover, this.locator(handover, position.id, position.lineId, "origin", line.originWeighing.receiptFileId), line.originWeighing));
    }
  }
  async comparisonsIn(context: HandoversContext, handover: Handover, accepted: HandoverAcceptedLine[], receivedAt: string): Promise<HandoverWeighingComparison[]> {
    if (!handover.lines.some(line => line.originWeighing)) {
      if (accepted.some(line => line.receiptFileId)) planConflict("复磅原件须关联本行已提交的原发磅单，不能自行补造交出方原件");
      return [];
    }
    await this.assertOriginsIn(context, handover);
    const source = await this.sourceIn(context, handover), result: HandoverWeighingComparison[] = [];
    for (const actual of accepted) if (actual.receiptFileId && !handover.lines.find(line => line.positionId === actual.positionId)?.originWeighing) planConflict("复磅文件不属于本行已提交的原发来源");
    for (const line of handover.lines) {
      if (!line.originWeighing) continue;
      const actual = accepted.find(value => value.positionId === line.positionId), position = source.facts.positions.find(value => value.id === line.positionId);
      if (!actual || !position || !actual.receiptFileId) planConflict("逐行接收须提供本次到站复磅原件，不能遗漏原发关联");
      this.complete(actual.measurement); this.cargo.measure(position, actual.acceptedQuantity, actual.measurement, receivedAt);
      if (!source.waybill.arrivedAt || Date.parse(actual.measurement.measuredAt) < Date.parse(source.waybill.arrivedAt)) planConflict("到站复磅须在本运单实际到达后发生");
      const comparison = compareWeighingTickets(position.lineId, line.originWeighing.measurement, actual.measurement, orderMeasurementTolerance(source.order, position.lineId)),
        disposition = this.disposition(comparison, position.unit, line.quantity, actual.acceptedQuantity);
      // 原质量分支负责节点冻结；不按质量差额比例把件数／箱数改成虚构短少量。
      if (disposition === "requires_destination_review" && !["needs_review", "damage"].includes(actual.difference)) planConflict("本行双磅超差或容差待核，须明确按待复核或破损隔离实收量");
      const document = this.available(await this.documentIn(context, handover, this.locator(handover, position.id, position.lineId, "arrival", actual.receiptFileId)));
      result.push(HandoverWeighingComparison.parse({ positionId: position.id, lineId: position.lineId, origin: line.originWeighing,
        arrival: { measurement: actual.measurement, receiptFileId: actual.receiptFileId, document }, comparison, disposition }));
    }
    return result;
  }
  private async previewIn(context: HandoversContext, handover: Handover, accepted: HandoverAcceptedLine[]): Promise<HandoverWeighingPreview> {
    const source = await this.sourceIn(context, handover), rows: HandoverWeighingPreview["rows"] = [];
    for (const line of handover.lines) {
      const position = source.facts.positions.find(value => value.id === line.positionId), actual = accepted.find(value => value.positionId === line.positionId),
        historical = handover.weighingComparisons?.find(value => value.positionId === line.positionId);
      if (!position) planConflict("原双磅位置不存在，不能按其他货物补充来源");
      const origin = line.originWeighing ?? null, comparison = historical?.comparison ?? (origin && actual
        ? compareWeighingTickets(position.lineId, origin.measurement, actual.measurement, orderMeasurementTolerance(source.order, position.lineId)) : null);
      rows.push({ positionId: position.id, lineId: position.lineId, title: source.waybill.cargo.find(value => value.lineId === position.lineId)?.title
        ?? (source.order.payload.kind === "transport" ? source.order.payload.cargo.find(value => value.lineId === position.lineId)?.title : undefined) ?? position.lineId,
        unit: position.unit, offeredQuantity: line.quantity, origin, arrival: actual?.receiptFileId ? { measurement: actual.measurement, receiptFileId: actual.receiptFileId } : null,
        originDocument: await this.documentIn(context, handover, this.locator(handover, position.id, position.lineId, "origin", origin?.receiptFileId), origin ?? undefined),
        arrivalDocument: await this.documentIn(context, handover, this.locator(handover, position.id, position.lineId, "arrival", actual?.receiptFileId), historical?.arrival),
        comparison, disposition: historical?.disposition ?? (comparison && actual ? this.disposition(comparison, position.unit, line.quantity, actual.acceptedQuantity) : "not_evaluated") });
    }
    return HandoverWeighingPreview.parse({ source: { handoverId: handover.id, handoverRevision: handover.revision, orderId: source.order.id, orderRevision: source.order.revision,
      waybillId: source.waybill.id, waybillRevision: source.waybill.revision, from: source.segment.from, to: source.segment.to,
      departedAt: source.waybill.departedAt, arrivedAt: source.waybill.arrivedAt }, rows, businessEffect: "read_original_weighing_only" });
  }
  private read(principal: CorePrincipal, enterpriseId: string, id: string, input?: unknown) {
    Id.parse(id); const command = input === undefined ? undefined : PreviewHandoverWeighing.parse(input);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false, startsNewBusiness: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), handover = await this.workflow.get(context, "handover", id);
      await this.workflow.assertReadIn(context, { kind: "handover", value: handover }, enterpriseId);
      if (command) {
        expectPlanRevision(handover, command.expectedRevision);
        if (handover.state !== "submitted" || handover.receiverEnterpriseId !== enterpriseId) planConflict("本次复磅预览只沿原接收方待确认交接");
        if (command.lines.length !== handover.lines.length || new Set(command.lines.map(line => line.positionId)).size !== command.lines.length
          || command.lines.some(line => !handover.lines.some(original => original.positionId === line.positionId))) planConflict("复磅预览须逐项匹配原交出位置，不得遗漏或借用其他货物");
      }
      const result = await this.previewIn(context, handover, command?.lines ?? handover.accepted);
      await this.workflow.assertReadIn(context, { kind: "handover", value: handover }, enterpriseId); return result;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, id); }
  preview(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.read(principal, enterpriseId, id, input); }
}

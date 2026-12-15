/** 异常申请、客户确认与实际处置分别留原版本；不裁定责任，不在本模块计赔款或创建财务账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive } from "../transport-plans/rules";
import { WaybillSchema } from "../waybills/contracts";
import { DecideDisposition, DeliverySchema, DispositionSchema, ExceptionAction, ExceptionsReceiptLookup, ExecuteDisposition, IncidentSchema, isReversePickupKind, ProposeDisposition, ReportIncident, ReportOperatorIncident,
  type ExceptionRecord } from "./contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext } from "./ports";
import type { ReverseTransportArrangements } from "./reverse-arrangements";
import { assertOriginReturnIn } from "./origin-return-source";
import { dispositionReplacementIn } from "./disposition-supersession";
import { NonCollectionSupervision } from "./non-collection-supervision";
import { uncollectedCustodian, uncollectedCustodyWorkIn, uncollectedReportIn } from "./uncollected-reverse-source";

export class IncidentTransactions {
  readonly supervision: NonCollectionSupervision;
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions, readonly reverseArrangements?: ReverseTransportArrangements) {
    this.supervision = new NonCollectionSupervision(workflow, cargo);
  }
  async sourceIn(context: ExceptionsContext, enterpriseId: string | null, command: { orderId: string; waybillId: string | null }, write = false) {
    const order = await this.workflow.order(context, command.orderId);
    if (!enterpriseId) await this.workflow.customer(context, order, write);
    else {
      await this.workflow.enterprise(context, enterpriseId, write ? "exceptions:manage" : "exceptions:read", write);
      if (enterpriseId !== order.enterpriseId && !command.waybillId) exceptionDenied("受托企业报异常须定位本企业原运单");
    }
    const scope = command.waybillId ? await this.workflow.waybill(context, command.waybillId) : null;
    if (scope && (scope.order.id !== order.id || enterpriseId && ![order.enterpriseId, scope.waybill.operatorEnterpriseId].includes(enterpriseId)))
      exceptionDenied("该异常不属于本方原运输段");
    return { order, waybill: scope?.waybill ?? null, operatorEnterpriseId: scope?.waybill.operatorEnterpriseId ?? order.enterpriseId };
  }
  /** 草稿提交与普通报告共用同事务事实建立；调用方只产生一次原收据/事件，不另起change。 */
  async recordIn(context: ExceptionsContext, enterpriseId: string | null, command: z.infer<typeof ReportIncident>) {
    const { order, operatorEnterpriseId } = await this.sourceIn(context, enterpriseId, command, true);
    if (Date.parse(command.occurredAt) > this.workflow.clock().getTime()) planConflict("异常实际时间不能在未来");
    const { operationId: _operation, ...fields } = command;
    const value = IncidentSchema.parse({ ...fields, ...this.workflow.stamp(context, order, operatorEnterpriseId), state: "open", deliveryId: null,
      affected: [], resolutionIds: [], resolvedAt: null, resolutionEvidence: null, liability: "undetermined" });
    await context.store.exceptions.save({ kind: "incident", value }, 0); return { order, value };
  }
  report(principal: CorePrincipal, enterpriseId: string | null, input: unknown) {
    const command: z.infer<typeof ReportOperatorIncident> = enterpriseId ? ReportOperatorIncident.parse(input) : ReportIncident.parse(input),
      permission = enterpriseId ? "exceptions:manage" : "orders:self";
    return this.workflow.change(principal, enterpriseId, permission, "report_incident", command.orderId, command, async context => {
      if (enterpriseId && command.nonCollection) return this.recordNonCollectionIn(context, enterpriseId, command, command.nonCollection);
      const { order, value } = await this.recordIn(context, enterpriseId, command);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "report_incident", [{ kind: "incident", value }]);
      await this.workflow.event(context, receipt, "incident_reported", command.evidence); return receipt;
    });
  }
  /** 未提货结束这次待签，把原待签冻结转给后续异常办理；不登记实收或更换保管方。 */
  private async recordNonCollectionIn(context: ExceptionsContext, enterpriseId: string, command: z.infer<typeof ReportIncident>,
    source: NonNullable<z.infer<typeof ReportOperatorIncident>["nonCollection"]>) {
    await this.workflow.enterprise(context, enterpriseId, "exceptions:manage", true);
    const previous = await this.workflow.get(context, "delivery", source.deliveryId);
    expectPlanRevision(previous, source.expectedDeliveryRevision);
    const { order, waybill, plan } = await this.workflow.finalWaybill(context, previous.waybillId);
    if (![order.enterpriseId, waybill.operatorEnterpriseId].includes(enterpriseId)) exceptionDenied("本企业不是该批交付的责任方或实际承运方");
    if (command.category !== "delay" || command.orderId !== order.id || command.waybillId !== waybill.id
      || previous.state !== "offered" || previous.proxy || previous.signature || previous.actual.length || previous.movementId || previous.deliveredPositionIds.length
      || previous.orderId !== order.id || previous.enterpriseId !== order.enterpriseId || previous.customerUserId !== order.customerUserId
      || previous.operatorEnterpriseId !== waybill.operatorEnterpriseId || previous.projectId !== order.projectScope?.projectId || previous.planId !== plan.id
      || previous.node.id !== waybill.receiver.node?.id || previous.node.version !== waybill.receiver.node?.version
      || JSON.stringify(previous.projectExecution) !== JSON.stringify(waybill.projectExecution))
      planConflict("未提货须对应本合同末段的准确未签收批次");
    const arrivedAt = waybill.arrivedAt!, started = Date.parse(source.waitingSince), occurred = Date.parse(command.occurredAt);
    if (started < Date.parse(arrivedAt) || occurred < started || occurred < Date.parse(previous.occurredAt) || occurred > this.workflow.clock().getTime())
      planConflict("等待须从实际到达后开始，登记时间不能早于待签批次或晚于当前时间");
    const stamp = this.workflow.stamp(context, order, waybill.operatorEnterpriseId), affected = await this.cargo.retainUncollectedIn(context, order, previous, stamp.id, command.evidence);
    const { deliveryId, expectedDeliveryRevision, ...observed } = source;
    const incident = IncidentSchema.parse({ ...stamp, category: command.category, state: "open", deliveryId, waybillId: waybill.id, occurredAt: command.occurredAt,
      description: command.description, evidence: command.evidence, nonCollection: { ...observed, offerRevision: expectedDeliveryRevision,
        waybillRevision: waybill.revision, arrivedAt, node: previous.node, reportOperationId: command.operationId }, affected, resolutionIds: [], resolvedAt: null, resolutionEvidence: null, liability: "undetermined" });
    const delivery = DeliverySchema.parse({ ...previous, ...this.workflow.stamp(context, order, waybill.operatorEnterpriseId, previous),
      state: "cancelled", nonCollectionIncidentId: incident.id, cancelledAt: stamp.createdAt, cancelEvidence: command.evidence });
    const records: ExceptionRecord[] = [{ kind: "incident", value: incident }, { kind: "delivery", value: delivery }];
    for (const record of records) await context.store.exceptions.save(record, record.value.revision - 1);
    const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "report_incident", records);
    await this.workflow.event(context, receipt, "incident_reported", command.evidence); return receipt;
  }
  propose(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ProposeDisposition.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "propose_disposition", command.incidentId, command, async context => {
      const incident = await this.workflow.get(context, "incident", command.incidentId), order = await this.workflow.order(context, incident.orderId); expectPlanRevision(incident, command.expectedIncidentRevision);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true);
      if (incident.state !== "open" || new Set(command.lines.map(value => value.positionId)).size !== command.lines.length) planConflict("只能对未完异常逐一提出互不重复的原位置处置");
      const facts = await this.cargo.facts(context, order);
      for (const line of command.lines) {
        const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
        if (!position || compare(positive(line.quantity, position.unit), decimal(position.quantity)) > 0) planConflict("处置量须来自原合同真实位置");
        // 实际接回后的量已转到逆向后继位置；最终退回在下方核原接回及全链来源，不能再要求旧位置ID相同。
        if (!(command.kind === "confirmed_return" && command.reversePickupDispositionId) && incident.affected.length
          && !incident.affected.some(value => value.positionId === line.positionId && compare(decimal(line.quantity), decimal(value.quantity)) <= 0)) planConflict("处置不得扩大本异常所涉货物量");
        if (line.holdId && !facts.holds.some(value => value.id === line.holdId && value.positionId === position.id && value.sourceId === incident.id
          && value.state === "frozen" && compare(decimal(value.quantity), decimal(line.quantity)) === 0)) planConflict("处置冻结须属于本异常完整原量");
        if (command.kind === "reverse_delivery" && position.location.kind !== "delivered") planConflict("已签收退回须定位原已交付分配");
        if (command.kind === "release" && !line.holdId) planConflict("解除异常须明确本异常原冻结");
      }
      if (command.kind === "reverse_delivery" && (incident.category !== "return" || !command.node)) planConflict("已交付逆向须有退回异常及真实重收节点");
      if (command.kind === "reverse_uncollected" && (!incident.nonCollection || !command.node || !command.reverseArrangement || command.lines.some(line => !line.holdId)))
        planConflict("未交付退运须沿原未提货报告、准确冻结、原到站节点和正式退运安排");
      if (command.kind === "confirmed_return") {
        const pickup = incident.nonCollection && command.reversePickupDispositionId
          ? await this.workflow.get(context, "disposition", command.reversePickupDispositionId) : null;
        if (incident.category !== "return" && (pickup?.kind !== "reverse_uncollected" || pickup.incidentId !== incident.id)
          || !command.reversePlanId || !command.reverseWaybillId || !command.node) planConflict("确认退回须有原退运异常、逆向计划、运单及实到节点");
      }
      if (!isReversePickupKind(command.kind) && command.reverseArrangement || command.kind !== "confirmed_return" && command.reversePickupDispositionId)
        planConflict("逆向安排和接回来源不能混入其他数量处置");
      if (command.kind === "reverse_delivery" && !command.reverseArrangement && !this.workflow.dependencies.reverseTransport)
        planConflict("须先落实原签收来源、逆向路径、承运企业、费用承担和最终接收人");
      if (command.reverseArrangement && (command.reversePlanId || command.reverseWaybillId || !this.reverseArrangements))
        planConflict("本次先确认独立逆向安排，不得借未实际建立的计划或运单证明接回");
      if (command.kind === "confirmed_loss" && !["shortage", "loss", "damage"].includes(incident.category)) planConflict("确认灭失须有相符的损失调查依据，不能把拒收计为灭失");
      if (command.kind === "origin_return") {
        if (incident.category !== "return") return planConflict("起点实际退还须沿原退回异常");
        await assertOriginReturnIn(this.workflow, this.cargo, context, order, command);
      }
      if (command.supersedes) await dispositionReplacementIn(this.workflow, context, order, command, command.supersedes);
      const { operationId: _operation, expectedIncidentRevision: _revision, reverseArrangement: preparation, ...fields } = command;
      const stamp = this.workflow.stamp(context, order, order.enterpriseId),
        reverseArrangement = preparation ? await this.reverseArrangements!.prepareIn(context, order, command.lines, command.node!, preparation, stamp.createdAt,
          command.kind === "reverse_uncollected" ? incident.id : undefined) : undefined;
      const value = DispositionSchema.parse({ ...fields, ...stamp, state: "proposed",
        ...(reverseArrangement ? { reverseArrangement } : {}), customerDecision: null, occurredAt: null, movementId: null,
        targetPositionIds: [], executionEvidence: null, counterpartyReceipt: null, withdrawal: null, supersededBy: null });
      if (command.kind === "confirmed_return" && command.reversePickupDispositionId)
        await this.reverseArrangements!.assertReturnProposalIn(context, value);
      const updated = { ...incident, ...this.workflow.stamp(context, order, incident.operatorEnterpriseId, incident), resolutionIds: [...incident.resolutionIds, value.id] };
      const records: ExceptionRecord[] = [{ kind: "disposition", value }, { kind: "incident", value: updated }];
      for (const record of records) await context.store.exceptions.save(record, record.value.revision - 1);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "propose_disposition", records);
      await this.workflow.event(context, receipt, "disposition_proposed", command.evidence); return receipt;
    });
  }
  /** 原提案指纹包含同批来源与接续引用；结果缺失只返回待核，不凭当前版本重提或生成另一操作号。 */
  observeProposal(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ProposeDisposition.parse(input);
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "original_receipt", startsNewBusiness: false, write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access });
      await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const result = await this.workflow.observeIn(context, enterpriseId, "exceptions:confirm", "propose_disposition", command.incidentId, command);
      return ExceptionsReceiptLookup.parse(result.status === "recorded" ? result : { status: "unavailable" });
    });
  }
  withdraw(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ExceptionAction.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "withdraw_disposition", id, command, async context => {
      const previous = await this.workflow.get(context, "disposition", id), order = await this.workflow.order(context, previous.orderId);
      expectPlanRevision(previous, command.expectedRevision);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true);
      // 来源或窗口变化时允许收回未确认提案；已接受方案须走双方变更，不能借撤回抹掉确认或实物事实。
      if (previous.state !== "proposed" || previous.customerDecision || previous.withdrawal || previous.movementId || previous.occurredAt
        || previous.targetPositionIds.length || previous.executionEvidence || previous.counterpartyReceipt)
        planConflict("仅可撤回尚未由客户决定且没有实际数量结果的原处置提案");
      const stamp = this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), value = DispositionSchema.parse({ ...previous, ...stamp,
        state: "withdrawn", withdrawal: { by: context.access.userId, at: stamp.updatedAt, evidence: command.evidence } });
      await context.store.exceptions.save({ kind: "disposition", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "withdraw_disposition", [{ kind: "disposition", value }]);
      await this.workflow.event(context, receipt, "disposition_withdrawn", command.evidence); return receipt;
    });
  }
  decide(principal: CorePrincipal, id: string, input: unknown) {
    const command = DecideDisposition.parse(input);
    return this.workflow.change(principal, null, "orders:self", "decide_disposition", id, command, async context => {
      const previous = await this.workflow.get(context, "disposition", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      await this.workflow.customer(context, order, true);
      if (previous.state !== "proposed") planConflict("原处置方案已确认或执行，不能重复决定");
      const incident = await this.workflow.get(context, "incident", previous.incidentId); if (incident.state !== "open") planConflict("原异常已办结");
      if (command.decision === "accept" && previous.reverseArrangement) {
        if (!this.reverseArrangements) planConflict("原逆向安排来源尚未接通");
        const arrangement = await this.reverseArrangements!.assertCurrentIn(context, previous);
        if (arrangement.flows.filter(flow => !flow.sources.length).some(flow => Date.parse(arrangement.segments.find(segment => segment.id === flow.segmentId)!.departureUntil) < this.workflow.clock().getTime()))
          planConflict("原逆向起运窗口已过，须重新确认实际安排");
      }
      const replacement = command.decision === "accept" && previous.supersedes
        ? await dispositionReplacementIn(this.workflow, context, order, previous, previous.supersedes) : null;
      const stamp = this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), value = DispositionSchema.parse({ ...previous, ...stamp,
        state: command.decision === "accept" ? "accepted" : "rejected", customerDecision: { decision: command.decision, userId: context.access.userId,
          decidedAt: stamp.updatedAt, evidence: command.evidence, operationId: command.operationId } });
      await context.store.exceptions.save({ kind: "disposition", value }, previous.revision);
      const records: ExceptionRecord[] = [{ kind: "disposition", value }];
      if (replacement) {
        const replaced = DispositionSchema.parse({ ...replacement, ...this.workflow.stamp(context, order, replacement.operatorEnterpriseId, replacement), state: "superseded",
          supersededBy: { id: value.id, revision: value.revision, operationId: command.operationId, by: context.access.userId,
            at: stamp.updatedAt, evidence: command.evidence } });
        await context.store.exceptions.save({ kind: "disposition", value: replaced }, replacement.revision); records.push({ kind: "disposition", value: replaced });
      }
      const receipt = this.workflow.result(context, order, null, command.operationId, "decide_disposition", records);
      await this.workflow.event(context, receipt, "disposition_decided", command.evidence); return receipt;
    });
  }
  execute(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.executeAction(principal, enterpriseId, id, input, "execute_disposition");
  }
  uncollectedWork(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business", write: false }, (store, access) =>
      uncollectedCustodyWorkIn(this.workflow.context(principal, { store, access }), this.workflow, this.cargo, enterpriseId, id));
  }
  executeUncollectedUnload(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.executeAction(principal, enterpriseId, id, input, "execute_uncollected_unload");
  }
  private executeAction(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown,
    action: "execute_disposition" | "execute_uncollected_unload") {
    const command = ExecuteDisposition.parse(input), delegated = action === "execute_uncollected_unload";
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", action, id, command, async context => {
      const previous = await this.workflow.get(context, "disposition", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      const origin = uncollectedCustodian(previous);
      if (delegated) {
        if (!origin || enterpriseId === order.enterpriseId || origin.custodianEnterpriseId !== enterpriseId)
          return exceptionDenied("只有原实际受托保管企业可登记本批退运卸货");
        const report = await uncollectedReportIn(context, this.workflow, order, previous.incidentId);
        if (report.custodianEnterpriseId !== enterpriseId || report.waybill.id !== origin.waybillId)
          return exceptionDenied("受托卸货不属于本企业原运单保管范围");
      } else {
        await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true);
        if (origin && origin.custodianEnterpriseId !== enterpriseId)
          return exceptionDenied("原合同企业不能代实际受托保管企业登记卸货");
      }
      const incident = await this.workflow.get(context, "incident", previous.incidentId);
      if (previous.kind === "confirmed_return") return planConflict("最终退回须由实际保管企业交出、原货主确认实收，企业不得单方代确认");
      if (previous.kind === "origin_return") return planConflict("起点退还须由原货主本人确认实际收回，企业不得代确认");
      if (previous.state !== "accepted" || !previous.customerDecision || previous.customerDecision.decision !== "accept" || incident.state !== "open") planConflict("原处置须先由原客户确认，且异常尚未办结");
      if (Date.parse(command.occurredAt) > this.workflow.clock().getTime() || Date.parse(command.occurredAt) < Date.parse(incident.occurredAt)) planConflict("处置实际时间不符");
      if (previous.kind !== "reverse_uncollected" && command.uncollectedUnloadMeasurements)
        planConflict("未提货实际卸货计量不能混入其他处置");
      if (isReversePickupKind(previous.kind)) {
        const proof = command.counterpartyReceipt;
        if (!proof || Date.parse(proof.signedAt) !== Date.parse(command.occurredAt)) planConflict("实际重收或退回须有相同时点的对方签署、身份及交货原件");
      } else if (command.counterpartyReceipt) planConflict("本处置不是逆向交货，不能混入收货签署");
      if (previous.kind === "reverse_uncollected") {
        const decision = previous.customerDecision, approval = decision?.operationId && await context.store.exceptions.operation(decision.operationId);
        if (!this.reverseArrangements || !decision?.operationId || !approval || approval.status !== "recorded"
          || approval.receipt.action !== "decide_disposition" || approval.receipt.actorEnterpriseId !== null
          || approval.receipt.actorId !== order.customerUserId || approval.receipt.orderId !== order.id
          || !approval.receipt.records.some(row => row.kind === "disposition" && row.id === previous.id && row.revision === previous.revision && row.state === "accepted"))
          return planConflict("现场卸货须有原货主已接受退运方案的准确收据");
        await this.workflow.assertReceiptFactsIn(context, approval.receipt);
        await this.reverseArrangements.assertPickupIn(context, previous, command.occurredAt, command.counterpartyReceipt!);
      }
      if (previous.kind === "reverse_delivery") {
        const reverse = previous.reverseArrangement ? this.reverseArrangements : this.workflow.dependencies.reverseTransport;
        if (!reverse?.assertPickupIn) planConflict("原逆向安排和实际接回绑定尚未接通，不能仅凭退回申请或签署减少净交付");
        await reverse!.assertPickupIn(context, previous, command.occurredAt, command.counterpartyReceipt!);
        // 原正式安排核齐后，同一份已交付货物仍只能在其原交付节点实际收回。
        const facts = await this.cargo.facts(context, order);
        for (const line of previous.lines) {
          const position = facts.positions.find(value => value.id === line.positionId);
          if (!position || position.location.kind !== "delivered") planConflict("原交付分配已变化");
          const delivery = await this.workflow.get(context, "delivery", position.location.evidenceId);
          if (delivery.state !== "confirmed" || delivery.orderId !== order.id || !delivery.signature || Date.parse(command.occurredAt) < Date.parse(delivery.signature.signedAt)
            || !delivery.deliveredPositionIds.includes(position.id) || previous.node?.id !== delivery.node.id || previous.node?.version !== delivery.node.version)
            planConflict("逆向重收须沿原签收分配、实际交付节点与后续时间，不能凭退回申请瞬移货物");
        }
      }
      const result = await this.cargo.dispositionIn(context, order, incident, previous, command.operationId, command.occurredAt, command.evidence, command.uncollectedUnloadMeasurements);
      const stamp = this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous);
      let uncollectedForwardWaybill;
      if (previous.kind === "reverse_uncollected") {
        const bill = (await this.workflow.finalWaybill(context, previous.reverseArrangement!.source.lines[0].uncollectedOrigin!.waybillId)).waybill;
        const facts = await this.cargo.facts(context, order), remaining = facts.positions.some(position => position.location.kind === "waybill"
          && position.location.waybillId === bill.id && compare(decimal(position.quantity), exact(0n)) > 0);
        if (!remaining) {
          const completed = WaybillSchema.parse({ ...bill, revision: bill.revision + 1, state: "completed", updatedBy: stamp.updatedBy, updatedAt: stamp.updatedAt });
          await context.store.waybills.save({ kind: "waybill", value: completed }, bill.revision);
          uncollectedForwardWaybill = { id: completed.id, revision: completed.revision };
        }
      }
      const value = DispositionSchema.parse({ ...previous, ...stamp, state: "executed",
        occurredAt: command.occurredAt, executionEvidence: command.evidence, counterpartyReceipt: command.counterpartyReceipt, ...result,
        ...(previous.kind === "reverse_uncollected" ? { uncollectedUnloadMeasurements: command.uncollectedUnloadMeasurements } : {}),
        ...(uncollectedForwardWaybill ? { uncollectedForwardWaybill } : {}) });
      await context.store.exceptions.save({ kind: "disposition", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, action, [{ kind: "disposition", value }]);
      // 受托方卸货到原站仍由其保管；原双边交接发送双方事件，不能冒用合同企业的处置消息。
      if (!delegated) await this.workflow.event(context, receipt, "disposition_executed", command.evidence);
      return receipt;
    });
  }
  resolve(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ExceptionAction.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "resolve_incident", id, command, async context => {
      const previous = await this.workflow.get(context, "incident", id), order = await this.workflow.order(context, previous.orderId); expectPlanRevision(previous, command.expectedRevision);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true);
      if (previous.state !== "open") planConflict("异常已经办结");
      const facts = await this.cargo.facts(context, order), dispositions = (await context.store.exceptions.records(order.id, "disposition")).filter(value => value.incidentId === previous.id);
      const claims = (await context.store.exceptions.records(order.id, "claim")).filter(value => value.incidentId === previous.id);
      if (claims.some(value => ["submitted", "offered"].includes(value.state))) planConflict("原异常仍有待核或待对方确认索赔，不能先办结");
      if ((await context.store.exceptions.records(order.id, "emergency")).some(value => value.incidentId === previous.id && value.state !== "closed"))
        planConflict("原异常仍有待确认、有争议或未完成的应急保全，不能先办结");
      if (facts.holds.some(value => value.sourceId === previous.id && value.state === "frozen") || dispositions.some(value => ["proposed", "accepted"].includes(value.state))) planConflict("仍有冻结或待处置方案，不能办结原异常");
      if ((previous.nonCollection || ["refusal", "shortage", "loss", "return"].includes(previous.category)) && !dispositions.some(value => value.state === "executed"))
        planConflict("未提货、拒收、差异或退回须有真实数量处置");
      // 已交付收回后仍在库/途中，不能凭逆向申请把退回标完成。
      for (const disposition of dispositions.filter(value => isReversePickupKind(value.kind) && value.state === "executed")) {
        const related = new Set(disposition.targetPositionIds);
        let changed = true;
        while (changed) { changed = false; for (const movement of facts.movements) if (movement.from.some(value => related.has(value.positionId))) for (const line of movement.to) if (!related.has(line.positionId)) { related.add(line.positionId); changed = true; } }
        if (facts.allPositions.some(value => related.has(value.id) && compare(decimal(value.quantity), exact(0n)) > 0 && ["node", "waybill"].includes(value.location.kind))) planConflict("原签收退回货物尚在库或途中，不能提前办结");
      }
      const value = { ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "resolved" as const,
        resolvedAt: this.workflow.clock().toISOString(), resolutionEvidence: command.evidence };
      await context.store.exceptions.save({ kind: "incident", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "resolve_incident", [{ kind: "incident", value }]);
      await this.workflow.event(context, receipt, "incident_resolved", command.evidence); return receipt;
    });
  }
}

/** 已确认方案消费原委托取消动作并回链原收据；所有子动作绑定调用者Native，不取消真实已执行量或推定外部释放。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { CommissionSchema, type Commission } from "../transport-plans/contracts";
import { PlansCommissions } from "../transport-plans/commissions";
import { PlansWorkflow } from "../transport-plans/context";
import type { PlansExecution } from "../transport-plans/ports";
import { planConflict } from "../transport-plans/rules";
import { ExceptionsReceiptSchema } from "./contracts";
import { TransportChangeCommissionsPreparation, TransportChangeCommissionsStatus, TransportChangeRequestSchema } from "./change-contracts";
import { ApplyTransportChangeCommissions, TransportChangeCommissionCancellation, type TransportChangeCommissionChoice } from "./change-commission-contracts";
import { confirmedTransportChangeBasisIn, confirmedTransportChangeIn } from "./change-confirmation";
import { assertChangeCommissionCancellationIn } from "./change-commission-results";
import type { TransportChangeRequests } from "./changes";
import type { ExceptionsContext } from "./ports";
import { exceptionDenied } from "./context";

export class TransportChangeCommissionExecution {
  constructor(readonly requests: TransportChangeRequests) {}
  private get workflow() { return this.requests.workflow; }
  private async preparationIn(context: ExceptionsContext, enterpriseId: string, id: string, write = false) {
    const confirmation = await confirmedTransportChangeIn(this.requests, context, enterpriseId, id, write), { request, order, agreement } = confirmation;
    if (request.proposal.kind === "terminate_returned_delivery") return planConflict("本批原交付终止不取消已经履约的委托；其他未执行委托须单独核定");
    const current = await confirmedTransportChangeBasisIn(this.requests, context, confirmation), plans = this.workflow.dependencies.transportPlans?.workflow,
      choices: TransportChangeCommissionChoice[] = [], reasons = ["取消继续走原计划服务、当前办理权限和真实执行/预留观察。",
        "已接受外委只发起双方取消，受托方仍须原入口确认；外部订舱、货物、退款和红冲不由本动作完成。"];
    if (!plans || !agreement.impact.commissions || !agreement.customerDecision?.operationId) {
      reasons.push(!plans ? "委托取消办理暂不可用。" : "原确认版本缺少准确委托清单或货主确认记录，请先核定原方案依据。");
    } else {
      await plans.enterprise(context, enterpriseId, "plans:read");
      const selected = new Set(request.proposal.lineIds), seen = new Set<string>(), already = new Map((agreement.commissionExecutions ?? []).map(value => [value.commissionId, value])),
        target = request.proposal.waybillId ? await context.store.waybills.get("waybill", request.proposal.waybillId) : undefined;
      if (request.proposal.waybillId && (!target || target.tenantId !== order.tenantId || target.orderId !== order.id)) planConflict("本方案所引原运单缺失或范围不符");
      for (const source of agreement.impact.commissions) {
        if (seen.has(source.id)) planConflict("原已确认方案包含重复委托来源"); seen.add(source.id);
        const record = await context.store.transportPlans.get("commission", source.id), original = await context.store.transportPlans.version("commission", source.id, source.revision);
        if (!record || !original) planConflict("原确认所引委托及准确历史缺失");
        const commission = CommissionSchema.parse(record), historical = CommissionSchema.parse(original);
        if (commission.tenantId !== order.tenantId || commission.enterpriseId !== enterpriseId || commission.orderId !== order.id
          || commission.projectScope?.projectId !== order.projectScope?.projectId || historical.id !== source.id || historical.revision !== source.revision
          || historical.version !== source.version || historical.planId !== source.planId || historical.segmentId !== source.segmentId || historical.state !== source.state
          || historical.tenantId !== order.tenantId || historical.enterpriseId !== enterpriseId || historical.orderId !== order.id)
          planConflict("原委托来源不对应本合同和双方确认的准确版本");
        let availability: TransportChangeCommissionChoice["availability"] = "available", notes: string[] = [];
        if (already.has(source.id)) {
          availability = "already_requested";
          notes = [commission.state === "cancelled" ? "原委托当前已取消，其他释放和资金结果仍分别核对。"
            : commission.state === "accepted" ? "当前委托仍已接受，须核原受托方决定；本入口不换号重发取消。" : "原取消已发起，当前仍待对方确认。"];
        } else if (commission.revision !== source.revision || JSON.stringify(commission) !== JSON.stringify(historical)) {
          availability = "changed"; notes = ["委托已发生其他修订，不能沿旧确认版本自动取消。"];
        } else if (commission.cargo.some(line => !selected.has(line.lineId)) || request.proposal.waybillId && target?.commissionId !== commission.id) {
          availability = "partial_scope"; notes = ["整份委托含本申请之外的范围，须先按原双方流程核定部分变更。"];
        } else if (!["draft", "pending", "accepted", "rejected", "change_requested"].includes(commission.state)) {
          availability = "not_cancellable"; notes = ["原委托当前不在可撤回或申请取消的状态。"];
        } else if (!plans.dependencies.executionFacts) {
          availability = "not_connected"; notes = ["尚无完整委托执行与预留记录，须先核当前执行情况。"];
        } else {
          const facts = await plans.dependencies.executionFacts.commissionIn(context, commission);
          if (facts.status !== "known" || facts.tenantId !== order.tenantId || facts.commissionId !== commission.id
            || typeof facts.hasExecution !== "boolean" || typeof facts.hasReservations !== "boolean") {
            availability = "not_connected"; notes = ["当前没有同一原委托的完整可信执行/预留事实。"];
          } else if (facts.hasExecution || facts.hasReservations) {
            availability = "executed"; notes = ["已有运单执行或预留，须先沿原运单或异常办理，不能直接解除委托。"];
          }
        }
        choices.push({ source, title: historical.segment.title, supplierName: historical.supplier?.legalName ?? null,
          arrangement: historical.arrangement, cargo: historical.cargo.map(line => ({ ...line,
            title: order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === line.lineId)?.title ?? "原货物名称缺失" : "原货物名称缺失" })),
          availability, currentState: commission.state, reasons: notes });
      }
    }
    const previewHash = createHash("sha256").update(JSON.stringify({ requestId: id, requestRevision: request.revision, orderRevision: order.revision,
      agreementHash: agreement.previewHash, currentBasisHash: current.basisHash, choices, reasons })).digest("hex");
    return TransportChangeCommissionsPreparation.parse({ request, current, choices, reasons, previewHash, businessEffect: "cancel_original_unexecuted_commissions" });
  }
  preparation(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, (store, access) =>
      this.preparationIn(this.workflow.context(principal, { store, access }), enterpriseId, id));
  }
  /** 本人合同只返回逐份原取消与当前状态，不输出采购价、供应商原件或新增经营权。 */
  status(principal: CorePrincipal, enterpriseId: string | null, id: string) {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:read" : "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), request = await this.workflow.get(context, "change_request", id),
        order = await this.workflow.order(context, request.orderId);
      await this.workflow.assertReadIn(context, { kind: "change_request", value: request }, enterpriseId ?? undefined);
      if (request.enterpriseId !== order.enterpriseId || request.customerUserId !== order.customerUserId || request.operatorEnterpriseId !== order.enterpriseId
        || request.projectId !== order.projectScope?.projectId) exceptionDenied("原取消状态不属于本合同的对客方案");
      const rows: TransportChangeCommissionsStatus["rows"] = [], seen = new Set<string>(), immutable = (value: Commission) => {
        const { revision: _revision, state: _state, updatedBy: _by, updatedAt: _at, respondedBy: _respondedBy,
          respondedAt: _respondedAt, responseEvidence: _responseEvidence, responseMethod: _method, externalResponse: _external, ...body } = value; return body;
      };
      for (const reference of request.agreement?.commissionExecutions ?? []) {
        if (seen.has(reference.commissionId)) exceptionDenied("原方案包含重复委托取消引用"); seen.add(reference.commissionId);
        await assertChangeCommissionCancellationIn(context, order, request, reference);
        const record = await store.transportPlans.get("commission", reference.commissionId), historical = await store.transportPlans.version("commission", reference.commissionId, reference.resultRevision),
          original = { commissionId: reference.commissionId, originalOperationId: reference.operationId, originalResultRevision: reference.resultRevision, originalState: reference.state };
        if (!record || !historical) { rows.push({ ...original, currentRevision: null, currentState: null, availability: "unavailable", note: "当前委托结果缺失，不能推定取消已经生效。" }); continue; }
        const current = CommissionSchema.parse(record), originalVersion = CommissionSchema.parse(historical),
          currentVersion = await store.transportPlans.version("commission", reference.commissionId, current.revision);
        if (current.tenantId !== order.tenantId || current.enterpriseId !== order.enterpriseId || current.orderId !== order.id
          || current.projectScope?.projectId !== order.projectScope?.projectId) exceptionDenied("当前委托状态范围不符");
        // 未变更结果须与原历史完全一致；后继只接受原受托方紧接的一次确认/拒绝及其真实应答记录。
        const originalUnchanged = current.revision === reference.resultRevision && JSON.stringify(current) === JSON.stringify(originalVersion),
          counterpartyResponse = reference.state === "cancel_pending" && originalVersion.arrangement === "delegated"
            && current.revision === reference.resultRevision + 1 && ["cancelled", "accepted"].includes(current.state)
            && current.respondedBy === current.updatedBy && current.respondedAt !== null
            && Date.parse(current.respondedAt) >= Date.parse(originalVersion.updatedAt) && Boolean(current.responseEvidence)
            && (current.supplierEnterpriseId !== null ? current.responseMethod === "platform" && current.externalResponse === null
              : current.responseMethod === "external_evidence" && Boolean(current.externalResponse)
                && current.externalResponse!.evidence === current.responseEvidence
                && Date.parse(current.externalResponse!.signedAt) <= Date.parse(current.updatedAt));
        if (!currentVersion || JSON.stringify(CommissionSchema.parse(currentVersion)) !== JSON.stringify(current)
          || JSON.stringify(immutable(current)) !== JSON.stringify(immutable(originalVersion)) || !originalUnchanged && !counterpartyResponse) {
          rows.push({ ...original, currentRevision: null, currentState: null, availability: "unavailable", note: "当前委托与原取消后继关系待核，不能按现状补造原结果。" }); continue;
        }
        rows.push({ ...original, currentRevision: current.revision, currentState: current.state as "cancel_pending" | "cancelled" | "accepted", availability: "known",
          note: current.state === "cancelled" ? "当前原委托已取消，外部占用、运输和财务结果仍分别核对。"
            : current.state === "cancel_pending" ? "原取消仍待对方确认，未视为解除生效。" : "当前委托仍已接受，须核对方决定和后续安排。" });
      }
      return TransportChangeCommissionsStatus.parse({ requestId: id, orderId: order.id, projectId: order.projectScope?.projectId ?? null,
        requestRevision: request.revision, rows, businessEffect: "observe_original_commission_cancellations" });
    });
  }
  private async cancelOriginalIn(context: ExceptionsContext, enterpriseId: string, input: ApplyTransportChangeCommissions["commissions"][number], evidence: string) {
    const plans = this.workflow.dependencies.transportPlans?.workflow;
    if (!plans) planConflict("原委托取消参加者尚未接通");
    if ((await context.store.transportPlans.operation(input.operationId)).status !== "absent")
      throw new MultimodalError("operation_conflict", "原委托取消操作号已被使用，请核原父操作，不换号重发");
    let calls = 0;
    const execution: PlansExecution = { run: async (request, work) => {
      if (++calls !== 1 || request.principal.tenantId !== context.principal.tenantId || request.principal.subjectId !== context.principal.subjectId
        || request.principal.audience !== "operator" || request.permission !== "plans:confirm" || request.purpose !== "business"
        || request.write !== true || request.startsNewBusiness !== false) planConflict("原取消动作没有绑定本次准确Native和办理范围");
      return work(context.store, context.access);
    } };
    const original = new PlansCommissions(new PlansWorkflow(execution, plans.dependencies, plans.clock)),
      receipt = await original.cancel(context.principal, enterpriseId, input.commissionId,
        { operationId: input.operationId, expectedRevision: input.expectedRevision, evidence });
    if (calls !== 1 || receipt.action !== "cancel_commission" || receipt.records.length !== 1 || receipt.records[0].kind !== "commission"
      || receipt.records[0].id !== input.commissionId || receipt.records[0].revision !== input.expectedRevision + 1
      || receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== enterpriseId) planConflict("原委托取消返回了不相符的业务结果");
    const result = await context.store.transportPlans.version("commission", input.commissionId, receipt.records[0].revision);
    if (!result) planConflict("原取消缺少本次准确委托历史结果");
    return { receipt, result };
  }
  apply(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ApplyTransportChangeCommissions.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "apply_change_commissions", id, command, async context => {
      const prepared = await this.preparationIn(context, enterpriseId, id, true), { request } = prepared, agreement = request.agreement!,
        selected = new Set<string>(), operations = new Set<string>([command.operationId]), references: TransportChangeCommissionCancellation[] = [];
      if (request.revision !== command.expectedRevision || prepared.current.orderRevision !== command.expectedOrderRevision
        || agreement.previewHash !== command.expectedAgreementHash || prepared.previewHash !== command.expectedPreviewHash)
        planConflict("原合同、方案或委托执行事实已变化，须重新核对本次取消范围");
      for (const item of command.commissions) {
        const choice = prepared.choices.find(value => value.source.id === item.commissionId);
        if (!choice || choice.availability !== "available" || choice.source.revision !== item.expectedRevision
          || selected.has(item.commissionId) || operations.has(item.operationId)) planConflict("本次只能取消已核的准确未执行委托，操作号及对象不能重复");
        selected.add(item.commissionId); operations.add(item.operationId);
      }
      for (const item of command.commissions) {
        const { result } = await this.cancelOriginalIn(context, enterpriseId, item, command.evidence);
        references.push(TransportChangeCommissionCancellation.parse({ requestId: id, requestRevision: request.revision, agreementHash: agreement.previewHash,
          commissionId: item.commissionId, sourceRevision: item.expectedRevision, resultRevision: result.revision, operationId: item.operationId,
          state: result.state, appliedBy: result.updatedBy, appliedAt: result.updatedAt, evidence: command.evidence }));
      }
      const order = await this.workflow.order(context, request.orderId), value = TransportChangeRequestSchema.parse({ ...request,
        ...this.workflow.stamp(context, order, request.operatorEnterpriseId, request), revisionEvidence: command.evidence,
        agreement: { ...agreement, commissionExecutions: [...(agreement.commissionExecutions ?? []), ...references] } });
      await context.store.exceptions.save({ kind: "change_request", value }, request.revision);
      for (const reference of references) await assertChangeCommissionCancellationIn(context, order, value, reference);
      const receipt = ExceptionsReceiptSchema.parse({ ...this.workflow.result(context, order, enterpriseId, command.operationId, "apply_change_commissions",
        [{ kind: "change_request", value }]), commissionCancellations: references });
      await this.workflow.event(context, receipt, "change_commissions_applied", command.evidence); return receipt;
    });
  }
}

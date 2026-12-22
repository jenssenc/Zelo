/** 当前成员和原整单/受托关系共同授权交接；监管只读，外部凭证代录不冒充平台双方签署。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { handoverMatchesReceiptOrder, HandoversReceiptSchema, type Handover, type HandoverPermission, type HandoverRecord, type HandoverRecordKind, type HandoverRecordOf, type HandoversReceipt } from "./contracts";
import type { HandoverEvent, HandoversContext, HandoversDependencies, HandoversExecution } from "./ports";
import { ProjectTransferSnapshot, type ProjectExecutionReference } from "../transport-plans/project-execution-contracts";
import { ReverseTransferSnapshot } from "../transport-plans/reverse-execution-contracts";
import { isReverseHandoverExecution, type HandoverExecutionReference } from "./execution-contracts";
import type { ProjectExecutionStage } from "../transport-plans/project-execution-scope";
import type { Waybill } from "../waybills/contracts";
import { projectCargoBalances } from "../transport-plans/project-rules";
import { cargoBalances } from "../transport-plans/rules";
import { assertPickupHandoverReadIn } from "./pickup-context";
import { assertProjectPickupReadIn } from "./project-pickup-context";
import { sameSharedBoxArrival } from "./whole-box-contracts";
import { legacyDirectBoxFlowIn } from "./direct-box-transfer";

export function handoverDenied(message: string): never { throw new MultimodalError("denied", message); }
/** 原交接保存与同号读取共用原指纹；不改变已有主体、企业、权限、动作或字段顺序。 */
export function handoversOperationFingerprint(principal: CorePrincipal, enterpriseId: string, permission: HandoverPermission,
  action: HandoversReceipt["action"], target: string | null, input: unknown) {
  return createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, permission, action, target, input])).digest("hex");
}
export class HandoversWorkflow {
  constructor(readonly execution: HandoversExecution, readonly dependencies: HandoversDependencies, readonly clock: () => Date) {}
  context(principal: CorePrincipal, scope: Omit<HandoversContext, "principal">): HandoversContext {
    if (principal.audience !== "operator" || principal.tenantId !== scope.access.tenantId || principal.subjectId !== scope.access.userId) handoverDenied("原身份或受众不能办理企业交接");
    return { ...scope, principal };
  }
  async enterprise(context: HandoversContext, id: string, permission: HandoverPermission, write = false) {
    this.context(context.principal, context);
    if (write && (context.access.supervisionRead || context.access.operationsRead || context.access.globalRead))
      handoverDenied("平台及监管人员不能代物流企业办理交接或检验");
    if (!context.access.handoverPermissions.includes(permission)) handoverDenied("缺少当前交接作业权限");
    const value = await context.store.find(Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原企业不存在或不可见");
    if (!write && context.access.supervisionRead && context.access.dataScope === "all") return value;
    const scope = context.access.dataScope === "all" || context.access.dataScope === "own" && value.createdBy === context.access.userId
      || context.access.dataScope === "organization" && context.access.organizationId !== null && value.organizationId === context.access.organizationId;
    const member = (await context.store.members(id)).find(value => value.active && value.userId === context.access.userId);
    if (!scope || !member || write && !["administrator", "dispatch", "operations"].includes(member.role)) handoverDenied("当前企业成员岗位或范围不能办理交接");
    if (write && !["active", "suspended"].includes(value.state)) planConflict("当前企业不能办理交接事实"); return value;
  }
  async get<Kind extends HandoverRecordKind>(context: HandoversContext, kind: Kind, id: string): Promise<HandoverRecordOf<Kind>> {
    const value = await context.store.handovers.get(kind, Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原交接或检验对象不存在"); return value;
  }
  async order(context: HandoversContext, orderId: string) {
    const order = await context.store.orders.get("order", Id.parse(orderId));
    if (!order || order.tenantId !== context.access.tenantId || order.kind !== "transport" || order.payload.kind !== "transport") handoverDenied("原运输合同不存在或范围不符"); return order!;
  }
  async waybill(context: HandoversContext, id: string) {
    const waybill = await context.store.waybills.get("waybill", Id.parse(id));
    if (!waybill || waybill.tenantId !== context.access.tenantId) handoverDenied("原运单不存在或不可见");
    const order = await this.order(context, waybill!.orderId);
    if (waybill!.reverseExecution) {
      if (!this.dependencies.waybills) planConflict("原逆向运单依据参加者尚未接入");
      const scope = await this.dependencies.waybills.basis(context, waybill!, "read");
      if (!scope.reverse || scope.order.id !== order.id) planConflict("逆向交接缺少原已确认计划和实际接回依据");
      return { order, waybill: waybill!, commission: scope.commission, segment: scope.segment, project: null, reverse: scope.reverse };
    }
    if (order.projectScope || waybill!.projectExecution) {
      if (!this.dependencies.waybills) planConflict("原项目运单依据参加者尚未接入");
      const scope = await this.dependencies.waybills.basis(context, waybill!, "read");
      if (!scope.project) planConflict("项目交接缺少原运单项目依据");
      return { order, waybill: waybill!, commission: scope.commission, segment: scope.segment, project: scope.project, reverse: null };
    }
    if (!waybill!.commissionId) handoverDenied("历史单合同运单缺少原委托");
    const commission = await context.store.transportPlans.get("commission", waybill!.commissionId!);
    if (!commission || commission.tenantId !== order.tenantId || commission.enterpriseId !== order.enterpriseId || commission.orderId !== order.id
      || waybill!.enterpriseId !== order.enterpriseId || (commission.supplierEnterpriseId ?? commission.enterpriseId) !== waybill!.operatorEnterpriseId
      || !commission.respondedAt || commission.segmentId !== waybill!.segmentId) handoverDenied("原运单与接受委托关系不符");
    return { order, waybill: waybill!, commission: commission!, segment: commission!.segment, project: null, reverse: null };
  }
  /** 分批实收会推进登记修订；已提交交出仍绑定原到达版本，运输依据不能随之替换。 */
  async arrivedHandoverSourceIn(context: HandoversContext, handover: Pick<Handover, "waybillId" | "waybillRevision">): ReturnType<HandoversWorkflow["waybill"]> {
    const source = await this.waybill(context, handover.waybillId), current = source.waybill;
    const original = await context.store.waybills.version("waybill", handover.waybillId, handover.waybillRevision);
    if (!original || original.id !== handover.waybillId || original.revision !== handover.waybillRevision || original.state !== "arrived"
      || current.state !== "arrived" || current.revision < original.revision || !original.arrivedAt)
      return planConflict("原交出运单的准确到达版本或当前保管阶段已变化");
    const basis = ({ revision: _revision, updatedAt: _updatedAt, updatedBy: _updatedBy, ...value }: Waybill) => value;
    if (JSON.stringify(basis(original)) !== JSON.stringify(basis(current)))
      return planConflict("原交出运单的到达事实、货物或运输依据已变化");
    return source;
  }
  projects() { if (!this.dependencies.projects) planConflict("原项目货物和交接参加者尚未接入"); return this.dependencies.projects; }
  reverses() { if (!this.dependencies.reverseTransport) planConflict("原逆向货物和交接参加者尚未接入"); return this.dependencies.reverseTransport; }
  async receiver(context: HandoversContext, orderId: string, node: Handover["node"], enterpriseId: string, commissionId: string | null, current = true,
    reference?: HandoverExecutionReference, stage: ProjectExecutionStage = "reserve") {
    const order = await this.order(context, orderId);
    if (isReverseHandoverExecution(reference)) {
      const scope = await this.reverses().reverseExecution.scopeIn(context, enterpriseId, reference, current ? stage : "read"), target = await context.store.find(enterpriseId);
      if (scope.order.id !== order.id || commissionId !== (scope.commission?.id ?? null) || scope.segment.from.id !== node.id || scope.segment.from.version !== node.version
        || !target || target.tenantId !== order.tenantId) handoverDenied("逆向接收须沿同合同原确认计划、真实下段节点和责任企业");
      return { receiverEnterpriseId: enterpriseId, receiverCommissionId: commissionId, receiverPartyId: null, receiverLegalName: target!.legalName };
    }
    if (order.projectScope) {
      if (!reference || reference.projectId !== order.projectScope.projectId) handoverDenied("项目接收须给出同一项目的真实下段合同或委托依据");
      const scope = await this.projects().execution.scopeIn(context, enterpriseId, reference!, current ? stage : "read"), commission = scope.commission;
      if (scope.segment.from.id !== node.id || scope.segment.from.version !== node.version || (commission?.id ?? null) !== commissionId) handoverDenied("接收执行依据与真实节点或委托不符");
      const target = await context.store.find(enterpriseId), external = commission?.arrangement === "delegated" && commission.supplierEnterpriseId === null;
      if (!target || target.tenantId !== order.tenantId) handoverDenied("原项目接收企业不存在");
      if (external) {
        const party = await context.store.directory.party(scope.order.enterpriseId, commission!.supplier!.id);
        if (!party || party.tenantId !== order.tenantId || party.kind !== "carrier" || current && party.state !== "active" || party.linkedEnterpriseId) handoverDenied("原外部接收方当前关系不符");
      }
      return { receiverEnterpriseId: enterpriseId, receiverCommissionId: commissionId, receiverPartyId: external ? commission!.supplier!.id : null,
        receiverLegalName: external ? commission!.supplier!.legalName : target!.legalName };
    }
    if (reference) handoverDenied("历史合同不能伪造项目接收依据");
    if (!commissionId) {
      if (enterpriseId !== order.enterpriseId) handoverDenied("非整单企业接收须有本订单下一段的真实接受委托");
      const owner = await context.store.find(enterpriseId); if (!owner || owner.tenantId !== order.tenantId) handoverDenied("原接收主体不存在");
      return { receiverEnterpriseId: enterpriseId, receiverCommissionId: null, receiverPartyId: null, receiverLegalName: owner!.legalName };
    }
    const commission = await context.store.transportPlans.get("commission", Id.parse(commissionId));
    if (!commission || commission.tenantId !== order.tenantId || commission.orderId !== orderId || commission.enterpriseId !== order.enterpriseId
      || commission.segment.from.id !== node.id || commission.segment.from.version !== node.version || !commission.issuedAt || !commission.respondedAt
      || current && commission.state !== "accepted" || (commission.supplierEnterpriseId ?? commission.enterpriseId) !== enterpriseId) handoverDenied("接收方须是本单本节点下一段的已接受委托方");
    const external = commission!.arrangement === "delegated" && commission!.supplierEnterpriseId === null;
    if (external) {
      const party = await context.store.directory.party(order.enterpriseId, commission!.supplier!.id);
      if (!party || party.tenantId !== order.tenantId || party.kind !== "carrier" || current && party.state !== "active" || party.linkedEnterpriseId) handoverDenied("外部代录须沿本单未入驻的真实承运主体");
    }
    const target = await context.store.find(enterpriseId);
    if (!target || target.tenantId !== order.tenantId) handoverDenied("接收企业归属不符");
    return { receiverEnterpriseId: enterpriseId, receiverCommissionId: commissionId, receiverPartyId: external ? commission!.supplier!.id : null,
      receiverLegalName: external ? commission!.supplier!.legalName : target!.legalName };
  }
  async transfer(context: HandoversContext, waybill: Waybill, enterpriseId: string, commissionId: string | null, reference?: HandoverExecutionReference) {
    const source = await this.waybill(context, waybill.id);
    if (source.reverse) return undefined;
    if (isReverseHandoverExecution(reference)) handoverDenied("正向交接不能使用逆向接收引用");
    if (!source.project) { if (reference) handoverDenied("历史合同没有项目交接依据"); return undefined; }
    if (!reference) handoverDenied("项目交接缺少原下段执行引用");
    await this.receiver(context, source.order.id, source.segment.to, enterpriseId, commissionId, true, reference);
    const receiver = await this.projects().execution.scopeIn(context, enterpriseId, reference!, "read");
    if (receiver.project.id !== source.project.project.id || !receiver.flow.sources.some(flow => flow.flowId === source.project!.flow.id)) planConflict("交接双方不是共同计划中真实上下段货物来源");
    return ProjectTransferSnapshot.parse({ source: source.project.reference, receiver: reference, sourceEnterpriseId: waybill.operatorEnterpriseId, receiverEnterpriseId: enterpriseId });
  }
  async reverseTransfer(context: HandoversContext, waybill: Waybill, enterpriseId: string, commissionId: string | null, reference?: HandoverExecutionReference) {
    const source = await this.waybill(context, waybill.id);
    if (!source.reverse) { if (isReverseHandoverExecution(reference)) handoverDenied("正向运单没有逆向交接依据"); return undefined; }
    if (!isReverseHandoverExecution(reference) || commissionId !== (reference.commission?.id ?? null)) handoverDenied("逆向中转须给出真实下段原计划引用，不能借用正向委托");
    await this.receiver(context, source.order.id, source.segment.to, enterpriseId, commissionId, true, reference);
    const receiver = await this.reverses().reverseExecution.readIn(context, enterpriseId, reference);
    if (receiver.reference.pickupId !== source.reverse.reference.pickupId || receiver.reference.sourceHash !== source.reverse.reference.sourceHash
      || receiver.order.id !== source.order.id || receiver.flow.id === source.reverse.flow.id
      || !receiver.flow.sources.some(flow => flow.flowId === source.reverse!.flow.id)) planConflict("逆向交接须是同次实际接回、同确认计划中真实上下段货物来源");
    await this.reverses().reverseExecution.assertTransferIn(context, source.reverse, receiver, waybill.id);
    return ReverseTransferSnapshot.parse({ source: source.reverse.reference, receiver: reference,
      sourceEnterpriseId: waybill.operatorEnterpriseId, receiverEnterpriseId: enterpriseId });
  }
  async cargoFacts(context: HandoversContext, orderId: string) {
    const order = await this.order(context, orderId), repository = context.store.transportPlans;
    if (order.projectScope) {
      const project = await this.projects().workflow.project(context, order.projectScope.projectId), store = repository.projects,
        positions = await store.records(project.id, "position"), movements = await store.records(project.id, "movement"), reservations = await store.records(project.id, "reservation"), holds = await store.records(project.id, "hold");
      projectCargoBalances(project, positions, movements, reservations, holds); return { positions, movements, reservations, holds };
    }
    const positions = await repository.records(order.id, "position"), movements = await repository.records(order.id, "movement"),
      reservations = await repository.records(order.id, "reservation"), holds = await repository.records(order.id, "hold");
    cargoBalances(order, positions, movements, reservations, holds); return { positions, movements, reservations, holds };
  }
  stamp(context: HandoversContext, previous?: { id: string; revision: number; createdAt: string; createdBy: string }) {
    expectPlanRevision(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, revision: (previous?.revision ?? 0) + 1,
      createdAt: previous?.createdAt ?? now, createdBy: previous?.createdBy ?? context.access.userId, updatedAt: now, updatedBy: context.access.userId };
  }
  async assertReadIn(context: HandoversContext, record: HandoverRecord, enterpriseId: string) {
    await this.enterprise(context, enterpriseId, "handovers:read"); const value = record.value;
    if (record.kind === "station") {
      if (value.tenantId !== context.access.tenantId || enterpriseId !== value.enterpriseId || value.operatorEnterpriseId !== value.enterpriseId || value.orderId !== null) handoverDenied("场站经营档案不属于当前企业");
      return;
    }
    const order = await this.order(context, record.value.orderId);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== order.enterpriseId || enterpriseId !== value.enterpriseId
      && enterpriseId !== value.operatorEnterpriseId && !((record.kind === "handover" || record.kind === "pickup_handover") && enterpriseId === record.value.receiverEnterpriseId && record.value.submittedAt)) handoverDenied("交接对象不属于当前真实业务关系");
    if (value.state === "draft" && enterpriseId !== value.operatorEnterpriseId) handoverDenied("未提交的交接或检验草稿只供原办理企业读取");
    if (record.kind === "pickup_handover") {
      if (isReverseHandoverExecution(record.value.receiverExecution)) await assertPickupHandoverReadIn(this, context, record.value);
      else await assertProjectPickupReadIn(this, context, record.value);
    }
    if (record.kind === "handover") {
      const task = await this.waybill(context, record.value.waybillId);
      if (task.waybill.orderId !== value.orderId || task.waybill.operatorEnterpriseId !== value.operatorEnterpriseId) handoverDenied("交接原运单关系不符");
      const transfer = record.value.projectTransfer, reverse = record.value.reverseTransfer;
      if (JSON.stringify(task.waybill.projectExecution) !== JSON.stringify(transfer?.source) || transfer
        && (transfer.sourceEnterpriseId !== value.operatorEnterpriseId || transfer.receiverEnterpriseId !== record.value.receiverEnterpriseId)) handoverDenied("原项目交接双方执行依据不符");
      if (transfer && reverse || JSON.stringify(task.waybill.reverseExecution) !== JSON.stringify(reverse?.source) || reverse
        && (reverse.sourceEnterpriseId !== value.operatorEnterpriseId || reverse.receiverEnterpriseId !== record.value.receiverEnterpriseId)) handoverDenied("原逆向交接双方执行依据不符");
      const direct = record.value.directTarget;
      const directResult = record.value.directResult;
      if ((record.value.stationStayId === null) !== Boolean(direct) || Boolean(directResult) !== Boolean(direct && record.value.state === "confirmed"))
        handoverDenied("原交接的存储或直接过驳依据不完整");
      if (direct) {
        const target = await context.store.waybills.version("waybill", direct.waybillId, direct.revision);
        if (reverse || record.value.receiverPartyId || !target || target.tenantId !== task.waybill.tenantId
          || target.state !== "draft" || target.id === task.waybill.id || target.id !== direct.waybillId || target.revision !== direct.revision
          || target.operatorEnterpriseId !== record.value.receiverEnterpriseId
          || target.sender.node?.id !== record.value.node.id || target.sender.node?.version !== record.value.node.version
          || (transfer ? target.orderId !== transfer.receiver.orderId || JSON.stringify(target.projectExecution) !== JSON.stringify(transfer.receiver)
            : !record.value.wholeBoxTransfer || target.commissionId !== record.value.receiverCommissionId
              || !await legacyDirectBoxFlowIn(context, task.waybill, target))) handoverDenied("原直接过驳缺少下段运单的准确受权版本");
        if (directResult) {
          const loaded = await context.store.waybills.version("waybill", direct.waybillId, directResult.waybillRevision);
          if (!loaded || loaded.tenantId !== task.waybill.tenantId || loaded.state !== "loaded" || loaded.orderId !== target!.orderId
            || directResult.waybillRevision !== direct.revision + 1 || loaded.directLoad?.operationId !== directResult.operationId
            || !loaded.directLoad.handovers.some(value => value.id === record.value.id && value.revision === record.value.revision)
            || !transfer && !loaded.directLoad.wholeBoxes?.length)
            handoverDenied("原过驳确认不可脱离本次已实装运单版本");
        }
      }
      await this.receiver(context, record.value.orderId, record.value.node, record.value.receiverEnterpriseId, record.value.receiverCommissionId, false, reverse?.receiver ?? transfer?.receiver);
    }
    if (record.kind === "stay" || record.kind === "task") {
      const stay = record.kind === "stay" ? record.value : await this.get(context, "stay", record.value.stayId);
      if (stay.orderId !== value.orderId || stay.operatorEnterpriseId !== value.operatorEnterpriseId) handoverDenied("场站作业与原存储关系不符");
      const source = await this.waybill(context, stay.waybillId);
      if (source.order.id !== stay.orderId || JSON.stringify(source.waybill.projectExecution) !== JSON.stringify(stay.projectTransfer?.source)
        || stay.projectTransfer && stay.projectTransfer.receiverEnterpriseId !== stay.operatorEnterpriseId) handoverDenied("原场站项目接收来源不符");
      if (stay.projectTransfer && stay.reverseTransfer || JSON.stringify(source.waybill.reverseExecution) !== JSON.stringify(stay.reverseTransfer?.source)
        || stay.reverseTransfer && stay.reverseTransfer.receiverEnterpriseId !== stay.operatorEnterpriseId) handoverDenied("原场站逆向接收来源不符");
      await this.receiver(context, stay.orderId, stay.node, stay.operatorEnterpriseId, stay.receiverCommissionId, false, stay.reverseTransfer?.receiver ?? stay.projectTransfer?.receiver);
    }
  }
  result(context: HandoversContext, enterpriseId: string, operationId: string, action: HandoversReceipt["action"], record: HandoverRecord, additional: HandoverRecord[] = []) {
    return HandoversReceiptSchema.parse({ operationId, tenantId: context.access.tenantId, enterpriseId, orderId: record.value.orderId, action,
      records: [record, ...additional].map(item => ({ kind: item.kind, id: item.value.id, revision: item.value.revision, state: item.value.state })) });
  }
  async assertReceipt(context: HandoversContext, receipt: HandoversReceipt) {
    if (receipt.tenantId !== context.access.tenantId) handoverDenied("原交接收据范围不符");
    if (receipt.sharedBox) return this.assertSharedBoxReceipt(context, receipt);
    for (const reference of receipt.records) {
      const record = await this.get(context, reference.kind, reference.id), version = await context.store.handovers.version(reference.kind, reference.id, reference.revision);
      if (!version || version.tenantId !== receipt.tenantId || version.state !== reference.state || version.orderId !== receipt.orderId || record.orderId !== receipt.orderId
        || version.enterpriseId !== record.enterpriseId || version.operatorEnterpriseId !== record.operatorEnterpriseId) handoverDenied("原交接收据的准确版本或订单不符");
      await this.assertReadIn(context, { kind: reference.kind, value: record } as HandoverRecord, receipt.enterpriseId);
    }
  }
  private async assertSharedBoxReceipt(context: HandoversContext, receipt: HandoversReceipt) {
    const { records } = receipt, ids = new Set(records.map(row => row.id)), waybills = new Set<string>();
    if (receipt.action !== "confirm_handover" || !receipt.orderId || records.length < 4 || records.length % 2 !== 0 || records.length !== ids.size)
      return handoverDenied("共同整箱原收据不完整");
    for (let index = 0; index < records.length; index += 2) {
      const ref = records[index], stored = records[index + 1];
      if (ref.kind !== "handover" || ref.state !== "confirmed" || stored.kind !== "stay" || stored.state !== "received")
        return handoverDenied("共同整箱须保留每票交接和实收原版本");
      const history = await context.store.handovers.version("handover", ref.id, ref.revision), stay = await context.store.handovers.version("stay", stored.id, stored.revision);
      const current = await this.get(context, "handover", ref.id), currentStay = await this.get(context, "stay", stored.id);
      if (!history || !stay || history.id !== ref.id || history.revision !== ref.revision || stay.id !== stored.id || stay.revision !== stored.revision
        || history.tenantId !== receipt.tenantId || stay.tenantId !== receipt.tenantId || (!index && history.orderId !== receipt.orderId)
        || !handoverMatchesReceiptOrder(receipt, history) || !sameSharedBoxArrival(receipt.sharedBox, stay.sharedBox)
        || history.stationStayId !== stay.id || stay.handoverId !== history.id || stay.state !== stored.state
        || stay.orderId !== history.orderId || stay.waybillId !== history.waybillId || stay.operatorEnterpriseId !== receipt.enterpriseId || waybills.has(history.waybillId)
        || current.orderId !== history.orderId || current.waybillId !== history.waybillId || current.stationStayId !== stay.id
        || current.enterpriseId !== history.enterpriseId || current.operatorEnterpriseId !== history.operatorEnterpriseId
        || current.receiverEnterpriseId !== receipt.enterpriseId || currentStay.orderId !== stay.orderId || currentStay.waybillId !== stay.waybillId
        || currentStay.enterpriseId !== stay.enterpriseId || currentStay.operatorEnterpriseId !== stay.operatorEnterpriseId)
        return handoverDenied("共同整箱原收据的准确关系、版本或企业不符");
      await this.assertReadIn(context, { kind: "handover", value: current }, receipt.enterpriseId);
      await this.assertReadIn(context, { kind: "stay", value: currentStay }, receipt.enterpriseId);
      waybills.add(history.waybillId);
    }
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: HandoverPermission, action: HandoversReceipt["action"], target: string | null,
    input: Input, work: (context: HandoversContext) => Promise<HandoversReceipt>) {
    const fingerprint = handoversOperationFingerprint(principal, enterpriseId, permission, action, target, input);
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = this.context(principal, { store, access }); await this.enterprise(context, enterpriseId, permission, true);
      const previous = await store.handovers.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
      }
      const receipt = await work(context); await store.handovers.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  async event(context: HandoversContext, receipt: Pick<HandoversReceipt, "tenantId" | "enterpriseId" | "operationId">, type: HandoverEvent["type"], record: HandoverRecord, evidence: string) {
    if (!this.dependencies.events) planConflict("原交接消息参加者尚未接通，本次动作未提交");
    const saved = await this.get(context, record.kind, record.value.id);
    if (saved.revision !== record.value.revision || saved.state !== record.value.state) planConflict("交接事件须沿本次已存准确版本");
    await this.dependencies.events!.appendIn(context, { tenantId: receipt.tenantId, enterpriseId: record.value.enterpriseId, actorEnterpriseId: receipt.enterpriseId,
      operatorEnterpriseId: record.value.operatorEnterpriseId, receiverEnterpriseId: record.kind === "handover" || record.kind === "pickup_handover" ? record.value.receiverEnterpriseId : null,
      orderId: record.value.orderId, operationId: receipt.operationId, type,
      record: { kind: record.kind, id: saved.id, revision: saved.revision, state: saved.state }, evidence, occurredAt: saved.updatedAt });
  }
}

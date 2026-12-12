/** 原承运人员保存本人待核材料；来源逐对象复权，保存和撤回均不推进任何物流状态。 */
import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../../contracts";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import type { MultimodalWaybillsService } from "../service";
import { TransportEventDraft, TransportEventSource, SaveTransportEventDraft, WithdrawTransportEventDraft,
  TransportEventDraftPage, TransportEventDraftQuery, TransportEventDraftReceipt } from "./contracts";
import type { TransportEventDraftContext, TransportEventDraftExecution } from "./ports";
import { assertTransportEventDraft, assertTransportEventSource } from "./rules";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** 原保存与同号历史读取共用同一指纹；提取不改变既有字段、顺序或SHA规则。 */
export function transportEventDraftOperationFingerprint(principal: CorePrincipal, enterpriseId: string, action: "save" | "withdraw", target: string | null, input: unknown) {
  return hash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, "transport_event_draft", action, target, input]);
}
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
export class MultimodalTransportEventDraftService {
  constructor(readonly execution: TransportEventDraftExecution, readonly waybills: Pick<MultimodalWaybillsService, "workflow" | "assertReadIn">) {}
  private async authorize(context: TransportEventDraftContext, enterpriseId: string, write = false) {
    await this.waybills.workflow.enterprise(context, Id.parse(enterpriseId), write ? "waybills:execute" : "waybills:read", write);
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: TransportEventDraftContext) => Promise<Result>, purpose: "business" | "original_receipt" = "business") {
    return this.execution.run({ principal, permission: "waybills:read", purpose, write: false }, async (store, access) => {
      const context = { principal, store, access }; await this.authorize(context, enterpriseId); return work(context);
    });
  }
  async sourceIn(context: TransportEventDraftContext, enterpriseId: string, waybillId: string) {
    await this.authorize(context, enterpriseId);
    const selected = await this.waybills.workflow.get(context, "waybill", Id.parse(waybillId));
    await this.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: selected });
    if (selected.operatorEnterpriseId !== enterpriseId || !selected.tripId || ["cancelled", "deleted"].includes(selected.state))
      planConflict("须选择本企业已关联原趟次的有效运单，不能代其他承运方准备物流事实");
    const trip = await this.waybills.workflow.get(context, "trip", selected.tripId);
    await this.waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: trip });
    const bills = (await context.store.waybills.waybills({ tripId: trip.id })).filter(value => !["cancelled", "deleted"].includes(value.state));
    if (!bills.length || bills.length > 500 || new Set(bills.map(value => value.id)).size !== bills.length || !bills.some(value => value.id === selected.id))
      planConflict("原趟次运单范围不完整，不能截断为部分事件草稿");
    const affected: TransportEventSource["affected"] = [];
    for (const bill of [...bills].sort((a, b) => a.id.localeCompare(b.id))) {
      if (bill.tripId !== trip.id || bill.operatorEnterpriseId !== enterpriseId || bill.mode !== trip.assignment.mode) denied("原趟次承运关系不一致");
      await this.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: bill });
      const basis = await this.waybills.workflow.basis(context, bill, "read");
      if (basis.order.projectScope && !basis.project && !basis.reverse?.project) planConflict("项目运单缺少原项目执行依据");
      affected.push({ id: bill.id, revision: bill.revision, number: bill.number, state: bill.state, orderId: basis.order.id, orderRevision: basis.order.revision,
        projectId: basis.reverse?.project?.id ?? basis.project?.project.id ?? null, projectRevision: basis.reverse?.project?.revision ?? basis.project?.project.revision ?? null,
        transactionMode: basis.reverse?.project?.mode ?? basis.project?.project.mode ?? "SINGLE_LEAD", planId: bill.planId, planRevision: basis.plan.revision, planVersion: basis.plan.version,
        ...(basis.reverse ? { reverseExecution: basis.reverse.reference } : {}),
        segmentId: bill.segmentId, commission: basis.commission ? { id: basis.commission.id, revision: basis.commission.revision, version: basis.commission.version } : null,
        cargo: bill.cargo });
    }
    const source = { tenantId: context.access.tenantId, enterpriseId, selectedWaybillId: selected.id,
      trip: { id: trip.id, revision: trip.revision, number: trip.number, state: trip.state, mode: trip.assignment.mode, from: trip.from, to: trip.to }, affected, effect: "whole_trip" as const };
    return assertTransportEventSource({ ...source, sourceHash: requestFingerprint(source) });
  }
  source(principal: CorePrincipal, enterpriseId: string, waybillId: string) { return this.read(principal, enterpriseId, context => this.sourceIn(context, enterpriseId, waybillId)); }
  async assertReadIn(context: TransportEventDraftContext, enterpriseId: string, value: TransportEventDraft) {
    await this.authorize(context, enterpriseId);
    assertTransportEventDraft(value);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId || value.createdBy !== context.access.userId
      || value.source.tenantId !== value.tenantId || value.source.enterpriseId !== enterpriseId) denied("物流准备材料仅向原作者当前获权企业开放");
    // 历史材料仍逐个核当前原对象读权，不以过去同趟关系永久授予读取。
    for (const reference of value.source.affected) {
      const current = await this.waybills.workflow.get(context, "waybill", reference.id);
      await this.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: current });
      if (current.operatorEnterpriseId !== enterpriseId || current.orderId !== reference.orderId) denied("原承运范围已变化，不能释放旧物流材料");
    }
    const trip = await this.waybills.workflow.get(context, "trip", value.source.trip.id);
    await this.waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: trip });
  }
  async draftIn(context: TransportEventDraftContext, enterpriseId: string, id: string) {
    const value = await context.store.transportEventDrafts.get(Id.parse(id));
    if (!value) throw new MultimodalError("not_found", "原物流草稿不存在或不可见");
    await this.assertReadIn(context, enterpriseId, value); return value;
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.draftIn(context, enterpriseId, id)); }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = TransportEventDraftQuery.parse(input);
    return this.read(principal, enterpriseId, async context => {
      const visible: TransportEventDraft[] = [];
      for (let offset = 0; ; offset += 100) {
        const page = await context.store.transportEventDrafts.page(enterpriseId, context.access.userId, { ...query, offset, limit: 100 });
        if (page.total > 2000) planConflict("本人历史物流材料较多，请按原运单筛选后读取");
        for (const value of page.rows) try { await this.assertReadIn(context, enterpriseId, value); visible.push(value); }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
        if (offset + page.rows.length >= page.total) break;
        if (page.rows.length !== 100) planConflict("原草稿分页范围不完整，不能返回不准确计数");
      }
      await this.authorize(context, enterpriseId);
      return TransportEventDraftPage.parse({ rows: visible.slice(query.offset, query.offset + query.limit), total: visible.length });
    });
  }
  async assertReceipt(context: TransportEventDraftContext, receipt: TransportEventDraftReceipt) {
    if (receipt.tenantId !== context.access.tenantId || receipt.requesterUserId !== context.access.userId) denied("原物流草稿收据不属于当前作者");
    const reference = receipt.records[0], current = await this.draftIn(context, receipt.enterpriseId, reference.id),
      original = await context.store.transportEventDrafts.version(reference.id, reference.revision);
    if (!original || original.state !== reference.state || original.id !== current.id || original.tenantId !== receipt.tenantId
      || original.enterpriseId !== receipt.enterpriseId || original.createdBy !== receipt.requesterUserId) return denied("原收据缺少准确草稿历史版本");
    await this.assertReadIn(context, receipt.enterpriseId, original);
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, action: "save" | "withdraw", target: string | null,
    input: Input, work: (context: TransportEventDraftContext) => Promise<TransportEventDraft>) {
    const fingerprint = transportEventDraftOperationFingerprint(principal, enterpriseId, action, target, input);
    return this.execution.run({ principal, permission: "waybills:execute", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.authorize(context, enterpriseId, true);
      const previous = await store.transportEventDrafts.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
        await this.assertReceipt(context, previous.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
      }
      const value = await work(context), receipt = TransportEventDraftReceipt.parse({ domain: "transport_event_draft", operationId: input.operationId,
        tenantId: access.tenantId, enterpriseId, requesterUserId: access.userId, action, records: [{ kind: "transport_event_draft", id: value.id, revision: value.revision, state: value.state }] });
      await store.transportEventDrafts.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveTransportEventDraft.parse(input);
    return this.change(principal, enterpriseId, "save", command.id ?? null, command, async context => {
      const source = await this.sourceIn(context, enterpriseId, command.waybillId), selected = source.affected.find(value => value.id === command.waybillId)!;
      if (selected.revision !== command.expectedWaybillRevision || source.trip.revision !== command.expectedTripRevision)
        throw new MultimodalError("revision_conflict", "原运单或趟次版本已变化，请重读来源");
      const previous = command.id ? await this.draftIn(context, enterpriseId, command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.source.selectedWaybillId !== command.waybillId || previous.source.trip.id !== source.trip.id || previous.kind !== command.kind))
        planConflict("只能编辑本人同一原运单、趟次和事件类型的待核草稿");
      const location = command.kind === "depart" ? source.trip.from : source.trip.to;
      if (location.id !== command.location.id || location.version !== command.location.version) planConflict("发生地点须与原发运或到达节点相符，其他地点沿原异常更正办理");
      if (Date.parse(command.occurrence.occurredAt) > this.waybills.workflow.clock().getTime()) planConflict("待核材料也不能声明未来已经发生的物流事实");
      const value = assertTransportEventDraft({ ...this.waybills.workflow.stamp(context, enterpriseId, previous), state: "draft", kind: command.kind,
        source, occurrence: command.occurrence, location: command.location, locationDescription: command.locationDescription, note: command.note,
        withdrawnAt: null, withdrawalEvidence: null, verification: "pending", submission: null });
      await context.store.transportEventDrafts.save(value, command.expectedRevision); return value;
    });
  }
  withdraw(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = WithdrawTransportEventDraft.parse(input);
    return this.change(principal, enterpriseId, "withdraw", id, command, async context => {
      const previous = await this.draftIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft") planConflict("仅本人未提交的物流草稿可撤回");
      const value = TransportEventDraft.parse({ ...previous, ...this.waybills.workflow.stamp(context, enterpriseId, previous), state: "withdrawn",
        withdrawnAt: this.waybills.workflow.clock().toISOString(), withdrawalEvidence: command.evidence });
      await context.store.transportEventDrafts.save(value, previous.revision); return value;
    });
  }
  receipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    return this.read(principal, enterpriseId, async context => {
      const operation = await context.store.transportEventDrafts.operation(Id.parse(operationId));
      if (operation.status !== "recorded" || operation.receipt.enterpriseId !== enterpriseId || operation.receipt.actorId !== context.access.userId)
        return { status: "unavailable" } as const;
      await this.assertReceipt(context, operation.receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = operation.receipt;
      return { status: "recorded", receipt } as const;
    }, "original_receipt");
  }
}

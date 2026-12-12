/** 待核材料只保存草稿；明确确认后复核原对象版本，沿IncidentTransactions建立正式事项并写同一原收据。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { ExceptionAction, IncidentDraftPreview, IncidentDraftSchema, IncidentDraftSource, SaveIncidentDraft, SubmitIncidentDraft, type IncidentDraft } from "./contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";
import type { IncidentTransactions } from "./incidents";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class IncidentDraftTransactions {
  constructor(readonly workflow: ExceptionsWorkflow, readonly incidents: IncidentTransactions) {}
  private async sourceIn(context: ExceptionsContext, enterpriseId: string | null, command: { orderId: string; waybillId: string | null }, write = false) {
    const source = await this.incidents.sourceIn(context, enterpriseId, command, write);
    return { ...source, reference: IncidentDraftSource.parse({ orderId: source.order.id, orderRevision: source.order.revision,
      waybillId: source.waybill?.id ?? null, waybillRevision: source.waybill?.revision ?? null, operatorEnterpriseId: source.operatorEnterpriseId,
      projectId: source.order.projectScope?.projectId ?? null }) };
  }
  private author(context: ExceptionsContext, value: IncidentDraft, enterpriseId: string | null) {
    if (value.createdBy !== context.access.userId || value.requesterEnterpriseId !== enterpriseId) exceptionDenied("异常准备材料仅供原申请人在原入口办理");
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string | null, work: (context: ExceptionsContext) => Promise<Result>) {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:read" : "orders:self", purpose: "business" },
      (store, access) => work(this.workflow.context(principal, { store, access })));
  }
  source(principal: CorePrincipal, enterpriseId: string | null, orderId: string, waybillId: string | null) {
    return this.read(principal, enterpriseId, async context => (await this.sourceIn(context, enterpriseId, { orderId, waybillId })).reference);
  }
  save(principal: CorePrincipal, enterpriseId: string | null, input: unknown) {
    const command = SaveIncidentDraft.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, enterpriseId ? "exceptions:manage" : "orders:self", "save_incident_draft", command.id ?? command.orderId, command, async context => {
      const { order, reference, operatorEnterpriseId } = await this.sourceIn(context, enterpriseId, command, true);
      expectPlanRevision(order, command.expectedOrderRevision);
      if (reference.waybillRevision !== command.expectedWaybillRevision) planConflict("原运单版本已变化，请重读异常来源");
      const previous = command.id ? await workflow.get(context, "incident_draft", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous) { this.author(context, previous, enterpriseId); if (previous.orderId !== order.id || previous.waybillId !== command.waybillId
        || previous.operatorEnterpriseId !== operatorEnterpriseId || previous.state !== "draft") planConflict("只可编辑本人同合同同执行段的未提交草稿；更换来源须重新准备"); }
      if (Date.parse(command.occurredAt) > workflow.clock().getTime()) planConflict("报告的发生时间不能在未来，待核材料不推定未来事实");
      const value = IncidentDraftSchema.parse({ ...workflow.stamp(context, order, operatorEnterpriseId, previous), state: "draft", requesterEnterpriseId: enterpriseId,
        source: reference, waybillId: command.waybillId, category: command.category, occurredAt: command.occurredAt, description: command.description,
        evidence: command.evidence, submittedIncidentId: null, submittedAt: null, withdrawnAt: null, submissionEvidence: null, withdrawalEvidence: null });
      await context.store.exceptions.save({ kind: "incident_draft", value }, command.expectedRevision);
      return workflow.result(context, order, enterpriseId, command.operationId, "save_incident_draft", [{ kind: "incident_draft", value }]);
    });
  }
  async previewIn(context: ExceptionsContext, enterpriseId: string | null, id: string) {
    const draft = await this.workflow.get(context, "incident_draft", id); this.author(context, draft, enterpriseId);
    await this.workflow.assertReadIn(context, { kind: "incident_draft", value: draft }, enterpriseId ?? undefined);
    if (draft.state !== "draft") planConflict("仅未提交异常草稿可准备提交");
    const { reference } = await this.sourceIn(context, enterpriseId, draft);
    if (hash(reference) !== hash(draft.source)) planConflict("原合同或运单版本已变化，请重读并保存草稿后再确认");
    return IncidentDraftPreview.parse({ draft, current: reference, previewHash: hash({ draft, current: reference }), businessEffect: "report_only", liability: "undetermined" });
  }
  preview(principal: CorePrincipal, enterpriseId: string | null, id: string) {
    return this.read(principal, enterpriseId, context => this.previewIn(context, enterpriseId, id));
  }
  submit(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    const command = SubmitIncidentDraft.parse(input), permission = enterpriseId ? "exceptions:manage" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, (store, access) =>
      this.submitIn(this.workflow.context(principal, { store, access }), enterpriseId, id, command));
  }
  /** 与普通提交相同的业务动作；只供已绑定原Native事务的批准/自动化参加者调用。 */
  submitIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown) {
    const command = SubmitIncidentDraft.parse(input), workflow = this.workflow;
    return workflow.changeIn(context, enterpriseId, enterpriseId ? "exceptions:manage" : "orders:self", "submit_incident_draft", id, command, async context => {
      const preview = await this.previewIn(context, enterpriseId, id), draft = preview.draft; expectPlanRevision(draft, command.expectedRevision);
      if (command.previewHash !== preview.previewHash) planConflict("异常准备材料或来源已变化，请重新确认本次预览");
      const { order, value: incident } = await this.incidents.recordIn(context, enterpriseId, { operationId: command.operationId, orderId: draft.orderId,
        waybillId: draft.waybillId, category: draft.category, occurredAt: draft.occurredAt, description: draft.description, evidence: draft.evidence });
      const value = IncidentDraftSchema.parse({ ...draft, ...workflow.stamp(context, order, draft.operatorEnterpriseId, draft), state: "submitted",
        submittedIncidentId: incident.id, submittedAt: workflow.clock().toISOString(), submissionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "incident_draft", value }, draft.revision);
      const receipt = workflow.result(context, order, enterpriseId, command.operationId, "submit_incident_draft", [{ kind: "incident", value: incident }, { kind: "incident_draft", value }]);
      await workflow.event(context, receipt, "incident_reported", command.evidence); return receipt;
    });
  }
  async observeIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown) {
    const command = SubmitIncidentDraft.parse(input), draft = await this.workflow.get(context, "incident_draft", id);
    this.author(context, draft, enterpriseId); await this.workflow.assertReadIn(context, { kind: "incident_draft", value: draft }, enterpriseId ?? undefined);
    const original = await this.workflow.observeIn(context, enterpriseId, enterpriseId ? "exceptions:manage" : "orders:self", "submit_incident_draft", id, command);
    if (original.status === "recorded" && (!original.receipt.records.some(record => record.kind === "incident_draft" && record.id === id
      && record.revision === command.expectedRevision + 1 && record.state === "submitted")
      || !original.receipt.records.some(record => record.kind === "incident" && record.id === draft.submittedIncidentId)))
      planConflict("原异常提交收据与该草稿不一致");
    return original;
  }
  observe(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    return this.read(principal, enterpriseId, context => this.observeIn(context, enterpriseId, id, input));
  }
  withdraw(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    const command = ExceptionAction.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, enterpriseId ? "exceptions:manage" : "orders:self", "withdraw_incident_draft", id, command, async context => {
      const previous = await workflow.get(context, "incident_draft", id); this.author(context, previous, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      const { order } = await this.sourceIn(context, enterpriseId, previous, true);
      if (previous.state !== "draft") planConflict("已正式提交的异常不能用撤回草稿取消");
      const value = IncidentDraftSchema.parse({ ...previous, ...workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "withdrawn",
        withdrawnAt: workflow.clock().toISOString(), withdrawalEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "incident_draft", value }, previous.revision);
      return workflow.result(context, order, enterpriseId, command.operationId, "withdraw_incident_draft", [{ kind: "incident_draft", value }]);
    });
  }
}

/** 已核草稿只参加原发到事务；保存提交关联与原运单收据一起成立，观察未知结果不重做物流事实。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import { TripOccurrence, WaybillReceiptSchema, type WaybillReceipt } from "../contracts";
import type { WaybillsExecution } from "../ports";
import { MultimodalWaybillsService } from "../service";
import { SubmitTransportEventDraft, TransportEventDraft, TransportEventSubmissionPreview, type TransportEventSubmissionPreview as Preview } from "./contracts";
import type { TransportEventDraftContext } from "./ports";
import type { MultimodalTransportEventDraftService } from "./service";

const denied = (message: string): never => { throw new MultimodalError("denied", message); };
type Command = ReturnType<typeof SubmitTransportEventDraft.parse>;
export class TransportEventDraftSubmissions {
  constructor(readonly drafts: MultimodalTransportEventDraftService) {}
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: TransportEventDraftContext) => Promise<Result>, purpose: "business" | "original_receipt" = "business") {
    return this.drafts.execution.run({ principal, permission: "waybills:read", purpose, write: false }, async (store, access) => {
      const context = { principal, store, access };
      await this.drafts.waybills.workflow.enterprise(context, enterpriseId, "waybills:read"); return work(context);
    });
  }
  async previewIn(context: TransportEventDraftContext, enterpriseId: string, id: string): Promise<Preview> {
    const draft = await this.drafts.draftIn(context, enterpriseId, id);
    if (draft.state !== "draft" || draft.verification !== "pending" || draft.submission) planConflict("只有未提交的待核物流材料可准备正式发生事实");
    const current = await this.drafts.sourceIn(context, enterpriseId, draft.source.selectedWaybillId);
    if (requestFingerprint(current) !== requestFingerprint(draft.source))
      throw new MultimodalError("revision_conflict", "原趟次、合同或运单已变化，请重新保存并核对整趟材料");
    const depart = draft.kind === "depart", location = depart ? current.trip.from : current.trip.to;
    if (current.trip.state !== (depart ? "scheduled" : "departed") || current.affected.some(value => value.state !== (depart ? "loaded" : "departed")))
      planConflict("整趟运单尚未满足本次发运或到达前置，不能只提交其中一部分");
    if (requestFingerprint(location) !== requestFingerprint(draft.location) || Date.parse(draft.occurrence.occurredAt) > this.drafts.waybills.workflow.clock().getTime())
      planConflict("物流发生地点或时间不符合原趟次");
    return TransportEventSubmissionPreview.parse({ draft, current, previewHash: requestFingerprint({ draft, current }) });
  }
  preview(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.previewIn(context, enterpriseId, id)); }
  private originalCommand(draft: TransportEventDraft, command: Command) {
    return TripOccurrence.parse({ operationId: command.operationId, expectedRevision: draft.source.trip.revision, evidence: command.evidence, occurrence: draft.occurrence });
  }
  private fingerprint(context: TransportEventDraftContext, enterpriseId: string, draft: TransportEventDraft, command: Command) {
    // 原WaybillsWorkflow.change的现行输入指纹；收据仍只在原operations保存一次。
    return createHash("sha256").update(JSON.stringify([context.principal.tenantId, context.principal.subjectId, context.principal.audience,
      enterpriseId, "waybills:execute", draft.kind === "depart" ? "depart_trip" : "arrive_trip", draft.source.trip.id, this.originalCommand(draft, command)])).digest("hex");
  }
  private async assertResult(context: TransportEventDraftContext, enterpriseId: string, draft: TransportEventDraft, command: Command, receipt: WaybillReceipt) {
    const state = draft.kind === "depart" ? "departed" : "arrived";
    if (receipt.operationId !== command.operationId || receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== enterpriseId
      || receipt.action !== (draft.kind === "depart" ? "depart_trip" : "arrive_trip") || receipt.requesterUserId !== null
      || receipt.records.filter(value => value.kind === "trip").length !== 1
      || receipt.records.filter(value => value.kind === "waybill").length !== draft.source.affected.length
      || new Set(receipt.records.map(value => `${value.kind}:${value.id}`)).size !== receipt.records.length
      || !receipt.records.some(value => value.kind === "trip" && value.id === draft.source.trip.id && value.revision === draft.source.trip.revision + 1 && value.state === state)
      || draft.source.affected.some(source => !receipt.records.some(value => value.kind === "waybill" && value.id === source.id && value.revision === source.revision + 1 && value.state === state)))
      planConflict("原物流结果未覆盖准确整趟与全部运单");
    await this.drafts.waybills.workflow.assertReceipt(context, receipt);
    for (const reference of receipt.records) {
      const original = await context.store.waybills.version(reference.kind, reference.id, reference.revision);
      if (!original || original.tenantId !== receipt.tenantId || original.state !== reference.state) planConflict("原发到收据缺少准确历史版本");
      if (reference.kind === "waybill" || reference.kind === "trip") {
        const occurrence = "occurrences" in original ? original.occurrences.find(value => value.action === draft.kind
          && requestFingerprint({ occurredAt: value.occurredAt, source: value.source, originalReference: value.originalReference, evidence: value.evidence }) === requestFingerprint(draft.occurrence)) : undefined;
        if (!occurrence) planConflict("原发到收据的实际发生证据不一致");
      }
    }
  }
  async observeIn(context: TransportEventDraftContext, enterpriseId: string, id: string, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: WaybillReceipt }> {
    const command = SubmitTransportEventDraft.parse(input), current = await this.drafts.draftIn(context, enterpriseId, id),
      original = await context.store.transportEventDrafts.version(id, command.expectedRevision);
    if (!original) throw new MultimodalError("not_found", "原物流材料版本不存在");
    await this.drafts.assertReadIn(context, enterpriseId, original);
    if (original.state !== "draft" || original.submission || original.verification !== "pending"
      || requestFingerprint({ draft: original, current: original.source }) !== command.previewHash) planConflict("原提交材料或预览引用不符");
    const operation = await context.store.waybills.operation(command.operationId);
    if (operation.status === "absent") {
      if (current.submission?.operationId === command.operationId) planConflict("草稿已有提交关联但缺少原结果，须核对原事务");
      return { status: "unknown" };
    }
    if (operation.status !== "recorded" || operation.receipt.actorId !== context.access.userId
      || operation.receipt.fingerprint !== this.fingerprint(context, enterpriseId, original, command))
      throw new MultimodalError("operation_conflict", "原操作号属于其他办理，不能另号重发");
    const submission = current.submission;
    if (current.state !== "submitted" || current.verification !== "confirmed" || current.revision !== command.expectedRevision + 1
      || !submission || submission.operationId !== command.operationId || submission.draftRevision !== command.expectedRevision
      || submission.previewHash !== command.previewHash || submission.evidence !== command.evidence)
      throw new MultimodalError("operation_conflict", "原运单结果缺少匹配的草稿提交关联");
    const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = operation.receipt;
    await this.assertResult(context, enterpriseId, original, command, receipt); return { status: "recorded", receipt: WaybillReceiptSchema.parse(receipt) };
  }
  observe(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.read(principal, enterpriseId, context => this.observeIn(context, enterpriseId, id, input), "original_receipt");
  }
  async submitIn(context: TransportEventDraftContext, enterpriseId: string, id: string, input: unknown) {
    const command = SubmitTransportEventDraft.parse(input), workflow = this.drafts.waybills.workflow;
    await workflow.enterprise(context, enterpriseId, "waybills:execute", true);
    const observed = await this.observeIn(context, enterpriseId, id, command); if (observed.status === "recorded") return observed.receipt;
    const preview = await this.previewIn(context, enterpriseId, id), draft = preview.draft; expectPlanRevision(draft, command.expectedRevision);
    if (preview.previewHash !== command.previewHash) throw new MultimodalError("revision_conflict", "物流材料与整趟影响已变化，请重新核定");
    // 原服务的唯一写入口绑定外层已授权事务，不另开连接，也不改变原发到门槛或依赖。
    let active = true, invoked = false;
    const execution: WaybillsExecution = { async run(request, work) {
      if (!active || invoked || request.principal !== context.principal || request.permission !== "waybills:execute" || !request.write
        || request.startsNewBusiness !== false || request.purpose !== "business" || request.administratorId || request.enablingMember)
        return denied("物流提交只能调用本次原身份的发到事务");
      invoked = true; return work(context.store, context.access);
    } };
    const waybills = new MultimodalWaybillsService(execution, workflow.dependencies, workflow.clock);
    try {
      const receipt = await waybills.trips[draft.kind](context.principal, enterpriseId, draft.source.trip.id, this.originalCommand(draft, command));
      await this.assertResult(context, enterpriseId, draft, command, receipt);
      const value = TransportEventDraft.parse({ ...draft, ...workflow.stamp(context, enterpriseId, draft), state: "submitted", verification: "confirmed",
        submission: { operationId: command.operationId, draftRevision: draft.revision, previewHash: command.previewHash,
          evidence: command.evidence, submittedAt: workflow.clock().toISOString() } });
      await context.store.transportEventDrafts.save(value, draft.revision); return receipt;
    } finally { active = false; }
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.drafts.execution.run({ principal, permission: "waybills:execute", purpose: "business", write: true, startsNewBusiness: false },
      (store, access) => this.submitIn({ principal, store, access }, enterpriseId, id, input));
  }
}

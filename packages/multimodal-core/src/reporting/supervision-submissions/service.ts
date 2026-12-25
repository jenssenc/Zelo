/** 原监管流转的同事务确认参加者；期限扩展和原case/event/receipt一并提交，不代企业修改经营事实。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ReportingId, SupervisionIssuance, type ReportReference, type SupervisionCase } from "../contracts";
import { ReportingSupervisionService, type ReportingWorkflow } from "../governance";
import type { ReportingAccess, ReportingContext, ReportingEnterpriseReader, ReportingSources } from "../ports";
import { decodeReportingResult, ReportingReceiptSchema } from "../receipts";
import { readReportingReferenceIn } from "../references";
import type { MultimodalReportingService } from "../service";
import { PreparedSupervisionSubmission, PrepareSupervisionSubmission, SubmitSupervision, SupervisionSubmissionDetail, SupervisionSubmissionResult,
  SupervisionTerms, supervisionSelectionFromCommand } from "./contracts";
import type { SupervisionSubmissionExecution, SupervisionSubmissionStore } from "./ports";
type Context = ReportingContext & { store: SupervisionSubmissionStore };
const denied = (): never => { throw new MultimodalError("denied", "当前政府监管身份或事项范围未授权"); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export class SupervisionSubmissionService {
  constructor(readonly execution: SupervisionSubmissionExecution, private readonly visible: ReportingEnterpriseReader,
    private readonly sources: Pick<ReportingSources, "reference"> & Partial<Pick<ReportingSources, "attachment" | "supervisionEvent">>,
    private readonly clock: () => Date = () => new Date(), private readonly reporting?: Pick<MultimodalReportingService, "supervisionMetricIn">) {}
  private async context(principal: CorePrincipal, store: SupervisionSubmissionStore, access: ReportingAccess, enterpriseId: string, government = true): Promise<Context> {
    ReportingId.parse(enterpriseId);
    if (principal.audience !== "operator" || access.userId !== principal.subjectId || access.tenantId !== principal.tenantId || !access.reportingPermissions?.includes("reporting:read")) return denied();
    if (access.supervisionRead && access.dataScope !== "all") return denied();
    if (government && (!access.supervisionRead || !access.reportingPermissions.includes("reporting:supervision-note"))) return denied();
    // 此入口选择已授予的监管身份；兼任运营的企业集合不能覆盖监管范围，也不能回写原access。
    if (access.supervisionRead) access = { ...access, operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [] };
    const enterprise = await this.visible(store, enterpriseId, access);
    if (enterprise.tenantId !== access.tenantId || enterprise.id !== enterpriseId) return denied();
    if (!access.supervisionRead && !(await store.members(enterpriseId)).some(member => member.active && member.userId === access.userId)) return denied();
    return { store, access, enterprise };
  }
  private reference(context: Context, reference: ReportReference) {
    return readReportingReferenceIn(context, this.sources, reference, "supervision_case");
  }
  /** 原governance服务在已核权的同一context工作；change只收它的固定监管动作。 */
  private workflow(context: Context, principal: CorePrincipal, command?: SubmitSupervision): ReportingWorkflow {
    return { sources: this.sources, reference: (_context, reference) => this.reference(context, reference),
      read: async (actor, enterpriseId, work) => { if (actor !== principal || enterpriseId !== context.enterprise.id) return denied(); return work(context); },
      stamp: (_context, previous) => {
        if (previous && previous.revision >= Number.MAX_SAFE_INTEGER - 1) conflict("监管事项修订已达上限");
        const now = this.clock().toISOString(); return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
          revision: (previous?.revision ?? 0) + 1, createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
      },
      change: async (actor, enterpriseId, permission, action, input, work) => {
        if (!command || actor !== principal || enterpriseId !== context.enterprise.id || permission !== "reporting:supervision-note" || input.operationId !== command.operationId
          || action !== (command.kind === "request" ? "supervision-open" : `supervision-review:${command.caseId}`)) return denied();
        const receipt = ReportingReceiptSchema.parse({ operationId: command.operationId, enterprise: context.enterprise, reporting: await work(context) });
        await context.store.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint: this.fingerprint(context, command) }); return receipt;
      } };
  }
  private fingerprint(context: Context, command: SubmitSupervision) { return requestFingerprint({ actorId: context.access.userId, audience: "operator", action: "supervision-confirmed-submission", command }); }
  private async reply(context: Context, caseId: string) {
    const record = await context.store.reporting.supervisionCase(context.enterprise.id, caseId);
    if (!record || record.tenantId !== context.access.tenantId || record.enterpriseId !== context.enterprise.id) return denied();
    await this.reference(context, record.reference);
    if (record.state !== "awaiting_review") conflict("须读取当前企业回复后复核");
    const events = await context.store.reporting.caseEvents(context.enterprise.id, caseId), replies = events.filter(event => event.caseRevision === record.revision && event.kind === "replied");
    if (replies.length !== 1) conflict("当前事项缺少唯一原回复");
    const reply = replies[0];
    if (reply.caseId !== caseId || reply.tenantId !== context.access.tenantId || reply.enterpriseId !== context.enterprise.id || reply.actorKind !== "enterprise") return denied();
    for (const reference of reply.corrections) await this.reference(context, reference);
    for (const attachment of reply.attachments) {
      const fact = await this.sources.attachment?.(context.store, context.access, context.enterprise.id, attachment.attachmentId);
      if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.attachmentId !== attachment.attachmentId
        || fact.sha256 !== attachment.sha256 || fact.fileName !== attachment.fileName) return denied();
    }
    return { record, reply, terms: await context.store.supervisionTerms.get(context.enterprise.id, caseId) ?? null };
  }
  async prepareIn(principal: CorePrincipal, store: SupervisionSubmissionStore, access: ReportingAccess, input: unknown) {
    const selection = PrepareSupervisionSubmission.parse(input), context = await this.context(principal, store, access, selection.enterpriseId);
    if (selection.kind === "request") {
      if (Date.parse(selection.dueAt) <= this.clock().getTime()) conflict("说明期限须晚于当前提交时间");
      const fact = await this.reference(context, selection.reference), sourceHash = requestFingerprint(fact);
      // 兼容原无材料清单的命令。新签发同时绑定人、单位、用途、材料、期限及预览的原件。
      if (selection.requirements && !access.supervisionSigner) return conflict("当前宿主未提供监管签发人，请核对原账号");
      if (selection.metric && !selection.requirements) return conflict("按指标签发须说明用途和所需最少材料");
      const source = selection.metric && await this.reporting?.supervisionMetricIn(context, principal, selection.reference, selection.metric);
      if (selection.metric && !source) return conflict("尚未接入原监管指标来源");
      const issuance = selection.requirements ? SupervisionIssuance.parse({ requirements: selection.requirements, signer: access.supervisionSigner,
        ...(source && { metric: source.basis }) }) : undefined;
      const command = SubmitSupervision.parse({ ...selection, sourceVersion: fact.sourceVersion, sourceHash,
        ...(issuance && { issuanceHash: requestFingerprint({ tenantId: access.tenantId, userId: access.userId, selection, sourceHash,
          signer: issuance.signer, ...(source && { metric: source.fingerprint }) }) }) });
      return PreparedSupervisionSubmission.parse({ command, preview: { enterpriseId: context.enterprise.id, responsibleEnterprise: context.enterprise.legalName,
        ...(issuance && { issuance }),
        reference: selection.reference, sourceVersion: fact.sourceVersion, dueAt: selection.dueAt, caseId: null, caseRevision: null, question: selection.question,
        replyEventId: null, replyText: null, replyEvidence: null, replyAttachmentCount: 0, correctionCount: 0, decision: "request", text: selection.question, evidence: selection.evidence, businessExecution: false } });
    }
    const original = await this.reply(context, selection.caseId), { record, reply, terms } = original;
    if (record.revision !== selection.expectedRevision) throw new MultimodalError("revision_conflict", "企业回复已变化，请重新确认");
    return PreparedSupervisionSubmission.parse({ command: { ...selection, replyEventId: reply.id, replyHash: requestFingerprint(original) }, preview: {
      enterpriseId: context.enterprise.id, responsibleEnterprise: context.enterprise.legalName, reference: record.reference, sourceVersion: record.sourceVersion,
      ...(terms?.issuance && { issuance: terms.issuance }),
      dueAt: terms?.dueAt ?? null, caseId: record.id, caseRevision: record.revision, question: record.question, replyEventId: reply.id, replyText: reply.text,
      replyEvidence: reply.evidence, replyAttachmentCount: reply.attachments.length, correctionCount: reply.corrections.length,
      decision: selection.decision, text: selection.text, evidence: selection.evidence, businessExecution: false } });
  }
  prepare(principal: CorePrincipal, input: unknown) {
    return this.execution.run({ principal, permission: "reporting:supervision-note", purpose: "business" }, (store, access) => this.prepareIn(principal, store, access, input));
  }
  private async result(context: Context, operationId: string, value: SupervisionCase) {
    const terms = await context.store.supervisionTerms.get(context.enterprise.id, value.id);
    return SupervisionSubmissionResult.parse({ operationId, enterpriseId: context.enterprise.id, caseId: value.id, revision: value.revision, state: value.state,
      sourceUpdatedAt: value.updatedAt, dueAt: terms?.dueAt ?? null, receiptReference: `multimodal:operation:${operationId}`, businessExecution: false });
  }
  async observeIn(principal: CorePrincipal, store: SupervisionSubmissionStore, access: ReportingAccess, input: unknown) {
    const command = SubmitSupervision.parse(input), context = await this.context(principal, store, access, command.enterpriseId), receipt = await store.receipt(command.operationId);
    if (!receipt) return { status: "unavailable" as const };
    if (receipt.actorId !== access.userId || receipt.fingerprint !== this.fingerprint(context, command) || !receipt.reporting) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
    const result = decodeReportingResult(receipt.reporting, access.tenantId, command.enterpriseId);
    if (result?.kind !== "supervision_case" || command.kind === "review" && result.value.id !== command.caseId) conflict("原收据不是本次监管事项");
    if (result?.kind !== "supervision_case") return denied();
    await this.reference(context, result.value.reference);
    return { status: "recorded" as const, receipt: await this.result(context, command.operationId, result.value) };
  }
  observe(principal: CorePrincipal, input: unknown) {
    return this.execution.run({ principal, permission: "reporting:supervision-note", purpose: "original_receipt" }, (store, access) => this.observeIn(principal, store, access, input));
  }
  async submitIn(principal: CorePrincipal, store: SupervisionSubmissionStore, access: ReportingAccess, input: unknown) {
    const command = SubmitSupervision.parse(input), context = await this.context(principal, store, access, command.enterpriseId), existing = await this.observeIn(principal, store, access, command);
    if (existing.status === "recorded") return existing.receipt;
    const current = await this.prepareIn(principal, store, access, supervisionSelectionFromCommand(command));
    if (requestFingerprint(current.command) !== requestFingerprint(command)) throw new MultimodalError("revision_conflict", "签发材料、原对象或企业回复已变化，请重新预览");
    const service = new ReportingSupervisionService(this.workflow(context, principal, command));
    const receipt = command.kind === "request" ? await service.open(principal, command.enterpriseId, { operationId: command.operationId, reference: command.reference, question: command.question, evidence: command.evidence })
      : await service.review(principal, command.enterpriseId, command.caseId, { operationId: command.operationId, expectedRevision: command.expectedRevision, decision: command.decision, text: command.text, evidence: command.evidence });
    if (receipt.reporting.kind !== "supervision_case") return conflict("原监管服务未返回事项收据");
    if (command.kind === "request") await store.supervisionTerms.append(SupervisionTerms.parse({ tenantId: access.tenantId, enterpriseId: command.enterpriseId,
      ...(current.preview.issuance && { issuance: current.preview.issuance }),
      caseId: receipt.reporting.value.id, operationId: command.operationId, dueAt: command.dueAt, sourceHash: command.sourceHash, requestedBy: access.userId, requestedAt: receipt.reporting.value.createdAt }));
    return this.result(context, command.operationId, receipt.reporting.value);
  }
  submit(principal: CorePrincipal, input: unknown) {
    return this.execution.run({ principal, permission: "reporting:supervision-note", purpose: "business", write: true }, async (store, access) => {
      const result = await this.submitIn(principal, store, access, input), original = await store.receipt(result.operationId);
      if (!original) return conflict("原事项收据尚未保存");
      return ReportingReceiptSchema.parse({ operationId: original.operationId, enterprise: original.enterprise, reporting: original.reporting });
    });
  }
  detail(principal: CorePrincipal, enterpriseId: string, caseId: string) {
    ReportingId.parse(caseId); return this.execution.run({ principal, permission: "reporting:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId, false), detail = await new ReportingSupervisionService(this.workflow(context, principal)).get(principal, enterpriseId, caseId);
      const terms = await store.supervisionTerms.get(enterpriseId, caseId) ?? null;
      await access.revalidate?.();
      await this.context(principal, store, access, enterpriseId, false);
      return SupervisionSubmissionDetail.parse({ ...detail, terms });
    });
  }
}

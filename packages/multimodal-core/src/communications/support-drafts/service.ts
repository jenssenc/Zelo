/** 保存未发送答复，不修改工单或投递消息。正式发送只向原 reply 事务提供受控命令和持久发送引用。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { SupportAction, type SupportCase } from "../contracts";
import type { CommunicationAccess } from "../ports";
import { OriginalSupportReplyReceipt, SaveSupportReplyDraft, SendSupportReplyDraft, SupportReplyContent, SupportReplyDraft,
  SupportReplyDraftDetail, SupportReplyDraftPage, SupportReplyDraftQuery, SupportReplyDraftReceipt } from "./contracts";
import type { PreparedSupportReply, StoredSupportReplyDraftReceipt, SupportReplyAuthority, SupportReplyDraftContext,
  SupportReplyDraftExecution, SupportReplyDraftSender, SupportReplyDraftStore } from "./ports";
import { assertSupportReplyDraftIntegrity, supportReplyContentHash, supportReplySource, supportReplySourceVersion } from "./rules";
const denied = (): never => { throw new MultimodalError("denied", "当前身份无权读取或办理该客服答复草稿"); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const expected = (actual: number, wanted: number) => { if (actual !== wanted) throw new MultimodalError("revision_conflict", "工单或草稿已变化，请保留输入并核对当前版本"); };
const missing = (): never => { throw new MultimodalError("not_found", "客服答复草稿不存在或不可见"); };
type PreparedState = { context: SupportReplyDraftContext; input: SendSupportReplyDraft; draft: SupportReplyDraft };
export class MultimodalSupportReplyDraftService {
  private readonly prepared = new WeakMap<PreparedSupportReply, PreparedState>();
  constructor(private readonly execution: SupportReplyDraftExecution, private readonly original: SupportReplyAuthority,
    private readonly sender?: SupportReplyDraftSender, private readonly clock: () => Date = () => new Date()) {}
  private context(principal: CorePrincipal, store: SupportReplyDraftStore, access: CommunicationAccess): SupportReplyDraftContext {
    if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || !access.communicationPermissions.includes("support:read")) denied();
    return { principal, store, access };
  }
  private canReply(context: SupportReplyDraftContext, value: SupportCase) {
    return value.state !== "closed" && context.access.communicationPermissions.includes("support:manage")
      && (!value.governance || value.state !== "resolved" && value.assignedUserId === context.access.userId);
  }
  private async caseIn(context: SupportReplyDraftContext, id: string, write = false) {
    this.context(context.principal, context.store, context.access);
    if (write && !context.access.communicationPermissions.includes("support:manage")) denied();
    const value = await context.store.communications.support(id); if (!value) return missing();
    // 本人可以在原工单追加意见，但不能因此取得客服内部草稿读取权。
    if (await this.original.assertSupport(context, value, write) === "requester") denied();
    if (write && value.governance && !this.canReply(context, value)) denied();
    return value;
  }
  private async draftCaseIn(context: SupportReplyDraftContext, draft: SupportReplyDraft, write = false) {
    assertSupportReplyDraftIntegrity(draft);
    if (draft.tenantId !== context.access.tenantId) denied();
    const value = await this.caseIn(context, draft.caseId, write);
    const { revision: _old, ...saved } = draft.source, { revision: _current, ...current } = supportReplySource(value);
    // 转交不能把前责任范围的内部材料自动暴露给新企业，旧企业也不能凭草稿引用续读。
    if (requestFingerprint(saved) !== requestFingerprint(current)) denied();
    return value;
  }
  private async viewContext(context: SupportReplyDraftContext, value: SupportCase) {
    let canEdit = false;
    if (this.canReply(context, value)) {
      try { canEdit = await this.original.assertSupport(context, value, true) === "staff"; }
      catch (error) { if (!(error instanceof MultimodalError) || !["denied", "state_conflict"].includes(error.code)) throw error; }
    }
    return { value, canEdit, sendStatus: this.sender ? "available" as const : "not_connected" as const,
      attachmentsStatus: this.original.sources.attachments ? "available" as const : "not_connected" as const };
  }
  private run<T>(principal: CorePrincipal, write: boolean, work: (context: SupportReplyDraftContext) => Promise<T>, purpose: "business" | "original_receipt" = "business") {
    return this.execution.run({ principal, permission: write ? "support:manage" : "support:read", purpose, write, startsNewBusiness: false },
      (store, access) => work(this.context(principal, store, access)));
  }
  contextForCase(principal: CorePrincipal, caseId: string) {
    return this.run(principal, false, async context => this.viewContext(context, await this.caseIn(context, caseId)));
  }
  page(principal: CorePrincipal, caseId: string, input: unknown) {
    const query = SupportReplyDraftQuery.parse(input);
    return this.run(principal, false, async context => {
      await this.caseIn(context, caseId);
      const rows: SupportReplyDraft[] = [];
      for (const value of await context.store.supportReplyDrafts.candidates(caseId)) {
        try { await this.draftCaseIn(context, value); }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
        if (!query.state || query.state === value.state) rows.push(value);
      }
      return SupportReplyDraftPage.parse({ rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length });
    });
  }
  detail(principal: CorePrincipal, id: string) {
    return this.run(principal, false, async context => {
      const value = await context.store.supportReplyDrafts.draft(id); if (!value) return missing();
      const source = await this.draftCaseIn(context, value);
      const sourceStatus = source.state === "closed" ? "closed" : value.sourceVersion === supportReplySourceVersion(source) ? "current" : "changed";
      const view = await this.viewContext(context, source);
      return SupportReplyDraftDetail.parse({ value, context: view, sourceStatus,
        canRevise: value.state === "draft" && view.canEdit, canSend: Boolean(this.sender) && view.canEdit && value.state === "draft" && sourceStatus === "current" });
    });
  }
  private async attachments(context: SupportReplyDraftContext, value: SupportCase, content: SupportReplyContent) {
    if (new Set(content.attachments).size !== content.attachments.length) conflict("附件不能重复选择");
    if (content.attachments.length) {
      if (!this.original.sources.attachments) conflict("原文件与客服对象权限接点尚未装配");
      await this.original.sources.attachments!(context, value, content.attachments);
    }
  }
  saveDraft(principal: CorePrincipal, input: unknown): Promise<SupportReplyDraftReceipt> {
    const command = SaveSupportReplyDraft.parse(input);
    if (Boolean(command.draftId) !== (command.expectedRevision > 0)) conflict("新建或修订的草稿引用与版本不符");
    if (command.draftId && !command.revisionReason) conflict("修订须说明本次核对或更正原因");
    const fingerprint = requestFingerprint({ principal, action: "support-reply-draft-save", command });
    return this.run(principal, true, async context => {
      const repository = context.store.supportReplyDrafts, previousOperation = await repository.operation(command.operationId);
      if (previousOperation.status !== "absent") {
        if (previousOperation.status !== "recorded" || previousOperation.receipt.actorId !== context.access.userId || previousOperation.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "操作号已被使用，请核对原办理结果");
        return this.receiptIn(context, previousOperation.receipt);
      }
      const source = await this.caseIn(context, command.caseId, true); expected(source.revision, command.caseRevision);
      if (source.enterpriseId !== command.enterpriseId) denied();
      if (source.state === "closed") conflict("已关闭工单须先从原入口重新开启");
      const previous = command.draftId ? await repository.draft(command.draftId) : undefined;
      if (command.draftId && !previous) return missing();
      if (previous) {
        await this.draftCaseIn(context, previous, true); expected(previous.revision, command.expectedRevision);
        if (previous.caseId !== source.id) conflict("草稿不能改绑其他客服工单");
        if (previous.state !== "draft") conflict("已发送答复保留原记录，请在原工单另起补充草稿");
      }
      const content = SupportReplyContent.parse({ text: command.text, evidence: command.evidence, visibility: command.visibility, attachments: command.attachments });
      await this.attachments(context, source, content);
      const now = this.clock().toISOString(), value = SupportReplyDraft.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId,
        enterpriseId: source.enterpriseId, caseId: source.id, revision: command.expectedRevision + 1, state: "draft", source: supportReplySource(source),
        sourceVersion: supportReplySourceVersion(source), content, contentHash: supportReplyContentHash(content), revisionReason: command.revisionReason,
        createdAt: previous?.createdAt ?? now, createdBy: previous?.createdBy ?? context.access.userId, updatedAt: now, updatedBy: context.access.userId, sent: null });
      await repository.save(value, command.expectedRevision);
      const receipt = SupportReplyDraftReceipt.parse({ operationId: command.operationId, tenantId: value.tenantId, enterpriseId: value.enterpriseId,
        communications: { kind: "support_reply_draft", id: value.id, revision: value.revision, action: previous ? "revise" : "save", actorAudience: "operator",
          caseId: value.caseId, caseRevision: value.source.revision, state: "draft", sourceVersion: value.sourceVersion, contentHash: value.contentHash } });
      await repository.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint }); return receipt;
    });
  }
  /** 原操作查询分支也须调用此处；历史草稿收据不能绕开当前工单与责任范围。 */
  async receiptIn(context: SupportReplyDraftContext, stored: StoredSupportReplyDraftReceipt) {
    const { actorId: _actor, fingerprint: _fingerprint, ...result } = stored;
    const receipt = SupportReplyDraftReceipt.parse(result);
    if (stored.actorId !== context.access.userId || receipt.tenantId !== context.access.tenantId) denied();
    const value = await context.store.supportReplyDrafts.version(receipt.communications.id, receipt.communications.revision);
    if (!value) throw new Error("原操作引用的客服答复草稿版本缺失");
    await this.draftCaseIn(context, value);
    if (receipt.enterpriseId !== value.enterpriseId || value.caseId !== receipt.communications.caseId || value.state !== "draft"
      || value.source.revision !== receipt.communications.caseRevision || value.sourceVersion !== receipt.communications.sourceVersion
      || value.contentHash !== receipt.communications.contentHash) throw new Error("原草稿收据与历史版本不符");
    return receipt;
  }
  originalReceipt(principal: CorePrincipal, operationId: string) {
    return this.run(principal, false, async context => {
      const result = await context.store.supportReplyDrafts.operation(operationId);
      return result.status === "recorded" ? { status: "recorded" as const, receipt: await this.receiptIn(context, result.receipt) } : { status: "unavailable" as const };
    }, "original_receipt");
  }
  async sendDraft(principal: CorePrincipal, input: unknown) {
    const command = SendSupportReplyDraft.parse(input);
    if (principal.audience !== "operator") denied();
    if (!this.sender) conflict("原客服答复同事务发送接点尚未装配，草稿仍未发送");
    const receipt = OriginalSupportReplyReceipt.parse(await this.sender!.send(principal, command));
    if (receipt.operationId !== command.operationId || receipt.tenantId !== principal.tenantId) throw new Error("原客服发送返回了其他操作的结果");
    return receipt;
  }
  /** 原执行器先按原发送操作幂等核对，再调用此方法；本方法不另起事务，也不发送。 */
  async prepareReplyIn(context: SupportReplyDraftContext, input: unknown): Promise<PreparedSupportReply> {
    const command = SendSupportReplyDraft.parse(input), draft = await context.store.supportReplyDrafts.draft(command.draftId);
    if (!draft) return missing();
    const source = await this.draftCaseIn(context, draft, true); expected(draft.revision, command.expectedRevision);
    if (draft.state !== "draft") conflict("该草稿已发送，请读取原发送操作");
    if (source.state === "closed") conflict("工单已关闭，不能发送答复");
    if (draft.sourceVersion !== supportReplySourceVersion(source)) throw new MultimodalError("revision_conflict", "工单已变化，请修订核对草稿后再发送");
    if (command.sourceVersion !== draft.sourceVersion || command.contentHash !== draft.contentHash) conflict("确认的草稿内容或受众版本已变化");
    await this.attachments(context, source, draft.content);
    const action = SupportAction.parse({ operationId: command.operationId, expectedRevision: source.revision, action: "reply", ...draft.content });
    Object.freeze(action.attachments); Object.freeze(action);
    const prepared = Object.freeze({ caseId: source.id, command: action });
    this.prepared.set(prepared, { context, input: command, draft }); return prepared;
  }
  /** 在原reply已持久化原收据/答复后调用。仅登记原引用；共享答复事件仍由原执行器flush，失败整笔回滚。 */
  async recordSentIn(context: SupportReplyDraftContext, prepared: PreparedSupportReply, input: unknown) {
    const held = this.prepared.get(prepared);
    if (!held || held.context !== context) conflict("发送参加者必须来自同一原客服事务的准备步骤");
    const { draft, input: command } = held!, receipt = OriginalSupportReplyReceipt.parse(input);
    if (receipt.operationId !== command.operationId || receipt.tenantId !== draft.tenantId || receipt.enterpriseId !== draft.enterpriseId
      || receipt.communications.id !== draft.caseId || receipt.communications.revision !== draft.source.revision + 1) conflict("原答复结果与确认草稿不符");
    const current = await context.store.supportReplyDrafts.draft(draft.id); if (!current) return missing();
    expected(current.revision, draft.revision);
    if (current.state !== "draft" || current.contentHash !== draft.contentHash || current.sourceVersion !== draft.sourceVersion) conflict("草稿在发送事务中已变化");
    const source = await this.draftCaseIn(context, draft, true); expected(source.revision, receipt.communications.revision);
    const original = await context.store.communications.operation(command.operationId);
    if (original.status !== "recorded" || original.receipt.actorId !== context.access.userId) conflict("原客服回复收据尚未同事务持久化");
    if (original.status === "recorded") {
      const { actorId: _actor, fingerprint: _fingerprint, ...result } = original.receipt;
      if (requestFingerprint(OriginalSupportReplyReceipt.parse(result)) !== requestFingerprint(receipt)) conflict("原客服回复收据与确认结果不符");
    }
    const entry = (await context.store.communications.entries(draft.caseId)).find(row => row.revision === receipt.communications.revision);
    if (!entry || entry.caseId !== draft.caseId || entry.kind !== "reply" || entry.actorId !== context.access.userId || entry.audience !== "operator"
      || supportReplyContentHash({ text: entry.text, evidence: entry.evidence, visibility: entry.visibility, attachments: entry.attachments }) !== draft.contentHash)
      conflict("原工单未找到与确认草稿一致的正式答复");
    const value = SupportReplyDraft.parse({ ...draft, revision: draft.revision + 1, state: "sent", updatedBy: context.access.userId,
      updatedAt: entry!.recordedAt, sent: { operationId: receipt.operationId, entryId: entry!.id, caseRevision: entry!.revision,
        actorId: entry!.actorId, recordedAt: entry!.recordedAt } });
    await context.store.supportReplyDrafts.save(value, draft.revision); this.prepared.delete(prepared); return receipt;
  }
}

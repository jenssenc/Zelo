/** 固定线索模板只写原意图与授权账；发布不发送，当前归属/联系依据变化后不能沿旧授权继续。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import type { CrmLead } from "./lead-contracts";
import type { CrmLeadAccess } from "./lead-ports";
import type { CrmLeadOutreachStore } from "./lead-outreach-service";
import { CrmLeadOutreachSnapshotSchema, CrmLeadOutreachIntentSchema, type CrmLeadOutreachIntent } from "./lead-outreach-contracts";
import { renderCrmOutreachTemplate } from "./outreach-template-service";
import { CrmOutreachTemplateSummarySchema, CrmOutreachTemplateUseSchema, type CrmOutreachTemplateUse } from "./outreach-template-contracts";
import { CreateCrmLeadOutreachTemplateSchema, PreviewCrmLeadOutreachTemplateSchema, DecideCrmLeadOutreachTemplateSchema,
  UseCrmLeadOutreachTemplateSchema, CrmLeadOutreachTemplateDefinitionSchema, CrmLeadOutreachTemplateSchema,
  CrmLeadOutreachTemplateQuerySchema, CrmLeadOutreachTemplatePageSchema, CrmLeadOutreachTemplateDetailSchema,
  CrmLeadOutreachTemplatePreviewSchema, CrmLeadOutreachTemplateReceiptSchema, CrmLeadOutreachTemplateReceiptLookupSchema,
  type CrmLeadOutreachTemplate, type CrmLeadOutreachTemplateDefinition, type CrmLeadOutreachTemplateQuery,
  type CrmLeadOutreachTemplateReceipt } from "./lead-outreach-template-contracts";
import type { z } from "zod";

export interface CrmLeadOutreachTemplateRequest {
  principal: CorePrincipal; leadId: string; action: "read" | "create" | "publish" | "revoke" | "use"; purpose: "business" | "original_receipt";
}
export interface CrmLeadOutreachTemplateAccess extends CrmLeadAccess { automaticApprovalAllowed: boolean; revalidate(): Promise<void> }
export interface CrmStoredLeadOutreachTemplateReceipt { actorId: string; fingerprint: string; result: CrmLeadOutreachTemplateReceipt }
export interface CrmLeadOutreachTemplateStore {
  readonly outreach: CrmLeadOutreachStore;
  list(query: CrmLeadOutreachTemplateQuery): Promise<CrmLeadOutreachTemplate[]>;
  authorization(id: string): Promise<CrmLeadOutreachTemplate | undefined>;
  feedbackStop(value: CrmLeadOutreachTemplate): Promise<boolean>;
  feedbackPending(value: CrmLeadOutreachTemplate): Promise<boolean>;
  insert(value: CrmLeadOutreachTemplate): Promise<void>;
  update(previous: CrmLeadOutreachTemplate, value: CrmLeadOutreachTemplate): Promise<void>;
  consumedIntents(id: string): Promise<number>;
  insertIntent(value: CrmLeadOutreachIntent, authorization: CrmLeadOutreachTemplate): Promise<void>;
  use(value: CrmOutreachTemplateUse, authorization: CrmLeadOutreachTemplate): Promise<void>;
  receipt(id: string): Promise<CrmStoredLeadOutreachTemplateReceipt | undefined>;
  saveReceipt(value: CrmStoredLeadOutreachTemplateReceipt): Promise<void>;
}
export interface CrmLeadOutreachTemplateExecution {
  run<T>(request: CrmLeadOutreachTemplateRequest, work: (store: CrmLeadOutreachTemplateStore, access: CrmLeadOutreachTemplateAccess) => Promise<T>): Promise<T>;
}

export class CrmLeadOutreachTemplateService {
  constructor(private readonly execution: CrmLeadOutreachTemplateExecution, private readonly clock: () => Date = () => new Date(),
    private readonly id: () => string = randomUUID,
    private readonly persistentConsumer: () => "unavailable" | "disabled" | "stopped" | "running" = () => "unavailable") {}
  preview(principal: CorePrincipal, leadId: string, input: unknown) {
    const command = PreviewCrmLeadOutreachTemplateSchema.parse(input);
    return this.run(principal, leadId, "create", async store => {
      const definition = await this.definition(store, leadId, command);
      return CrmLeadOutreachTemplatePreviewSchema.parse({ message: renderCrmOutreachTemplate(definition), variables: definition.template.variables,
        recipient: definition.recipient, mode: definition.mode, validForHours: command.template.validForHours,
        totalIntentLimit: definition.totalIntentLimit, rolling24HourLimit: definition.rolling24HourLimit });
    });
  }
  query(principal: CorePrincipal, leadId: string, input: unknown) {
    const query = CrmLeadOutreachTemplateQuerySchema.parse(input);
    return this.run(principal, leadId, "read", async (store, access) => {
      await store.outreach.lead(); const values = await store.list(query), rows = values.slice(0, query.limit), last = rows.at(-1);
      return CrmLeadOutreachTemplatePageSchema.parse({ rows: rows.map(value => CrmOutreachTemplateSummarySchema.parse({ id: value.id,
        revision: value.revision, name: value.definition.name, mode: value.definition.mode, state: value.state, createdAt: value.createdAt,
        expiresAt: value.definition.expiresAt, totalIntentLimit: value.definition.totalIntentLimit, rolling24HourLimit: value.definition.rolling24HourLimit })),
        next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  read(principal: CorePrincipal, leadId: string, authorizationId: string, input: unknown) {
    CrmLeadOutreachTemplateQuerySchema.pick({}).strict().parse(input); CrmIdSchema.parse(authorizationId);
    return this.run(principal, leadId, "read", async (store, access) => {
      const lead = await store.outreach.lead(), authorization = await this.requireAuthorization(store, authorizationId);
      const consumedIntents = await store.consumedIntents(authorization.id);
      return CrmLeadOutreachTemplateDetailSchema.parse({ authorization, message: renderCrmOutreachTemplate(authorization.definition), consumedIntents,
        eligibility: await this.eligibility(store, lead, authorization, consumedIntents),
        persistentConsumer: access.leadOutreachRunsAvailable ? this.persistentConsumer() : "unavailable" });
    }, "original_receipt");
  }
  create(principal: CorePrincipal, leadId: string, input: unknown) {
    const command = CreateCrmLeadOutreachTemplateSchema.parse(input);
    return this.run(principal, leadId, "create", async (store, access) => {
      await store.outreach.lead(); const fingerprint = requestFingerprint([access.tenantId, access.userId, { leadId }, "outreach.template.create", command]);
      const previous = await this.previous(store, access, command.operationId, fingerprint); if (previous) return previous;
      const definition = await this.definition(store, leadId, command), at = definition.startsAt;
      const value = CrmLeadOutreachTemplateSchema.parse({ id: this.id(), ownerId: access.userId, revision: 1, state: "draft", definition,
        definitionHash: requestFingerprint(definition), createdAt: at, updatedAt: at });
      await store.insert(value); return this.record(store, access, value, command.operationId, "template_created", fingerprint);
    });
  }
  decide(principal: CorePrincipal, leadId: string, authorizationId: string, action: "publish" | "revoke", input: unknown) {
    const command = DecideCrmLeadOutreachTemplateSchema.parse(input); CrmIdSchema.parse(authorizationId);
    if (!["publish", "revoke"].includes(action)) throw new CrmError("denied", "线索模板动作未登记");
    return this.run(principal, leadId, action, async (store, access) => {
      // 原授权人可安全撤回旧委托；撤回不释放线索正文，也不借用新的销售负责人身份。
      const lead = action === "publish" ? await store.outreach.lead() : undefined;
      const fingerprint = requestFingerprint([access.tenantId, access.userId, { leadId }, `outreach.template.${action}`, authorizationId, command]);
      const previous = await this.previous(store, access, command.operationId, fingerprint); if (previous) return previous;
      const value = await this.requireAuthorization(store, authorizationId);
      if (value.revision !== command.expectedRevision || value.definitionHash !== command.definitionHash || value.revision === Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "原线索模板授权已变化");
      if (value.state === "revoked" || action === "publish" && value.state !== "draft")
        throw new CrmError("state_conflict", "已发布模板不能修改、重复发布或恢复原授权");
      if (action === "publish" && (await this.currentRelation(store, lead!, value.definition) !== "eligible"
        || Date.parse(value.definition.expiresAt) <= this.now().getTime() || await store.feedbackStop(value) || await store.feedbackPending(value)))
        throw new CrmError("state_conflict", "原线索、联系依据、反馈或有效期已变化，不能发布旧模板");
      if (action === "publish" && value.definition.mode === "bounded_automatic" && !access.automaticApprovalAllowed)
        throw new CrmError("denied", "自动模式发布须具备当前显式批准、发送和模板使用权限");
      const at = this.now().toISOString(), revision = value.revision + 1;
      const next = CrmLeadOutreachTemplateSchema.parse({ ...value, revision, updatedAt: at,
        ...(action === "publish" ? { state: "published", publication: { actorId: access.userId, at, revision, definitionHash: value.definitionHash, reason: command.reason } }
          : { state: "revoked", revocation: { actorId: access.userId, at, reason: command.reason } }) });
      await store.update(value, next);
      return this.record(store, access, next, command.operationId, action === "publish" ? "template_published" : "template_revoked", fingerprint);
    }, action === "revoke" ? "original_receipt" : "business");
  }
  prepare(principal: CorePrincipal, leadId: string, authorizationId: string, input: unknown) {
    const command = UseCrmLeadOutreachTemplateSchema.parse(input); CrmIdSchema.parse(authorizationId);
    return this.run(principal, leadId, "use", async (store, access) => {
      const lead = await store.outreach.lead();
      const fingerprint = requestFingerprint([access.tenantId, access.userId, { leadId }, "outreach.template.use", authorizationId, command]);
      const previous = await this.previous(store, access, command.operationId, fingerprint); if (previous) return previous;
      const value = await this.requireAuthorization(store, authorizationId), consumed = await store.consumedIntents(value.id);
      if (value.revision !== command.expectedRevision || value.definitionHash !== command.definitionHash)
        throw new CrmError("revision_conflict", "原线索模板版本已变化");
      if (await this.eligibility(store, lead, value, consumed) !== "eligible")
        throw new CrmError("state_conflict", "原授权、联系依据或额度不允许准备");
      const automatic = value.definition.mode === "bounded_automatic";
      if (automatic && !access.automaticApprovalAllowed) throw new CrmError("denied", "原发布人已无自动批准或派发资格");
      const now = this.now(), definition = value.definition, publication = value.publication!;
      const snapshot = CrmLeadOutreachSnapshotSchema.parse({ leadId, leadRevision: definition.leadRevision,
        pointId: definition.pointId, pointRevision: definition.pointRevision, preferenceRevision: definition.preferenceRevision,
        recipient: definition.recipient, destinationKey: definition.destinationKey, channel: definition.channel, purpose: definition.purpose,
        message: renderCrmOutreachTemplate(definition), template: { kind: "published", version: 1, authorizationId: value.id,
          publishedRevision: publication.revision, definitionHash: value.definitionHash, mode: definition.mode, variables: definition.template.variables },
        expiresAt: new Date(Math.min(Date.parse(definition.expiresAt), now.getTime() + definition.messageLifetimeHours * 3600000)).toISOString() });
      const sourceKey = requestFingerprint([access.tenantId, "crm.outreach.template", value.id, command.operationId]), contentHash = requestFingerprint(snapshot);
      const intent = CrmLeadOutreachIntentSchema.parse({ id: this.id(), ownerId: access.userId, sourceKey, snapshot, contentHash, revision: 1,
        state: automatic ? "approved" : "pending_approval", createdAt: now.toISOString(), updatedAt: now.toISOString(),
        ...(automatic ? { approval: { actorId: publication.actorId, at: now.toISOString(), contentHash, reason: publication.reason,
          basis: { kind: "bounded_authorization", authorizationId: value.id, publishedRevision: publication.revision, definitionHash: value.definitionHash } } } : {}) });
      await store.insertIntent(intent, value);
      await store.use(CrmOutreachTemplateUseSchema.parse({ authorizationId: value.id, publishedRevision: publication.revision,
        definitionHash: value.definitionHash, sourceKey, operationId: command.operationId, intentId: intent.id, at: now.toISOString() }), value);
      return this.record(store, access, value, command.operationId, "intent_prepared", fingerprint, intent);
    });
  }
  receipt(principal: CorePrincipal, leadId: string, operationId: string, input: unknown) {
    CrmLeadOutreachTemplateQuerySchema.pick({}).strict().parse(input); CrmIdSchema.parse(operationId);
    return this.run(principal, leadId, "read", async (store, access) => {
      await store.outreach.lead(); const original = await store.receipt(operationId);
      if (!original || original.actorId !== access.userId || original.result.leadId !== leadId)
        return CrmLeadOutreachTemplateReceiptLookupSchema.parse({ status: "unavailable" });
      await this.requireAuthorization(store, original.result.authorizationId);
      if (original.result.intentId && !await store.outreach.intent(original.result.intentId))
        throw new CrmError("not_found", "原模板意图不在当前本人线索范围");
      return CrmLeadOutreachTemplateReceiptLookupSchema.parse({ status: "recorded", receipt: original.result });
    }, "original_receipt");
  }
  private async definition(store: CrmLeadOutreachTemplateStore, leadId: string, command: z.infer<typeof PreviewCrmLeadOutreachTemplateSchema>) {
    const lead = await store.outreach.lead(), target = await store.outreach.point(command.pointId);
    if (!target) throw new CrmError("not_found", "当前线索的邮箱联系点不可读");
    if (lead.revision !== command.expectedLeadRevision || target.point.revision !== command.expectedPointRevision)
      throw new CrmError("revision_conflict", "线索或联系点已变化，请重读并预览");
    const preference = target.point.preferences.find(value => value.channel === "email" && value.purpose === command.template.purpose);
    if (lead.archived || !["new", "following"].includes(lead.state) || lead.kind === "unknown" || target.point.retiredAt || !preference
      || await store.outreach.decision(target, command.template.purpose) !== "allowed")
      throw new CrmError("state_conflict", "未核定身份、未知或拒绝联系依据不能创建触达模板");
    const now = this.now();
    const definition = CrmLeadOutreachTemplateDefinitionSchema.parse({ leadId, leadRevision: lead.revision, pointId: target.point.id,
      pointRevision: target.point.revision, preferenceRevision: preference.revision, recipient: target.normalized, destinationKey: target.destinationKey,
      channel: "email", name: command.template.name, mode: command.template.mode, purpose: command.template.purpose,
      template: { version: 1, message: command.template.message, variables: { leadName: lead.name } },
      startsAt: now.toISOString(), expiresAt: new Date(now.getTime() + command.template.validForHours * 3600000).toISOString(),
      messageLifetimeHours: command.template.messageLifetimeHours, totalIntentLimit: command.template.totalIntentLimit, rolling24HourLimit: command.template.rolling24HourLimit });
    renderCrmOutreachTemplate(definition); return definition;
  }
  private async currentRelation(store: CrmLeadOutreachTemplateStore, lead: CrmLead, definition: CrmLeadOutreachTemplateDefinition) {
    const target = await store.outreach.point(definition.pointId);
    if (lead.archived || !["new", "following"].includes(lead.state) || lead.kind === "unknown" || lead.revision !== definition.leadRevision
      || !target || target.point.retiredAt || target.point.revision !== definition.pointRevision || target.normalized !== definition.recipient
      || target.destinationKey !== definition.destinationKey
      || target.point.preferences.find(value => value.channel === "email" && value.purpose === definition.purpose)?.revision !== definition.preferenceRevision)
      return "relationship_changed" as const;
    return await store.outreach.decision(target, definition.purpose) === "allowed" ? "eligible" as const : "contact_not_allowed" as const;
  }
  private async eligibility(store: CrmLeadOutreachTemplateStore, lead: CrmLead, value: CrmLeadOutreachTemplate, consumed: number) {
    if (value.state !== "published") return value.state === "draft" ? "draft" as const : "revoked" as const;
    if (Date.parse(value.definition.expiresAt) <= this.now().getTime()) return "expired" as const;
    if (await store.feedbackStop(value)) return "feedback_received" as const;
    if (await store.feedbackPending(value)) return "feedback_pending" as const;
    const relation = await this.currentRelation(store, lead, value.definition);
    if (relation !== "eligible") return relation;
    if (consumed >= value.definition.totalIntentLimit) return "quota_exhausted" as const;
    return "eligible" as const;
  }
  private async previous(store: CrmLeadOutreachTemplateStore, access: CrmLeadOutreachTemplateAccess, operationId: string, fingerprint: string) {
    const value = await store.receipt(operationId); if (!value) return;
    if (value.actorId !== access.userId || value.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原模板操作键已用于不同请求");
    await this.requireAuthorization(store, value.result.authorizationId); return value.result;
  }
  private async record(store: CrmLeadOutreachTemplateStore, access: CrmLeadOutreachTemplateAccess, value: CrmLeadOutreachTemplate,
    operationId: string, action: CrmLeadOutreachTemplateReceipt["action"], fingerprint: string, intent?: CrmLeadOutreachIntent) {
    const result = CrmLeadOutreachTemplateReceiptSchema.parse({ operationId, authorizationId: value.id, leadId: value.definition.leadId,
      revision: value.revision, action, ...(intent ? { intentId: intent.id, intentRevision: intent.revision } : {}) });
    await store.saveReceipt({ actorId: access.userId, fingerprint, result }); return result;
  }
  private async requireAuthorization(store: CrmLeadOutreachTemplateStore, id: string) {
    const value = await store.authorization(id); if (!value) throw new CrmError("not_found", "原模板不在当前本人线索范围"); return value;
  }
  private run<T>(principal: CorePrincipal, leadId: string, action: CrmLeadOutreachTemplateRequest["action"],
    work: (store: CrmLeadOutreachTemplateStore, access: CrmLeadOutreachTemplateAccess) => Promise<T>, purpose: CrmLeadOutreachTemplateRequest["purpose"] = "business") {
    if (principal.audience !== "operator") throw new CrmError("denied", "模板须使用当前正式操作员授权");
    CrmIdSchema.parse(leadId); return this.execution.run({ principal, leadId, action, purpose }, work);
  }
  private now() { const value = this.clock(); if (!Number.isFinite(value.getTime())) throw new CrmError("state_conflict", "当前CRM时间不可核定"); return value; }
}

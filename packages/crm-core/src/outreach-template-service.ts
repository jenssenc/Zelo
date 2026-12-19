/** 固定模板仅向原CRM意图账写入；自动批准引用已发布有界授权，绝不直接发送或制造后台身份。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { CrmOutreachMessageSchema, CrmOutreachRelationSchema, CrmOutreachIntentSchema, CrmOutreachSnapshotSchema,
  type CrmOutreachIntent } from "./outreach-contracts";
import type { CrmOutreachAccess, CrmOutreachScope, CrmOutreachStore, CrmOutreachContext } from "./outreach-service";
import { CreateCrmOutreachTemplateSchema, PreviewCrmOutreachTemplateSchema, DecideCrmOutreachTemplateSchema,
  UseCrmOutreachTemplateSchema, CrmOutreachTemplateDefinitionSchema, CrmOutreachTemplateSchema,
  CrmOutreachTemplateQuerySchema, CrmOutreachTemplatePageSchema, CrmOutreachTemplateSummarySchema,
  CrmOutreachTemplateDetailSchema, CrmOutreachTemplatePreviewSchema, CrmOutreachTemplateReceiptSchema,
  CrmOutreachTemplateReceiptLookupSchema, CrmOutreachTemplateUseSchema,
  type CrmOutreachTemplateDefinition, type CrmOutreachTemplate, type CrmOutreachTemplateReceipt,
  type CrmOutreachTemplateQuery, type CrmOutreachTemplateUse } from "./outreach-template-contracts";
import type { z } from "zod";
import type { CrmLeadOutreachTemplateDefinition, CrmAnyOutreachTemplate } from "./lead-outreach-template-contracts";
import type { CrmLeadOutreachIntent } from "./lead-outreach-contracts";

export interface CrmOutreachTemplateAccess extends CrmOutreachAccess { automaticApprovalAllowed: boolean }
export interface CrmOutreachTemplateRequest { principal: CorePrincipal; scope: CrmOutreachScope;
  action: "read" | "create" | "publish" | "revoke" | "use"; purpose: "business" | "original_receipt" }
export interface CrmStoredOutreachTemplateReceipt { actorId: string; fingerprint: string; result: CrmOutreachTemplateReceipt }
export interface CrmOutreachTemplateStore {
  readonly outreach: CrmOutreachStore;
  list(query: CrmOutreachTemplateQuery): Promise<CrmOutreachTemplate[]>;
  authorization(id: string): Promise<CrmOutreachTemplate | undefined>;
  feedbackStop?(authorization: CrmOutreachTemplate): Promise<boolean>;
  feedbackPending?(authorization: CrmOutreachTemplate): Promise<boolean>;
  insert(value: CrmOutreachTemplate): Promise<void>;
  update(previous: CrmOutreachTemplate, value: CrmOutreachTemplate): Promise<void>;
  consumedIntents(id: string): Promise<number>;
  insertIntent(value: CrmOutreachIntent, authorization: CrmOutreachTemplate): Promise<void>;
  use(value: CrmOutreachTemplateUse, authorization: CrmOutreachTemplate): Promise<void>;
  receipt(id: string): Promise<CrmStoredOutreachTemplateReceipt | undefined>;
  saveReceipt(value: CrmStoredOutreachTemplateReceipt): Promise<void>;
}
export interface CrmOutreachTemplateExecution { run<T>(request: CrmOutreachTemplateRequest,
  work: (store: CrmOutreachTemplateStore, access: CrmOutreachTemplateAccess) => Promise<T>): Promise<T> }

export function renderCrmOutreachTemplate(definition: Pick<CrmOutreachTemplateDefinition, "template"> | Pick<CrmLeadOutreachTemplateDefinition, "template">) {
  const { message, variables } = definition.template;
  const render = (text: string) => {
    const value = text.replace(/\{\{([^{}]*)\}\}/gu, (_match, key: string) => {
      const variable = Object.hasOwn(variables, key) ? (variables as Record<string, string | undefined>)[key] : undefined;
      if (!["customerName", "contactName", "leadName"].includes(key) || !variable)
        throw new CrmError("state_conflict", "模板仅支持当前获权对象的已登记名称变量，缺失变量不能派发");
      return variable;
    });
    if (value.includes("{{") || value.includes("}}")) throw new CrmError("state_conflict", "模板变量格式不可核定");
    return value;
  };
  // 插值之后重新核正文长度与邮件标题规则，姓名不能引入邮件头或越界内容。
  return CrmOutreachMessageSchema.parse({ subject: render(message.subject), text: render(message.text) });
}
export function matchesCrmOutreachTemplate(intent: CrmOutreachIntent | CrmLeadOutreachIntent, value: CrmAnyOutreachTemplate) {
  const { snapshot } = intent, reference = snapshot.template, definition = value.definition;
  if (reference.kind !== "published" || !value.publication) return false;
  if (("leadId" in definition) !== ("leadId" in snapshot)) return false;
  const target = "leadId" in definition ? { leadId: definition.leadId, leadRevision: definition.leadRevision }
    : { customerId: definition.customerId, ...(definition.contactId ? { contactId: definition.contactId } : {}),
      customerRevision: definition.customerRevision, ...(definition.contactRevision ? { contactRevision: definition.contactRevision } : {}) };
  const expected = { ...target,
    pointId: definition.pointId, pointRevision: definition.pointRevision, preferenceRevision: definition.preferenceRevision,
    recipient: definition.recipient, destinationKey: definition.destinationKey, channel: definition.channel, purpose: definition.purpose,
    message: renderCrmOutreachTemplate(definition), template: { kind: "published", version: 1, authorizationId: value.id,
      publishedRevision: value.publication.revision, definitionHash: value.definitionHash, mode: definition.mode, variables: definition.template.variables },
    expiresAt: snapshot.expiresAt };
  return intent.ownerId === value.ownerId && reference.authorizationId === value.id
    && requestFingerprint(expected) === requestFingerprint(snapshot)
    && Date.parse(intent.createdAt) >= Date.parse(value.publication.at)
    && Date.parse(snapshot.expiresAt) <= Math.min(Date.parse(definition.expiresAt), Date.parse(intent.createdAt) + definition.messageLifetimeHours * 3600000)
    && (definition.mode !== "bounded_automatic" || Boolean(intent.approval?.basis
      && intent.approval.basis.authorizationId === value.id && intent.approval.basis.publishedRevision === value.publication.revision
      && intent.approval.basis.definitionHash === value.definitionHash && intent.approval.actorId === value.publication.actorId));
}

export class CrmOutreachTemplateService {
  constructor(private readonly execution: CrmOutreachTemplateExecution, private readonly clock: () => Date = () => new Date(),
    private readonly id: () => string = randomUUID,
    private readonly persistentConsumer: () => "unavailable" | "disabled" | "stopped" | "running" = () => "unavailable") {}
  preview(principal: CorePrincipal, customerId: string, input: unknown) {
    const command = PreviewCrmOutreachTemplateSchema.parse(input);
    return this.run(principal, { customerId, contactId: command.contactId }, "create", async store => {
      const definition = await this.definition(store, customerId, command);
      return CrmOutreachTemplatePreviewSchema.parse({ message: renderCrmOutreachTemplate(definition), variables: definition.template.variables,
        recipient: definition.recipient, mode: definition.mode, validForHours: command.template.validForHours,
        totalIntentLimit: definition.totalIntentLimit, rolling24HourLimit: definition.rolling24HourLimit });
    });
  }
  query(principal: CorePrincipal, customerId: string, input: unknown) {
    const query = CrmOutreachTemplateQuerySchema.parse(input);
    return this.run(principal, { customerId, contactId: query.contactId }, "read", async store => {
      await store.outreach.context(); const values = await store.list(query), page = values.slice(0, query.limit), last = page.at(-1);
      return CrmOutreachTemplatePageSchema.parse({ rows: page.map(value => CrmOutreachTemplateSummarySchema.parse({ id: value.id, revision: value.revision,
        name: value.definition.name, mode: value.definition.mode, state: value.state, createdAt: value.createdAt, expiresAt: value.definition.expiresAt,
        totalIntentLimit: value.definition.totalIntentLimit, rolling24HourLimit: value.definition.rolling24HourLimit })),
        next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  read(principal: CorePrincipal, customerId: string, authorizationId: string, input: unknown) {
    const scope = this.scope(customerId, input); CrmIdSchema.parse(authorizationId);
    return this.run(principal, scope, "read", async (store, access) => {
      const context = await store.outreach.context(), authorization = await this.requireAuthorization(store, authorizationId);
      const consumedIntents = await store.consumedIntents(authorization.id);
      return CrmOutreachTemplateDetailSchema.parse({ authorization, message: renderCrmOutreachTemplate(authorization.definition), consumedIntents,
        eligibility: await this.eligibility(store, context, authorization, consumedIntents),
        persistentConsumer: access.persistentOutreachAvailable ? this.persistentConsumer() : "unavailable" });
    }, "original_receipt");
  }
  create(principal: CorePrincipal, customerId: string, input: unknown) {
    const command = CreateCrmOutreachTemplateSchema.parse(input), scope = { customerId, contactId: command.contactId };
    return this.run(principal, scope, "create", async (store, access) => {
      await store.outreach.context(); const fingerprint = requestFingerprint([access.tenantId, access.userId, scope, "outreach.template.create", command]);
      const previous = await this.previous(store, access, command.operationId, fingerprint); if (previous) return previous;
      const definition = await this.definition(store, customerId, command), at = definition.startsAt;
      const value = CrmOutreachTemplateSchema.parse({ id: this.id(), ownerId: access.userId, revision: 1, state: "draft",
        definition, definitionHash: requestFingerprint(definition), createdAt: at, updatedAt: at });
      await store.insert(value); return this.record(store, access, value, command.operationId, "template_created", fingerprint);
    });
  }
  decide(principal: CorePrincipal, customerId: string, authorizationId: string, action: "publish" | "revoke", input: unknown) {
    const command = DecideCrmOutreachTemplateSchema.parse(input), scope = this.scope(customerId, command.contactId ? { contactId: command.contactId } : {});
    CrmIdSchema.parse(authorizationId);
    if (!["publish", "revoke"].includes(action)) throw new CrmError("denied", "模板动作未登记");
    return this.run(principal, scope, action, async (store, access) => {
      // 撤回只写原授权的停止事实，不释放客户正文；转交或撤发送权后仍可由原授权人安全停止。
      const context = action === "publish" ? await store.outreach.context() : undefined;
      const fingerprint = requestFingerprint([access.tenantId, access.userId, scope, `outreach.template.${action}`, authorizationId, command]);
      const previous = await this.previous(store, access, command.operationId, fingerprint); if (previous) return previous;
      const authorization = await this.requireAuthorization(store, authorizationId);
      if (authorization.revision !== command.expectedRevision || authorization.definitionHash !== command.definitionHash || authorization.revision === Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "模板或原授权修订已变化");
      if (authorization.state === "revoked" || action === "publish" && authorization.state !== "draft")
        throw new CrmError("state_conflict", "已发布模板不能修改、重发版本或恢复撤回的授权");
      if (action === "publish" && (await this.currentRelation(store, context!, authorization.definition) !== "eligible"
        || Date.parse(authorization.definition.expiresAt) <= this.now().getTime() || await store.feedbackStop?.(authorization) || await store.feedbackPending?.(authorization)))
        throw new CrmError("state_conflict", "原关系、联系许可或有效期已变化，不能发布旧模板");
      if (action === "publish" && authorization.definition.mode === "bounded_automatic" && !access.automaticApprovalAllowed)
        throw new CrmError("denied", "自动模式发布必须具备当前显式批准和发送权限");
      const at = this.now().toISOString(), revision = authorization.revision + 1;
      const next = CrmOutreachTemplateSchema.parse({ ...authorization, revision, updatedAt: at,
        ...(action === "publish" ? { state: "published", publication: { actorId: access.userId, at, revision, definitionHash: authorization.definitionHash, reason: command.reason } }
          : { state: "revoked", revocation: { actorId: access.userId, at, reason: command.reason } }) });
      await store.update(authorization, next);
      return this.record(store, access, next, command.operationId, action === "publish" ? "template_published" : "template_revoked", fingerprint);
    }, action === "revoke" ? "original_receipt" : "business");
  }
  prepare(principal: CorePrincipal, customerId: string, authorizationId: string, input: unknown) {
    const command = UseCrmOutreachTemplateSchema.parse(input), scope = this.scope(customerId, command.contactId ? { contactId: command.contactId } : {});
    CrmIdSchema.parse(authorizationId);
    return this.run(principal, scope, "use", async (store, access) => {
      const context = await store.outreach.context();
      const fingerprint = requestFingerprint([access.tenantId, access.userId, scope, "outreach.template.use", authorizationId, command]);
      const previous = await this.previous(store, access, command.operationId, fingerprint); if (previous) return previous;
      const authorization = await this.requireAuthorization(store, authorizationId), consumed = await store.consumedIntents(authorization.id);
      if (authorization.revision !== command.expectedRevision || authorization.definitionHash !== command.definitionHash)
        throw new CrmError("revision_conflict", "模板授权已变化，不能沿旧版本准备");
      if (await this.eligibility(store, context, authorization, consumed) !== "eligible")
        throw new CrmError("state_conflict", "原授权或联系关系已失效，或已达到固定总额度");
      const automatic = authorization.definition.mode === "bounded_automatic";
      if (automatic && !access.automaticApprovalAllowed) throw new CrmError("denied", "当前原授权人已无自动批准或派发资格");
      const now = this.now(), definition = authorization.definition, publication = authorization.publication!;
      const snapshot = CrmOutreachSnapshotSchema.parse({ customerId: scope.customerId, ...(scope.contactId ? { contactId: scope.contactId } : {}),
        customerRevision: definition.customerRevision, ...(definition.contactRevision ? { contactRevision: definition.contactRevision } : {}),
        pointId: definition.pointId, pointRevision: definition.pointRevision, preferenceRevision: definition.preferenceRevision,
        recipient: definition.recipient, destinationKey: definition.destinationKey, channel: definition.channel, purpose: definition.purpose,
        message: renderCrmOutreachTemplate(definition), template: { kind: "published", version: 1, authorizationId: authorization.id,
          publishedRevision: publication.revision, definitionHash: authorization.definitionHash, mode: definition.mode, variables: definition.template.variables },
        expiresAt: new Date(Math.min(Date.parse(definition.expiresAt), now.getTime() + definition.messageLifetimeHours * 3600000)).toISOString() });
      const sourceKey = requestFingerprint([access.tenantId, "crm.outreach.template", authorization.id, command.operationId]), contentHash = requestFingerprint(snapshot);
      const intent = CrmOutreachIntentSchema.parse({ id: this.id(), ownerId: access.userId, sourceKey, snapshot, contentHash, revision: 1,
        state: automatic ? "approved" : "pending_approval", createdAt: now.toISOString(), updatedAt: now.toISOString(),
        ...(automatic ? { approval: { actorId: publication.actorId, at: now.toISOString(), contentHash, reason: publication.reason,
          basis: { kind: "bounded_authorization", authorizationId: authorization.id, publishedRevision: publication.revision, definitionHash: authorization.definitionHash } } } : {}) });
      await store.insertIntent(intent, authorization);
      await store.use(CrmOutreachTemplateUseSchema.parse({ authorizationId: authorization.id, publishedRevision: publication.revision,
        definitionHash: authorization.definitionHash, sourceKey, operationId: command.operationId, intentId: intent.id, at: now.toISOString() }), authorization);
      return this.record(store, access, authorization, command.operationId, "intent_prepared", fingerprint, intent);
    });
  }
  receipt(principal: CorePrincipal, customerId: string, operationId: string, input: unknown) {
    const scope = this.scope(customerId, input); CrmIdSchema.parse(operationId);
    return this.run(principal, scope, "read", async (store, access) => {
      await store.outreach.context(); const original = await store.receipt(operationId);
      if (!original || original.actorId !== access.userId || original.result.customerId !== scope.customerId || original.result.contactId !== scope.contactId)
        return CrmOutreachTemplateReceiptLookupSchema.parse({ status: "unavailable" });
      await this.requireAuthorization(store, original.result.authorizationId);
      if (original.result.intentId && !await store.outreach.intent(original.result.intentId)) throw new CrmError("not_found", "原模板意图不在当前本人范围");
      return CrmOutreachTemplateReceiptLookupSchema.parse({ status: "recorded", receipt: original.result });
    }, "original_receipt");
  }
  private async definition(store: CrmOutreachTemplateStore, customerId: string, command: z.infer<typeof PreviewCrmOutreachTemplateSchema>) {
    const context = await store.outreach.context(), target = await store.outreach.point(command.pointId);
    if (!target) throw new CrmError("not_found", "当前关系的邮箱联系点不可读");
    if (context.customer.revision !== command.expectedCustomerRevision || target.point.revision !== command.expectedPointRevision)
      throw new CrmError("revision_conflict", "客户或联系点已变化，请重读并预览");
    const preference = target.point.preferences.find(value => value.channel === "email" && value.purpose === command.template.purpose);
    if (context.customer.archived || context.customer.mergedIntoId || context.contact?.endedAt || target.point.retiredAt || target.point.mergedIntoId
      || !preference || await store.outreach.decision(target, command.template.purpose) !== "allowed")
      throw new CrmError("state_conflict", "模板不能把未知、拒绝或无效关系变成可联系");
    const now = this.now(), variables = { customerName: context.customer.name, ...(context.contact ? { contactName: context.contact.displayName } : {}) };
    const definition = CrmOutreachTemplateDefinitionSchema.parse({ customerId, ...(command.contactId ? { contactId: command.contactId } : {}),
      customerRevision: context.customer.revision, ...(context.contact ? { contactRevision: context.contact.revision } : {}),
      pointId: target.point.id, pointRevision: target.point.revision, preferenceRevision: preference.revision,
      recipient: target.normalized, destinationKey: target.destinationKey, channel: "email", name: command.template.name,
      mode: command.template.mode, purpose: command.template.purpose, template: { version: 1, message: command.template.message, variables },
      startsAt: now.toISOString(), expiresAt: new Date(now.getTime() + command.template.validForHours * 3600000).toISOString(),
      messageLifetimeHours: command.template.messageLifetimeHours, totalIntentLimit: command.template.totalIntentLimit, rolling24HourLimit: command.template.rolling24HourLimit });
    renderCrmOutreachTemplate(definition); return definition;
  }
  private async currentRelation(store: CrmOutreachTemplateStore, context: CrmOutreachContext, definition: CrmOutreachTemplateDefinition) {
    const target = await store.outreach.point(definition.pointId);
    if (context.customer.archived || context.customer.mergedIntoId || context.customer.revision !== definition.customerRevision
      || context.contact?.endedAt || context.contact?.revision !== definition.contactRevision || !target || target.point.retiredAt || target.point.mergedIntoId
      || target.point.revision !== definition.pointRevision || target.normalized !== definition.recipient || target.destinationKey !== definition.destinationKey
      || target.point.preferences.find(value => value.channel === "email" && value.purpose === definition.purpose)?.revision !== definition.preferenceRevision)
      return "relationship_changed" as const;
    return await store.outreach.decision(target, definition.purpose) === "allowed" ? "eligible" as const : "contact_not_allowed" as const;
  }
  private async eligibility(store: CrmOutreachTemplateStore, context: CrmOutreachContext, authorization: CrmOutreachTemplate, consumed: number) {
    if (authorization.state !== "published") return authorization.state === "draft" ? "draft" as const : "revoked" as const;
    if (Date.parse(authorization.definition.expiresAt) <= this.now().getTime()) return "expired" as const;
    if (await store.feedbackStop?.(authorization)) return "feedback_received" as const;
    if (await store.feedbackPending?.(authorization)) return "feedback_pending" as const;
    const relation = await this.currentRelation(store, context, authorization.definition);
    if (relation !== "eligible") return relation;
    if (consumed >= authorization.definition.totalIntentLimit) return "quota_exhausted" as const;
    return "eligible" as const;
  }
  private async previous(store: CrmOutreachTemplateStore, access: CrmOutreachTemplateAccess, operationId: string, fingerprint: string) {
    const value = await store.receipt(operationId); if (!value) return;
    if (value.actorId !== access.userId || value.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "模板原操作键已用于不同请求，只能核对原结果");
    await this.requireAuthorization(store, value.result.authorizationId); return value.result;
  }
  private async record(store: CrmOutreachTemplateStore, access: CrmOutreachTemplateAccess, authorization: CrmOutreachTemplate, operationId: string,
    action: CrmOutreachTemplateReceipt["action"], fingerprint: string, intent?: CrmOutreachIntent) {
    const result = CrmOutreachTemplateReceiptSchema.parse({ operationId, authorizationId: authorization.id, revision: authorization.revision, action,
      customerId: authorization.definition.customerId, ...(authorization.definition.contactId ? { contactId: authorization.definition.contactId } : {}),
      ...(intent ? { intentId: intent.id, intentRevision: intent.revision } : {}) });
    await store.saveReceipt({ actorId: access.userId, fingerprint, result }); return result;
  }
  private async requireAuthorization(store: CrmOutreachTemplateStore, id: string) {
    const value = await store.authorization(id); if (!value) throw new CrmError("not_found", "原触达模板不在当前本人关系范围"); return value;
  }
  private scope(customerId: string, input: unknown): CrmOutreachScope {
    const relation = CrmOutreachRelationSchema.parse(input); return { customerId: CrmIdSchema.parse(customerId), ...(relation.contactId ? { contactId: relation.contactId } : {}) };
  }
  private now() { const value = this.clock(); if (!Number.isFinite(value.getTime())) throw new CrmError("state_conflict", "模板授权时钟不可用"); return value; }
  private run<T>(principal: CorePrincipal, input: CrmOutreachScope, action: CrmOutreachTemplateRequest["action"],
    work: (store: CrmOutreachTemplateStore, access: CrmOutreachTemplateAccess) => Promise<T>, purpose: CrmOutreachTemplateRequest["purpose"] = "business") {
    const scope = this.scope(input.customerId, input.contactId ? { contactId: input.contactId } : {});
    if (principal.audience !== "operator") return Promise.reject(new CrmError("denied", "触达模板需要当前租户后台身份"));
    return this.execution.run({ principal, scope, action, purpose }, async (store, access) => {
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) throw new CrmError("denied", "模板主体与原当前授权不一致");
      return work(store, access);
    });
  }
}

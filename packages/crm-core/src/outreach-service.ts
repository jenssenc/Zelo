/** 准备和逐次批准只写CRM原意图，不调用通道。归属、联系证据或正文变化后旧批准不可用于派发。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import type { CrmCustomer } from "./customer-contracts";
import type { CrmContact } from "./contact-contracts";
import type { CrmContactPoint, CrmContactDecisionSchema } from "./contact-point-contracts";
import { PrepareCrmOutreachSchema, DecideCrmOutreachSchema, CrmOutreachRelationSchema, CrmOutreachQuerySchema,
  CrmOutreachSnapshotSchema, CrmOutreachIntentSchema, CrmOutreachDetailSchema, CrmOutreachOptionsSchema,
  CrmOutreachPageSchema, CrmOutreachSummarySchema, CrmOutreachReceiptSchema, CrmOutreachReceiptLookupSchema,
  type CrmOutreachIntent, type CrmOutreachSnapshot, type CrmOutreachQuery, type CrmOutreachReceipt } from "./outreach-contracts";
import type { z } from "zod";

export interface CrmOutreachScope { customerId: string; contactId?: string }
export interface CrmOutreachAccess { tenantId: string; userId: string; deliveryRecordsAvailable?: boolean;
  authorizationsAvailable?: boolean; persistentOutreachAvailable?: boolean; automaticApprovalAllowed?: boolean; feedbackRecordsAvailable?: boolean;
  pendingFeedbackRecordsAvailable?: boolean; revalidate(): Promise<void> }
export interface CrmOutreachRequest {
  principal: CorePrincipal; scope: CrmOutreachScope; action: "read" | "prepare" | "approve" | "cancel";
  purpose: "business" | "original_receipt";
  /** 仅同事务模板服务提供；普通HTTP准备不能声明此依据，也不因此取得后台身份。 */
  templateAuthorization?: { authorizationId: string; publishedRevision: number; definitionHash: string };
}
export interface CrmOutreachContext { customer: CrmCustomer; contact?: CrmContact }
export interface CrmOutreachPoint { point: CrmContactPoint; normalized: string; destinationKey: string }
export interface CrmStoredOutreachReceipt { actorId: string; fingerprint: string; result: CrmOutreachReceipt }
export interface CrmOutreachStore {
  context(): Promise<CrmOutreachContext>;
  points(): Promise<CrmOutreachPoint[]>;
  point(id: string): Promise<CrmOutreachPoint | undefined>;
  decision(point: CrmOutreachPoint, purpose: CrmOutreachSnapshot["purpose"]): Promise<z.infer<typeof CrmContactDecisionSchema>>;
  list(query: CrmOutreachQuery): Promise<CrmOutreachIntent[]>;
  intent(id: string): Promise<CrmOutreachIntent | undefined>;
  insert(value: CrmOutreachIntent): Promise<void>;
  update(previous: CrmOutreachIntent, value: CrmOutreachIntent): Promise<void>;
  receipt(id: string): Promise<CrmStoredOutreachReceipt | undefined>;
  saveReceipt(value: CrmStoredOutreachReceipt): Promise<void>;
  assertUndispatched?(id: string): Promise<void>;
  feedbackStop?(intent: CrmOutreachIntent): Promise<boolean>;
  feedbackPending?(intent: CrmOutreachIntent): Promise<boolean>;
  deliveryState?(id: string): Promise<"not_dispatched" | "dispatch_fenced" | "accepted" | "not_accepted" | "unknown">;
  authorizationEligibility?(intent: CrmOutreachIntent, now: Date): Promise<"eligible" | "authorization_unavailable" | "authorization_changed" | "authorization_revoked" | "feedback_received">;
}
export interface CrmOutreachExecution { run<T>(request: CrmOutreachRequest, work: (store: CrmOutreachStore, access: CrmOutreachAccess) => Promise<T>): Promise<T> }
const sameRelation = (left: CrmOutreachScope, right: CrmOutreachScope) => left.customerId === right.customerId && left.contactId === right.contactId;

export async function crmOutreachEligibility(store: CrmOutreachStore, context: CrmOutreachContext, intent: CrmOutreachIntent, now: Date) {
  if (intent.state === "cancelled") return "cancelled" as const;
  if (Date.parse(intent.snapshot.expiresAt) <= now.getTime()) return "expired" as const;
  if (await store.feedbackStop?.(intent)) return "feedback_received" as const;
  if (await store.feedbackPending?.(intent)) return "feedback_pending" as const;
  if (context.customer.archived || context.customer.mergedIntoId || context.customer.revision !== intent.snapshot.customerRevision) return "customer_changed" as const;
  if (context.contact?.endedAt || context.contact?.revision !== intent.snapshot.contactRevision) return "relationship_changed" as const;
  const target = await store.point(intent.snapshot.pointId);
  if (!target || target.point.retiredAt || target.point.mergedIntoId || target.point.revision !== intent.snapshot.pointRevision
    || target.normalized !== intent.snapshot.recipient || target.destinationKey !== intent.snapshot.destinationKey) return "point_changed" as const;
  if (intent.snapshot.template.kind === "published") {
    const authorization = await store.authorizationEligibility?.(intent, now) ?? "authorization_unavailable";
    if (authorization !== "eligible") return authorization;
  }
  return await store.decision(target, intent.snapshot.purpose) === "allowed" ? "eligible" as const : "contact_not_allowed" as const;
}

export class CrmOutreachService {
  constructor(private readonly execution: CrmOutreachExecution, private readonly clock: () => Date = () => new Date(), private readonly id: () => string = randomUUID,
    private readonly channelConfigured: () => boolean = () => false) {}
  options(principal: CorePrincipal, customerId: string, input: unknown) {
    const relation = CrmOutreachRelationSchema.parse(input);
    return this.run(principal, { customerId, ...relation }, "read", async (store, access) => {
      const current = await store.context();
      return CrmOutreachOptionsSchema.parse({ customerName: current.customer.name, customerRevision: current.customer.revision,
        points: (await store.points()).filter(value => !value.point.retiredAt && !value.point.mergedIntoId)
          .map(({ point }) => ({ id: point.id, revision: point.revision, value: point.value })),
        channel: "email", mode: "per_message_review", delivery: this.channelConfigured() ? "configured" : "unavailable",
        dispatchRecordsAvailable: Boolean(access.deliveryRecordsAvailable), feedbackRecordsAvailable: Boolean(access.feedbackRecordsAvailable), pendingFeedbackRecordsAvailable: Boolean(access.pendingFeedbackRecordsAvailable) });
    });
  }
  query(principal: CorePrincipal, customerId: string, input: unknown) {
    const query = CrmOutreachQuerySchema.parse(input);
    return this.run(principal, { customerId, contactId: query.contactId }, "read", async store => {
      await store.context(); const values = await store.list(query), more = values.length > query.limit, page = values.slice(0, query.limit);
      const rows = page.map(value => CrmOutreachSummarySchema.parse({ id: value.id, state: value.state, revision: value.revision,
        subject: value.snapshot.message.subject, purpose: value.snapshot.purpose, createdAt: value.createdAt, expiresAt: value.snapshot.expiresAt }));
      const last = page.at(-1);
      return CrmOutreachPageSchema.parse({ rows, next: more && last ? { id: last.id, createdAt: last.createdAt } : null,
        delivery: this.channelConfigured() ? "configured" : "unavailable" });
    });
  }
  read(principal: CorePrincipal, customerId: string, id: string, input: unknown) {
    const relation = CrmOutreachRelationSchema.parse(input); CrmIdSchema.parse(id);
    return this.run(principal, { customerId, ...relation }, "read", async (store, access) => {
      const current = await store.context(), intent = await this.requireIntent(store, id);
      return CrmOutreachDetailSchema.parse({ intent, customerName: current.customer.name,
        eligibility: await this.eligibility(store, current, intent), delivery: this.channelConfigured() ? "configured" : "unavailable",
        dispatch: await store.deliveryState?.(intent.id) ?? "not_dispatched", dispatchRecordsAvailable: Boolean(access.deliveryRecordsAvailable),
        feedbackRecordsAvailable: Boolean(access.feedbackRecordsAvailable), pendingFeedbackRecordsAvailable: Boolean(access.pendingFeedbackRecordsAvailable) });
    }, "original_receipt");
  }
  prepare(principal: CorePrincipal, customerId: string, input: unknown) {
    const command = PrepareCrmOutreachSchema.parse(input), scope = { customerId, contactId: command.contactId };
    return this.run(principal, scope, "prepare", async (store, access) => {
      const context = await store.context(), fingerprint = requestFingerprint([access.tenantId, access.userId, scope, "prepare", command]);
      const previous = await this.previous(store, access, scope, command.operationId, fingerprint); if (previous) return previous;
      const target = await store.point(command.pointId);
      if (!target) throw new CrmError("not_found", "当前联系点不存在或不在原关系范围");
      if (context.customer.revision !== command.expectedCustomerRevision || target.point.revision !== command.expectedPointRevision)
        throw new CrmError("revision_conflict", "客户或联系方式已变化，请重新读取");
      const preference = target.point.preferences.find(value => value.channel === "email" && value.purpose === command.purpose);
      if (context.customer.archived || context.customer.mergedIntoId || context.contact?.endedAt || target.point.retiredAt || target.point.mergedIntoId
        || !preference || await store.decision(target, command.purpose) !== "allowed")
        throw new CrmError("state_conflict", "当前关系或联系依据不允许准备这次触达");
      const now = this.now(), snapshot = CrmOutreachSnapshotSchema.parse({ ...scope,
        customerRevision: context.customer.revision, ...(context.contact ? { contactRevision: context.contact.revision } : {}),
        pointId: target.point.id, pointRevision: target.point.revision, preferenceRevision: preference.revision,
        recipient: target.normalized, destinationKey: target.destinationKey, channel: "email", purpose: command.purpose,
        message: command.message, template: { kind: "manual", version: 1 }, expiresAt: new Date(now.getTime() + command.validForHours * 3600000).toISOString() });
      const intent = CrmOutreachIntentSchema.parse({ id: this.id(), ownerId: access.userId, sourceKey: `manual:${command.operationId}`,
        snapshot, contentHash: requestFingerprint(snapshot), revision: 1, state: "pending_approval", createdAt: now.toISOString(), updatedAt: now.toISOString() });
      await store.insert(intent); return this.record(store, access, intent, command.operationId, "prepared", fingerprint);
    });
  }
  decide(principal: CorePrincipal, customerId: string, id: string, action: "approve" | "cancel", input: unknown) {
    const command = DecideCrmOutreachSchema.parse(input), scope = { customerId, contactId: command.contactId }; CrmIdSchema.parse(id);
    if (!["approve", "cancel"].includes(action)) throw new CrmError("denied", "触达动作未登记");
    return this.run(principal, scope, action, async (store, access) => {
      const context = await store.context(), fingerprint = requestFingerprint([access.tenantId, access.userId, scope, action, id, command]);
      const previous = await this.previous(store, access, scope, command.operationId, fingerprint); if (previous) return previous;
      const intent = await this.requireIntent(store, id);
      if (intent.revision !== command.expectedRevision || intent.revision === Number.MAX_SAFE_INTEGER || intent.contentHash !== command.contentHash)
        throw new CrmError("revision_conflict", "原触达意图或内容已变化，请重新核对");
      if (intent.state === "cancelled" || action === "approve" && intent.state !== "pending_approval")
        throw new CrmError("state_conflict", "该触达意图已完成原审核或取消，不能重复办理");
      if (action === "approve" && await this.eligibility(store, context, intent) !== "eligible")
        throw new CrmError("state_conflict", "联系资格、客户或有效期已变化，旧内容不能批准");
      if (action === "cancel") await store.assertUndispatched?.(intent.id);
      const at = this.now().toISOString(), next = CrmOutreachIntentSchema.parse({ ...intent, revision: intent.revision + 1, updatedAt: at,
        ...(action === "approve" ? { state: "approved", approval: { actorId: access.userId, at, contentHash: intent.contentHash, reason: command.reason } }
          : { state: "cancelled", cancellation: { actorId: access.userId, at, reason: command.reason } }) });
      await store.update(intent, next); return this.record(store, access, next, command.operationId, action === "approve" ? "approved" : "cancelled", fingerprint);
    });
  }
  receipt(principal: CorePrincipal, customerId: string, operationId: string, input: unknown) {
    const relation = CrmOutreachRelationSchema.parse(input), scope = { customerId, ...relation }; CrmIdSchema.parse(operationId);
    return this.run(principal, scope, "read", async (store, access) => {
      await store.context(); const original = await store.receipt(operationId);
      if (!original || original.actorId !== access.userId || !sameRelation(original.result, scope))
        return CrmOutreachReceiptLookupSchema.parse({ status: "unavailable" });
      await this.requireIntent(store, original.result.intentId);
      return CrmOutreachReceiptLookupSchema.parse({ status: "recorded", receipt: original.result });
    }, "original_receipt");
  }
  private async eligibility(store: CrmOutreachStore, context: CrmOutreachContext, intent: CrmOutreachIntent) {
    return crmOutreachEligibility(store, context, intent, this.now());
  }
  private now() { const date = this.clock(); if (!Number.isFinite(date.getTime())) throw new CrmError("state_conflict", "触达记录时钟不可用"); return date; }
  private run<T>(principal: CorePrincipal, input: CrmOutreachScope, action: CrmOutreachRequest["action"], work: (store: CrmOutreachStore, access: CrmOutreachAccess) => Promise<T>, purpose: CrmOutreachRequest["purpose"] = "business") {
    const scope = { customerId: CrmIdSchema.parse(input.customerId), ...(input.contactId ? { contactId: CrmIdSchema.parse(input.contactId) } : {}) };
    if (principal.audience !== "operator") return Promise.reject(new CrmError("denied", "触达需要当前租户后台身份"));
    return this.execution.run({ principal, scope, action, purpose }, async (store, access) => {
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) throw new CrmError("denied", "触达主体与当前授权不一致");
      return work(store, access);
    });
  }
  private async requireIntent(store: CrmOutreachStore, id: string) { const value = await store.intent(id); if (!value) throw new CrmError("not_found", "原触达意图不在当前本人关系范围"); return value; }
  private async previous(store: CrmOutreachStore, access: CrmOutreachAccess, scope: CrmOutreachScope, id: string, fingerprint: string) {
    const value = await store.receipt(id); if (!value) return;
    if (value.actorId !== access.userId || value.fingerprint !== fingerprint || !sameRelation(value.result, scope))
      throw new CrmError("operation_conflict", "原操作键已用于其他触达请求，只能核对原结果");
    await this.requireIntent(store, value.result.intentId); return value.result;
  }
  private async record(store: CrmOutreachStore, access: CrmOutreachAccess, intent: CrmOutreachIntent, operationId: string, action: CrmOutreachReceipt["action"], fingerprint: string) {
    const result = CrmOutreachReceiptSchema.parse({ operationId, customerId: intent.snapshot.customerId,
      ...(intent.snapshot.contactId ? { contactId: intent.snapshot.contactId } : {}),
      intentId: intent.id, revision: intent.revision, action });
    await store.saveReceipt({ actorId: access.userId, fingerprint, result }); return result;
  }
}

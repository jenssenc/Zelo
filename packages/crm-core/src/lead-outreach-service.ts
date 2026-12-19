/** 准备/批准只固化线索原内容。当前归属、身份、联系依据及修订均有效才可批准，不调用外部通道。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import type { CrmLead } from "./lead-contracts";
import type { CrmLeadContactPoint } from "./lead-contact-point-contracts";
import { CrmOutreachSummarySchema } from "./outreach-contracts";
import { PrepareCrmLeadOutreachSchema, DecideCrmLeadOutreachSchema, CrmLeadOutreachQuerySchema,
  CrmLeadOutreachSnapshotSchema, CrmLeadOutreachIntentSchema, CrmLeadOutreachOptionsSchema, CrmLeadOutreachPageSchema,
  CrmLeadOutreachDetailSchema, CrmLeadOutreachReceiptSchema, CrmLeadOutreachReceiptLookupSchema,
  type CrmLeadOutreachSnapshot, type CrmLeadOutreachIntent, type CrmLeadOutreachQuery, type CrmLeadOutreachReceipt } from "./lead-outreach-contracts";

export interface CrmLeadOutreachRequest {
  principal: CorePrincipal; leadId: string; action: "read" | "prepare" | "approve" | "cancel"; purpose: "business" | "original_receipt";
  templateAuthorization?: { authorizationId: string; publishedRevision: number; definitionHash: string };
}
export interface CrmLeadOutreachAccess { tenantId: string; userId: string }
export interface CrmLeadOutreachPoint { point: CrmLeadContactPoint; normalized: string; destinationKey: string }
export interface CrmStoredLeadOutreachReceipt { actorId: string; fingerprint: string; result: CrmLeadOutreachReceipt }
export interface CrmLeadOutreachStore {
  readonly deliveryRecordsAvailable?: boolean;
  readonly feedbackRecordsAvailable?: boolean;
  readonly templateAuthorizationsAvailable?: boolean;
  lead(): Promise<CrmLead>;
  points(): Promise<CrmLeadOutreachPoint[]>;
  point(id: string): Promise<CrmLeadOutreachPoint | undefined>;
  decision(point: CrmLeadOutreachPoint, purpose: CrmLeadOutreachSnapshot["purpose"]): Promise<"allowed" | "denied" | "unknown">;
  list(query: CrmLeadOutreachQuery): Promise<CrmLeadOutreachIntent[]>;
  intent(id: string): Promise<CrmLeadOutreachIntent | undefined>;
  insert(value: CrmLeadOutreachIntent): Promise<void>;
  update(previous: CrmLeadOutreachIntent, value: CrmLeadOutreachIntent): Promise<void>;
  receipt(id: string): Promise<CrmStoredLeadOutreachReceipt | undefined>;
  saveReceipt(value: CrmStoredLeadOutreachReceipt): Promise<void>;
  deliveryState(id: string): Promise<"not_dispatched" | "dispatch_fenced" | "accepted" | "not_accepted" | "unknown">;
  feedbackStop(intent: CrmLeadOutreachIntent): Promise<boolean>;
  feedbackPending(intent: CrmLeadOutreachIntent): Promise<boolean>;
  authorizationEligibility?(intent: CrmLeadOutreachIntent, now: Date): Promise<"eligible" | "authorization_unavailable" | "authorization_revoked" | "authorization_expired" | "authorization_changed">;
}
export interface CrmLeadOutreachExecution {
  run<T>(request: CrmLeadOutreachRequest, work: (store: CrmLeadOutreachStore, access: CrmLeadOutreachAccess) => Promise<T>): Promise<T>;
}
export async function crmLeadOutreachEligibility(store: CrmLeadOutreachStore, lead: CrmLead, intent: CrmLeadOutreachIntent, now: Date) {
  if (intent.state === "cancelled") return "cancelled" as const;
  if (Date.parse(intent.snapshot.expiresAt) <= now.getTime()) return "expired" as const;
  if (await store.feedbackPending(intent)) return "feedback_pending" as const;
  if (await store.feedbackStop(intent)) return "feedback_received" as const;
  const authorization = await store.authorizationEligibility?.(intent, now);
  if (authorization && authorization !== "eligible") return authorization;
  if (lead.archived || !["new", "following"].includes(lead.state) || lead.revision !== intent.snapshot.leadRevision) return "lead_changed" as const;
  if (lead.kind === "unknown") return "identity_unverified" as const;
  const target = await store.point(intent.snapshot.pointId);
  if (!target || target.point.retiredAt || target.point.revision !== intent.snapshot.pointRevision
    || target.normalized !== intent.snapshot.recipient || target.destinationKey !== intent.snapshot.destinationKey) return "point_changed" as const;
  const preference = target.point.preferences.find(value => value.channel === "email" && value.purpose === intent.snapshot.purpose);
  return preference?.revision === intent.snapshot.preferenceRevision && await store.decision(target, intent.snapshot.purpose) === "allowed"
    ? "eligible" as const : "contact_not_allowed" as const;
}

export class CrmLeadOutreachService {
  constructor(private readonly execution: CrmLeadOutreachExecution, private readonly clock: () => Date = () => new Date(), private readonly id: () => string = randomUUID,
    private readonly deliveryConfigured: () => boolean = () => false) {}
  options(principal: CorePrincipal, leadId: string) {
    return this.run(principal, leadId, "read", async store => {
      const lead = await store.lead();
      return CrmLeadOutreachOptionsSchema.parse({ leadName: lead.name, leadRevision: lead.revision,
        preparation: lead.archived || !["new", "following"].includes(lead.state) ? "lead_inactive" : lead.kind === "unknown" ? "identity_unverified" : "available",
        points: (await store.points()).filter(value => !value.point.retiredAt).map(({ point }) => ({ id: point.id, revision: point.revision, value: point.value })),
        channel: "email", mode: "per_message_review", delivery: this.delivery(store), dispatchRecordsAvailable: Boolean(store.deliveryRecordsAvailable),
        feedbackRecordsAvailable: Boolean(store.feedbackRecordsAvailable), templateAuthorizationsAvailable: Boolean(store.templateAuthorizationsAvailable) });
    });
  }
  query(principal: CorePrincipal, leadId: string, input: unknown) {
    const query = CrmLeadOutreachQuerySchema.parse(input);
    return this.run(principal, leadId, "read", async store => {
      await store.lead(); const values = await store.list(query), page = values.slice(0, query.limit), last = page.at(-1);
      return CrmLeadOutreachPageSchema.parse({ rows: page.map(value => CrmOutreachSummarySchema.parse({ id: value.id, state: value.state,
        revision: value.revision, subject: value.snapshot.message.subject, purpose: value.snapshot.purpose, createdAt: value.createdAt, expiresAt: value.snapshot.expiresAt })),
        next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null, delivery: this.delivery(store) });
    });
  }
  read(principal: CorePrincipal, leadId: string, id: string) {
    CrmIdSchema.parse(id);
    return this.run(principal, leadId, "read", async store => {
      const lead = await store.lead(), intent = await this.requireIntent(store, id);
      return CrmLeadOutreachDetailSchema.parse({ leadName: lead.name, intent,
        eligibility: await crmLeadOutreachEligibility(store, lead, intent, this.now()), delivery: this.delivery(store),
        dispatchRecordsAvailable: Boolean(store.deliveryRecordsAvailable), feedbackRecordsAvailable: Boolean(store.feedbackRecordsAvailable),
        dispatch: await store.deliveryState(id) });
    }, "original_receipt");
  }
  prepare(principal: CorePrincipal, leadId: string, input: unknown) {
    const command = PrepareCrmLeadOutreachSchema.parse(input);
    return this.run(principal, leadId, "prepare", async (store, access) => {
      const lead = await store.lead(), fingerprint = requestFingerprint([access.tenantId, access.userId, leadId, "lead-outreach.prepare", command]);
      const previous = await this.previous(store, access, leadId, command.operationId, fingerprint); if (previous) return previous;
      const target = await store.point(command.pointId);
      if (!target) throw new CrmError("not_found", "邮箱不在当前本人线索范围");
      if (lead.revision !== command.expectedLeadRevision || target.point.revision !== command.expectedPointRevision)
        throw new CrmError("revision_conflict", "线索或联系方式已变化，请重新读取");
      const preference = target.point.preferences.find(value => value.channel === "email" && value.purpose === command.purpose);
      if (lead.archived || !["new", "following"].includes(lead.state) || lead.kind === "unknown" || target.point.retiredAt
        || !preference || await store.decision(target, command.purpose) !== "allowed")
        throw new CrmError("state_conflict", "当前线索身份、状态或联系依据不允许准备这次触达");
      const now = this.now(), snapshot = CrmLeadOutreachSnapshotSchema.parse({ leadId, leadRevision: lead.revision,
        pointId: target.point.id, pointRevision: target.point.revision, preferenceRevision: preference.revision,
        recipient: target.normalized, destinationKey: target.destinationKey, channel: "email", purpose: command.purpose,
        message: command.message, template: { kind: "manual", version: 1 }, expiresAt: new Date(now.getTime() + command.validForHours * 3600000).toISOString() });
      const intent = CrmLeadOutreachIntentSchema.parse({ id: this.id(), ownerId: access.userId, sourceKey: `manual:${command.operationId}`,
        snapshot, contentHash: requestFingerprint(snapshot), revision: 1, state: "pending_approval", createdAt: now.toISOString(), updatedAt: now.toISOString() });
      await store.insert(intent); return this.record(store, access, intent, command.operationId, "prepared", fingerprint);
    });
  }
  decide(principal: CorePrincipal, leadId: string, id: string, action: "approve" | "cancel", input: unknown) {
    CrmIdSchema.parse(id); const command = DecideCrmLeadOutreachSchema.parse(input);
    if (!["approve", "cancel"].includes(action)) throw new CrmError("denied", "线索触达动作未登记");
    return this.run(principal, leadId, action, async (store, access) => {
      const lead = await store.lead(), fingerprint = requestFingerprint([access.tenantId, access.userId, leadId, `lead-outreach.${action}`, id, command]);
      const previous = await this.previous(store, access, leadId, command.operationId, fingerprint); if (previous) return previous;
      const intent = await this.requireIntent(store, id);
      if (intent.revision !== command.expectedRevision || intent.revision === Number.MAX_SAFE_INTEGER || intent.contentHash !== command.contentHash)
        throw new CrmError("revision_conflict", "原意图或固定内容已变化，请重新读取");
      if (intent.state === "cancelled" || action === "approve" && intent.state !== "pending_approval")
        throw new CrmError("state_conflict", "原意图已完成审核或取消");
      if (action === "approve" && await crmLeadOutreachEligibility(store, lead, intent, this.now()) !== "eligible")
        throw new CrmError("state_conflict", "线索、联系资格或有效期已变化，旧内容不可批准");
      if (action === "cancel" && !["not_dispatched", "not_accepted"].includes(await store.deliveryState(id)))
        throw new CrmError("state_conflict", "原意图已跨派发围栏，取消不能证明邮件撤回");
      const at = this.now().toISOString(), next = CrmLeadOutreachIntentSchema.parse({ ...intent, revision: intent.revision + 1, updatedAt: at,
        ...(action === "approve" ? { state: "approved", approval: { actorId: access.userId, at, contentHash: intent.contentHash, reason: command.reason } }
          : { state: "cancelled", cancellation: { actorId: access.userId, at, reason: command.reason } }) });
      await store.update(intent, next); return this.record(store, access, next, command.operationId, action === "approve" ? "approved" : "cancelled", fingerprint);
    });
  }
  receipt(principal: CorePrincipal, leadId: string, operationId: string) {
    CrmIdSchema.parse(operationId);
    return this.run(principal, leadId, "read", async (store, access) => {
      await store.lead(); const original = await store.receipt(operationId);
      if (!original || original.actorId !== access.userId || original.result.leadId !== leadId)
        return CrmLeadOutreachReceiptLookupSchema.parse({ status: "unavailable" });
      await this.requireIntent(store, original.result.intentId);
      return CrmLeadOutreachReceiptLookupSchema.parse({ status: "recorded", receipt: original.result });
    }, "original_receipt");
  }
  private now() { const value = this.clock(); if (!Number.isFinite(value.getTime())) throw new CrmError("state_conflict", "线索触达时钟不可用"); return value; }
  private delivery(store: CrmLeadOutreachStore) { return store.deliveryRecordsAvailable && this.deliveryConfigured() ? "configured" as const : "unavailable" as const; }
  private run<T>(principal: CorePrincipal, leadId: string, action: CrmLeadOutreachRequest["action"],
    work: (store: CrmLeadOutreachStore, access: CrmLeadOutreachAccess) => Promise<T>, purpose: CrmLeadOutreachRequest["purpose"] = "business") {
    CrmIdSchema.parse(leadId);
    if (principal.audience !== "operator") throw new CrmError("denied", "线索触达需要当前租户后台身份");
    return this.execution.run({ principal, leadId, action, purpose }, async (store, access) => {
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) throw new CrmError("denied", "线索触达主体与当前授权不一致");
      return work(store, access);
    });
  }
  private async requireIntent(store: CrmLeadOutreachStore, id: string) {
    const intent = await store.intent(id); if (!intent) throw new CrmError("not_found", "原触达意图不在当前本人线索范围"); return intent;
  }
  private async previous(store: CrmLeadOutreachStore, access: CrmLeadOutreachAccess, leadId: string, operationId: string, fingerprint: string) {
    const original = await store.receipt(operationId); if (!original) return;
    if (original.actorId !== access.userId || original.result.leadId !== leadId || original.fingerprint !== fingerprint)
      throw new CrmError("operation_conflict", "原操作键已用于其他触达请求，只能核对原结果");
    await this.requireIntent(store, original.result.intentId); return original.result;
  }
  private async record(store: CrmLeadOutreachStore, access: CrmLeadOutreachAccess, intent: CrmLeadOutreachIntent,
    operationId: string, action: CrmLeadOutreachReceipt["action"], fingerprint: string) {
    const result = CrmLeadOutreachReceiptSchema.parse({ operationId, leadId: intent.snapshot.leadId, intentId: intent.id, revision: intent.revision, action });
    await store.saveReceipt({ actorId: access.userId, fingerprint, result }); return result;
  }
}

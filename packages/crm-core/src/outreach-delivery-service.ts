/** 唯一CRM外发围栏：短事务占用频控并保存原键，提交后运输；重入只读原结果，不重发。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { crmOutreachEligibility, type CrmOutreachAccess, type CrmOutreachScope, type CrmOutreachStore } from "./outreach-service";
import { CrmOutreachRelationSchema, type CrmOutreachSnapshot } from "./outreach-contracts";
import { dispatchCrmOutreachOnce, type CrmOutreachTransportSnapshot } from "./outreach-dispatch";
import { SaveCrmOutreachControlsSchema, CrmOutreachControlsSchema, CrmOutreachControlsViewSchema, CrmOutreachControlsReceiptSchema,
  CrmOutreachControlsReceiptLookupSchema, CrmOutreachDispatchOptionsSchema, DispatchCrmOutreachSchema,
  CrmOutreachDeliverySchema, CrmOutreachDeliveryReceiptSchema, CrmOutreachDeliveryReceiptLookupSchema,
  CrmOutreachDeliverySummarySchema, CrmOutreachDeliveryLookupSchema,
  type CrmOutreachControls, type CrmOutreachControlsReceipt, type CrmOutreachChannelReference,
  type CrmOutreachDelivery, type CrmOutreachDeliveryReceipt } from "./outreach-delivery-contracts";

export type CrmOutreachDeliveryRequest = { principal: CorePrincipal; purpose: "business" | "original_receipt" } & (
  { action: "controls_read" | "configure"; scope?: never } | { action: "delivery_read" | "send"; scope: CrmOutreachScope; intentId?: string }
);
export interface CrmPreparedOutreachChannel<Tx> {
  readonly reference: CrmOutreachChannelReference;
  assertCurrent(tx: Tx): Promise<void>;
  send(input: { snapshot: CrmOutreachTransportSnapshot; messageId: string }): Promise<"accepted" | "not_accepted" | "unknown">;
}
export interface CrmOutreachChannel<Tx> {
  status(tenantId: string): Promise<"configured" | "unavailable">;
  prepare(tenantId: string, snapshot: CrmOutreachTransportSnapshot): Promise<CrmPreparedOutreachChannel<Tx> | undefined>;
}
export interface CrmStoredOutreachDeliveryReceipt { actorId: string; fingerprint: string; result: CrmOutreachDeliveryReceipt }
export interface CrmStoredOutreachControlsReceipt { actorId: string; fingerprint: string; result: CrmOutreachControlsReceipt }
export interface CrmOutreachDeliveryStore {
  readonly outreach: CrmOutreachStore;
  controls(): Promise<CrmOutreachControls>;
  timeZone(): Promise<string>;
  saveControls(previous: CrmOutreachControls, value: CrmOutreachControls, reason: string): Promise<void>;
  controlsReceipt(id: string): Promise<CrmStoredOutreachControlsReceipt | undefined>;
  saveControlsReceipt(value: CrmStoredOutreachControlsReceipt): Promise<void>;
  delivery(id: string): Promise<CrmOutreachDelivery | undefined>;
  reserve(value: CrmOutreachDelivery, snapshot: CrmOutreachSnapshot, controls: CrmOutreachControls): Promise<void>;
  receipt(id: string): Promise<CrmStoredOutreachDeliveryReceipt | undefined>;
  saveReceipt(value: CrmStoredOutreachDeliveryReceipt, reason: string): Promise<void>;
}
export interface CrmOutreachDeliveryExecution<Tx> {
  run<T>(request: CrmOutreachDeliveryRequest, work: (store: CrmOutreachDeliveryStore, access: CrmOutreachAccess) => Promise<T>,
    prepared?: CrmPreparedOutreachChannel<Tx>): Promise<T>;
  /** 只回写已保存原围栏对应的运输证据；权限撤回不丢失已受理/unknown，不取得任何新发送权。 */
  complete(value: CrmOutreachDelivery, outcome: "accepted" | "not_accepted" | "unknown", at: string): Promise<void>;
}
export const crmDefaultOutreachControls = (): CrmOutreachControls => ({ revision: 0,
  settings: { paused: true, tenant24HourLimit: 100, destination24HourLimit: 1, minimumIntervalHours: 24,
    quietHours: { startMinute: 1320, endMinute: 480 } }, updatedAt: null, updatedBy: null });
export function crmOutreachQuietTime(at: Date, timeZone: string, hours: CrmOutreachControls["settings"]["quietHours"]) {
  if (!Number.isFinite(at.getTime())) throw new CrmError("state_conflict", "触达时钟不可用");
  if (!hours) return false;
  const parts = new Intl.DateTimeFormat("en", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const minute = Number(parts.find(value => value.type === "hour")?.value) * 60 + Number(parts.find(value => value.type === "minute")?.value);
  if (!Number.isInteger(minute) || minute < 0 || minute > 1439) throw new CrmError("state_conflict", "触达本地时间无法核定");
  return hours.startMinute < hours.endMinute ? minute >= hours.startMinute && minute < hours.endMinute
    : minute >= hours.startMinute || minute < hours.endMinute;
}
export const crmOutreachDeliverySummary = (value: Pick<CrmOutreachDelivery, "intentId" | "operationId" | "messageId" | "fencedAt" | "state" | "finishedAt" | "evidence">) => CrmOutreachDeliverySummarySchema.parse({ intentId: value.intentId, operationId: value.operationId,
  messageId: value.messageId, fencedAt: value.fencedAt, state: value.state, finishedAt: value.finishedAt, evidence: value.evidence,
  recovery: value.state === "dispatch_fenced" || value.state === "unknown" ? "manual_review" : "none", deliveryConfirmed: false });

export class CrmOutreachDeliveryService<Tx> {
  constructor(private readonly execution: CrmOutreachDeliveryExecution<Tx>, private readonly channel?: CrmOutreachChannel<Tx>,
    private readonly clock: () => Date = () => new Date()) {}
  configured() { return Boolean(this.channel); }
  controls(principal: CorePrincipal) {
    return this.run({ principal, action: "controls_read", purpose: "business" }, async store =>
      CrmOutreachControlsViewSchema.parse({ ...await store.controls(), timeZone: await store.timeZone() }));
  }
  saveControls(principal: CorePrincipal, input: unknown) {
    const command = SaveCrmOutreachControlsSchema.parse(input);
    return this.run({ principal, action: "configure", purpose: "business" }, async (store, access) => {
      const fingerprint = requestFingerprint([access.tenantId, access.userId, "outreach.controls", command]);
      const original = await store.controlsReceipt(command.operationId);
      if (original) {
        if (original.actorId !== access.userId || original.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "停发配置原键已用于不同请求");
        return original.result;
      }
      const previous = await store.controls();
      if (previous.revision !== command.expectedRevision || previous.revision === Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "触达总停发或频控配置已变化");
      const value = CrmOutreachControlsSchema.parse({ revision: previous.revision + 1, settings: command.settings,
        updatedAt: this.now().toISOString(), updatedBy: access.userId });
      await store.saveControls(previous, value, command.reason);
      const result = CrmOutreachControlsReceiptSchema.parse({ operationId: command.operationId, revision: value.revision, action: "controls_saved" });
      await store.saveControlsReceipt({ actorId: access.userId, fingerprint, result }); return result;
    });
  }
  controlsReceipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId);
    return this.run({ principal, action: "controls_read", purpose: "original_receipt" }, async (store, access) => {
      const original = await store.controlsReceipt(operationId);
      return CrmOutreachControlsReceiptLookupSchema.parse(original?.actorId === access.userId
        ? { status: "recorded", receipt: original.result } : { status: "unavailable" });
    });
  }
  async options(principal: CorePrincipal, customerId: string, input: unknown) {
    const scope = this.scope(customerId, input);
    await this.run({ principal, scope, action: "delivery_read", purpose: "business" }, async store => { await store.outreach.context(); });
    // 原配置读取在事务外；不能占住一条连接再借第二条连接读取邮箱配置。
    const channel = await this.channel?.status(principal.tenantId) ?? "unavailable";
    return this.run({ principal, scope, action: "delivery_read", purpose: "business" }, async store => {
      await store.outreach.context();
      return CrmOutreachDispatchOptionsSchema.parse({ controls: await store.controls(), timeZone: await store.timeZone(),
        channel, dispatchAvailable: channel === "configured",
        nativeIdempotency: false, originalProviderQuery: false });
    });
  }
  read(principal: CorePrincipal, customerId: string, intentId: string, input: unknown) {
    const scope = this.scope(customerId, input); CrmIdSchema.parse(intentId);
    return this.run({ principal, scope, action: "delivery_read", purpose: "original_receipt" }, async store => {
      await store.outreach.context(); if (!await store.outreach.intent(intentId)) throw new CrmError("not_found", "原触达意图不在当前本人范围");
      const value = await store.delivery(intentId); return CrmOutreachDeliveryLookupSchema.parse({ delivery: value ? crmOutreachDeliverySummary(value) : null });
    });
  }
  async dispatch(principal: CorePrincipal, customerId: string, intentId: string, input: unknown) {
    const command = DispatchCrmOutreachSchema.parse(input), scope = this.scope(customerId, command.contactId ? { contactId: command.contactId } : {}); CrmIdSchema.parse(intentId);
    const request = { principal, scope, action: "send", purpose: "business", intentId } as const;
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "outreach.dispatch", scope, intentId, command]);
    return dispatchCrmOutreachOnce<Tx, CrmOutreachDelivery, CrmOutreachDeliveryReceipt>({ tenantId: principal.tenantId, channel: this.channel,
      now: () => this.now(), complete: (value, outcome, at) => this.execution.complete(value, outcome, at),
      preflight: () => this.run(request, async (store, access) => {
      await store.outreach.context(); const original = await this.previous(store, access, scope, command.operationId, fingerprint);
      if (original) return { original };
      const intent = await store.outreach.intent(intentId);
      if (!intent) throw new CrmError("not_found", "原意图不在当前本人关系");
      if (await store.delivery(intentId)) throw new CrmError("state_conflict", "原意图已有派发围栏，只能核对原结果");
      return { snapshot: intent.snapshot };
      }),
      fence: prepared => this.run(request, async (store, access) => {
      const context = await store.outreach.context(), original = await this.previous(store, access, scope, command.operationId, fingerprint);
      if (original) return { original };
      const intent = await store.outreach.intent(intentId), controls = await store.controls(), now = this.now();
      if (!intent) throw new CrmError("not_found", "原意图不在当前本人关系");
      if (intent.revision !== command.expectedRevision || intent.contentHash !== command.contentHash
        || controls.revision !== command.expectedControlsRevision) throw new CrmError("revision_conflict", "原批准内容或触达限制已变化");
      if (intent.state !== "approved" || !intent.approval || intent.approval.contentHash !== intent.contentHash
        || await crmOutreachEligibility(store.outreach, context, intent, now) !== "eligible")
        throw new CrmError("state_conflict", "原批准或当前联系依据不允许派发");
      if (controls.settings.paused || crmOutreachQuietTime(now, await store.timeZone(), controls.settings.quietHours))
        throw new CrmError("state_conflict", "触达已总停发或处于当前安静时段");
      const dispatchKey = requestFingerprint([access.tenantId, "crm.outreach", intent.id]);
      const value = CrmOutreachDeliverySchema.parse({ tenantId: access.tenantId, intentId: intent.id, operationId: command.operationId, customerId: scope.customerId,
        ...(scope.contactId ? { contactId: scope.contactId } : {}), ownerId: access.userId, contentHash: intent.contentHash,
        dispatchKey, messageId: `${dispatchKey}@crm.invalid`, channel: prepared.reference, controlsRevision: controls.revision,
        fencedAt: now.toISOString(), state: "dispatch_fenced", finishedAt: null, evidence: "dispatch_committed" });
      await store.reserve(value, intent.snapshot, controls);
      const result = CrmOutreachDeliveryReceiptSchema.parse({ operationId: command.operationId, customerId: scope.customerId,
        ...(scope.contactId ? { contactId: scope.contactId } : {}), intentId, dispatchKey, action: "dispatch_requested" });
      await store.saveReceipt({ actorId: access.userId, fingerprint, result }, command.reason);
      if (await crmOutreachEligibility(store.outreach, await store.outreach.context(), intent, this.now()) !== "eligible")
        throw new CrmError("state_conflict", "派发围栏提交前的联系资格已变化");
      return { value, snapshot: intent.snapshot, result };
      }, prepared)
    });
  }
  receipt(principal: CorePrincipal, customerId: string, operationId: string, input: unknown) {
    const scope = this.scope(customerId, input); CrmIdSchema.parse(operationId);
    return this.run({ principal, scope, action: "delivery_read", purpose: "original_receipt" }, async (store, access) => {
      await store.outreach.context(); const original = await store.receipt(operationId);
      if (!original || original.actorId !== access.userId || original.result.customerId !== scope.customerId || original.result.contactId !== scope.contactId)
        return CrmOutreachDeliveryReceiptLookupSchema.parse({ status: "unavailable" });
      if (!await store.outreach.intent(original.result.intentId)) throw new CrmError("not_found", "原派发意图不在当前本人关系");
      return CrmOutreachDeliveryReceiptLookupSchema.parse({ status: "recorded", receipt: original.result });
    });
  }
  private async previous(store: CrmOutreachDeliveryStore, access: CrmOutreachAccess, scope: CrmOutreachScope, id: string, fingerprint: string) {
    const original = await store.receipt(id); if (!original) return;
    if (original.actorId !== access.userId || original.fingerprint !== fingerprint || original.result.customerId !== scope.customerId || original.result.contactId !== scope.contactId)
      throw new CrmError("operation_conflict", "原派发键已用于不同请求，只能核对原结果");
    if (!await store.outreach.intent(original.result.intentId)) throw new CrmError("not_found", "原派发意图不在当前本人关系");
    return original.result;
  }
  private scope(customerId: string, input: unknown): CrmOutreachScope {
    const relation = CrmOutreachRelationSchema.parse(input);
    return { customerId: CrmIdSchema.parse(customerId), ...(relation.contactId ? { contactId: relation.contactId } : {}) };
  }
  private now() { const date = this.clock(); if (!Number.isFinite(date.getTime())) throw new CrmError("state_conflict", "触达时钟不可用"); return date; }
  private run<T>(request: CrmOutreachDeliveryRequest, work: (store: CrmOutreachDeliveryStore, access: CrmOutreachAccess) => Promise<T>, prepared?: CrmPreparedOutreachChannel<Tx>) {
    if (request.principal.audience !== "operator") return Promise.reject(new CrmError("denied", "触达需要当前租户后台身份"));
    return this.execution.run(request, async (store, access) => {
      if (access.tenantId !== request.principal.tenantId || access.userId !== request.principal.subjectId) throw new CrmError("denied", "原派发主体不一致");
      return work(store, access);
    }, prepared);
  }
}

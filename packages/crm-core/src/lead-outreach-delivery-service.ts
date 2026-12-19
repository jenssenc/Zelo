/** 线索派发核自身原批准和联系资格；客户/线索共用提交后运输、频控和结果账，不借客户身份。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { crmLeadOutreachEligibility, type CrmLeadOutreachAccess, type CrmLeadOutreachStore } from "./lead-outreach-service";
import type { CrmLeadOutreachSnapshot } from "./lead-outreach-contracts";
import { CrmOutreachDispatchOptionsSchema, CrmOutreachDeliveryLookupSchema, type CrmOutreachControls } from "./outreach-delivery-contracts";
import { crmOutreachQuietTime, crmOutreachDeliverySummary, type CrmOutreachChannel, type CrmPreparedOutreachChannel } from "./outreach-delivery-service";
import { dispatchCrmOutreachOnce } from "./outreach-dispatch";
import { DispatchCrmLeadOutreachSchema, CrmLeadOutreachDeliverySchema, CrmLeadOutreachDeliveryReceiptSchema, CrmLeadOutreachDeliveryReceiptLookupSchema,
  type CrmLeadOutreachDelivery, type CrmLeadOutreachDeliveryReceipt } from "./lead-outreach-delivery-contracts";

export interface CrmLeadOutreachDeliveryRequest {
  principal: CorePrincipal; leadId: string; action: "delivery_read" | "send"; purpose: "business" | "original_receipt";
}
export interface CrmStoredLeadOutreachDeliveryReceipt { actorId: string; fingerprint: string; result: CrmLeadOutreachDeliveryReceipt }
export interface CrmLeadOutreachDeliveryStore {
  readonly outreach: CrmLeadOutreachStore;
  controls(): Promise<CrmOutreachControls>;
  timeZone(): Promise<string>;
  delivery(id: string): Promise<CrmLeadOutreachDelivery | undefined>;
  reserve(value: CrmLeadOutreachDelivery, snapshot: CrmLeadOutreachSnapshot, controls: CrmOutreachControls): Promise<void>;
  receipt(id: string): Promise<CrmStoredLeadOutreachDeliveryReceipt | undefined>;
  saveReceipt(value: CrmStoredLeadOutreachDeliveryReceipt, reason: string): Promise<void>;
}
export interface CrmLeadOutreachDeliveryExecution<Tx> {
  run<T>(request: CrmLeadOutreachDeliveryRequest, work: (store: CrmLeadOutreachDeliveryStore, access: CrmLeadOutreachAccess) => Promise<T>,
    prepared?: CrmPreparedOutreachChannel<Tx>): Promise<T>;
  complete(value: CrmLeadOutreachDelivery, outcome: "accepted" | "not_accepted" | "unknown", at: string): Promise<void>;
}

export class CrmLeadOutreachDeliveryService<Tx> {
  constructor(private readonly execution: CrmLeadOutreachDeliveryExecution<Tx>, private readonly channel?: CrmOutreachChannel<Tx>,
    private readonly clock: () => Date = () => new Date()) {}
  configured() { return Boolean(this.channel); }
  async options(principal: CorePrincipal, leadId: string) {
    const request = { principal, leadId, action: "delivery_read", purpose: "business" } as const;
    await this.run(request, async store => { await store.outreach.lead(); });
    const channel = await this.channel?.status(principal.tenantId) ?? "unavailable";
    return this.run(request, async store => {
      await store.outreach.lead();
      return CrmOutreachDispatchOptionsSchema.parse({ controls: await store.controls(), timeZone: await store.timeZone(),
        channel, dispatchAvailable: channel === "configured", nativeIdempotency: false, originalProviderQuery: false });
    });
  }
  read(principal: CorePrincipal, leadId: string, intentId: string) {
    CrmIdSchema.parse(intentId);
    return this.run({ principal, leadId, action: "delivery_read", purpose: "original_receipt" }, async store => {
      await store.outreach.lead(); await this.intent(store, intentId);
      const value = await store.delivery(intentId);
      return CrmOutreachDeliveryLookupSchema.parse({ delivery: value ? crmOutreachDeliverySummary(value) : null });
    });
  }
  dispatch(principal: CorePrincipal, leadId: string, intentId: string, input: unknown) {
    const command = DispatchCrmLeadOutreachSchema.parse(input); CrmIdSchema.parse(intentId); CrmIdSchema.parse(leadId);
    const request = { principal, leadId, action: "send", purpose: "business" } as const;
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "lead-outreach.dispatch", leadId, intentId, command]);
    return dispatchCrmOutreachOnce<Tx, CrmLeadOutreachDelivery, CrmLeadOutreachDeliveryReceipt>({ tenantId: principal.tenantId,
      channel: this.channel, now: () => this.now(), complete: (value, outcome, at) => this.execution.complete(value, outcome, at),
      preflight: () => this.run(request, async (store, access) => {
        await store.outreach.lead(); const original = await this.previous(store, access, leadId, command.operationId, fingerprint);
        if (original) return { original };
        const intent = await this.intent(store, intentId);
        if (await store.delivery(intentId)) throw new CrmError("state_conflict", "原线索意图已有派发围栏，只能核对原结果");
        return { snapshot: intent.snapshot };
      }),
      fence: prepared => this.run(request, async (store, access) => {
        const lead = await store.outreach.lead(), original = await this.previous(store, access, leadId, command.operationId, fingerprint);
        if (original) return { original };
        const intent = await this.intent(store, intentId), controls = await store.controls(), now = this.now();
        if (intent.revision !== command.expectedRevision || intent.contentHash !== command.contentHash || controls.revision !== command.expectedControlsRevision)
          throw new CrmError("revision_conflict", "原线索批准内容或触达限制已变化");
        if (intent.state !== "approved" || !intent.approval || intent.approval.contentHash !== intent.contentHash
          || await crmLeadOutreachEligibility(store.outreach, lead, intent, now) !== "eligible")
          throw new CrmError("state_conflict", "原批准或当前线索联系依据不允许派发");
        if (controls.settings.paused || crmOutreachQuietTime(now, await store.timeZone(), controls.settings.quietHours))
          throw new CrmError("state_conflict", "触达已总停发或处于当前安静时段");
        const dispatchKey = requestFingerprint([access.tenantId, "crm.outreach", intent.id]);
        const value = CrmLeadOutreachDeliverySchema.parse({ tenantId: access.tenantId, leadId, intentId, operationId: command.operationId,
          ownerId: access.userId, contentHash: intent.contentHash, dispatchKey, messageId: `${dispatchKey}@crm.invalid`, channel: prepared.reference,
          controlsRevision: controls.revision, fencedAt: now.toISOString(), state: "dispatch_fenced", finishedAt: null, evidence: "dispatch_committed" });
        await store.reserve(value, intent.snapshot, controls);
        const result = CrmLeadOutreachDeliveryReceiptSchema.parse({ operationId: command.operationId, leadId, intentId, dispatchKey, action: "dispatch_requested" });
        await store.saveReceipt({ actorId: access.userId, fingerprint, result }, command.reason);
        if (await crmLeadOutreachEligibility(store.outreach, await store.outreach.lead(), intent, this.now()) !== "eligible")
          throw new CrmError("state_conflict", "线索派发围栏提交前的联系资格已变化");
        return { value, snapshot: intent.snapshot, result };
      }, prepared)
    });
  }
  receipt(principal: CorePrincipal, leadId: string, operationId: string) {
    CrmIdSchema.parse(operationId);
    return this.run({ principal, leadId, action: "delivery_read", purpose: "original_receipt" }, async (store, access) => {
      await store.outreach.lead(); const original = await store.receipt(operationId);
      if (!original || original.actorId !== access.userId || original.result.leadId !== leadId)
        return CrmLeadOutreachDeliveryReceiptLookupSchema.parse({ status: "unavailable" });
      await this.intent(store, original.result.intentId);
      return CrmLeadOutreachDeliveryReceiptLookupSchema.parse({ status: "recorded", receipt: original.result });
    });
  }
  private async intent(store: CrmLeadOutreachDeliveryStore, id: string) {
    const intent = await store.outreach.intent(id); if (!intent) throw new CrmError("not_found", "原触达意图不在当前本人线索范围"); return intent;
  }
  private async previous(store: CrmLeadOutreachDeliveryStore, access: CrmLeadOutreachAccess, leadId: string, id: string, fingerprint: string) {
    const value = await store.receipt(id); if (!value) return;
    if (value.actorId !== access.userId || value.result.leadId !== leadId || value.fingerprint !== fingerprint)
      throw new CrmError("operation_conflict", "原派发键已用于不同请求，只能核对原结果");
    await this.intent(store, value.result.intentId); return value.result;
  }
  private now() { const value = this.clock(); if (!Number.isFinite(value.getTime())) throw new CrmError("state_conflict", "触达时钟不可用"); return value; }
  private run<T>(request: CrmLeadOutreachDeliveryRequest, work: (store: CrmLeadOutreachDeliveryStore, access: CrmLeadOutreachAccess) => Promise<T>,
    prepared?: CrmPreparedOutreachChannel<Tx>) {
    CrmIdSchema.parse(request.leadId);
    if (request.principal.audience !== "operator") return Promise.reject(new CrmError("denied", "线索派发需要当前租户后台身份"));
    return this.execution.run(request, async (store, access) => {
      if (access.tenantId !== request.principal.tenantId || access.userId !== request.principal.subjectId)
        throw new CrmError("denied", "原线索派发主体不一致");
      return work(store, access);
    }, prepared);
  }
}

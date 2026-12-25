/** 业务事件→公共短信台账→原运行结果。派发标记先提交，任何失应答只核原号；不发送站内消息、不建worker。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { NotificationDeliveryQueryResult, NotificationSmsResult } from "@rental-os/platform-server/notification-delivery";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { communicationEvents, communicationEventType } from "../events";
import { PrepareSms, SmsAction, SmsBasis, SmsBinding, SmsOutcome, SmsPage, SmsReceipt, SmsRecipient,
  type SmsRecord } from "./contracts";
import type { SmsAuthority, SmsContext, SmsExecution, SmsSecrets, SmsSources, SmsTransport, StoredSmsReceipt } from "./ports";
import { assertSmsRecord, smsDeliveryId, smsPreparedHash, smsTerminal, smsVariables, smsView } from "./rules";
const denied = (): never => { throw new MultimodalError("denied", "当前身份无权办理该业务短信"); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const missing = (): never => { throw new MultimodalError("not_found", "原短信或业务事件不存在或不可见"); };
const version = (actual: number, expected: number) => { if (actual !== expected) throw new MultimodalError("revision_conflict", "原短信状态已变化，请核对原结果"); };
const payload = z.object({ phone: z.string().regex(/^\+[1-9]\d{7,14}$/), variables: z.record(z.string().max(191)) }).strict();
type Claim = { record: SmsRecord; principal: CorePrincipal };
export class MultimodalSmsService {
  constructor(private readonly execution: SmsExecution, private readonly authority: SmsAuthority, private readonly sources: SmsSources,
    private readonly secrets: SmsSecrets, private readonly transport: SmsTransport, private readonly clock: () => Date = () => new Date()) {}
  private context(context: SmsContext) {
    if (context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId
      || !["client", "operator"].includes(context.principal.audience) || !context.access.communicationPermissions.includes("messages:read")) denied();
    return context;
  }
  private run<T>(principal: CorePrincipal, write: boolean, purpose: "business" | "original_receipt", work: (context: SmsContext) => Promise<T>) {
    return this.execution.run({ principal, permission: write ? "messages:manage" : "messages:read", purpose, write, startsNewBusiness: false },
      (store, access) => work(this.context({ principal, store, access })));
  }
  private async eventIn(context: SmsContext, eventId: string) {
    this.context(context); const source = await context.store.smsDelivery.event(eventId); if (!source) return missing();
    if (source.state !== "recorded" || !source.receiptReference) conflict("原事件顺序或业务提交依据尚待核对");
    await this.authority.assertEvent(context, source.event); return source;
  }
  private async sender(context: SmsContext, event: CoreEventEnvelope) {
    if (event.object.objectType === "supervision-case") denied();
    if (context.principal.audience !== "operator" || !context.access.communicationPermissions.includes("messages:manage")) denied();
    if (context.access.supervisionRead && event.payload.enterpriseId !== null) denied();
    await this.sources.assertSenderIn(context, event);
  }
  private async recipient(context: SmsContext, event: CoreEventEnvelope, receiver: SmsRecipient, purpose: "business" | "original_receipt") {
    const current = await this.sources.recipientIn(context, event, receiver, purpose);
    if (!current || current.principal.subjectId !== receiver.userId || current.principal.audience !== receiver.audience
      || current.principal.tenantId !== event.tenantId || current.access.tenantId !== event.tenantId || current.access.userId !== receiver.userId) denied();
    await this.authority.assertEvent(current!, event);
  }
  private async resolve(context: SmsContext, event: CoreEventEnvelope, receiver: SmsRecipient) {
    await this.recipient(context, event, receiver, "business");
    const result = await this.sources.resolveIn(context, event, receiver); if (result.status !== "ready") return result;
    const phone = payload.shape.phone.parse(result.phone), basis = SmsBasis.parse({ ...result.basis,
      contact: { ...result.basis.contact, fingerprint: this.secrets.fingerprint(phone) } });
    if (basis.enterpriseId !== event.payload.enterpriseId) denied();
    const type = communicationEventType(event.type); if (!type) conflict("原事件没有业务短信映射");
    if (communicationEvents[type!].topic === "news" && basis.consent.purpose !== "marketing") denied();
    const template = await context.store.smsDelivery.template(basis.template.code);
    if (!template || !template.enabled || !template.channels.includes("SMS") || template.id !== basis.template.id || template.updatedAt !== basis.template.revision
      || requestFingerprint(template) !== basis.template.contentHash || template.trigger !== event.type
      || new Set(basis.template.variableNames).size !== basis.template.variableNames.length) return { status: "not_configured" as const, reason: "template_unavailable" as const };
    const all = smsVariables(event), variables = Object.fromEntries(basis.template.variableNames.map(name => [name, all[name]]));
    return { status: "ready" as const, basis, payload: payload.parse({ phone, variables }) };
  }
  /** 原事件handoff参加者调用，无网络和新事务。人工prepare可以显式更新尚未派发的准备依据，原投递ID保持。 */
  async prepareIn(context: SmsContext, eventId: string, refresh = false) {
    const source = await this.eventIn(context, eventId); await this.sender(context, source.event);
    const type = communicationEventType(source.event.type); if (!type) conflict("原事件尚未登记短信映射");
    const existing = await context.store.smsDelivery.forEvent(eventId);
    const candidates = existing.length ? existing.map(row => row.binding.recipient) : [...await this.sources.recipientsIn(context, source.event)].map(row => SmsRecipient.parse(row));
    const receivers = [...new Map(candidates.map(row => [JSON.stringify([row.userId, row.audience]), row])).values()];
    if (receivers.length > 100) conflict("单事件短信接收人超过有限范围");
    const rows: SmsRecord[] = [];
    for (const receiver of receivers) {
      const id = smsDeliveryId(source.event.tenantId, eventId, receiver), previous = existing.find(row => row.binding.id === id);
      if (previous && (!refresh || previous.outcome.dispatchedAt)) { rows.push(previous); continue; }
      let result;
      try { result = await this.resolve(context, source.event, receiver); }
      catch (error) {
        if (error instanceof MultimodalError && error.code === "denied") {
          if (previous) {
            const outcome = SmsOutcome.parse({ ...previous.outcome, revision: previous.outcome.revision + 1, status: "blocked", reason: "source_changed", observedAt: this.clock().toISOString() });
            await context.store.smsDelivery.update(previous.binding, outcome, previous.outcome.revision); rows.push({ binding: previous.binding, outcome });
          }
          continue;
        }
        throw error;
      }
      const basis = result.status === "ready" ? result.basis : null, now = this.clock().toISOString();
      const binding = SmsBinding.parse({ format: "multimodal-business-sms-1", id, tenantId: source.event.tenantId,
        enterpriseId: source.event.payload.enterpriseId, eventId, eventFingerprint: requestFingerprint(source.event), sourceOperationReference: source.receiptReference,
        recipient: receiver, topic: communicationEvents[type!].topic, basis, preparedHash: "0".repeat(64),
        protectedPayload: result.status === "ready" ? this.secrets.encrypt({ payload: JSON.stringify(result.payload) }) : null,
        targetMasked: result.status === "ready" ? `${result.payload.phone.slice(0, 3)}****${result.payload.phone.slice(-4)}` : null, createdAt: previous?.binding.createdAt ?? now });
      binding.preparedHash = smsPreparedHash(binding);
      const outcome = SmsOutcome.parse({ revision: (previous?.outcome.revision ?? 0) + 1,
        status: result.status === "ready" ? this.transport.connected ? "queued" : "not_connected" : result.status,
        reason: result.status === "ready" ? this.transport.unavailableReason : result.reason, dispatchedAt: null, acceptedAt: null,
        observedAt: now, providerMessageId: null, providerStatus: null, conflict: false, lastQueryStatus: null, lastQueryAt: null });
      const record = { binding, outcome };
      if (previous) await context.store.smsDelivery.replacePreparation(record, previous); else await context.store.smsDelivery.insert(record);
      rows.push(record);
    }
    return rows;
  }
  private async readable(context: SmsContext, record: SmsRecord, manage = false) {
    assertSmsRecord(record); const source = await this.eventIn(context, record.binding.eventId);
    if (record.binding.tenantId !== context.access.tenantId || record.binding.eventFingerprint !== requestFingerprint(source.event)
      || record.binding.enterpriseId !== source.event.payload.enterpriseId) denied();
    const self = record.binding.recipient.userId === context.access.userId && record.binding.recipient.audience === context.principal.audience;
    if (manage) await this.sender(context, source.event);
    else if (!self) { if (context.principal.audience !== "operator") denied(); await this.sources.assertObserverIn(context, source.event); }
    if (self) await this.recipient(context, source.event, record.binding.recipient, record.outcome.dispatchedAt ? "original_receipt" : "business");
    return source.event;
  }
  async receiptIn(context: SmsContext, stored: StoredSmsReceipt) {
    const { actorId, fingerprint: _fingerprint, ...value } = stored, receipt = SmsReceipt.parse(value);
    if (actorId !== context.access.userId || receipt.tenantId !== context.access.tenantId || context.principal.audience !== "operator") denied();
    await this.eventIn(context, receipt.communications.eventId);
    for (const reference of receipt.communications.deliveries) {
      const record = await context.store.smsDelivery.read(reference.id); if (!record) return missing();
      await this.readable(context, record);
      if (record.binding.eventId !== receipt.communications.eventId || record.binding.enterpriseId !== receipt.enterpriseId) throw new Error("短信原操作关联错误");
    }
    return receipt;
  }
  private async replay(context: SmsContext, operationId: string, fingerprint: string) {
    const original = await context.store.smsDelivery.operation(operationId);
    if (original.status === "absent") return;
    if (original.status !== "recorded" || original.receipt.actorId !== context.access.userId || original.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "操作号已有其他用途，请查原结果");
    return this.receiptIn(context, original.receipt);
  }
  private async saveReceipt(context: SmsContext, operationId: string, fingerprint: string, action: SmsReceipt["communications"]["action"], event: CoreEventEnvelope, rows: SmsRecord[]) {
    const receipt = SmsReceipt.parse({ operationId, tenantId: context.access.tenantId, enterpriseId: event.payload.enterpriseId,
      communications: { kind: "sms_delivery", id: action === "prepare" ? event.id : rows[0].binding.id, actorAudience: "operator", action, eventId: event.id,
        deliveries: rows.map(row => ({ id: row.binding.id, revision: row.outcome.revision, status: row.outcome.status, preparedHash: row.binding.preparedHash,
          reason: row.outcome.reason, lastQueryStatus: row.outcome.lastQueryStatus })) } });
    await context.store.smsDelivery.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint }); return receipt;
  }
  prepareSms(principal: CorePrincipal, input: unknown) {
    const command = PrepareSms.parse(input), fingerprint = requestFingerprint({ principal, action: "sms-prepare", command });
    return this.run(principal, true, "business", async context => {
      const previous = await this.replay(context, command.operationId, fingerprint); if (previous) return previous;
      const rows = await this.prepareIn(context, command.eventId, true), source = await this.eventIn(context, command.eventId);
      if (!rows.length) conflict("该原事件没有当前获权的短信接收人，未准备短信");
      return this.saveReceipt(context, command.operationId, fingerprint, "prepare", source.event, rows);
    });
  }
  page(principal: CorePrincipal, eventId: string) {
    return this.run(principal, false, "original_receipt", async context => {
      const source = await this.eventIn(context, eventId); const rows = []; let canPrepare = false;
      try { await this.sender(context, source.event); canPrepare = true; } catch (error) { if (!(error instanceof MultimodalError) || error.code !== "denied") throw error; }
      for (const record of await context.store.smsDelivery.forEvent(eventId)) {
        try {
          const event = await this.readable(context, record); let manageable = false;
          try { await this.sender(context, event); manageable = true; } catch (error) { if (!(error instanceof MultimodalError) || error.code !== "denied") throw error; }
          rows.push(smsView(record, manageable, this.transport.connected));
        } catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      return SmsPage.parse({ rows, total: rows.length, canPrepare });
    });
  }
  originalReceipt(principal: CorePrincipal, id: string) {
    return this.run(principal, false, "original_receipt", async context => {
      const value = await context.store.smsDelivery.operation(id);
      return value.status === "recorded" ? { status: "recorded" as const, receipt: await this.receiptIn(context, value.receipt) } : { status: "unavailable" as const };
    });
  }
  private unseal(binding: SmsBinding) {
    if (!binding.protectedPayload || !binding.basis) conflict("原投递手机号快照未保存");
    const data = payload.parse(JSON.parse(this.secrets.decrypt(binding.protectedPayload!).payload));
    if (this.secrets.fingerprint(data.phone) !== binding.basis!.contact.fingerprint) conflict("原投递手机号摘要不符");
    return data;
  }
  /** 先提交delivery_uncertain和原操作，再且仅一次调用公共运行；失应答后的第二次调用只返回原收据。 */
  async dispatchSms(principal: CorePrincipal, input: unknown) {
    const command = SmsAction.parse(input), fingerprint = requestFingerprint({ principal, action: "sms-dispatch", command });
    const begun = await this.run(principal, true, "business", async context => {
      const previous = await this.replay(context, command.operationId, fingerprint); if (previous) return { receipt: previous };
      const record = await context.store.smsDelivery.read(command.deliveryId); if (!record) return missing();
      const event = await this.readable(context, record, true); version(record.outcome.revision, command.expectedRevision);
      if (!this.transport.connected) conflict("公共短信运行或固定配置围栏未接入，未发起发送");
      if (record.outcome.dispatchedAt) conflict("原短信已有派发事实，请只查询原结果");
      if (!["queued", "not_connected"].includes(record.outcome.status) || !record.binding.basis) conflict("请先准备有效的原短信配置、模板和许可");
      const current = await this.resolve(context, event, record.binding.recipient);
      if (current.status !== "ready") return conflict("原手机号、许可、模板或配置当前不可用，请重新核对准备");
      if (requestFingerprint(current.basis) !== requestFingerprint(record.binding.basis)) conflict("原手机号、许可、模板或配置已变化，请重新核对准备");
      const original = this.unseal(record.binding);
      if (requestFingerprint(original) !== requestFingerprint(current.payload)) conflict("原短信变量或手机号已变化");
      await this.sources.reserveIn(context, record.binding);
      const outcome = SmsOutcome.parse({ ...record.outcome, revision: record.outcome.revision + 1, status: "delivery_uncertain",
        reason: "provider_result_unknown", dispatchedAt: this.clock().toISOString(), observedAt: this.clock().toISOString() });
      await context.store.smsDelivery.update(record.binding, outcome, record.outcome.revision);
      const started = { binding: record.binding, outcome }, receipt = await this.saveReceipt(context, command.operationId, fingerprint, "dispatch", event, [started]);
      return { receipt, claim: { record: started, principal } satisfies Claim };
    });
    if (!begun.claim) return begun.receipt;
    const claim = begun.claim, data = this.unseal(claim.record.binding); let accepted: NotificationSmsResult | undefined;
    try { accepted = await this.transport.send(principal, claim.record.binding, data.phone, data.variables); }
    catch { /* 一旦原派发提交，任何运输异常都不能把未知改成可重发。 */ }
    if (accepted?.configured && accepted.provider === claim.record.binding.basis?.configuration.provider && accepted.externalRequestId) {
      await this.run(principal, true, "original_receipt", context => this.recordAcceptanceIn(context, claim.record.binding, accepted!));
    }
    return begun.receipt;
  }
  /** 仅原运行调用方传入真实响应；HTTP不开放该入口。迟来受理不覆盖已确认送达/失败。 */
  async recordAcceptanceIn(context: SmsContext, binding: SmsBinding, result: NotificationSmsResult) {
    const record = await context.store.smsDelivery.read(binding.id); if (!record) return missing();
    if (context.access.tenantId !== binding.tenantId) denied();
    if (binding.preparedHash !== record.binding.preparedHash || !record.outcome.dispatchedAt || !binding.basis
      || !result.configured || result.provider !== binding.basis.configuration.provider || !result.externalRequestId) conflict("短信受理结果不属于原派发");
    const outcome = record.outcome;
    if (outcome.providerMessageId && outcome.providerMessageId !== result.externalRequestId) return this.flagConflict(context, record);
    if (smsTerminal(outcome.status) || outcome.status === "pending" || outcome.status === "accepted") return record;
    const next = SmsOutcome.parse({ ...outcome, revision: outcome.revision + 1, status: "accepted", reason: null,
      acceptedAt: this.clock().toISOString(), observedAt: this.clock().toISOString(), providerMessageId: result.externalRequestId });
    await context.store.smsDelivery.update(binding, next, outcome.revision); return { binding, outcome: next };
  }
  private async flagConflict(context: SmsContext, record: SmsRecord) {
    if (record.outcome.conflict) return record;
    const next = SmsOutcome.parse({ ...record.outcome, revision: record.outcome.revision + 1, conflict: true, reason: "receipt_conflict", observedAt: this.clock().toISOString() });
    await context.store.smsDelivery.update(record.binding, next, record.outcome.revision); return { binding: record.binding, outcome: next };
  }
  /** 原公共查询或已验签回执参加者；不调用receive/stageEvent，重复或迟来回执不会追加站内消息。 */
  async recordDeliveryIn(context: SmsContext, binding: SmsBinding, providerMessageId: string, result: NotificationDeliveryQueryResult) {
    z.object({ status: z.enum(["pending", "delivered", "failed"]), providerStatus: z.string().min(1), detail: z.string().optional() }).strict().parse(result);
    const record = await context.store.smsDelivery.read(binding.id); if (!record) return missing();
    if (context.access.tenantId !== binding.tenantId) denied();
    const o = record.outcome;
    if (record.binding.preparedHash !== binding.preparedHash || !o.dispatchedAt || o.providerMessageId !== providerMessageId) conflict("回执与原投递键或服务商原号不符");
    const status = result.status === "delivered" ? "delivered" : result.status === "failed" ? "failed" : "pending";
    if (smsTerminal(o.status)) return status === "pending" || status === o.status ? record : this.flagConflict(context, record);
    if (o.status === status && o.providerStatus === result.providerStatus) return record;
    const next = SmsOutcome.parse({ ...o, revision: o.revision + 1, status, reason: status === "failed" ? "provider_rejected" : null,
      providerStatus: /^[A-Za-z0-9_.:-]{1,100}$/.test(result.providerStatus) ? result.providerStatus : "provider_status_recorded", observedAt: this.clock().toISOString(),
      lastQueryStatus: "observed", lastQueryAt: this.clock().toISOString() });
    await context.store.smsDelivery.update(binding, next, o.revision); return { binding, outcome: next };
  }
  async querySms(principal: CorePrincipal, input: unknown) {
    const command = SmsAction.parse(input), fingerprint = requestFingerprint({ principal, action: "sms-query", command });
    const opened = await this.run(principal, false, "original_receipt", async context => {
      const previous = await this.replay(context, command.operationId, fingerprint); if (previous) return { receipt: previous };
      const record = await context.store.smsDelivery.read(command.deliveryId); if (!record) return missing();
      await this.readable(context, record, true); version(record.outcome.revision, command.expectedRevision);
      if (!this.transport.connected && !smsTerminal(record.outcome.status)) conflict("原短信运行或原配置查询围栏未接入，未执行回执查询");
      if (!record.outcome.providerMessageId || !record.outcome.dispatchedAt) conflict("原短信尚无可查服务商原号，请沿原业务键核对，不重新发送");
      return { record };
    });
    if (opened.receipt) return opened.receipt;
    const record = opened.record!; let queried: NotificationDeliveryQueryResult | undefined;
    if (!smsTerminal(record.outcome.status)) {
      const data = this.unseal(record.binding);
      try { queried = await this.transport.query(principal, record.binding, data.phone, record.outcome.providerMessageId!, record.outcome.dispatchedAt!); }
      catch { /* 查询失败不覆盖已知事实，不触发发送。 */ }
    }
    return this.run(principal, true, "original_receipt", async context => {
      const previous = await this.replay(context, command.operationId, fingerprint); if (previous) return previous;
      const event = await this.readable(context, record, true);
      let updated = queried ? await this.recordDeliveryIn(context, record.binding, record.outcome.providerMessageId!, queried)
        : await context.store.smsDelivery.read(record.binding.id);
      if (!updated) return missing();
      if (!queried && !smsTerminal(updated.outcome.status)) {
        const next = SmsOutcome.parse({ ...updated.outcome, revision: updated.outcome.revision + 1, reason: "provider_result_unknown",
          observedAt: this.clock().toISOString(), lastQueryStatus: "unknown", lastQueryAt: this.clock().toISOString() });
        await context.store.smsDelivery.update(updated.binding, next, updated.outcome.revision); updated = { binding: updated.binding, outcome: next };
      }
      return this.saveReceipt(context, command.operationId, fingerprint, "query", event, [updated]);
    });
  }
}

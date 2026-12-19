/** 原投递引用的只读消费；复用冻结字段来源及公共租约，不创建身份、回执、作业或重投动作。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { ServiceIdentityLease } from "@rental-os/core-contracts/service-identities";
import { WebhookCoreEventSchema } from "@rental-os/core-contracts/external-webhooks";
import { MultimodalError } from "../../contracts";
import { multimodalNative } from "../../postgres";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CARRIER_WEBHOOK_CONNECTOR_ID, CARRIER_WEBHOOK_SUBSCRIPTION, carrierWebhookScope } from "../carrier-webhooks/contracts";
import { CarrierWebhookResultRequest, CarrierWebhookResultReference, CarrierWebhookOriginalResult } from "./contracts";
import type { CarrierWebhookResultOptions } from "./ports";
import { createCarrierWebhookResultStorage, PendingCarrierWebhookAuthority } from "./storage";

// 公共指纹直接遍历Date时不包含时间；原SQL记录先按JSON语义保存具体时间，再核固定字节。
const recordFingerprint = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
export function createCarrierWebhookResultReader<Native extends CarrierSourceNative>(options: CarrierWebhookResultOptions<Native>) {
  const connector = options.connector, joinIn = options.joinIn;
  if (connector.id !== CARRIER_WEBHOOK_CONNECTOR_ID || connector.version !== 1 || !connector.outbound || connector.inbound
    || connector.events.length !== 1 || requestFingerprint(connector.events[0]) !== requestFingerprint(CARRIER_WEBHOOK_SUBSCRIPTION))
    return fail("state_conflict", "须复用已核定的原委托Webhook连接器");
  const project = connector.project.bind(connector), eventTarget = connector.eventTarget.bind(connector);
  return {
    async readIn(native: Native, lease: ServiceIdentityLease, input: unknown): Promise<CarrierWebhookOriginalResult> {
      if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
        return fail("denied", "原结果只参加同一Native事务");
      const request = CarrierWebhookResultRequest.parse(input), reference = CarrierWebhookResultReference.parse({
        deliveryId: request.deliveryId, eventId: request.eventId, connectionId: request.connectionId, targetVersion: request.targetVersion });
      const principal = lease.principal, scope = carrierWebhookScope(lease.scope), validate = lease.revalidate;
      if (principal.kind !== "service" || principal.audience !== "service" || !scope.objects.ids.includes(request.contractId)
        || request.fields.some(field => !scope.fields.includes(field))) return fail("denied", "当前真实服务租约未授权本合同及原字段");
      const binding = { input, request, get principal() { return lease.principal; }, get scope() { return lease.scope; } }, fixed = requestFingerprint(binding);
      const context = await joinIn(native, principal.tenantId), store = context.store;
      const orders = store.orders, plans = store.transportPlans, directory = store.directory, query = native.$queryRaw;
      // 仅保存这次原记录的私有指纹，同引用修改不能同时改变比较两边。
      const observed: Array<{ value: unknown; fingerprint: string }> = [];
      const observe = <T>(value: T): T => { observed.push({ value, fingerprint: recordFingerprint(value) }); return value; };
      const assert = () => {
        if ("$transaction" in native || context.native !== native || context.tenantId !== principal.tenantId || context.store !== store || !Object.is(multimodalNative(store), native)
          || store.orders !== orders || store.transportPlans !== plans || store.directory !== directory || native.$queryRaw !== query
          || lease.principal !== principal || lease.revalidate !== validate || requestFingerprint(binding) !== fixed)
          return fail("denied", "原结果读取的主体、调用、Native或仓储变化");
        if (observed.some(value => recordFingerprint(value.value) !== value.fingerprint))
          return fail("revision_conflict", "原Webhook记录在同一读取中变化");
      };
      assert();
      const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
      const revalidate = () => read(() => validate.call(lease));
      const storage = createCarrierWebhookResultStorage(native, principal.tenantId);
      await revalidate();
      try {
        const current = observe(await read(() => storage.connection(request.connectionId)));
        if (current.serviceId !== principal.serviceId || principal.authentication.kind === "connection"
          && (principal.authentication.id !== current.id || ![current.version, request.targetVersion].includes(principal.authentication.version)))
          return fail("denied", "当前服务主体不属于原Webhook连接");
        const currentVersion = observe(await read(() => storage.version(current.id, current.version, request.fields)));
        const originalVersion = current.version === request.targetVersion ? currentVersion
          : observe(await read(() => storage.version(current.id, request.targetVersion, request.fields)));
        if (currentVersion.definition.serviceId !== principal.serviceId || originalVersion.definition.serviceId !== principal.serviceId)
          return fail("denied", "当前与历史连接的真实服务身份不符");
        const delivery = observe(await read(() => storage.delivery(reference)));
        if (!delivery) { await revalidate(); return CarrierWebhookOriginalResult.parse({ availability: "unavailable", requested: reference, reason: "delivery_not_found" }); }
        const event = observe(await read(() => storage.event(reference.eventId)));
        const snapshot = recordFingerprint({ current, currentVersion, originalVersion, delivery, event });
        if (event.envelope.payload.orderId !== request.contractId) return fail("denied", "原源事件不属于当前获权合同");
        const target = eventTarget(event.envelope, request.fields, "original_receipt");
        if (!("coreId" in target) || target.coreId !== "multimodal" || target.operation !== CARRIER_WEBHOOK_SUBSCRIPTION.type || target.version !== 1
          || target.objectId !== request.contractId || target.purpose !== "original_receipt"
          || requestFingerprint(target.fields) !== requestFingerprint(request.fields)) return fail("denied", "原连接器结果读权目标不符");
        let projection;
        try { projection = WebhookCoreEventSchema.parse(await read(() => project(native, lease, event.envelope, request.fields))); }
        catch (error) {
          if (error instanceof MultimodalError && error.code === "state_conflict") throw new PendingCarrierWebhookAuthority("source_evidence_unavailable");
          throw error;
        }
        if (projection.coreId !== "multimodal" || projection.type !== event.envelope.type || projection.version !== 1
          || projection.object.type !== "commission" || projection.object.id !== event.envelope.object.objectId
          || projection.object.revision !== event.envelope.object.revision
          || requestFingerprint(Object.keys(projection.payload).sort()) !== requestFingerprint([...request.fields].sort()))
          return fail("state_conflict", "原源业务投影与获权字段不符");
        const receipt = storage.receipt(delivery);
        const freshCurrent = await read(() => storage.connection(current.id));
        const freshCurrentVersion = await read(() => storage.version(current.id, freshCurrent.version, request.fields));
        const freshOriginalVersion = freshCurrent.version === request.targetVersion ? freshCurrentVersion
          : await read(() => storage.version(current.id, request.targetVersion, request.fields));
        const freshDelivery = await read(() => storage.delivery(reference)), freshEvent = await read(() => storage.event(reference.eventId));
        if (recordFingerprint({ current, currentVersion, originalVersion, delivery, event }) !== snapshot
          || recordFingerprint({ current: freshCurrent, currentVersion: freshCurrentVersion, originalVersion: freshOriginalVersion,
            delivery: freshDelivery, event: freshEvent }) !== snapshot) return fail("revision_conflict", "原连接、投递、回执或源事件在释放前变化");
        await revalidate(); assert();
        return CarrierWebhookOriginalResult.parse({ availability: "available", reference,
          connection: { currentVersion: current.version, enabled: Boolean(current.enabled) },
          transport: { state: delivery.state, attempt: delivery.attempt, lastStatus: delivery.lastStatus,
            createdAt: delivery.createdAt.toISOString(), expiresAt: delivery.expiresAt.toISOString(), finishedAt: delivery.finishedAt?.toISOString() ?? null,
            nextAttemptAt: delivery.nextAttemptAt?.toISOString() ?? null,
            recovery: ["unknown", "manual", "accepted", "sending", "retry_wait"].includes(delivery.state) ? "read_original_result" : "none" },
          reception: receipt ? { availability: "available", receipt } : { availability: "not_observed" },
          source: { type: projection.type, version: projection.version, object: projection.object, values: projection.payload } });
      } catch (error) {
        if (!(error instanceof PendingCarrierWebhookAuthority)) throw error;
        await revalidate(); assert();
        return CarrierWebhookOriginalResult.parse({ availability: "pending_authority", requested: reference, reason: error.reason });
      }
    }
  };
}

/** 标准Webhook的原委托签发收据，只供服务端依据参加者内部消费。
 * 四引用与当前/历史字段授权沿原结果读取器；源号/办理人不替换，不定义MM20材料或关闭结论。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { ServiceIdentityLease } from "@rental-os/core-contracts/service-identities";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { Id, PlatformId } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import { CommissionSchema, PlansReceiptSchema } from "../../transport-plans/contracts";
import type { StoredPlansReceipt } from "../../transport-plans/ports";
import { CarrierBusinessOutcome } from "../carriers/contracts";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { carrierWebhookScope } from "../carrier-webhooks/contracts";
import type { CarrierWebhookContext } from "../carrier-webhooks/ports";
import { CarrierWebhookOriginalResult, CarrierWebhookResultReference, CarrierWebhookResultRequest,
  type CarrierWebhookResultGap } from "../carrier-webhook-results/contracts";
import type { CarrierWebhookResultOptions } from "../carrier-webhook-results/ports";
import { createCarrierWebhookResultReader } from "../carrier-webhook-results/service";
import { createCarrierWebhookResultStorage, PendingCarrierWebhookAuthority } from "../carrier-webhook-results/storage";
import { originalReceiptIndexIn } from "../carrier-outbound-results/receipts";

export type CarrierWebhookSourceReceiptGap = CarrierWebhookResultGap | "source_index_missing" | "source_receipt_missing"
  | "source_receipt_inconsistent" | "source_receipt_limit" | "source_version_missing" | "source_version_inconsistent";
export type CarrierWebhookSourceReceiptEvidence =
  | { availability: "available"; original: Extract<CarrierWebhookOriginalResult, { availability: "available" }>; receipt: StoredPlansReceipt }
  | { availability: "pending_authority"; requested: CarrierWebhookResultReference; reason: CarrierWebhookSourceReceiptGap }
  | Extract<CarrierWebhookOriginalResult, { availability: "unavailable" }>;

const Receipt = PlansReceiptSchema.extend({ actorId: PlatformId, fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookSourceReceiptReader<Native extends CarrierSourceNative>(options: CarrierWebhookResultOptions<Native>) {
  const connector = options.connector, joinIn = options.joinIn, project = connector.project;
  // 原连接器继续拥有授权和信封重建；这里不另造Core服务权威，也不使用旧出站/作业上下文。
  const originals = createCarrierWebhookResultReader(options), readOriginal = originals.readIn.bind(originals);
  const recordLimit = CarrierBusinessOutcome.innerType().shape.records._def.maxLength?.value;
  if (recordLimit === undefined) return fail("state_conflict", "原源收据缺少完整有界对象门槛");
  return { async readIn(native: Native, lease: ServiceIdentityLease, input: unknown): Promise<CarrierWebhookSourceReceiptEvidence> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "原源收据只参加同一Native事务");
    const request = CarrierWebhookResultRequest.parse(input), reference = CarrierWebhookResultReference.parse({ deliveryId: request.deliveryId,
      eventId: request.eventId, connectionId: request.connectionId, targetVersion: request.targetVersion });
    const principal = lease.principal, scope = carrierWebhookScope(lease.scope), validate = lease.revalidate;
    if (principal.kind !== "service" || principal.audience !== "service" || !scope.objects.ids.includes(request.contractId)
      || request.fields.some(field => !scope.fields.includes(field))) return fail("denied", "当前服务租约未授权原合同及所选字段");
    const query = native.$queryRaw, execute = native.$executeRaw;
    const binding = { input, request, get principal() { return lease.principal; }, get scope() { return lease.scope; } }, fixed = snapshot(binding);
    const observed: Array<{ value: unknown; fingerprint: string }> = [];
    const observe = <T>(value: T): T => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
    let context: CarrierWebhookContext<Native> | undefined;
    let assertContext = () => {};
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute || lease.principal !== principal
        || lease.revalidate !== validate || options.connector !== connector || options.joinIn !== joinIn || connector.project !== project
        || snapshot(binding) !== fixed) return fail("denied", "原源收据的主体、调用或Native变化");
      assertContext();
      if (observed.some(value => snapshot(value.value) !== value.fingerprint)) return fail("revision_conflict", "原源收据依据在读取中变化");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    const revalidate = () => read(() => validate.call(lease));
    const pending = async (reason: CarrierWebhookSourceReceiptGap): Promise<CarrierWebhookSourceReceiptEvidence> => {
      // 缺据仍需当前租约和原连接核权，不沿用较早放行或返回空成功。
      await read(() => readOriginal(native, lease, request)); await revalidate(); assert();
      return { availability: "pending_authority", requested: reference, reason };
    };
    await revalidate();
    const original = observe(CarrierWebhookOriginalResult.parse(await read(() => readOriginal(native, lease, request))));
    if (original.availability !== "available") { await revalidate(); assert(); return original; }
    context = await read(() => joinIn(native, principal.tenantId));
    const joined = context, store = joined.store, plans = store.transportPlans, orders = store.orders, directory = store.directory;
    const operationIn = plans.operation, versionIn = plans.version;
    assertContext = () => {
      if (context !== joined || joined.native !== native || joined.tenantId !== principal.tenantId || joined.store !== store
        || !Object.is(multimodalNative(store), native) || store.transportPlans !== plans || store.orders !== orders || store.directory !== directory
        || plans.operation !== operationIn || plans.version !== versionIn) return fail("denied", "原源收据仓储未保留同Native及原合同来源");
    };
    assert();
    const storage = createCarrierWebhookResultStorage(native, principal.tenantId);
    try {
      const event = observe(await read(() => storage.event(request.eventId))), sourceId = Id.safeParse(event.row.receiptReference);
      if (!sourceId.success) return pending("source_receipt_missing");
      if (event.envelope.payload.orderId !== request.contractId || event.envelope.object.objectId !== original.source.object.id
        || event.envelope.object.revision !== original.source.object.revision) return fail("denied", "原源事件不属于本合同及准确委托引用");
      const index = observe(await read(() => originalReceiptIndexIn(native, principal.tenantId, sourceId.data)));
      if (!index) return pending("source_index_missing");
      const operation = observe(await read(() => operationIn.call(plans, sourceId.data)));
      if (operation.status === "other") return fail("operation_conflict", "源号已被其他原领域占用");
      if (operation.status !== "recorded") return pending("source_receipt_missing");
      // 原计划收据允许500项，运输交换上限仍为100；不能切片来冒充完整原收据。
      if (operation.receipt.records.length > recordLimit) return pending("source_receipt_limit");
      const decoded = Receipt.safeParse(operation.receipt);
      if (!decoded.success) return pending("source_receipt_inconsistent");
      const receipt = observe(decoded.data), metadata = { tenantId: receipt.tenantId, operationId: receipt.operationId,
        enterpriseId: receipt.enterpriseId, actorId: receipt.actorId, fingerprint: receipt.fingerprint };
      // commission.issued/v1原生产者只保存一个签发委托；旁带对象不能借事件字段授权释放。
      if (snapshot(metadata) !== snapshot(index) || receipt.operationId !== sourceId.data || receipt.tenantId !== principal.tenantId
        || receipt.orderId !== request.contractId || receipt.action !== "issue_commission" || receipt.records.length !== 1)
        return pending("source_receipt_inconsistent");
      const ref = receipt.records[0];
      if (ref.kind !== "commission" || ref.id !== event.envelope.object.objectId || String(ref.revision) !== event.envelope.object.revision)
        return pending("source_receipt_inconsistent");
      const raw = observe(await read(() => versionIn.call(plans, "commission", ref.id, ref.revision)));
      if (!raw) return pending("source_version_missing");
      const version = CommissionSchema.safeParse(raw);
      if (!version.success) return pending("source_version_inconsistent");
      const historical = observe(version.data), now = await read(() => serviceClock(native));
      if (historical.id !== ref.id || historical.revision !== ref.revision || historical.tenantId !== receipt.tenantId
        || historical.enterpriseId !== receipt.enterpriseId || historical.orderId !== receipt.orderId || historical.updatedBy !== receipt.actorId
        || historical.state !== ref.state || historical.state !== (historical.arrangement === "self" ? "accepted" : "pending") || !historical.issuedAt
        || historical.updatedAt !== event.envelope.occurredAt || Date.parse(historical.issuedAt) > Date.parse(historical.updatedAt)
        || Date.parse(historical.updatedAt) > now.getTime()) return pending("source_version_inconsistent");
      const proof = snapshot({ event, index, operation, raw });
      const freshEvent = await read(() => storage.event(request.eventId));
      const freshOperation = await read(() => operationIn.call(plans, sourceId.data));
      const freshVersion = await read(() => versionIn.call(plans, "commission", ref.id, ref.revision));
      const freshIndex = await read(() => originalReceiptIndexIn(native, principal.tenantId, sourceId.data));
      if (snapshot({ event: freshEvent, index: freshIndex, operation: freshOperation, raw: freshVersion }) !== proof)
        return fail("revision_conflict", "原源事件、完整收据、索引或准确版本在释放前变化");
      // 所有元数据回读之后，再沿原当前/历史连接、合同/委托和字段核权。
      const freshOriginal = await read(() => readOriginal(native, lease, request));
      if (snapshot(freshOriginal) !== snapshot(original)) return fail("revision_conflict", "原投递或获权业务字段在释放前变化");
      await revalidate(); assert();
      // 返回原签发收据与原结果，委托pending仍是pending；不生成completed或任何MM20关闭事实。
      return { availability: "available", original, receipt };
    } catch (error) {
      if (!(error instanceof PendingCarrierWebhookAuthority)) throw error;
      return pending(error.reason);
    }
  } };
}

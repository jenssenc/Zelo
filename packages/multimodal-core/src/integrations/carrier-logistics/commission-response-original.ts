import { readMultimodalPlatformFact } from "../../platform-facts";
/** 回读委托应答的原操作、全域索引、准确前后版本与持久事件。调用方提供本次真实复权；不授权、代录或释放新字段。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { parseAutomationJson, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { Id, PlatformId } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import type { MultimodalRepository } from "../../service";
import { CommissionSchema, PlansReceiptSchema, RespondCommission, type Commission } from "../../transport-plans/contracts";
import { plansOperationFingerprint } from "../../transport-plans/context";
import type { StoredPlansReceipt } from "../../transport-plans/ports";
import { CommunicationEvent } from "../../communications/contracts";
import { communicationEnvelope, communicationEventName } from "../../communications/events";
import { createPlanEventSource } from "../../plan-communications";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { originalReceiptIndexIn } from "../carrier-outbound-results/receipts";

const Reference = z.object({ contractId: Id, commissionId: Id, operationId: Id }).strict();
type PendingReason = "response_operation_missing" | "response_receipt_inconsistent" | "response_index_missing"
  | "response_version_missing" | "response_version_inconsistent" | "response_event_missing" | "response_event_inconsistent";
export type OriginalCommissionResponseEvidence = { availability: "available"; previous: Commission; historical: Commission;
  command: z.infer<typeof RespondCommission>; receipt: StoredPlansReceipt; event: CoreEventEnvelope }
  | { availability: "pending_authority"; reason: PendingReason };
const pending = (reason: PendingReason): OriginalCommissionResponseEvidence => ({ availability: "pending_authority", reason });
const Receipt = PlansReceiptSchema.extend({ actorId: PlatformId, fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
function unchanged(value: Commission) {
  const { revision: _revision, updatedBy: _user, updatedAt: _time, state: _state, respondedBy: _responder,
    respondedAt: _respondedAt, responseEvidence: _response, responseMethod: _method, externalResponse: _external, reverseAcceptance: _reverse, ...original } = value;
  return original;
}
function responseDecision(previous: Commission, historical: Commission): z.infer<typeof RespondCommission>["decision"] | undefined {
  if (previous.state === "pending") {
    if (historical.state === "accepted") return "accept";
    if (historical.state === "rejected") return "reject";
    if (historical.state === "change_requested") return "request_change";
  }
  if (previous.state === "cancel_pending") {
    if (historical.state === "cancelled") return "confirm_cancel";
    if (historical.state === "accepted") return "reject_cancel";
  }
  return undefined;
}

export async function readOriginalCommissionResponseIn<Native extends CarrierSourceNative>(options: {
  native: Native; store: MultimodalRepository; tenantId: string; reference: z.infer<typeof Reference>;
  assertCurrent(): void;
  authorizeVersionsIn(previous: Commission, historical: Commission): Promise<void>;
  authorizeEventIn?(event: CoreEventEnvelope): Promise<void>;
}): Promise<OriginalCommissionResponseEvidence> {
  const { native, store, tenantId, assertCurrent, authorizeVersionsIn, authorizeEventIn } = options;
  const reference = Reference.parse(options.reference), repository = store.transportPlans;
  if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
    return fail("denied", "委托原应答只参加同一Native事务");
  const { operation: operationIn, version: versionIn } = repository, query = native.$queryRaw, execute = native.$executeRaw;
  const fixed = snapshot(reference), observed: Array<{ value: unknown; fingerprint: string }> = [];
  const observe = <T>(value: T) => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
  const assert = () => {
    assertCurrent();
    if ("$transaction" in native || !Object.is(multimodalNative(store), native) || store.transportPlans !== repository
      || repository.operation !== operationIn || repository.version !== versionIn || native.$queryRaw !== query || native.$executeRaw !== execute
      || options.assertCurrent !== assertCurrent || options.authorizeVersionsIn !== authorizeVersionsIn || options.authorizeEventIn !== authorizeEventIn
      || snapshot(options.reference) !== fixed) return fail("denied", "原应答收据离开当前范围、仓储或Native");
    if (observed.some(({ value, fingerprint }) => snapshot(value) !== fingerprint)) return fail("revision_conflict", "原应答证据在读取中变化");
  };
  const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
  const operation = observe(await read(() => repository.operation(reference.operationId)));
  if (operation.status === "other") return fail("operation_conflict", "原应答号已由其他领域占用");
  if (operation.status !== "recorded") return pending("response_operation_missing");
  const decoded = Receipt.safeParse(operation.receipt);
  if (!decoded.success) return pending("response_receipt_inconsistent");
  const receipt = observe(decoded.data);
  if (receipt.operationId !== reference.operationId || receipt.tenantId !== tenantId || receipt.orderId !== reference.contractId
    || receipt.action !== "respond_commission" || receipt.records.length !== 1 || receipt.records[0].kind !== "commission"
    || receipt.records[0].id !== reference.commissionId || receipt.records[0].revision < 2) return pending("response_receipt_inconsistent");
  const index = observe(await read(() => originalReceiptIndexIn(native, tenantId, receipt.operationId)));
  if (!index) return pending("response_index_missing");
  if (snapshot(index) !== snapshot({ tenantId: receipt.tenantId, operationId: receipt.operationId, enterpriseId: receipt.enterpriseId,
    actorId: receipt.actorId, fingerprint: receipt.fingerprint })) return pending("response_receipt_inconsistent");
  const ref = receipt.records[0], raw = observe(await read(() => repository.version("commission", ref.id, ref.revision)));
  const before = observe(await read(() => repository.version("commission", ref.id, ref.revision - 1)));
  if (!raw || !before) return pending("response_version_missing");
  const saved = CommissionSchema.safeParse(raw), prior = CommissionSchema.safeParse(before);
  if (!saved.success || !prior.success) return pending("response_version_inconsistent");
  const historical = observe(saved.data), previous = observe(prior.data), now = await read(() => serviceClock(native));
  const decision = responseDecision(previous, historical);
  if (historical.id !== ref.id || historical.revision !== ref.revision || previous.id !== ref.id || previous.revision !== ref.revision - 1
    || historical.tenantId !== tenantId || historical.orderId !== reference.contractId || historical.state !== ref.state
    || !decision || previous.arrangement !== "delegated" || !previous.issuedAt || snapshot(unchanged(previous)) !== snapshot(unchanged(historical))
    || historical.respondedBy !== receipt.actorId || historical.updatedBy !== receipt.actorId || !historical.responseEvidence
    || historical.respondedAt !== historical.updatedAt || Date.parse(historical.updatedAt) < Date.parse(previous.updatedAt) || Date.parse(historical.updatedAt) > now.getTime()
    || (historical.responseMethod === "platform" ? historical.supplierEnterpriseId !== receipt.enterpriseId || historical.externalResponse !== null
      : historical.responseMethod !== "external_evidence" || historical.enterpriseId !== receipt.enterpriseId || historical.supplierEnterpriseId !== null
        || previous.reverseExecution !== undefined || !historical.externalResponse || historical.externalResponse.evidence !== historical.responseEvidence
        || Date.parse(historical.externalResponse.signedAt) > Date.parse(historical.updatedAt))) return pending("response_version_inconsistent");
  const reverseAcceptance = previous.reverseExecution && decision === "accept" ? { operationId: receipt.operationId, revision: ref.revision } : previous.reverseAcceptance;
  if (snapshot(historical.reverseAcceptance) !== snapshot(reverseAcceptance)) return pending("response_version_inconsistent");
  // 只重建原领域指纹的历史预像，不以原办理人或其企业作为当前授权主体。
  const sourcePrincipal: CorePrincipal = { tenantId: receipt.tenantId, subjectId: receipt.actorId, audience: "operator" };
  const sourceCommand = RespondCommission.parse({ operationId: receipt.operationId, expectedRevision: previous.revision, decision,
    evidence: historical.responseEvidence, ...(historical.responseMethod === "external_evidence" ? {
      signedBy: historical.externalResponse!.signedBy, signedAt: historical.externalResponse!.signedAt } : {}) });
  if (plansOperationFingerprint(sourcePrincipal, receipt.enterpriseId, historical.responseMethod === "platform" ? "commissions:respond" : "plans:confirm",
    "respond_commission", reference.commissionId, sourceCommand) !== receipt.fingerprint) return pending("response_receipt_inconsistent");
  // 所选企业须同时可读原前后版本；同一个人另有销售方权限也不能扩成本次受托范围。
  await read(() => authorizeVersionsIn(previous, historical));
  const type = communicationEventName("commission_responded");
  const eventsIn = () => readMultimodalPlatformFact<StoredAutomationEvent[]>(native, "integrations.carrier_logistics.commission_response_original.1", [tenantId, "multimodal", receipt.operationId, type]);
  const events = observe(await read(eventsIn));
  if (!events.length) return pending("response_event_missing");
  if (events.length !== 1) return fail("state_conflict", "原应答关联事件重复");
  const row = events[0];
  let envelope: unknown;
  try { envelope = parseAutomationJson(row.envelope); } catch { return pending("response_event_inconsistent"); }
  const event = CoreEventEnvelopeSchema.safeParse(envelope);
  if (!event.success || row.id !== event.data.id || row.tenantId !== tenantId || row.coreId !== "multimodal" || row.state !== "recorded"
    || row.receiptReference !== receipt.operationId || !["business_transaction", "original_receipt"].includes(row.handoff)
    || row.fingerprint !== requestFingerprint(event.data) || row.eventType !== type || row.eventVersion !== 1
    || event.data.tenantId !== tenantId || event.data.coreId !== "multimodal" || event.data.type !== type || event.data.version !== 1
    || event.data.object.objectType !== "commission" || event.data.object.objectId !== ref.id || event.data.object.revision !== String(ref.revision))
    return pending("response_event_inconsistent");
  const expectedEvent = communicationEnvelope(CommunicationEvent.parse({ tenantId: receipt.tenantId, enterpriseId: historical.enterpriseId,
    actorEnterpriseId: receipt.enterpriseId, supplierEnterpriseId: historical.supplierEnterpriseId, orderId: receipt.orderId, requesterUserId: null,
    operationId: receipt.operationId, type: "commission_responded", record: receipt.records[0], evidence: "原运输操作及准确版本",
    occurredAt: historical.updatedAt }), event.data.coreVersion);
  if (requestFingerprint(expectedEvent) !== requestFingerprint(event.data)) return pending("response_event_inconsistent");
  await read(() => createPlanEventSource({ version: event.data.coreVersion, repository(tx: Native, requestedTenantId: string) {
    if (tx !== native || requestedTenantId !== tenantId) return fail("denied", "原应答事件确认离开Native或租户"); return store;
  } }).confirm(native, event.data, receipt.operationId));
  if (authorizeEventIn) await read(() => authorizeEventIn(event.data));
  const proof = snapshot({ operation, index, raw, before, events });
  const freshOperation = await read(() => repository.operation(receipt.operationId)), freshIndex = await read(() => originalReceiptIndexIn(native, tenantId, receipt.operationId));
  const freshSaved = await read(() => repository.version("commission", ref.id, ref.revision)), freshBefore = await read(() => repository.version("commission", ref.id, ref.revision - 1));
  if (snapshot({ operation: freshOperation, index: freshIndex, raw: freshSaved, before: freshBefore, events: await read(eventsIn) }) !== proof)
    return fail("revision_conflict", "原应答收据、事件或准确版本在释放前变化");
  assert();
  return { availability: "available", previous, historical, command: sourceCommand, receipt, event: event.data };
}

/** 只给原MM20返回获权工单的关闭事实。真实原比较、修复因果和受托财务来源独立，工单状态仍由MM20办理。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CoreEventEnvelopeSchema, CoreEventIdSchema } from "@rental-os/core-contracts/events";
import { parseAutomationJson, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { Id, Revision } from "../../enterprise-contracts";
import { multimodalNative } from "../../mysql";
import type { CommunicationContext, CommunicationSources } from "../../communications/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import type { CarrierWebhookSupportEvidence } from "./webhook-support-evidence";

type Original = Extract<CarrierWebhookSupportEvidence, { availability: "available" }>;
const BoundResult = z.object({ supportId: Id, supportRevision: Revision, creationOperationId: Id, delivery: CarrierWebhookResultReference,
  issueOperationId: Id, responseOperationId: Id }).strict();
const Repair = z.object({ operationId: Id, eventId: CoreEventIdSchema, commissionId: Id, revision: Revision }).strict();
const Resolution = z.discriminatedUnion("kind", [z.object({ kind: z.literal("consistent"), original: BoundResult }).strict(),
  z.object({ kind: z.literal("repaired"), original: BoundResult, repair: Repair }).strict()]);
export type CarrierWebhookSupportResolution = z.infer<typeof Resolution>;
const Finance = z.object({ complete: z.boolean(), disputed: z.boolean(), refundPending: z.boolean() }).strict();
type Closure = NonNullable<CommunicationSources["closure"]>;
const pending = () => ({ complete: false, disputed: true, refundPending: false });
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
type EventRow = Pick<StoredAutomationEvent, "id" | "tenantId" | "coreId" | "state" | "handoff" | "receiptReference" | "fingerprint" | "envelope">;
function recorded(row: EventRow | undefined, tenantId: string, id: string, operationId: string) {
  if (!row || row.id !== id || row.tenantId !== tenantId || row.coreId !== "multimodal" || row.state !== "recorded"
    || !["business_transaction", "original_receipt"].includes(row.handoff) || row.receiptReference !== operationId) return;
  let raw: unknown;
  try { raw = parseAutomationJson(row.envelope); } catch { return; }
  const event = CoreEventEnvelopeSchema.safeParse(raw);
  if (!event.success || event.data.id !== id || event.data.tenantId !== tenantId || event.data.coreId !== "multimodal"
    || event.data.object.tenantId !== tenantId || event.data.object.coreId !== "multimodal" || event.data.object.objectType !== "commission"
    || row.fingerprint !== requestFingerprint(event.data)) return;
  return event.data;
}

export function createCarrierWebhookSupportClosure<Native extends CarrierSourceNative>(options: {
  joinIn(context: CommunicationContext): Promise<CarrierWebhookOperatorContext<Native>>;
  supportIn(context: CarrierWebhookOperatorContext<Native>, input: { supportId: string }): Promise<CarrierWebhookSupportEvidence>;
  /** 只从获权原业务结果确定一致或修复，未知/缺证据无结果，不根据工单文字或后继版本推断。 */
  resolutionIn?(context: CarrierWebhookOperatorContext<Native>, original: Original): Promise<CarrierWebhookSupportResolution | undefined>;
  delegatedBusinessClosure?: Closure;
}): Closure {
  const { joinIn, supportIn, resolutionIn, delegatedBusinessClosure } = options;
  return async (context, value) => {
    if (!resolutionIn || !delegatedBusinessClosure || value.source?.kind !== "order" || !value.enterpriseId) return pending();
    const { store, access, principal } = context, initial = snapshot({ access, principal, value });
    try {
      const current = await joinIn.call(options, context), native = current.native, tenantId = access.tenantId, revalidate = current.access.revalidate;
      if (!native || "$transaction" in native || typeof revalidate !== "function") return pending();
      const query = native.$queryRaw, execute = native.$executeRaw, plans = current.store.transportPlans, operation = plans.operation;
      const assert = () => {
        if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
          || context.store !== store || context.access !== access || context.principal !== principal || current.native !== native
          || current.store !== store || current.access !== access || current.principal !== principal || current.tenantId !== tenantId
          || !Object.is(multimodalNative(current.store), native) || current.store.transportPlans !== plans || plans.operation !== operation
          || principal.audience !== "operator" || principal.tenantId !== tenantId || principal.subjectId !== access.userId || value.tenantId !== tenantId
          || access.supervisionRead || !access.communicationPermissions.includes("support:read") || current.access.revalidate !== revalidate
          || options.joinIn !== joinIn || options.supportIn !== supportIn || options.resolutionIn !== resolutionIn || options.delegatedBusinessClosure !== delegatedBusinessClosure
          || snapshot({ access, principal, value }) !== initial) return fail("denied", "原标准Webhook关单事实离开本次工单、权限或Native");
      };
      const read = async <T>(work: () => Promise<T>) => { assert(); const result = await work(); assert(); return result; };
      const authorize = () => read(() => revalidate.call(current.access));
      const evidenceIn = () => read(() => supportIn.call(options, current, { supportId: value.id }));
      const closureIn = (original: Original) => read(() => resolutionIn.call(options, current, original));
      const causalRepair = async (original: Original, repair: z.infer<typeof Repair>) => {
        if ([original.commission.issueOperationId, original.commission.responseOperationId, original.support.creationOperationId].includes(repair.operationId)
          || repair.eventId === original.delivery.eventId) return;
        const rows = await read(async () => await native.$queryRaw<EventRow[]>`SELECT id, tenantId, coreId, state, handoff, receiptReference, fingerprint, envelope
          FROM automation_events WHERE tenantId=${tenantId} AND id IN (${original.delivery.eventId},${repair.eventId}) LIMIT 3`);
        if (rows.length !== 2) return;
        const source = recorded(rows.find(row => row.id === original.delivery.eventId), tenantId, original.delivery.eventId, original.commission.issueOperationId);
        const next = recorded(rows.find(row => row.id === repair.eventId), tenantId, repair.eventId, repair.operationId);
        if (!source || !next || source.type !== "commission.issued" || source.object.objectId !== original.commission.id
          || next.type !== "commission.responded" || next.object.objectId !== repair.commissionId || next.object.revision !== String(repair.revision)
          || source.payload.orderId !== value.source?.id || next.payload.orderId !== source.payload.orderId
          || next.causeEventId !== source.id || next.rootEventId !== source.rootEventId || next.depth !== source.depth + 1) return;
        const proof = await read(() => operation.call(plans, repair.operationId));
        if (proof.status !== "recorded" || proof.receipt.tenantId !== tenantId || proof.receipt.operationId !== repair.operationId
          || proof.receipt.orderId !== source.payload.orderId || proof.receipt.enterpriseId !== original.support.originalEnterpriseId
          || proof.receipt.action !== "respond_commission" || proof.receipt.records.length !== 1) return;
        const reference = proof.receipt.records[0];
        if (reference.kind !== "commission" || reference.id !== repair.commissionId || reference.revision !== repair.revision
          || reference.state !== next.payload.state || !["accepted", "rejected"].includes(reference.state)) return;
        return snapshot({ source, next, proof });
      };
      await authorize();
      const original = await evidenceIn();
      if (original.availability !== "available" || original.support.id !== value.id || original.support.revision !== value.revision
        || original.support.currentEnterpriseId !== value.enterpriseId) return pending();
      const fingerprint = snapshot(original), resolution = Resolution.safeParse(await closureIn(original));
      if (snapshot(original) !== fingerprint || !resolution.success) return pending();
      const outcome = resolution.data, outcomeHash = snapshot(outcome), expected = BoundResult.parse({ supportId: value.id, supportRevision: value.revision,
        creationOperationId: original.support.creationOperationId, delivery: original.delivery, issueOperationId: original.commission.issueOperationId,
        responseOperationId: original.commission.responseOperationId });
      if (snapshot(outcome.original) !== snapshot(expected)) return pending();
      const causal = outcome.kind === "repaired" ? await causalRepair(original, outcome.repair) : null;
      if (causal === undefined) return pending();
      const finance = Finance.safeParse(await read(() => delegatedBusinessClosure.call(options, context, value)));
      if (!finance.success) return pending();
      const fresh = await evidenceIn();
      if (fresh.availability !== "available" || snapshot(fresh) !== fingerprint || snapshot(await closureIn(fresh)) !== outcomeHash
        || snapshot(original) !== fingerprint || snapshot(outcome) !== outcomeHash
        || outcome.kind === "repaired" && await causalRepair(fresh, outcome.repair) !== causal) return pending();
      await authorize();
      return finance.data;
    } catch (error) {
      if (error instanceof MultimodalError && ["denied", "not_found", "state_conflict", "revision_conflict", "operation_conflict"].includes(error.code)) return pending();
      throw error;
    }
  };
}

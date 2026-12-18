/** 同一原MM20事务内核工单首版／创建收据与标准Webhook原应答。只读正式材料关联，不从工单说明推定来源或关单。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import type { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import { CarrierSupportCreationLookup, type CarrierSupportCreationLookupEvidence } from "./support-creation-lookup";
import type { CarrierWebhookCommissionResponseEvidence } from "./webhook-commission-response-evidence";

/** 已由正式材料生产者核定的内存定位，持久格式仍由原工单受理契约负责。 */
const Link = z.object({ supportId: Id, creationOperationId: Id, initialRevision: z.literal(1), request: CarrierWebhookManagementRequest }).strict();
type Creation = Extract<CarrierSupportCreationLookupEvidence, { availability: "available" }>;
type Reason = "support_creation_unavailable" | "original_material_unavailable" | "material_scope_inconsistent" | "commission_response_unavailable";
export type CarrierWebhookSupportEvidence = { availability: "available"; relation: "original_support_and_webhook";
  support: { id: string; revision: number; creationOperationId: string; originalEnterpriseId: string; currentEnterpriseId: string };
  delivery: CarrierWebhookResultReference; commission: { id: string; revision: number; issueOperationId: string; responseOperationId: string; decision: "accept" | "reject" } }
  | { availability: "pending_authority"; reason: Reason };
const pending = (reason: Reason): CarrierWebhookSupportEvidence => ({ availability: "pending_authority", reason });
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookSupportEvidence<Native extends CarrierSourceNative>(options: {
  supportCreationIn(current: CarrierWebhookOperatorContext<Native>, supportId: string): Promise<CarrierSupportCreationLookupEvidence>;
  /** 只由宿主沿已批准的原材料权威实现，不能从页面输入、工单说明或公共投递时序补齐。 */
  originalMaterialIn(current: CarrierWebhookOperatorContext<Native>, creation: Creation): Promise<z.input<typeof Link> | undefined>;
  commissionResponseIn(current: CarrierWebhookOperatorContext<Native>, reference: CarrierWebhookManagementRequest): Promise<CarrierWebhookCommissionResponseEvidence>;
}) {
  const { supportCreationIn, originalMaterialIn, commissionResponseIn } = options;
  return { async readIn(current: CarrierWebhookOperatorContext<Native>, input: unknown): Promise<CarrierWebhookSupportEvidence> {
    const reference = CarrierSupportCreationLookup.parse(input), { native, store, tenantId, principal, access } = current;
    const revalidate = access.revalidate;
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "原Webhook工单材料必须参加本次原人工事务与复权");
    const query = native.$queryRaw, execute = native.$executeRaw, frame = snapshot({ input, reference, principal, access });
    const assert = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.store !== store || current.access !== access || current.principal !== principal || current.tenantId !== tenantId
        || !Object.is(multimodalNative(store), native) || principal.audience !== "operator" || principal.tenantId !== tenantId
        || access.tenantId !== tenantId || access.userId !== principal.subjectId || access.supervisionRead || !access.communicationPermissions.includes("support:read")
        || access.revalidate !== revalidate || options.supportCreationIn !== supportCreationIn || options.originalMaterialIn !== originalMaterialIn
        || options.commissionResponseIn !== commissionResponseIn || snapshot({ input, reference, principal, access }) !== frame)
        return fail("denied", "原工单、办理权限或Native在材料读取中变化");
    };
    const read = async <T>(work: () => Promise<T>) => { assert(); const value = await work(); assert(); return value; };
    const authorize = () => read(() => revalidate.call(access));
    const finish = async (value: CarrierWebhookSupportEvidence) => {
      const output = snapshot(value); await authorize();
      if (snapshot(value) !== output) return fail("revision_conflict", "原工单材料在释放前变化");
      return value;
    };
    const creationIn = () => read(() => supportCreationIn.call(options, current, reference.supportId));
    const materialIn = (creation: Creation) => read(() => originalMaterialIn.call(options, current, creation));
    const responseIn = (request: CarrierWebhookManagementRequest) => read(() => commissionResponseIn.call(options, current, request));
    await authorize();
    const creation = await creationIn();
    if (creation.availability !== "available") return finish(pending("support_creation_unavailable"));
    const { initial, current: support, receipt } = creation, creationHash = snapshot(creation);
    if (initial.id !== reference.supportId || initial.tenantId !== tenantId || initial.revision !== 1 || !initial.enterpriseId
      || support.id !== initial.id || support.tenantId !== tenantId || !support.enterpriseId || initial.source?.kind !== "order"
      || snapshot(support.source) !== snapshot(initial.source) || receipt.operationId !== creation.creationOperationId
      || receipt.tenantId !== tenantId || receipt.enterpriseId !== initial.enterpriseId || receipt.communications.id !== initial.id
      || receipt.communications.revision !== 1 || receipt.communications.kind !== "support" || receipt.communications.action !== "create")
      return finish(pending("support_creation_unavailable"));
    const raw = await materialIn(creation), parsed = Link.safeParse(raw);
    if (snapshot(creation) !== creationHash) return fail("revision_conflict", "原创建收据在读取材料时变化");
    if (!parsed.success) return finish(pending("original_material_unavailable"));
    const material = parsed.data, materialHash = snapshot(material), request = material.request;
    if (material.supportId !== initial.id || material.creationOperationId !== receipt.operationId
      || request.contractId !== initial.source.id || request.enterpriseId !== initial.enterpriseId)
      return finish(pending("material_scope_inconsistent"));
    const response = await responseIn(request);
    if (snapshot(material) !== materialHash) return fail("revision_conflict", "原材料定位在读取应答时变化");
    if (response.availability !== "available") return finish(pending("commission_response_unavailable"));
    const historical = response.response.historical, delivery = response.issue.original.reference, responseHash = snapshot(response);
    if (historical.id !== request.commissionId || historical.tenantId !== tenantId || historical.orderId !== request.contractId
      || historical.supplierEnterpriseId !== initial.enterpriseId || response.response.receipt.enterpriseId !== initial.enterpriseId
      || delivery.deliveryId !== request.deliveryId || delivery.eventId !== request.eventId
      || delivery.connectionId !== request.connectionId || delivery.targetVersion !== request.targetVersion)
      return finish(pending("material_scope_inconsistent"));
    const fresh = await creationIn();
    if (fresh.availability !== "available" || snapshot(fresh) !== creationHash || snapshot(creation) !== creationHash
      || snapshot(await materialIn(fresh)) !== materialHash || snapshot(fresh) !== creationHash
      || snapshot(await responseIn(request)) !== responseHash || snapshot(response) !== responseHash || snapshot(material) !== materialHash)
      return fail("revision_conflict", "原MM20首版、Webhook材料或委托应答在释放前变化");
    return finish({ availability: "available", relation: "original_support_and_webhook",
      support: { id: support.id, revision: support.revision, creationOperationId: receipt.operationId,
        originalEnterpriseId: initial.enterpriseId, currentEnterpriseId: support.enterpriseId }, delivery,
      commission: { id: historical.id, revision: historical.revision, issueOperationId: response.issue.receipt.operationId,
        responseOperationId: response.response.receipt.operationId, decision: response.decision } });
  } };
}

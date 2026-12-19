/** 已保存的标准Webhook工单只沿自己的原签发和当前读权复核。仅供原MM20读端，不授予整份合同或新开单权限。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SupportCase } from "../../communications/contracts";
import { Id } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import { CARRIER_WEBHOOK_SUPPORT_PENDING } from "./webhook-support-contracts";
import { createCarrierWebhookSupportMaterials } from "./webhook-support-materials";
import type { CarrierWebhookSourceReceiptEvidence } from "./webhook-source-receipt";
import { multimodalSql as mmSql } from "../../postgres-sql";


const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
const standardSchema = (JSON.parse(CARRIER_WEBHOOK_SUPPORT_PENDING) as { schema: string }).schema;
export function isCarrierWebhookSupportCase(value: Pick<SupportCase, "description">): boolean {
  try { return JSON.parse(value.description)?.schema === standardSchema; } catch { return false; }
}

export function createCarrierWebhookSupportAccess<Native extends CarrierSourceNative>(options: {
  /** 同一正式普通读取装配，保留真实人类、企业、合同、当前/历史范围及服务租约。 */
  sourceReceiptIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest): Promise<CarrierWebhookSourceReceiptEvidence>;
}) {
  const { sourceReceiptIn } = options, materials = createCarrierWebhookSupportMaterials<Native>(false);
  return { async authorizeCaseIn(current: CarrierWebhookOperatorContext<Native>, value: SupportCase): Promise<boolean> {
    // false 只表示不是本参加者处理的工单；正式标记缺原事实必须拒绝，不能回退其他委托。
    if (!isCarrierWebhookSupportCase(value)) return false;
    const { native, store, access, principal, tenantId } = current, revalidate = access.revalidate;
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "Webhook工单须沿原人工读权及Native");
    const repository = store.communications, { support, supportVersion, operation } = repository;
    const query = native.$queryRaw, execute = native.$executeRaw, fixed = snapshot({ value, principal, access });
    const assert = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.store !== store || current.access !== access || current.principal !== principal || current.tenantId !== tenantId
        || !Object.is(multimodalNative(store), native) || store.communications !== repository || repository.support !== support
        || repository.supportVersion !== supportVersion || repository.operation !== operation || principal.audience !== "operator"
        || tenantId !== principal.tenantId || access.userId !== principal.subjectId || access.tenantId !== tenantId || value.tenantId !== tenantId
        || access.supervisionRead || access.revalidate !== revalidate || !access.communicationPermissions.includes("support:read")
        || !access.carrierPermissions.includes("carrier-integrations:read") || !access.planPermissions.includes("plans:read")
        || options.sourceReceiptIn !== sourceReceiptIn || snapshot({ value, principal, access }) !== fixed)
        return fail("denied", "Webhook工单读取离开本次授权、原对象或Native");
    };
    const read = async <T>(work: () => PromiseLike<T>) => { assert(); const result = await work(); assert(); return result; };
    const authorize = () => read(() => revalidate.call(access));
    if (value.source?.kind !== "order" || !value.enterpriseId || value.customerId !== null || value.requesterAudience !== "operator")
      return fail("denied", "标准Webhook工单缺实际承运方及合同来源");
    await authorize();
    const caseId = Id.parse(value.id), caseHash = snapshot(value), contractId = value.source.id, enterpriseId = value.enterpriseId;
    const currentIn = () => read(() => support.call(repository, caseId)), initialIn = () => read(() => supportVersion.call(repository, caseId, 1));
    const locateIn = () => read(() => native.$queryRaw<Array<{ operationId: string }>>(mmSql`SELECT creation_operation_id AS "operationId"
      FROM "multimodal_carrier_webhook_support_materials" WHERE tenant_id=${tenantId} AND support_id=${caseId} LIMIT 2`));
    const first = await initialIn();
    if (snapshot(await currentIn()) !== caseHash || !first || first.id !== caseId || first.tenantId !== tenantId || first.revision !== 1
      || first.enterpriseId !== enterpriseId || first.customerId !== null || first.requesterAudience !== "operator" || first.state !== "open"
      || first.requesterUserId !== value.requesterUserId || first.createdAt !== value.createdAt || first.description !== value.description
      || first.source?.kind !== "order" || first.source.id !== contractId)
      return fail("denied", "原工单首版或当前责任企业不符");
    const firstHash = snapshot(first), located = await locateIn(), originalId = Id.safeParse(located[0]?.operationId);
    if (located.length !== 1 || !originalId.success) return fail("denied", "缺本工单唯一的正式Webhook创建材料");
    const creationId = originalId.data, materialIn = () => read(() => materials.readIn(current, creationId));
    const creationIn = () => read(() => operation.call(repository, creationId));
    const material = await materialIn(), creation = await creationIn();
    if (!material || material.supportId !== caseId || material.creationOperationId !== creationId || material.request.contractId !== contractId
      || material.request.enterpriseId !== enterpriseId || creation.status !== "recorded" || creation.receipt.operationId !== creationId
      || creation.receipt.tenantId !== tenantId || creation.receipt.enterpriseId !== enterpriseId || creation.receipt.actorId !== first.requesterUserId
      || creation.receipt.communications.id !== caseId || creation.receipt.communications.kind !== "support" || creation.receipt.communications.action !== "create"
      || creation.receipt.communications.actorAudience !== "operator" || creation.receipt.communications.revision !== 1 || creation.receipt.communications.targets.length)
      return fail("denied", "工单创建原收据与正式签发材料不符");

    // 只读业务范围所必需的合同键；不消费接收端结果或用新的有效委托替换原签发。
    const request = CarrierWebhookManagementRequest.parse({ ...material.request, fields: ["orderId"] });
    const projection = CarrierWebhookResultReference.parse({ deliveryId: request.deliveryId, eventId: request.eventId,
      targetVersion: request.targetVersion, connectionId: request.connectionId });
    const materialHash = snapshot(material), receiptHash = snapshot(creation), requestHash = snapshot(request);
    const issueIn = () => read(() => sourceReceiptIn.call(options, current, request));
    const proofIn = (issue: CarrierWebhookSourceReceiptEvidence) => {
      if (issue.availability !== "available") return;
      const { receipt, original } = issue, ref = receipt.records[0];
      if (snapshot(original.reference) !== snapshot(projection) || original.source.values.orderId !== contractId || receipt.tenantId !== tenantId
        || receipt.action !== "issue_commission" || receipt.orderId !== contractId || receipt.operationId !== material.issueOperationId
        || receipt.records.length !== 1 || ref.kind !== "commission" || ref.state !== "pending" || ref.id !== request.commissionId
        || ref.revision !== material.issueRevision || original.source.object.id !== ref.id || original.source.object.revision !== String(ref.revision)) return;
      return snapshot({ receipt, reference: original.reference, object: original.source.object });
    };
    const issue = await issueIn(), signed = proofIn(issue);
    if (!signed || snapshot(request) !== requestHash) return fail("denied", "本工单的获权原签发尚未核齐");
    if (snapshot(await currentIn()) !== caseHash || snapshot(await initialIn()) !== firstHash || snapshot(await locateIn()) !== snapshot(located)
      || snapshot(await materialIn()) !== materialHash || snapshot(await creationIn()) !== receiptHash || proofIn(await issueIn()) !== signed
      || proofIn(issue) !== signed || snapshot(material) !== materialHash || snapshot(request) !== requestHash)
      return fail("revision_conflict", "工单、原材料或签发在授权完成前变化");
    await authorize();
    return true;
  } };
}

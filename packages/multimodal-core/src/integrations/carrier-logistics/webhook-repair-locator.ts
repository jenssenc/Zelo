/** 从同一工单的正式修复关联定位原签发投递及应答。定位不是修复完成；接收方原决定和财务仍由原关单参加者核对。 */
import { z } from "zod";
import { CoreEventIdSchema } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, PlatformId } from "../../enterprise-contracts";
import { multimodalNative } from "../../mysql";
import { TransportRevision } from "../../transport-resources/contracts";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import type { CarrierWebhookCommissionResponseEvidence } from "./webhook-commission-response-evidence";
import type { CarrierWebhookSupportEvidence } from "./webhook-support-evidence";

type Original = Extract<CarrierWebhookSupportEvidence, { availability: "available" }>;
export const CarrierWebhookRepairBinding = z.object({ tenantId: PlatformId, supportId: Id, creationOperationId: Id,
  originalDelivery: CarrierWebhookResultReference, originalIssueOperationId: Id, originalResponseOperationId: Id,
  contractId: Id, supplierEnterpriseId: Id,
  repair: z.object({ commissionId: Id, revision: TransportRevision.min(2), operationId: Id, eventId: CoreEventIdSchema,
    issueOperationId: Id, issueEventId: CoreEventIdSchema, targetVersion: CarrierWebhookResultReference.shape.targetVersion }).strict() }).strict();
export type CarrierWebhookRepairBinding = z.infer<typeof CarrierWebhookRepairBinding>;
const Delivery = CarrierWebhookResultReference.extend({ tenantId: PlatformId }).strict();
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookRepairLocator<Native extends CarrierSourceNative>(options: {
  /** 仅由原业务修复事务持久记录的关联供给。缺关联返回undefined；不接受页面选择、工单说明或后继时序。 */
  bindingIn(current: CarrierWebhookOperatorContext<Native>, supportId: string, creationOperationId: string): Promise<CarrierWebhookRepairBinding | undefined>;
  /** 原人工读取装配；检查当前与历史连接、合同／委托和实际服务租约。 */
  commissionResponseIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest): Promise<CarrierWebhookCommissionResponseEvidence>;
}) {
  const { bindingIn, commissionResponseIn } = options;
  return { async readIn(current: CarrierWebhookOperatorContext<Native>, original: Original) {
    const { native, tenantId, store, principal, access } = current, revalidate = access.revalidate;
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "原修复定位只参加本次工单Native和当前权限");
    const query = native.$queryRaw, execute = native.$executeRaw, communications = store.communications, loadSupport = communications.support;
    const frame = snapshot({ original, principal, access });
    const assert = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.tenantId !== tenantId || current.store !== store || current.principal !== principal || current.access !== access
        || !Object.is(multimodalNative(store), native) || store.communications !== communications || communications.support !== loadSupport
        || principal.audience !== "operator" || principal.tenantId !== tenantId
        || access.tenantId !== tenantId || access.userId !== principal.subjectId || access.supervisionRead || access.revalidate !== revalidate
        || !access.communicationPermissions.includes("support:read") || !access.carrierPermissions.includes("carrier-integrations:read")
        || options.bindingIn !== bindingIn || options.commissionResponseIn !== commissionResponseIn || snapshot({ original, principal, access }) !== frame)
        return fail("denied", "原修复定位离开本次权限、工单或Native");
    };
    const read = async <T>(work: () => PromiseLike<T>) => { assert(); const value = await work(); assert(); return value; };
    const authorize = () => read(() => revalidate.call(access));
    const binding = () => read(() => bindingIn.call(options, current, original.support.id, original.support.creationOperationId));
    const supportIn = () => read(() => loadSupport.call(communications, original.support.id));
    await authorize();
    const decoded = CarrierWebhookRepairBinding.safeParse(await binding());
    if (!decoded.success) return;
    const link = decoded.data, repair = link.repair, prior = original.commission, connectionId = original.delivery.connectionId;
    if (link.tenantId !== tenantId || link.supportId !== original.support.id || link.creationOperationId !== original.support.creationOperationId
      || snapshot(link.originalDelivery) !== snapshot(original.delivery) || link.originalIssueOperationId !== prior.issueOperationId
      || link.originalResponseOperationId !== prior.responseOperationId || link.supplierEnterpriseId !== original.support.originalEnterpriseId
      || new Set([link.creationOperationId, prior.issueOperationId, prior.responseOperationId, repair.issueOperationId, repair.operationId]).size !== 5
      || new Set([original.delivery.eventId, repair.issueEventId, repair.eventId]).size !== 3) return;
    const support = await supportIn();
    if (!support || support.id !== link.supportId || support.tenantId !== tenantId || support.revision !== original.support.revision
      || support.enterpriseId !== original.support.currentEnterpriseId || support.source?.kind !== "order" || support.source.id !== link.contractId) return;
    const linkHash = snapshot(link), supportHash = snapshot(support);

    // 公共表的事件投递唯一键含目标版；从已记录的准确版本定点查，不选当前版或时间最近的投递。
    const deliveryIn = () => read(() => native.$queryRaw<unknown[]>`SELECT tenantId,id AS deliveryId,eventId,connectionId,targetVersion
      FROM webhook_deliveries WHERE tenantId=${tenantId} AND connectionId=${connectionId}
        AND targetVersion=${repair.targetVersion} AND eventId=${repair.issueEventId} LIMIT 2`);
    const rows = await deliveryIn(), rowsHash = snapshot(rows), located = Delivery.safeParse(rows[0]);
    if (rows.length !== 1 || !located.success) return;
    const { tenantId: actualTenant, ...delivery } = located.data;
    if (actualTenant !== tenantId || delivery.connectionId !== connectionId || delivery.targetVersion !== repair.targetVersion
      || delivery.eventId !== repair.issueEventId || delivery.deliveryId === original.delivery.deliveryId) return;
    const request = CarrierWebhookManagementRequest.parse({ ...delivery, contractId: link.contractId,
      enterpriseId: link.supplierEnterpriseId, commissionId: repair.commissionId, fields: ["orderId"] });
    const requestHash = snapshot(request), checkIn = () => read(() => commissionResponseIn.call(options, current, request));
    const pair = await checkIn();
    if (snapshot(request) !== requestHash || pair.availability !== "available") return;
    const issued = pair.issue, answer = pair.response, result = answer.historical;
    if (snapshot(issued.original.reference) !== snapshot(delivery) || issued.original.source.values.orderId !== link.contractId
      || issued.original.source.object.id !== repair.commissionId || issued.original.source.object.revision !== String(repair.revision - 1)
      || issued.receipt.operationId !== repair.issueOperationId || answer.responseOperationId !== repair.operationId
      || answer.receipt.operationId !== repair.operationId || answer.eventId !== repair.eventId
      || result.tenantId !== tenantId || result.orderId !== link.contractId || result.supplierEnterpriseId !== link.supplierEnterpriseId
      || result.id !== repair.commissionId || result.revision !== repair.revision || snapshot(result) !== snapshot(answer.current)
      || (result.id === prior.id ? result.revision <= prior.revision : result.baseCommissionId !== prior.id)) return;

    const pairHash = snapshot(pair);
    if (snapshot(await binding()) !== linkHash || snapshot(await supportIn()) !== supportHash || snapshot(await deliveryIn()) !== rowsHash
      || snapshot(await checkIn()) !== pairHash || snapshot(request) !== requestHash || snapshot(pair) !== pairHash
      || snapshot(rows) !== rowsHash || snapshot(support) !== supportHash)
      return fail("revision_conflict", "原修复关联、投递或应答在定位期间变化");
    await authorize();
    return { operationId: repair.operationId, eventId: repair.eventId, commissionId: repair.commissionId, revision: repair.revision, delivery };
  } };
}

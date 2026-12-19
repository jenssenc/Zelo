/** 续租场景消费原客户与显式Rental映射；不注册业务写动作、不读取未映射订单、不取得后台身份。 */
import { ForbiddenException } from "@nestjs/common";
import type { PlatformPrincipal } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CollaborationDefinition, CollaborationObjectParticipant } from "@rental-os/core-contracts/collaboration";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CollaborationMemberReads, type CollaborationMemberProjection } from "@rental-os/platform-server/collaboration";
import { createCrmMemberCustomerReader, CRM_MEMBER_CUSTOMER_PROJECTION_V1 } from "./customer-collaboration";
import { CrmIdSchema } from "./contracts";

export function createCrmRenewalMappingReader<Tx extends PlatformCoreTransaction>(input: {
  customer: Parameters<typeof createCrmMemberCustomerReader<Tx>>[0];
  /** 使用同宿主已注册的原映射版本；投影由Rental正式出口提供。 */
  definition: CollaborationDefinition;
  rental: { projection: CollaborationMemberProjection; memberObject: CollaborationObjectParticipant<Tx> };
}) {
  if (input.definition.id !== "rental.service-followup" || input.definition.version !== 1
    || input.definition.source.coreId !== "rental" || input.definition.source.objectType !== "order"
    || input.definition.target.coreId !== "crm" || input.definition.target.objectType !== "customer")
    throw new ForbiddenException("续租协作没有已登记的原映射版本");
  const reads = new CollaborationMemberReads(input.customer.principals, { definition: input.definition,
    sourceProjection: input.rental.projection, targetProjection: CRM_MEMBER_CUSTOMER_PROJECTION_V1,
    memberObjects: [createCrmMemberCustomerReader(input.customer), input.rental.memberObject] });
  const readOn = async (tx: Tx, principal: PlatformPrincipal, customerId: string) => {
    principal = structuredClone(principal);
    CrmIdSchema.parse(customerId);
    const value = await reads.readTargetOn(tx, principal, { tenantId: principal.tenantId, coreId: "crm",
      objectType: "customer", objectId: customerId, revision: "current" });
    return { ...value, hash: requestFingerprint(value) };
  };
  return { readOn, async revalidateOn(tx: Tx, principal: PlatformPrincipal, original: Awaited<ReturnType<typeof readOn>>) {
    original = structuredClone(original);
    const current = await readOn(tx, principal, original.target.reference.objectId);
    if (requestFingerprint(current) !== requestFingerprint(original)) throw new ForbiddenException("续租原客户、映射或订单依据已变化");
    return current;
  } };
}

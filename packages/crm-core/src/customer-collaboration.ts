/** 普通成员的客户协作只读投影。复用原客户授权和可读范围，不经自动化管理授权，不提供写动作。 */
import { ForbiddenException } from "@nestjs/common";
import { CollaborationReferenceSchema, type CollaborationObjectParticipant } from "@rental-os/core-contracts/collaboration";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CRM_CORE_ID, CRM_CORE_VERSION, CrmError, CrmIdSchema } from "./contracts";
import { createCrmCustomerAuthority } from "./customer-platform";
import { PostgresCrmCustomerRepository } from "./customer-postgres";

export const CRM_MEMBER_CUSTOMER_PROJECTION_V1 = Object.freeze({ coreId: CRM_CORE_ID,
  implementationVersion: CRM_CORE_VERSION, objectType: "customer", fields: Object.freeze(["name", "kind", "lifecycle"]) });

export function createCrmMemberCustomerReader<Tx extends PlatformCoreTransaction>(
  input: Parameters<typeof createCrmCustomerAuthority<Tx>>[0], ownOnly = false
): CollaborationObjectParticipant<Tx> {
  const authority = createCrmCustomerAuthority(input);
  return { ...CRM_MEMBER_CUSTOMER_PROJECTION_V1, async withObject(tx, request, work) {
    request = structuredClone(request);
    try {
      const reference = CollaborationReferenceSchema.parse(request.reference);
      if (request.actor.audience !== "operator" || request.intent !== "read" || request.purpose !== "business"
        || reference.tenantId !== request.actor.tenantId || reference.coreId !== CRM_CORE_ID || reference.objectType !== "customer"
        || reference.container || new Set(request.fields).size !== request.fields.length
        || request.fields.some(field => !CRM_MEMBER_CUSTOMER_PROJECTION_V1.fields.includes(field)))
        throw new CrmError("denied", "客户协作读取超出已登记范围");
      CrmIdSchema.parse(reference.objectId);
      const access = await authority.authorize(tx, { principal: { tenantId: request.actor.tenantId,
        subjectId: request.actor.userId, audience: "operator" }, action: "read", mutation: false, purpose: "business" },
        "customer", request.fields.includes("name") ? ["crm:customer-field-name:read"] : []);
      const store = new PostgresCrmCustomerRepository(tx, access.tenantId, async () => { throw new Error("collaboration_customer_read_only"); });
      const customer = access.profileRead ? await store.visibleCustomer(reference.objectId, access.userId, access.profileRead)
        : await store.customer(reference.objectId, access.userId);
      if (!customer || customer.id !== reference.objectId || customer.tenantId !== access.tenantId || customer.archived
        || ownOnly && customer.ownerId !== access.userId)
        throw new CrmError("not_found", "客户当前不可用于协作");
      const fields = Object.fromEntries(request.fields.map(field => [field, customer[field as "name" | "kind" | "lifecycle"]]));
      const result = await work({ reference: { ...reference, revision: String(customer.revision) }, fields });
      await access.revalidate();
      return result;
    } catch (error) {
      if (error instanceof CrmError && ["denied", "not_found"].includes(error.code))
        throw new ForbiddenException("CRM当前对象或字段不可读");
      throw error;
    }
  } };
}

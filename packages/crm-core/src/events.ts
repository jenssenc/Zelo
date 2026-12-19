/** 新客户创建只交接原事务的不可变最小事实；不回放旧客户或把当前资料冒充历史创建快照。 */
import { createHash } from "node:crypto";
import type { CoreManifest } from "@rental-os/core-contracts";
import { CORE_EVENT_FORMAT, CoreEventEnvelopeSchema, registerCoreEvents, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { CRM_CORE_ID, CRM_CORE_VERSION, CrmError } from "./contracts";
import type { CrmCustomer, CrmCustomerReceipt } from "./customer-contracts";

export function createCrmEvents(manifest: CoreManifest) {
  return registerCoreEvents([{ manifest, contribution: { coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION, events: [{
    type: "customer.created", version: 1, objectType: "customer", title: "CRM客户已建立", ordering: "unordered",
    readPermissions: [{ resource: "customer", action: "read" }], fields: [
      { id: "createdBy", type: "text", maxLength: 191, required: true, nullable: false },
      { id: "createdAt", type: "text", maxLength: 24, required: true, nullable: false }
    ]
  }] } }]);
}
export function crmCustomerCreatedEvent(customer: CrmCustomer, receipt: CrmCustomerReceipt): CoreEventEnvelope {
  if (receipt.action !== "created" || receipt.customerId !== customer.id || receipt.revision !== 1 || customer.revision !== 1
    || customer.ownerId !== customer.createdBy || customer.archived || customer.mergedIntoId)
    throw new CrmError("state_conflict", "客户创建事件必须来自原创建事实和收据");
  const id = `crm.customer.created.${createHash("sha256").update(JSON.stringify([customer.tenantId, receipt.operationId])).digest("hex")}`;
  return CoreEventEnvelopeSchema.parse({ format: CORE_EVENT_FORMAT, id, rootEventId: id, causeEventId: null, depth: 0,
    tenantId: customer.tenantId, coreId: CRM_CORE_ID, coreVersion: CRM_CORE_VERSION, type: "customer.created", version: 1,
    object: { coreId: CRM_CORE_ID, tenantId: customer.tenantId, objectType: "customer", objectId: customer.id, revision: "1", sequence: null },
    occurredAt: customer.createdAt, payload: { createdBy: customer.createdBy, createdAt: customer.createdAt }
  });
}

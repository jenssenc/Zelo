/** 人工差异受理沿原execution写事务，MM20是工单/事件/收据唯一生产者；材料失败一并回滚。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { multimodalNative } from "../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../service";
import type { CarrierSourceNative } from "../integrations/carrier-sources/ports";
import type { MultimodalCommunicationService } from "../communications/service";
import type { CommunicationReceipt } from "../communications/contracts";
import type { CarrierWebhookReadAssembly } from "./carrier-webhook-reads-services";
import { createCarrierWebhookSupportIntake } from "../integrations/carrier-logistics/webhook-support-intake";
import { createCarrierWebhookSupportMaterials } from "../integrations/carrier-logistics/webhook-support-materials";
import { CarrierWebhookSupportCommand, CARRIER_WEBHOOK_SUPPORT_PENDING } from "../integrations/carrier-logistics/webhook-support-contracts";

export interface CarrierWebhookSupportApi { accept(principal: CorePrincipal, input: unknown): Promise<CommunicationReceipt> }
export function createCarrierWebhookSupportAssembly<Native extends CarrierSourceNative>(input: { execution: MultimodalExecution;
  communication: MultimodalCommunicationService; reads: CarrierWebhookReadAssembly;
  nativeForStore(store: MultimodalRepository): Native }): CarrierWebhookSupportApi {
  return { accept(principal, value) {
    const command = CarrierWebhookSupportCommand.parse(value), principalHash = requestFingerprint(principal);
    if (principal.audience !== "operator") throw new MultimodalError("denied", "承运差异受理由当前人工会话办理");
    return input.execution.run({ principal, permission: "support:create", write: true, purpose: "business",
      startsNewBusiness: true, targetAudience: "operator" }, async (store, access) => {
      const native = input.nativeForStore(store);
      if (!Object.is(multimodalNative(store), native) || "$transaction" in native || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId
        || !access.principal || requestFingerprint(access.principal) !== principalHash || requestFingerprint(principal) !== principalHash
        || !access.carrierPermissions.includes("carrier-integrations:read") || !access.communicationPermissions.includes("support:read"))
        throw new MultimodalError("denied", "差异受理缺少本次原会话、承运读取或工单权限");
      const current = { native, store, access, principal, tenantId: access.tenantId };
      return createCarrierWebhookSupportIntake({ sources: input.communication.sources,
        pendingDescription: CARRIER_WEBHOOK_SUPPORT_PENDING, materials: createCarrierWebhookSupportMaterials(true),
        sourceReceiptIn: (context, request) => input.reads.sourceReceiptIn(context, request)
      }).acceptIn(current, command);
    });
  } };
}

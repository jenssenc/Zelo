/** 人类原会话、原Core上下文及公共服务运行器均由宿主供给；不创建身份、事务、规则或投递账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { ServiceIdentitiesApplication } from "@rental-os/platform-server/service-identities";
import type { MultimodalAccess } from "../../service";
import type { MultimodalCommunicationService } from "../../communications/service";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookContext, CarrierWebhookOptions } from "../carrier-webhooks/ports";
import type { createCarrierWebhookResultReader } from "../carrier-webhook-results/service";

export interface CarrierWebhookOperatorContext<Native> extends CarrierWebhookContext<Native> {
  principal: CorePrincipal;
  access: MultimodalAccess;
}
export interface CarrierWebhookManagementOptions<Native extends CarrierSourceNative> {
  principals: Pick<PlatformPrincipalAuthority<Native>, "current" | "lock">;
  authentication: CarrierWebhookOptions<Native>["authentication"];
  /** 每次调用沿原Core当前成员、准入、数据绑定及权限投影，仓储须登记在传入的同一Native。 */
  contextIn(native: Native, principal: CorePrincipal): Promise<CarrierWebhookOperatorContext<Native>>;
  communication: Pick<MultimodalCommunicationService, "assertEvent">;
  services: Pick<ServiceIdentitiesApplication<Native>, "withConnection">;
  results: Pick<ReturnType<typeof createCarrierWebhookResultReader<Native>>, "readIn">;
}

/** 消费宿主同Native与公共真实租约，并复用已安装的委托连接器；普通主体准入仍由原宿主核验。 */
import type { WebhookConnector } from "@rental-os/platform-server/external-webhooks";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOptions } from "../carrier-webhooks/ports";

export interface CarrierWebhookResultOptions<Native extends CarrierSourceNative> {
  /** 必须是原createCarrierWebhooks的同一静态实例，不接占位字段权威。 */
  connector: WebhookConnector<Native>;
  joinIn: CarrierWebhookOptions<Native>["joinIn"];
}

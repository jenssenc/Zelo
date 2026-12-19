/** 公共Webhook出站静态适配；原字段复权归本组source，签名/持久投递/原回执仍归公共实例及接收方。 */
import { isPlatformEvent } from "@rental-os/core-contracts/platform-events";
import type { WebhookConnector } from "@rental-os/platform-server/external-webhooks";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import { CARRIER_WEBHOOK_CONNECTOR_ID, CARRIER_WEBHOOK_SUBSCRIPTION, carrierWebhookTarget } from "./contracts";
import type { createCarrierWebhookSource } from "./source";
export function createCarrierWebhookConnector<Native extends CarrierSourceNative>(source: ReturnType<typeof createCarrierWebhookSource<Native>>): WebhookConnector<Native> {
  return { id: CARRIER_WEBHOOK_CONNECTOR_ID, version: 1, outbound: true, inbound: false,
    events: [{ ...CARRIER_WEBHOOK_SUBSCRIPTION, fields: [...CARRIER_WEBHOOK_SUBSCRIPTION.fields] }],
    target: (envelope, purpose) => {
      if (envelope.event.object.type !== "commission") return fail("denied", "原Webhook不是委托对象");
      return carrierWebhookTarget(envelope.event, Object.keys(envelope.event.payload), purpose);
    },
    eventTarget: (event, fields, purpose) => {
      if (isPlatformEvent(event)) return fail("denied", "平台事件不能借本Core的委托权限");
      return carrierWebhookTarget(event, fields, purpose);
    },
    project: (native, lease, event, fields) => {
      if (isPlatformEvent(event)) return fail("denied", "委托Webhook只投影原Core事件");
      return source.project(native, lease, event, fields);
    },
    async accept() { return fail("denied", "标准委托事件连接器不接受外部业务写入"); },
    async readOriginalResult() { return fail("denied", "Webhook接收原结果由真实接收方提供"); } };
}

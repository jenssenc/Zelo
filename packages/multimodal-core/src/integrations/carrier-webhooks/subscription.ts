/** 委托Webhook的同源静态订阅；浏览器和服务共用声明，不导入服务验证或事件签发实现。 */
import { WebhookCoreSubscriptionSchema } from "@rental-os/core-contracts/external-webhooks";
import { communicationEventFields, communicationEventName } from "../../communications/event-declarations";

export const CARRIER_WEBHOOK_CONNECTOR_ID = "multimodal.events";
const subscription = WebhookCoreSubscriptionSchema.parse({ coreId: "multimodal",
  type: communicationEventName("commission_issued"), version: 1, fields: communicationEventFields("commission_issued") });
Object.freeze(subscription.fields);
export const CARRIER_WEBHOOK_SUBSCRIPTION = Object.freeze(subscription);
export const CARRIER_WEBHOOK_OPERATION = Object.freeze({ id: CARRIER_WEBHOOK_SUBSCRIPTION.type, version: CARRIER_WEBHOOK_SUBSCRIPTION.version,
  fields: Object.freeze([...CARRIER_WEBHOOK_SUBSCRIPTION.fields]) });

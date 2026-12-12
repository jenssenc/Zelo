/** 中心合并原carrierPages与本贡献；无新Shell、QueryClient、认证或外部模拟控制台。 */
import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CarrierLogisticsPage } from "./query";
import { CarrierLogisticsReviewPage } from "./review";
import { CarrierWebhookEntryPage } from "./webhook-entry";
import { CarrierWebhookPage } from "./webhook-page";
import { permit } from "./shared";
export { CarrierLogisticsPanel } from "./query";
export { CarrierLogisticsReviewPanel } from "./review";
export function carrierLogisticsPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "carrier-logistics", path: "/carrier-integrations/enterprises/:enterpriseId/:connectionId/logistics", title: "运输执行查询", parent: "carrier-integrations", permissions: permit("carrier-integrations:read"), component: CarrierLogisticsPage },
    { id: "carrier-logistics-review", path: "/carrier-integrations/enterprises/:enterpriseId/:connectionId/logistics/review", title: "原号与差异核对", parent: "carrier-integrations", permissions: permit("carrier-integrations:read"), component: CarrierLogisticsReviewPage },
    { id: "carrier-logistics-original", path: "/carrier-integrations/enterprises/:enterpriseId/:connectionId/logistics/original/:operationId", title: "指定物流原操作核对", parent: "carrier-integrations", permissions: permit("carrier-integrations:read"), component: CarrierLogisticsReviewPage },
    { id: "carrier-standard-webhook-entry", path: "/carrier-integrations/enterprises/:enterpriseId/standard-webhooks", title: "标准Webhook连接核对", parent: "carrier-integrations", permissions: permit("carrier-integrations:read"), component: CarrierWebhookEntryPage },
    { id: "carrier-standard-webhook", path: "/carrier-integrations/enterprises/:enterpriseId/standard-webhooks/:connectionId", title: "标准Webhook核对", parent: "carrier-standard-webhook-entry", permissions: permit("carrier-integrations:read"), component: CarrierWebhookPage }
  ];
}

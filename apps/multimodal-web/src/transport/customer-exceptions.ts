/** 官网签收与异常的共用读取装配。页面及准入复用同一工厂，原命令、权限和操作号仍归正式客户端。 */
import { createExceptionsClientPort } from "@rental-os/multimodal-core/client-exceptions";
import { withCustomerDeliveryReceiptFile } from "./delivery-receipt-file";
import { withCustomerDeliveryFollowUp } from "./delivery-follow-up";
import { withCustomerClaimOrigins } from "./claim-origins";
import { withCustomerFulfillmentWorkItems } from "./fulfillment-work-items";
import { withCustomerIncidentMaterialContinuation } from "./incident-material";
import { withCustomerClaimContinuation } from "./claim-continuation";
import { withCustomerChangeContinuation } from "./change-continuation";
import { withCustomerDispositionContinuation } from "./disposition-continuation";

type Factory = typeof createExceptionsClientPort;
const receiptFiles = withCustomerDeliveryReceiptFile(createExceptionsClientPort);
const deliveryFollowUp = withCustomerDeliveryFollowUp(receiptFiles);
// 先核原索赔引用，再进入会重建异常请求的交付回链层；不能丢掉claimOriginId/revision。
const claimOrigins = withCustomerClaimOrigins(deliveryFollowUp);
const fulfillment = withCustomerFulfillmentWorkItems(claimOrigins);
const incidentMaterial = withCustomerIncidentMaterialContinuation(fulfillment);
const claims = withCustomerClaimContinuation(incidentMaterial);
const changes = withCustomerChangeContinuation(claims);

export const createCustomerExceptionsClientPort: Factory = (http, navigation) =>
  withCustomerDispositionContinuation(changes(http, navigation));

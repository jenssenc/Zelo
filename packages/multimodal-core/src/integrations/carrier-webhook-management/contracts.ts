/** 普通后台只增加当前企业与原委托定位；公共四引用仍是唯一投递读取键，输入不授予权限。 */
import { Id } from "../../enterprise-contracts";
import { CarrierWebhookResultRequest } from "../carrier-webhook-results/contracts";
export const CarrierWebhookManagementRequest = CarrierWebhookResultRequest.extend({ enterpriseId: Id, commissionId: Id }).strict();
export type CarrierWebhookManagementRequest = ReturnType<typeof CarrierWebhookManagementRequest.parse>;

/** 原纸签文件导航只定位已登记的客户附件页，当前对象与文件ACL由原服务再次核验。 */
import type { ExceptionsClientNavigation } from "@rental-os/multimodal-core/client-exceptions";
import { ATTACHMENT_CLIENT_ROUTES } from "../attachments/routes";

export const deliveryReceiptFileDestination: NonNullable<ExceptionsClientNavigation["deliveryReceiptFileDestination"]> = input => ({
  routeId: ATTACHMENT_CLIENT_ROUTES.file,
  params: { attachmentScene: "delivery_receipt", attachmentTargetId: input.deliveryId,
    enterpriseId: input.enterpriseId, fileId: input.receiptFileId }
});

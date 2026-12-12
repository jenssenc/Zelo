/** 交付详情沿原本人读取定位纸签附件；文件当前绑定、冻结版本及下载仍由原附件服务核验。 */
import { z } from "zod";
import { ClientError } from "@rental-os/platform-client-contracts";
import { attachmentFileId } from "@rental-os/multimodal-core/client-attachments";
import type { createExceptionsClientPort } from "@rental-os/multimodal-core/client-exceptions";
import { ATTACHMENT_CLIENT_ROUTES } from "../attachments/routes";

type ExceptionsFactory = typeof createExceptionsClientPort;
const Id = z.string().uuid();
// 原客户端先完整解码并核当前读权；本片只保留同次记录和准备读取共有的文件定位。
const DeliveryLocation = z.object({ id: Id, tenantId: z.string(), enterpriseId: Id, operatorEnterpriseId: Id,
  orderId: Id, customerUserId: z.string(), revision: z.number().int().positive(),
  proxy: z.object({ recordedEnterpriseId: Id, receiptFileId: z.string().optional() }).nullable().optional() });
const RecordLocation = z.object({ kind: z.literal("delivery"), value: DeliveryLocation });
const PreparationLocation = z.object({ delivery: DeliveryLocation });

export function withCustomerDeliveryReceiptFile(factory: ExceptionsFactory): ExceptionsFactory {
  return (http, navigation = {}) => {
    const port = factory(http, navigation), fileDestination = navigation.deliveryReceiptFileDestination;
    if (!fileDestination) return port;
    return { ...port, async record(request, scope, lifetime) {
      if (request.params.kind !== "delivery") return port.record(request, scope, lifetime);
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id), recordPath = `/my/transport/exceptions/delivery/${id}`,
        preparationPath = `/my/transport/deliveries/${id}/preparation`;
      let record: z.infer<typeof DeliveryLocation> | undefined, preparation: typeof record;
      const page = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (life !== lifetime || input.method !== "get" || path !== recordPath && path !== preparationPath
          || path === recordPath && record || path === preparationPath && preparation) throw new ClientError("denied");
        const raw = await http.request(path, input, life);
        lifetime.assertCurrent();
        if (path === recordPath) record = RecordLocation.parse(raw).value;
        else preparation = PreparationLocation.parse(raw).delivery;
        return raw;
      } }, navigation).record(request, scope, lifetime);
      lifetime.assertCurrent();
      if (!record || !preparation || JSON.stringify(record) !== JSON.stringify(preparation)
        || record.id !== id || record.tenantId !== scope.principal.tenantId || record.customerUserId !== scope.principal.subjectId)
        throw new ClientError("unavailable");
      if (!record.proxy?.receiptFileId) return page;
      if (![record.enterpriseId, record.operatorEnterpriseId].includes(record.proxy.recordedEnterpriseId)) throw new ClientError("unavailable");
      const target = Object.freeze({ receiptFileId: attachmentFileId(record.proxy.receiptFileId), deliveryId: record.id,
        enterpriseId: record.proxy.recordedEnterpriseId });
      const destination = fileDestination(target);
      lifetime.assertCurrent();
      if (!destination) return page;
      if (destination.routeId !== ATTACHMENT_CLIENT_ROUTES.file || !destination.params
        || destination.params.attachmentScene !== "delivery_receipt" || destination.params.attachmentTargetId !== target.deliveryId
        || destination.params.enterpriseId !== target.enterpriseId || destination.params.fileId !== target.receiptFileId
        || Object.keys(destination.params).length !== 4) throw new ClientError("unavailable");
      if (page.items.filter(item => item.id === "proxy-file").length !== 1) throw new ClientError("unavailable");
      return { ...page, items: page.items.map(item => item.id === "proxy-file" ? { ...item, title: "查看本批原纸签文件",
        detail: "打开时重新核对当前原文件及权限；查看文件不代表已确认签收。", destination } : item) };
    } };
  };
}

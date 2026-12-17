/** 单一装配工厂只返回原公共文件参加者与原领域窄口；不实例化存储、宿主、事务或清理作业。 */
import { MultimodalAttachmentApplication } from "./application";
import { createAttachmentAuthority, type AttachmentSceneAuthority } from "./authority";
import { createFinanceAttachmentSources, type FinanceAttachmentDependencies } from "./finance";
import { createMerchantAttachmentParticipants } from "./merchant";
import { createPortalAttachmentSources, type PortalAttachmentDependencies } from "./portal";
import type { AttachmentContexts, AttachmentFileApplication, AttachmentFiles, AttachmentOwner, DeliveryAttachmentDependencies, SupportAttachmentDependencies, WeighingAttachmentDependencies } from "./ports";
import { createDeliveryAttachmentParticipants } from "./delivery";
import { createSupportAttachmentParticipants } from "./support";
import { createWeighingAttachmentParticipants } from "./weighing";
import { MERCHANT_VERIFICATION_FILE_BINDING } from "../integrations/merchant-verification/files";
import { attachmentDenied, attachmentUnavailable, currentAttachmentActor } from "./shared";
import { createAttachmentLedgerAuthority, createAttachmentListReader } from "./ledger";
import { assertMerchantEnterprise } from "../integrations/merchant-verification/rules";
export function createMultimodalAttachmentParticipants<Native>(input: {
  contexts: AttachmentContexts<Native>; files: AttachmentFiles<Native>;
  finance: FinanceAttachmentDependencies<Native>; portal: PortalAttachmentDependencies<Native>;
  delivery?: DeliveryAttachmentDependencies<Native>;
  weighing?: WeighingAttachmentDependencies<Native>;
  support?: SupportAttachmentDependencies<Native>;
  customerVerification?: AttachmentSceneAuthority<Native>;
}) {
  const merchant = createMerchantAttachmentParticipants(input.contexts, input.files);
  const finance = createFinanceAttachmentSources(input.files, input.finance), portal = createPortalAttachmentSources(input.files, input.portal);
  const delivery = input.delivery ? createDeliveryAttachmentParticipants(input.contexts, input.files, input.delivery) : undefined;
  const weighing = input.weighing ? createWeighingAttachmentParticipants(input.contexts, input.files, input.weighing) : undefined;
  const support = input.support ? createSupportAttachmentParticipants(input.contexts, input.files, input.support) : undefined;
  const authorities = [merchant.authority,
    ...(input.customerVerification ? [createAttachmentAuthority("customer_verification",input.contexts,input.customerVerification)] : []),
    ...(["invoice_business", "invoice_request", "invoice_book", "closeout_business"] as const).map(scene => createAttachmentAuthority(scene, input.contexts, finance)),
    ...(["portal_content", "portal_application", "portal_cooperation"] as const).map(scene => createAttachmentAuthority(scene, input.contexts, portal)),
    ...(delivery ? [delivery.authority] : []), ...(weighing ? [weighing.authority] : []), ...(support ? [support.authority] : [])];
  const listFiles = createAttachmentListReader(input.contexts, input.files, authorities, (context, target) => target.scene === "merchant"
    ? assertMerchantEnterprise(context, target.id, "payment-integrations:read")
    : target.scene === "delivery_receipt" ? delivery ? delivery.authorizeTargetIn(context, target, false) : attachmentUnavailable("原纸签文件上下文")
    : target.scene === "handover_weighing" ? weighing ? weighing.authorizeTargetIn(context, target, false) : attachmentUnavailable("原双磅文件上下文")
    : target.scene === "support_case" ? support ? support.authorizeTargetIn(context, target, false) : attachmentUnavailable("原客服附件上下文")
    : target.scene === "customer_verification" ? attachmentDenied("认证原件只能逐份核对")
    : target.scene.startsWith("invoice_") || target.scene === "closeout_business" ? finance.authorizeTargetIn(context, target, false) : portal.authorizeTargetIn(context, target, false));
  const application = (value: AttachmentFileApplication) => new MultimodalAttachmentApplication(input.contexts, input.files, value, authorities, undefined, listFiles);
  return { authorities, ledgerAuthority: createAttachmentLedgerAuthority(input.contexts, input.files, authorities), merchantFiles: merchant.source,
    invoiceSources: { attachment: finance.invoiceAttachment }, settlementSources: { attachment: finance.settlementAttachment }, portalFiles: portal.source,
    /** 公共Application完成场景登记后再传回原实例；此处没有另一个上传器。 */
    application,
    /** 供原MerchantVerificationService.downloads使用；先核原资料引用，授权同事不冒充上传人。 */
    merchantDownloads(value: AttachmentFileApplication) {
      const app = application(value);
      return { async downloadUrl(tenantId: string, fileId: string, owner?: AttachmentOwner) {
        const command = await input.contexts.withActor(undefined, false, async context => {
          currentAttachmentActor(context);
          if (context.tenantId !== tenantId || owner?.businessType !== MERCHANT_VERIFICATION_FILE_BINDING.businessType
            || owner.uploadScene !== MERCHANT_VERIFICATION_FILE_BINDING.uploadScene || !owner.businessId
            || owner.actorUserId && owner.actorUserId !== context.access.userId) return attachmentDenied();
          const merchantRecordId = owner?.merchantRecordId;
          if (!merchantRecordId) return attachmentUnavailable("原商户下载调用的准确核验资料 selection.merchantRecordId");
          return { target: { scene: "merchant" as const, id: owner.businessId }, fileId, selection: { merchantRecordId } };
        });
        return app.download(command);
      } };
    },
    deliveryDocuments: delivery?.documents, weighingDocuments: weighing?.documents, supportAttachments: support?.attachments, finance, portal, delivery, weighing, support };
}

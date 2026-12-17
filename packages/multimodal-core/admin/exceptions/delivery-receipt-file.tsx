/** 纸签文件字段仅绑定本批及实际录入企业；上传/选原文件沿公共附件，引用随原代录保存。 */
import type { ComponentProps } from "react";
import { Alert } from "@rental-os/platform-admin/core";
import { AttachmentTarget } from "../../src/attachments/contracts";
import { AdminAttachmentField, useOriginalAttachmentConnection } from "../attachments";
type FieldProps = Pick<ComponentProps<typeof AdminAttachmentField>, "disabled" | "onSelect" | "onActivityChange">;
export function DeliveryReceiptFileField({ deliveryId, enterpriseId, ...field }: FieldProps & { deliveryId: string; enterpriseId: string }) {
  // 缺正式场景时关闭文件办理，不能退到门户或全局文件权限。
  const target = AttachmentTarget.safeParse({ scene: "delivery_receipt", id: deliveryId, recordedEnterpriseId: enterpriseId });
  return target.success ? <ConnectedReceiptFile key={JSON.stringify(target.data)} {...field} target={target.data} />
    : <Alert type="info" title="本批纸签附件入口尚未接入" description="请保留代录输入，待原文件关联接通后上传或选入。" />;
}
function ConnectedReceiptFile({ target, ...field }: FieldProps & { target: AttachmentTarget }) {
  const connection = useOriginalAttachmentConnection(target);
  return <AdminAttachmentField {...field} title="本批纸签原文件" locator={{ target }} connection={connection} />;
}

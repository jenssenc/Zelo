/** 结单附件沿原业务对象办理；父表单持有选择，原结单服务逐文件核权后保存。 */
import type { ComponentProps } from "react";
import { CloseoutAttachments, useOriginalAttachmentConnection } from "../attachments";
export function CloseoutFormAttachments(props: Omit<ComponentProps<typeof CloseoutAttachments>, "connection">) {
  const connection = useOriginalAttachmentConnection({ scene: "closeout_business", id: props.businessId, enterpriseId: props.enterpriseId });
  return <CloseoutAttachments {...props} connection={connection} />;
}

/** 当前client媒体使用原Guard与二进制响应；匿名宿主未装配时不开放公共文件地址。 */
import { z } from "zod";
import { PortalReference } from "../portal/contracts";
// 媒体与原内容共用非负版本；仅归一HTTP数字串，空值和布尔值不能变成零版本。
export const PortalMediaRequest = PortalReference.extend({
  revision: z.preprocess(value => typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value, PortalReference.shape.revision),
  index: z.coerce.number().int().min(0).max(29)
}).strict();
export const MULTIMODAL_MEDIA_HTTP = {
  portalClientMedia: { method: "GET", path: "my/portal/content/:id/versions/:revision/media/:index", audience: "client", permission: "portal:self",
    purpose: "business", startsNewBusiness: false, summary: "按当前发布及客户受众读取原媒体字节", params: PortalMediaRequest,
    response: z.string(), delivery: "host_file_stream" }
} as const;

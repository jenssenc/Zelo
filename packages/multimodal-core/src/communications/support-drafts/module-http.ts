/** 原客服草稿五入口的增量贡献；schema、参数解析及正式发送均调用原处理器，不扩大客户或经营权限。 */
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import type { MultimodalSupportReplyDraftService } from "./service";
import { SUPPORT_REPLY_DRAFT_HTTP as HTTP, createSupportReplyDraftHttpHandlers } from "./http";

export const MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP = {
  supportReplyDraftContext: { ...HTTP.context, audience: "operator" },
  supportReplyDraftPage: { ...HTTP.page, audience: "operator" },
  supportReplyDraftDetail: { ...HTTP.detail, audience: "operator" },
  saveSupportReplyDraft: { ...HTTP.save, audience: "operator" },
  sendSupportReplyDraft: { ...HTTP.send, audience: "operator" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export function createSupportReplyDraftModuleHttpHandlers(service: MultimodalSupportReplyDraftService) {
  const handlers = createSupportReplyDraftHttpHandlers(service);
  return {
    supportReplyDraftContext: handlers.context,
    supportReplyDraftPage: handlers.page,
    supportReplyDraftDetail: handlers.detail,
    saveSupportReplyDraft: handlers.save,
    sendSupportReplyDraft: handlers.send
  };
}

/** 受控后台贡献，由原 Guard/ALS/HTTP 注册器装配。发送正文只含固定草稿引用及摘要，不能携带替换正文或任意接收人。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { OriginalSupportReplyReceipt, SaveSupportReplyDraft, SendSupportReplyDraft, SupportReplyDraftContext,
  SupportReplyDraftDetail, SupportReplyDraftPage, SupportReplyDraftQuery, SupportReplyDraftReceipt } from "./contracts";
import type { MultimodalSupportReplyDraftService } from "./service";
const params = z.object({ caseId: z.string().uuid() }).strict(), record = z.object({ recordId: z.string().uuid() }).strict();
const read = { method: "GET", purpose: "business", startsNewBusiness: false, targetAudience: "operator", permission: "support:read" } as const;
const write = { ...read, method: "POST", permission: "support:manage" } as const;
export const SUPPORT_REPLY_DRAFT_HTTP = {
  context: { ...read, path: "support/:caseId/reply-draft-context", params, response: SupportReplyDraftContext, summary: "核对原工单与当前客服草稿办理范围" },
  page: { ...read, path: "support/:caseId/reply-drafts", params, query: SupportReplyDraftQuery, response: SupportReplyDraftPage, summary: "读取原工单当前获权答复草稿" },
  detail: { ...read, path: "support-reply-drafts/:recordId", params: record, response: SupportReplyDraftDetail, summary: "回读未发送答复及原工单版本" },
  save: { ...write, path: "support-reply-drafts", body: SaveSupportReplyDraft, response: SupportReplyDraftReceipt, summary: "保存或修订答复草稿，不发送" },
  send: { ...write, path: "support-reply-drafts/send", body: SendSupportReplyDraft, response: OriginalSupportReplyReceipt, summary: "在原客服回复事务确认发送固定草稿" }
} as const;
function query(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = { ...input } as Record<string, unknown>;
  for (const name of ["offset", "limit"]) if (typeof value[name] === "string" && /^\d+$/.test(value[name] as string)) value[name] = Number(value[name]);
  return value;
}
export function createSupportReplyDraftHttpHandlers(service: MultimodalSupportReplyDraftService) {
  return {
    context: (principal: CorePrincipal, p: unknown) => service.contextForCase(principal, params.parse(p).caseId),
    page: (principal: CorePrincipal, p: unknown, input: unknown) => service.page(principal, params.parse(p).caseId, query(input)),
    detail: (principal: CorePrincipal, p: unknown) => service.detail(principal, record.parse(p).recordId),
    save: (principal: CorePrincipal, input: unknown) => service.saveDraft(principal, input),
    send: (principal: CorePrincipal, input: unknown) => service.sendDraft(principal, input)
  };
}

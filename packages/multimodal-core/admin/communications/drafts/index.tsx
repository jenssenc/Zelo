import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { SupportReplyDraftDetailPage, SupportReplyDraftEditorPage, SupportReplyDraftListPage } from "./pages";
import { destination, permit } from "./shared";
export function supportReplyDraftPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "support-reply-drafts", path: "/support/:caseId/reply-drafts", title: "答复草稿", parent: "support", permissions: permit("support:read"), component: SupportReplyDraftListPage },
    { id: "support-reply-draft-create", path: "/support/:caseId/reply-drafts/new", title: "新建答复草稿", parent: "support-reply-drafts", permissions: permit("support:manage"), component: SupportReplyDraftEditorPage },
    { id: "support-reply-draft-detail", path: "/support-reply-drafts/:recordId", title: "答复草稿详情", parent: "support", permissions: permit("support:read"), component: SupportReplyDraftDetailPage },
    { id: "support-reply-draft-edit", path: "/support-reply-drafts/:recordId/edit", title: "编辑答复草稿", parent: "support", permissions: permit("support:manage"), component: SupportReplyDraftEditorPage }
  ];
}
/** 原 SupportDetailPage 仅需加此导航贡献；后端仍核原责任企业及角色。 */
export function supportReplyDraftAction(caseId: string): CoreAdminPageAction<unknown> {
  return { id: "reply-drafts", label: "答复草稿", kind: "navigate", permissions: permit("support:read"), to: destination("support-reply-drafts", { caseId }) };
}

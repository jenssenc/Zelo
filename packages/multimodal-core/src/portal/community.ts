/** 阅读计数只接受真实客户身份；偏好、评论及举报参加原事务，公开展示始终重核文章可见性。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ModeratePortalComment, PortalComment, PortalPreference, PortalReport, RecordPortalRead, ReportPortalComment, ResolvePortalReport, SavePortalPreference, SubmitPortalComment, type PortalRecord } from "./contracts";
import { conflict, deny, expected, PortalRuntime } from "./runtime";
import { PortalPublicService } from "./public";
import type { PortalContext, PortalReader } from "./ports";
export class PortalCommunityService {
  constructor(readonly runtime: PortalRuntime, readonly publicContent: PortalPublicService) {}
  private async requireDiscussion(context: PortalContext, reader: PortalReader, comment: PortalComment) {
    // 回复和举报沿用列表的原稿受众和撤回边界。只取本条与根评论，排除作者自己的待审稿。
    const visible = await context.store.portal.comments(comment.contentId, reader, undefined, comment);
    if (!visible.some(row => row.id === comment.id && row.state === "approved")
      || comment.parentId && !visible.some(row => row.id === comment.parentId && row.state === "approved" && !row.parentId))
      conflict("原讨论已不可用");
  }
  submitComment(principal: CorePrincipal, input: unknown) {
    const data = SubmitPortalComment.parse(input);
    return this.runtime.change(principal, "portal:self", "submit_comment", data, async context => {
      const { content, scope } = await this.publicContent.currentIn({ tenantId: context.access.tenantId, store: context.store, actor: context }, data.contentId);
      if (content.revision !== data.expectedContentRevision) conflict("内容版本已变化，请重新阅读后提交");
      if (!content.commentsEnabled) conflict("该内容未开放评论");
      let parentId = data.parentId;
      if (parentId) {
        const parent = await context.store.portal.get("comment", parentId);
        if (!parent || parent.state !== "approved" || parent.contentId !== content.id) conflict("只能回复当前文章已通过审核的评论");
        await this.requireDiscussion(context, scope, parent);
        parentId = parent.parentId ?? parent.id;
      }
      const comment = PortalComment.parse({ ...this.runtime.stamp(context), kind: "comment", contentId: content.id, contentRevision: content.revision,
        authorId: context.access.userId, parentId, body: data.body, state: "pending", moderationNote: null });
      await context.store.portal.save(comment, 0); return this.runtime.receipt(context, data.operationId, "submit_comment", [comment]);
    }, true);
  }
  moderate(principal: CorePrincipal, id: string, input: unknown) {
    const data = ModeratePortalComment.parse(input), own = principal.audience === "client";
    return this.runtime.change(principal, own ? "portal:self" : "portal-moderation:manage", "moderate_comment", { ...data, id }, async context => {
      const previous = await this.runtime.get(context, "comment", id); expected(previous, data.expectedRevision);
      if (own && data.decision !== "withdraw") deny("客户只能撤回本人评论");
      if (data.decision === "approve") {
        if (previous.state !== "pending") conflict("仅待审核评论可通过");
        const publication = await this.publicContent.currentAudienceIn({ tenantId: context.access.tenantId, store: context.store }, previous.contentId);
        if (publication.status !== "available") conflict("内容已撤回或到期，不能通过评论");
        const content = await context.store.portal.version("content", previous.contentId, publication.revision);
        if (!content?.commentsEnabled) conflict("内容已关闭评论");
        if (previous.contentRevision < content.publicationFloorRevision || previous.contentRevision > content.revision)
          conflict("评论对应的发布版本已撤回");
        if (previous.parentId && (await context.store.portal.get("comment", previous.parentId))?.state !== "approved") conflict("回复对应的评论已不可见");
      } else if (data.decision === "reject" && previous.state !== "pending" || data.decision === "withdraw" && !["pending", "approved"].includes(previous.state)) conflict("当前评论状态不能办理该动作");
      const value = PortalComment.parse({ ...previous, ...this.runtime.stamp(context, previous), state: data.decision === "approve" ? "approved" : data.decision === "reject" ? "rejected" : "withdrawn", moderationNote: data.note });
      await context.store.portal.save(value, previous.revision); return this.runtime.receipt(context, data.operationId, "moderate_comment", [value]);
    });
  }
  report(principal: CorePrincipal, input: unknown) {
    const data = ReportPortalComment.parse(input);
    return this.runtime.change(principal, "portal:self", "report_comment", data, async context => {
      const comment = await context.store.portal.get("comment", data.commentId); if (!comment || comment.state !== "approved") conflict("评论不存在或已不可见");
      const { content, scope } = await this.publicContent.currentIn({ tenantId: context.access.tenantId, store: context.store, actor: context }, comment.contentId);
      if (!content.commentsEnabled) conflict("评论讨论已关闭");
      await this.requireDiscussion(context, scope, comment);
      const report = PortalReport.parse({ ...this.runtime.stamp(context), kind: "report", contentId: comment.contentId, commentId: comment.id, reporterId: context.access.userId,
        reason: data.reason, state: "pending", resolution: null });
      await context.store.portal.save(report, 0); return this.runtime.receipt(context, data.operationId, "report_comment", [report]);
    });
  }
  resolveReport(principal: CorePrincipal, id: string, input: unknown) {
    const data = ResolvePortalReport.parse(input);
    return this.runtime.change(principal, "portal-moderation:manage", "resolve_report", { ...data, id }, async context => {
      const previous = await this.runtime.get(context, "report", id); expected(previous, data.expectedRevision);
      if (previous.state !== "pending") conflict("举报已处理");
      const report = PortalReport.parse({ ...previous, ...this.runtime.stamp(context, previous), state: data.decision === "dismiss" ? "dismissed" : "resolved", resolution: data.note });
      const records: PortalRecord[] = [report];
      if (data.decision === "withdraw_comment") {
        const comment = await this.runtime.get(context, "comment", previous.commentId);
        if (comment.state === "approved" || comment.state === "pending") {
          const updated = PortalComment.parse({ ...comment, ...this.runtime.stamp(context, comment), state: "withdrawn", moderationNote: data.note });
          await context.store.portal.save(updated, comment.revision);
          records.push(updated);
        }
      }
      await context.store.portal.save(report, previous.revision); return this.runtime.receipt(context, data.operationId, "resolve_report", records);
    });
  }
  savePreference(principal: CorePrincipal, input: unknown) {
    const data = SavePortalPreference.parse(input);
    return this.runtime.change(principal, "portal:self", "save_preference", data, async context => {
      const previous = await context.store.portal.preference(context.access.userId); expected(previous, data.expectedRevision);
      const categoryIds = [...new Set(data.categoryIds)];
      for (const id of categoryIds) if (!(await context.store.portal.get("category", id))?.active) conflict("兴趣分类不存在或已停用");
      const preference = PortalPreference.parse({ ...this.runtime.stamp(context, previous), kind: "preference", userId: context.access.userId, enabled: data.enabled, categoryIds });
      await context.store.portal.save(preference, data.expectedRevision); return this.runtime.receipt(context, data.operationId, "save_preference", [preference]);
    });
  }
  recordRead(principal: CorePrincipal, input: unknown) {
    const data = RecordPortalRead.parse(input);
    return this.runtime.change(principal, "portal:self", "record_read", data, async context => {
      const { content } = await this.publicContent.currentIn({ tenantId: context.access.tenantId, store: context.store, actor: context }, data.contentId);
      if (content.revision !== data.expectedContentRevision) conflict("阅读版本已变化");
      const counted = await context.store.portal.recordRead(content.id, context.access.userId, this.runtime.now());
      return this.runtime.receipt(context, data.operationId, "record_read", [content], counted);
    });
  }
}

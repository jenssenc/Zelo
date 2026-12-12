/** 编辑版本与发布指针分离；审核只批准该版本，发布、撤回和归档各自留原收据及同事务事件。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { CLIENT_RICH_TEXT_PREFIX, parseClientRichText, type ClientRichTextNode } from "@rental-os/platform-contracts/rich-text";
import { ContentDecision, PortalCategory, PortalContent, SaveContentDraft, SavePortalCategory, type PortalContentFields } from "./contracts";
import type { PortalContext, PortalPublicationEvent } from "./ports";
import { conflict, deny, expected, PortalRuntime } from "./runtime";

/** 原安全富文本的链接也需另走核准目标；正文不接受可执行HTML或未经审核的任意地址。 */
export function validatePortalBody(body: string) {
  if (body.startsWith(CLIENT_RICH_TEXT_PREFIX)) {
    const nodes = parseClientRichText(body); if (!nodes) conflict("正文结构不符合公共富文本合同");
    const check = (items: ClientRichTextNode[]) => { for (const node of items) if (node.type === "node") {
      if (node.name === "a") conflict("外部链接请使用已登记的链接目标，正文只保留文字"); check(node.children);
    } };
    check(nodes!);
  }
}
export class PortalContentService {
  constructor(readonly runtime: PortalRuntime) {}
  /** 预约及到时执行都读取原批准稿；是否到时只影响时间围栏，不降低审核/文件/受众校验。 */
  async approvedPublicationIn(context: PortalContext, id: string, revision: number, arrived: boolean) {
    const content = await this.runtime.get(context, "content", id); expected(content, revision);
    await this.validateApprovedPublication(context, content, arrived); return content;
  }
  private async validateApprovedPublication(context: PortalContext, content: PortalContent, arrived: boolean) {
    this.runtime.require(context, "portal:publish");
    if (content.state !== "approved" || !content.reviewedBy) conflict("须先完成当前内容版本审核");
    const assertTime = () => {
      const now = Date.parse(this.runtime.now());
      if (arrived && Date.parse(content.publishAt) > now) conflict("尚未到原发布时间，请保留审核稿或确认原定时计划");
      if (content.expiresAt && Date.parse(content.expiresAt) <= now) conflict("已到期的内容不能发布");
    };
    assertTime();
    if (content.enterpriseId) {
      const enterprise = await context.store.find(content.enterpriseId);
      if (enterprise?.state !== "active" || enterprise.tenantId !== context.access.tenantId) conflict("企业已停用，不能发布新的展示信息");
    }
    await this.validate(context, content, true, content.id);
    if (content.data.kind === "download" && await context.store.portal.currentDownload(content.data.operatingSystem, content.id))
      conflict("该系统已有有效发布，请先撤回原版本再发布");
    // 文件/受众读取可能跨过有效期；发布前再核原时间，不用早先的准入掩盖已到期。
    assertTime(); this.runtime.require(context, "portal:publish");
  }
  private async validate(context: PortalContext, fields: PortalContentFields, publish: boolean, contentId?: string, review = false) {
    const category = await context.store.portal.get("category", fields.categoryId);
    if (!category?.active || !category.contentKinds.includes(fields.data.kind)) conflict("分类不存在、已停用或不支持该内容类型");
    if (fields.expiresAt && Date.parse(fields.expiresAt) <= Date.parse(fields.publishAt)) conflict("到期时间须晚于发布生效时间");
    if (fields.data.kind === "opportunity" && Date.parse(fields.data.deadline) <= Date.parse(fields.publishAt)) conflict("合作机会截止时间须晚于生效时间");
    if (["download", "external_link"].includes(fields.data.kind) && fields.archiveReadable) conflict("下载及外链不能通过历史归档恢复访问");
    if (fields.data.kind === "enterprise" && fields.audience.kind !== "public") conflict("企业展示稿只面向正式公开范围");
    if ("enterpriseId" in fields.data && fields.audience.kind === "customers" && fields.data.enterpriseId !== fields.audience.enterpriseId) conflict("企业服务稿不能选择其他企业客户名单");
    validatePortalBody(fields.body);
    if (fields.media.length && !contentId) conflict("请先保存原稿，再为该原稿上传媒体");
    await this.runtime.files(context, fields.media, review ? "review" : publish ? "publish" : "draft", fields.audience,
      contentId ? { scene: "portal_content", id: contentId } : undefined);
    if (publish && (fields.data.kind === "download" || fields.data.kind === "external_link")) {
      if (!this.runtime.sources.targets) conflict("核准下载及外链目标接点 PortalSources.targets 未接入");
      await this.runtime.sources.targets!.assertIn(context, fields.data.targetId, fields.data.kind);
    }
    if (publish && fields.audience.kind === "customers") {
      // 受众名单的有效性由原客户关系权威校验，不能把编辑器提交的ID视为授权。
      if (!this.runtime.sources.audiences) conflict("发布客户受众接点 PortalSources.audiences 未接入");
      await this.runtime.sources.audiences!.assertIn(context, fields.audience);
    }
  }
  saveContentDraft(principal: CorePrincipal, input: unknown) {
    const data = SaveContentDraft.parse(input), enterpriseId = data.data.kind === "enterprise" || data.data.kind === "service" ? data.data.enterpriseId : null;
    const permission = enterpriseId ? "portal-enterprise:manage" : "portal:manage";
    return this.runtime.change(principal, permission, "save_content_draft", data, async context => {
      const previous = data.id ? await this.runtime.get(context, "content", data.id) : undefined;
      expected(previous, data.expectedRevision);
      if (previous && (previous.enterpriseId !== enterpriseId || previous.data.kind !== data.data.kind)) conflict("修订不能改变原内容类型或企业归属");
      if (previous?.data.kind === "download" && data.data.kind === "download" && previous.data.operatingSystem !== data.data.operatingSystem) conflict("应用修订不能改变系统，请为另一系统新建独立发布");
      if (previous?.state === "in_review" || previous?.state === "deleted") conflict("审核中或已删除的草稿不能修改");
      if (enterpriseId) await this.runtime.enterprise(context, enterpriseId, true);
      await this.validate(context, data, false, previous?.id);
      const { operationId: _operation, expectedRevision: _revision, id: _id, changeReason, ...fields } = data;
      const content = PortalContent.parse({ ...fields, ...this.runtime.stamp(context, previous), kind: "content", enterpriseId, state: "draft", editedBy: context.access.userId,
        reviewedBy: null, reviewNote: null, changeReason, publishedRevision: previous?.publishedRevision ?? null, publishedAt: previous?.publishedAt ?? null,
        originalPublishedAt: previous?.originalPublishedAt ?? null, availability: previous?.availability ?? "withdrawn", publicationFloorRevision: previous?.publicationFloorRevision ?? 0 });
      await context.store.portal.save(content, data.expectedRevision);
      return this.runtime.receipt(context, data.operationId, "save_content_draft", [content]);
    }, true);
  }
  decide(principal: CorePrincipal, id: string, input: unknown) {
    const data = ContentDecision.parse(input);
    const permission = ["approve", "reject"].includes(data.action) ? "portal:review" : ["publish", "withdraw", "archive"].includes(data.action) ? "portal:publish" : "portal:read";
    return this.runtime.change(principal, permission, data.action, { ...data, id }, context => this.applyDecisionIn(context, id, data));
  }
  /** 原自动化参加者只在自己的已核Native内调用；领域分支与人工入口完全相同。 */
  decideIn(context: PortalContext, id: string, input: unknown) {
    const data = ContentDecision.parse(input);
    const permission = ["approve", "reject"].includes(data.action) ? "portal:review" : ["publish", "withdraw", "archive"].includes(data.action) ? "portal:publish" : "portal:read";
    return this.runtime.changeIn(context, permission, data.action, { ...data, id }, current => this.applyDecisionIn(current, id, data));
  }
  private async applyDecisionIn(context: PortalContext, id: string, data: z.infer<typeof ContentDecision>) {
      const previous = await this.runtime.get(context, "content", id); expected(previous, data.expectedRevision);
      if (data.action === "submit_review" || data.action === "delete_draft") {
        this.runtime.require(context, previous.enterpriseId ? "portal-enterprise:manage" : "portal:manage");
        if (previous.enterpriseId) await this.runtime.enterprise(context, previous.enterpriseId, true);
      }
      let content: PortalContent = { ...previous, ...this.runtime.stamp(context, previous), changeReason: data.note };
      let event: PortalPublicationEvent["type"] | undefined;
      switch (data.action) {
        case "submit_review":
          if (!["draft", "rejected"].includes(previous.state)) conflict("仅草稿或退回稿可提交审核");
          await this.validate(context, previous, false, previous.id); content.state = "in_review"; break;
        case "approve": case "reject":
          if (previous.state !== "in_review") conflict("当前版本不在审核中");
          if (previous.editedBy === context.access.userId) deny("编辑人不能审核本人版本");
          await this.validate(context, previous, data.action === "approve", previous.id, true);
          content.state = data.action === "approve" ? "approved" : "rejected";
          content.reviewedBy = context.access.userId; content.reviewNote = data.note; break;
        case "publish":
          await this.runtime.sources.scheduledPublishing?.assertPublishIn(context, id, data);
          await this.validateApprovedPublication(context, previous, true);
          content.state = "published"; content.availability = "live"; content.publishedRevision = content.revision;
          if (previous.availability === "withdrawn" || previous.availability === "archived") content.publicationFloorRevision = content.revision;
          content.publishedAt = this.runtime.now();
          // 首次发布只记录实际到时发布；预约阶段不更新发布指针或发未来事件。
          if (content.originalPublishedAt === null || Date.parse(content.publishedAt) < Date.parse(content.originalPublishedAt)) content.originalPublishedAt = content.publishedAt;
          event = previous.publishedRevision === null ? "content_published" : "content_corrected"; break;
        case "withdraw":
          if (previous.publishedRevision === null || previous.availability !== "live" && previous.availability !== "archived") conflict("没有可撤回的发布版本");
          content.state = "withdrawn"; content.availability = "withdrawn"; content.publicationFloorRevision = content.revision; event = "content_withdrawn"; break;
        case "archive": {
          if (previous.publishedRevision === null || previous.availability !== "live") conflict("仅已发布内容可归档");
          const active = await context.store.portal.effectiveContent(id, this.runtime.now()); if (!active) conflict("内容尚未生效，不能作为历史归档");
          content.publishedRevision = active.revision;
          content.state = "archived"; content.availability = "archived"; event = "content_withdrawn"; break;
        }
        case "delete_draft":
          if (previous.publishedRevision !== null || !["draft", "rejected"].includes(previous.state) || await context.store.portal.contentUsed(id)) conflict("只有未发布、无引用草稿可删除");
          content.state = "deleted"; content.availability = "deleted"; break;
      }
      content = PortalContent.parse(content);
      await context.store.portal.save(content, previous.revision);
      if (event) {
        if (!this.runtime.sources.events) conflict("MM20 发布事件接点 PortalSources.events 未接入");
        // 撤回事件按原发布版本的分类和受众发出；待审稿不能改变撤回范围。
        const basis = data.action === "publish" ? content : await context.store.portal.version("content", id, previous.publishedRevision!);
        if (!basis) throw new Error("缺少原发布版本");
        await this.runtime.sources.events!.appendIn(context, { type: event, tenantId: context.access.tenantId, operationId: data.operationId,
          object: { kind: "content", id, revision: content.revision }, categoryId: basis.categoryId, audience: basis.audience,
          previousPublishedRevision: previous.publishedRevision, effectiveAt: data.action === "publish" ? content.publishedAt! : content.updatedAt, occurredAt: content.updatedAt });
      }
      return this.runtime.receipt(context, data.operationId, data.action, [content]);
  }
  saveCategory(principal: CorePrincipal, input: unknown) {
    const data = SavePortalCategory.parse(input);
    return this.runtime.change(principal, "portal:manage", "save_category", data, async context => {
      const previous = data.id ? await this.runtime.get(context, "category", data.id) : undefined; expected(previous, data.expectedRevision);
      if (previous && (!data.active || previous.contentKinds.some(kind => !data.contentKinds.includes(kind))) && await context.store.portal.categoryUsed(previous.id, this.runtime.now())) conflict("分类仍有关联内容，请先迁移或停用内容后再变更");
      const category = PortalCategory.parse({ ...this.runtime.stamp(context, previous), kind: "category", name: data.name,
        contentKinds: [...new Set(data.contentKinds)], order: data.order, active: data.active });
      await context.store.portal.save(category, data.expectedRevision); return this.runtime.receipt(context, data.operationId, "save_category", [category]);
    });
  }
}
/** T22只保存普通草稿；调用方仍需原Task/Proposal/权限，不含审核或发布。 */
export function saveContentDraft(service: PortalContentService, principal: CorePrincipal, input: unknown) { return service.saveContentDraft(principal, input); }

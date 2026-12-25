/** 官网同源合同。正文使用公共安全节点；地址仅引用已登记目标，发布与草稿是独立动作。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";

export const PortalRevision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
/** 匿名 JSON 合同的集合上限。超界整次拒绝，保留完整业务记录。 */
export const PORTAL_PUBLIC_ARRAY_LIMIT = 1000;
export const PortalNote = z.string().trim().min(1).max(2000);
const time = z.string().datetime();
const text = (max: number) => z.string().trim().min(1).max(max);
export const PortalReference = z.object({ id: Id, revision: PortalRevision }).strict();
export const PortalMedia = z.object({ fileId: PlatformId, version: text(100), kind: z.enum(["image", "video", "chart", "document"]), caption: text(300) }).strict();
export type PortalMedia = z.infer<typeof PortalMedia>;
export const PortalAudience = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("public") }).strict(),
  z.object({ kind: z.literal("clients") }).strict(),
  z.object({ kind: z.literal("customers"), enterpriseId: Id, customerIds: z.array(Id).min(1).max(100) }).strict()
]);
export type PortalAudience = z.infer<typeof PortalAudience>;
export const ContentKind = z.enum(["news", "announcement", "enterprise", "service", "opportunity", "download", "external_link"]);
export type ContentKind = z.infer<typeof ContentKind>;
const contact = z.object({ name: text(160), phone: text(80), email: z.string().email().max(160).nullable(), address: text(500), publicationConsent: PortalNote }).strict();
export const PortalContentData = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("news") }).strict(),
  z.object({ kind: z.literal("announcement") }).strict(),
  z.object({ kind: z.literal("enterprise"), enterpriseId: Id, serviceModes: z.array(z.enum(["road", "rail", "water", "air", "storage", "consulting", "technology"])).min(1).max(7), regions: z.array(text(160)).min(1).max(50), contact }).strict(),
  z.object({ kind: z.literal("service"), enterpriseId: Id, serviceType: z.enum(["transport", "storage", "insurance", "tracking", "consulting", "customs", "handling", "other"]), regions: text(1000), cargo: text(1000), process: text(2000), materials: z.array(text(200)).max(30), deliveryConditions: text(2000),
    price: z.discriminatedUnion("kind", [z.object({ kind: z.literal("inquiry") }).strict(), z.object({ kind: z.literal("published"), ruleId: Id, revision: PortalRevision }).strict()]), contact }).strict(),
  z.object({ kind: z.literal("opportunity"), cooperationType: z.enum(["logistics", "technology", "storage", "other"]), region: text(1000), requirements: text(2000), materials: z.array(text(200)).min(1).max(30), deadline: time, department: text(160), contact }).strict(),
  z.object({ kind: z.literal("download"), operatingSystem: z.enum(["android", "ios"]), releaseVersion: text(80), systemRequirements: text(1000), changeNotes: text(4000), instructions: text(4000), permissions: z.array(z.object({ name: text(160), purpose: text(500) }).strict()).max(50), targetId: PlatformId }).strict(),
  z.object({ kind: z.literal("external_link"), provider: text(160), targetId: PlatformId }).strict()
]);
export const PortalContentFields = z.object({ categoryId: Id, title: text(160), summary: text(1000), body: z.string().max(20000), media: z.array(PortalMedia).max(30), data: PortalContentData,
  audience: PortalAudience, sourceName: text(160), sourceReference: z.string().trim().max(500), sourceObservedAt: time, licenseEvidence: PortalNote,
  publishAt: time, expiresAt: time.nullable(), archiveReadable: z.boolean(), priority: z.number().int().min(0).max(100), commentsEnabled: z.boolean() }).strict();
export type PortalContentFields = z.infer<typeof PortalContentFields>;
const stamp = { id: Id, tenantId: PlatformId, revision: PortalRevision, createdBy: PlatformId, createdAt: time, updatedBy: PlatformId, updatedAt: time };
export const PortalContent = PortalContentFields.extend({ ...stamp, kind: z.literal("content"), enterpriseId: Id.nullable(), state: z.enum(["draft", "in_review", "approved", "published", "rejected", "withdrawn", "archived", "deleted"]),
  publishedRevision: PortalRevision.nullable(), publishedAt: time.nullable(), originalPublishedAt: time.nullable(), availability: z.enum(["live", "withdrawn", "archived", "deleted"]), publicationFloorRevision: PortalRevision,
  editedBy: PlatformId, reviewedBy: PlatformId.nullable(), reviewNote: z.string().max(2000).nullable(), changeReason: PortalNote }).strict();
export type PortalContent = z.infer<typeof PortalContent>;
export const PortalCategory = z.object({ ...stamp, kind: z.literal("category"), name: text(100), contentKinds: z.array(ContentKind).min(1).max(7), order: z.number().int().min(0).max(10000), active: z.boolean() }).strict();
export type PortalCategory = z.infer<typeof PortalCategory>;
export const PortalComment = z.object({ ...stamp, kind: z.literal("comment"), contentId: Id, contentRevision: PortalRevision, authorId: PlatformId, parentId: Id.nullable(), body: text(2000),
  state: z.enum(["pending", "approved", "rejected", "withdrawn"]), moderationNote: z.string().max(2000).nullable() }).strict();
export type PortalComment = z.infer<typeof PortalComment>;
export const PortalReport = z.object({ ...stamp, kind: z.literal("report"), contentId: Id, commentId: Id, reporterId: PlatformId, reason: PortalNote, state: z.enum(["pending", "resolved", "dismissed"]), resolution: z.string().max(2000).nullable() }).strict();
export type PortalReport = z.infer<typeof PortalReport>;
export const PortalPreference = z.object({ ...stamp, kind: z.literal("preference"), userId: PlatformId, enabled: z.boolean(), categoryIds: z.array(Id).max(30) }).strict();
export type PortalPreference = z.infer<typeof PortalPreference>;
export const CooperationMaterial = z.object({ name: text(200), description: text(2000), files: z.array(PortalMedia).max(20) }).strict();
export const CooperationAgreement = z.object({ parties: z.array(text(200)).min(2).max(10), responsibilities: text(4000), benefits: text(4000), standards: text(4000), validFrom: time, validUntil: time,
  state: z.enum(["draft", "signed"]), signedAt: time.nullable(), evidence: z.array(PortalMedia).max(20), evidenceNote: z.string().max(2000) }).strict();
export const CooperationTask = z.object({ id: Id, title: text(200), responsibleParty: z.enum(["applicant", "operator"]), ownerName: text(160), dueAt: time, resources: text(2000), training: z.string().max(2000),
  state: z.enum(["pending", "working", "completed"]), completionEvidence: z.string().max(2000), files: z.array(PortalMedia).max(20), delayReason: z.string().max(2000), updatedAt: time }).strict();
export const CooperationFeedback = z.object({ id: Id, authorId: PlatformId, text: PortalNote, createdAt: time, reply: z.string().max(2000).nullable(), resolved: z.boolean() }).strict();
export const CooperationEntry = z.object({ revision: PortalRevision, actorId: PlatformId, audience: z.enum(["operator", "client"]), action: text(80), note: PortalNote, occurredAt: time }).strict();
export const PortalCooperation = z.object({ ...stamp, kind: z.literal("cooperation"), requesterUserId: PlatformId, opportunity: PortalReference,
  opportunitySnapshot: z.object({ title: text(160), department: text(160), contact: contact.omit({ publicationConsent: true }), cooperationType: text(80), requirements: text(2000), materials: z.array(text(200)).max(30), deadline: time }).strict(),
  companyName: text(200), background: text(4000), needs: text(4000), proposal: text(8000), contact: contact.omit({ publicationConsent: true }), materials: z.array(CooperationMaterial).max(30),
  state: z.enum(["submitted", "reviewing", "needs_materials", "accepted", "rejected", "agreement", "implementing", "completed", "withdrawn"]),
  requestedMaterials: z.array(text(200)).max(30), reviewNote: z.string().max(2000).nullable(),
  interviews: z.array(z.object({ id: Id, scheduledAt: time, participants: z.array(text(160)).min(1).max(20), minutes: text(4000), nextSteps: text(2000), recordedBy: PlatformId }).strict()).max(100),
  agreement: CooperationAgreement.nullable(), tasks: z.array(CooperationTask).max(100), feedback: z.array(CooperationFeedback).max(100), entries: z.array(CooperationEntry).max(1000)
}).strict();
export type PortalCooperation = z.infer<typeof PortalCooperation>;
export const PortalCooperationProgress = z.object({ id: Id, revision: PortalRevision, observedAt: time, planned: z.number().int().min(0), completed: z.number().int().min(0), overdue: z.number().int().min(0), unresolved: z.number().int().min(0) }).strict();
/** 官网编辑只接收已发布的本站图片。租户上传路径仅由宿主核对归属后投影。 */
const siteImagePath = /\/branding\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}\.(?:png|webp|jpg|jpeg)/;
const tenantImagePath = /\/api\/client\/v1\/public\/website-assets\/[a-zA-Z0-9_-]{1,100}\/[a-zA-Z0-9_-]{1,191}/;
const brandAsset = z.string().trim().max(160).regex(new RegExp(`^(?:${siteImagePath.source})?$`));
const publicBrandAsset = z.string().trim().max(512).regex(new RegExp(`^(?:${siteImagePath.source}|${tenantImagePath.source})?$`));
const optionalText = (max: number) => z.string().trim().max(max);
export const WebsiteTenantBrand = z.object({
  brandName: optionalText(120), logo: publicBrandAsset, favicon: publicBrandAsset,
  themeColor: optionalText(7).regex(/^(?:#[0-9a-fA-F]{6})?$/),
}).strict();
export type WebsiteTenantBrand = z.infer<typeof WebsiteTenantBrand>;
export const WebsiteChannel = z.object({
  brandName: text(40), mark: text(2), logo: brandAsset, favicon: brandAsset,
  themeColor: optionalText(7).regex(/^(?:#[0-9a-fA-F]{6})?$/), siteTitle: text(80), description: text(240),
  seoKeywords: optionalText(160).optional(), heroImage: brandAsset.optional(), loginImage: brandAsset.optional(),
  assistantImage: brandAsset.optional(), closingImage: brandAsset.optional(),
  loginTitle: text(40), loginIntro: text(160),
  sections: z.array(z.object({ title: text(60), description: text(240) }).strict()).min(7).max(7),
  headline: text(22), subheading: text(22), introduction: text(240),
  noticeSchedules: optionalText(120), noticeSign: optionalText(120), noticeApply: optionalText(120),
  serviceTitle: text(60), serviceIntro: text(240), closingTitle: text(60), closingIntro: text(240),
  phone: optionalText(40), email: optionalText(120).regex(/^(?:[^\s@]+@[^\s@]+\.[^\s@]+)?$/), hours: optionalText(80),
  address: optionalText(160), operator: optionalText(100), filing: optionalText(80), policeFiling: optionalText(80), footer: text(240),
  corridors: z.array(z.object({ title: text(40), desc: text(240), caption: text(80), image: brandAsset }).strict()).min(3).max(3),
  faq: z.array(z.object({ question: text(120), answer: text(600) }).strict()).max(12),
}).strict();
export type WebsiteChannel = z.infer<typeof WebsiteChannel>;
export const defaultWebsiteChannel: WebsiteChannel = {
  brandName: "Zelo 多式联运", mark: "Z", logo: "", favicon: "", themeColor: "",
  siteTitle: "Zelo 多式联运", description: "公铁水空班期、货物运踪与联运服务。",
  loginTitle: "登录多式联运货主中心", loginIntro: "一站办理在线下单、班期预订、分段签收与往来对账。",
  sections: [
  {
    "title": "公开班期与业务服务直达",
    "description": "快速检索空水铁干线班期、配套服务与入驻承运企业，随时衔接在线订舱与托运。"
  },
  {
    "title": "典型联运通道",
    "description": "覆盖大宗商品、跨境班列与高时效货运场景，按货物特性与时效目标灵活组合干线运力。"
  },
  {
    "title": "按业务场景选择签约与结算模式",
    "description": "支持单主承运总包与多段直签并行两种合作方式，切换下方卡片查看责任划分与结算安排。"
  },
  {
    "title": "从查询班期到结算开票，四步清晰流转",
    "description": "点击下方任意步骤，查看对应环节的在线服务与办理入口。"
  },
  {
    "title": "最新动态与平台公告",
    "description": "及时了解行业动态、口岸政策与平台服务通知，支持分类筛选与历史归档查阅。"
  },
  {
    "title": "四类运输方式对比",
    "description": "按货物特性与时效目标组合公、铁、水、空区段，同一项目号下透明呈现各段承运方、班期与对账主体。"
  },
  {
    "title": "常见问题",
    "description": "关于货物运踪查询、现场快捷签收、签约模式与申请开户的常见解答。"
  }
],
  headline: "多式联运", subheading: "公共信息服务平台",
  introduction: "汇聚公路、铁路、水运与航空持证运力资源，提供班期检索、全程运踪与线上履约协同，由签约承运企业独立承运结算。",
  noticeSchedules: "", noticeSign: "", noticeApply: "",
  serviceTitle: "全链路联运公共服务网络", serviceIntro: "面向大宗重载、集装箱及高时效货类，实现运力协同、节点透明与分主体规范结算。",
  closingTitle: "开启更清晰的多式联运协作", closingIntro: "登录货主中心，一站管理您的联运订单、分段签收、往来账单与开票申请。",
  phone: "", email: "", hours: "", address: "", operator: "", filing: "", policeFiling: "",
  footer: "面向货主、持证物流企业与港站枢纽的多式联运公共信息服务平台，提供班期检索、全程运踪与线上履约协同。",
  corridors: [
  {
    "caption": "港口码头与铁路专线直装衔接",
    "title": "海铁联运大宗通道",
    "desc": "覆盖沿海枢纽港与内陆铁路场站，支持整箱与大宗散货的港口换装、班列衔接与箱封追踪。",
    "image": ""
  },
  {
    "caption": "口岸换装与国际铁路干线发运",
    "title": "跨境公铁快线网络",
    "desc": "衔接口岸报关、换装转运与末端公路配送，清晰呈现各段承运方、截单时刻与在途状态。",
    "image": ""
  },
  {
    "caption": "航空货运干线与区域陆运接驳",
    "title": "高时效空陆联运",
    "desc": "面向精密制造与高时效货物，整合货运航班时刻、机场货站交接与门到门卡车接驳。",
    "image": ""
  }
],
  faq: [
  {
    "question": "未登录可以直接查询货物运踪或办理现场签收吗？",
    "answer": "可以。在首页或「物流查询」输入项目号或订单号与查询验证码（或收货手机后 4 位），即可查看发运、中转与到达动态；订单约定的收货人也可通过「现场快捷签收」核验手机短信完成清点与电子签收。"
  },
  {
    "question": "单主承运与多合同模式有什么区别？",
    "answer": "单主承运模式下，货主仅与一家主承运企业签署主合同并由其组织分段委托；多合同模式下，货主按区段与多家承运企业分别签署直接合同，平台按项目号串联全程进度，同时严格隔离各企业的费用、账单与发票主体。"
  },
  {
    "question": "在空运、水运、铁运班期页面提交订舱申请就等于订妥了吗？",
    "answer": "不等于。提交后会生成可查询的申请编号，待承运企业审核确认舱位后才会显示已订妥；如遇改班、调价或部分可供，需由货主确认新方案。"
  },
  {
    "question": "客户和物流企业如何申请开户？",
    "answer": "选择「申请开户」，按个人客户、单位客户或物流企业准备资料。已提交的申请请在同一页面查询进度，退补时沿原申请补充资料。"
  }
],
};
export const websiteChannelId = "acb59142-d155-4cd9-800b-848787ff7298";
/** 继承值只供展示，不能随草稿保存或覆盖租户原配置。 */
export function effectiveWebsiteBrand(channel: WebsiteChannel, tenant?: WebsiteTenantBrand) {
  const brandName = tenant?.brandName || channel.brandName;
  return {
    brandName, logo: tenant?.logo || channel.logo, favicon: tenant?.favicon || channel.favicon,
    ...(tenant?.logo && channel.logo && tenant.logo !== channel.logo && { fallbackLogo: channel.logo }),
    ...(tenant?.favicon && channel.favicon && tenant.favicon !== channel.favicon && { fallbackFavicon: channel.favicon }),
    themeColor: channel.themeColor || tenant?.themeColor || "",
    mark: channel.mark === defaultWebsiteChannel.mark && brandName !== defaultWebsiteChannel.brandName
      ? Array.from(brandName)[0] : channel.mark,
    siteTitle: channel.siteTitle === defaultWebsiteChannel.siteTitle ? brandName : channel.siteTitle,
  };
}
export const PublicWebsiteChannel = z.object({
  revision: PortalRevision, tenantCode: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).optional(),
  profile: WebsiteChannel.extend({ brandName: text(120), siteTitle: text(120), logo: publicBrandAsset, favicon: publicBrandAsset,
    fallbackLogo: brandAsset.optional(), fallbackFavicon: brandAsset.optional() }),
}).strict();
export const WebsiteChannelView = z.object({ revision: PortalRevision, draft: WebsiteChannel, tenantBrand: WebsiteTenantBrand.optional(),
  publishedRevision: PortalRevision.nullable(), state: z.enum(["default", "draft", "published", "withdrawn"]) }).strict();
export const SaveWebsiteChannel = z.object({ operationId: Id, expectedRevision: PortalRevision, draft: WebsiteChannel }).strict();
export const ChangeWebsiteChannel = SaveWebsiteChannel.omit({draft: true});
const ChannelRecord = z.object({ ...stamp, kind: z.literal("website_channel"), state: z.enum(["draft", "published", "withdrawn"]),
  draft: WebsiteChannel, publishedRevision: PortalRevision.nullable() }).strict();
// 管理页使用专用入口。通用内容、历史与本人接口的 PortalRecordKind 保持原白名单。
export const PortalRecord = z.discriminatedUnion("kind", [PortalContent, PortalCategory, PortalComment, PortalReport, PortalPreference, PortalCooperation, ChannelRecord]);
export type PortalRecord = z.infer<typeof PortalRecord>;
export type PortalRecordOf<K extends PortalRecord["kind"]> = Extract<PortalRecord, { kind: K }>;
export const SaveContentDraft = PortalContentFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: PortalRevision, changeReason: PortalNote }).strict();
export const ContentDecision = z.object({ operationId: Id, expectedRevision: PortalRevision, action: z.enum(["submit_review", "approve", "reject", "publish", "withdraw", "archive", "delete_draft"]), note: PortalNote }).strict();
export const SavePortalCategory = z.object({ operationId: Id, id: Id.optional(), expectedRevision: PortalRevision, name: text(100), contentKinds: z.array(ContentKind).min(1).max(7), order: z.number().int().min(0).max(10000), active: z.boolean() }).strict();
export const SubmitPortalComment = z.object({ operationId: Id, contentId: Id, expectedContentRevision: PortalRevision, parentId: Id.nullable(), body: text(2000) }).strict();
export const ModeratePortalComment = z.object({ operationId: Id, expectedRevision: PortalRevision, decision: z.enum(["approve", "reject", "withdraw"]), note: PortalNote }).strict();
export const ReportPortalComment = z.object({ operationId: Id, commentId: Id, reason: PortalNote }).strict();
export const ResolvePortalReport = z.object({ operationId: Id, expectedRevision: PortalRevision, decision: z.enum(["dismiss", "withdraw_comment"]), note: PortalNote }).strict();
export const SavePortalPreference = z.object({ operationId: Id, expectedRevision: PortalRevision, enabled: z.boolean(), categoryIds: z.array(Id).max(30) }).strict();
export const RecordPortalRead = z.object({ operationId: Id, contentId: Id, expectedContentRevision: PortalRevision }).strict();
export const SubmitCooperation = PortalCooperation.pick({ companyName: true, background: true, needs: true, proposal: true, contact: true, materials: true }).extend({ operationId: Id, opportunity: PortalReference }).strict();
const change = { operationId: Id, expectedRevision: PortalRevision, note: PortalNote };
export const ChangeCooperation = z.discriminatedUnion("action", [
  z.object({ ...change, action: z.literal("review"), decision: z.enum(["reviewing", "needs_materials", "accepted", "rejected"]), requestedMaterials: z.array(text(200)).max(30) }).strict(),
  z.object({ ...change, action: z.literal("supplement"), materials: z.array(CooperationMaterial).min(1).max(30), proposal: text(8000) }).strict(),
  z.object({ ...change, action: z.literal("interview"), scheduledAt: time, participants: z.array(text(160)).min(1).max(20), minutes: text(4000), nextSteps: text(2000) }).strict(),
  z.object({ ...change, action: z.literal("agreement"), agreement: CooperationAgreement }).strict(),
  z.object({ ...change, action: z.literal("task"), taskId: Id.optional(), title: text(200), responsibleParty: z.enum(["applicant", "operator"]), ownerName: text(160), dueAt: time, resources: text(2000), training: z.string().max(2000) }).strict(),
  z.object({ ...change, action: z.literal("task_progress"), taskId: Id, state: z.enum(["working", "completed"]), completionEvidence: z.string().max(2000), files: z.array(PortalMedia).max(20), delayReason: z.string().max(2000) }).strict(),
  z.object({ ...change, action: z.literal("feedback"), text: PortalNote }).strict(),
  z.object({ ...change, action: z.literal("reply"), feedbackId: Id, reply: PortalNote, resolved: z.boolean() }).strict(),
  z.object({ ...change, action: z.enum(["complete", "reopen", "withdraw"]) }).strict()
]);
export const PortalPageQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(), categoryId: Id.optional(), contentKind: ContentKind.optional(), state: z.string().max(40).optional(), enterpriseId: Id.optional(),
  cooperationType: z.enum(["logistics", "technology", "storage", "other"]).optional(), serviceType: z.enum(["transport", "storage", "insurance", "tracking", "consulting", "customs", "handling", "other"]).optional(),
  from: time.optional(), until: time.optional(), year: z.number().int().min(2000).max(2200).optional(), month: z.number().int().min(1).max(12).optional(), archive: z.boolean().default(false),
  sort: z.enum(["public", "latest", "popular", "interest"]).default("public"), windowDays: z.enum(["7", "30"]).default("7") }).strict();
export type PortalPageQuery = z.infer<typeof PortalPageQuery>;
export const PortalPage = z.object({ rows: z.array(PortalRecord), total: z.number().int().min(0) }).strict();
export const PortalReceipt = z.object({ domain: z.literal("portal"), operationId: Id, tenantId: PlatformId, enterpriseId: Id.nullable(), actorAudience: z.enum(["operator", "client"]), action: text(80),
  records: z.array(z.object({ kind: z.enum(["content", "category", "comment", "report", "preference", "cooperation", "website_channel"]), id: Id, revision: PortalRevision }).strict()).min(1).max(10),
  readCounted: z.boolean().optional() }).strict();
export type PortalReceipt = z.infer<typeof PortalReceipt>;
export const PortalReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: PortalReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const PORTAL_PERMISSIONS = ["portal:read", "portal:manage", "portal:review", "portal:publish", "portal-enterprise:manage", "portal-moderation:manage", "portal-cooperation:manage", "portal:self"] as const;
export type PortalPermission = typeof PORTAL_PERMISSIONS[number];
export const PortalRecordKind = z.enum(["content", "category", "comment", "report", "preference", "cooperation"]);
/** 显式公开投影不包含作者身份、审核意见、许可材料、客户名单、文件ID或原目标地址。 */
export const PublicPortalContent = z.object({ id: Id, revision: PortalRevision, categoryId: Id, categoryName: text(100), title: text(160), summary: text(1000), body: z.string().max(20000),
  contentKind: ContentKind, enterpriseId: Id.nullable(), sourceName: text(160), sourceObservedAt: time, publishedAt: time, originalPublishedAt: time,
  expiresAt: time.nullable(), archived: z.boolean(), priority: z.number(), commentsEnabled: z.boolean(),
  details: z.array(z.object({ label: text(100), value: z.string().max(8000) }).strict()),
  media: z.array(z.object({ kind: PortalMedia.shape.kind, caption: text(300), path: z.string().nullable() }).strict()),
  target: z.enum(["download", "external_link"]).nullable(), targetAvailable: z.boolean(), recommendation: z.string().max(300),
  opportunity: z.object({ deadline: time, requiredMaterials: z.array(text(200)) }).nullable(), serviceRequest: z.object({ routeId: z.enum(["transport-draft", "service-draft"]), enterpriseId: Id }).nullable()
}).strict();
export type PublicPortalContent = z.infer<typeof PublicPortalContent>;
export const PublicPortalPage = z.object({ rows: z.array(PublicPortalContent), total: z.number().int().min(0), ordering: z.enum(["public", "latest", "popular", "interest"]),
  window: z.object({ from: time, until: time, metric: z.literal("distinct_authenticated_readers") }).nullable() }).strict();
export const PublicPortalComments = z.array(z.object({ id: Id, revision: PortalRevision, parentId: Id.nullable(), body: text(2000), createdAt: time, author: z.string(), state: PortalComment.shape.state }).strict());
export const PublicPortalCategory = PortalCategory.pick({ id: true, name: true, contentKinds: true, order: true });
export const PublicPortalCategoryPage = z.object({ rows: z.array(PublicPortalCategory), total: z.number().int().min(0) }).strict();
export const PublicPortalSchedule = z.object({ id: Id, version: PortalRevision, enterpriseId: Id, enterpriseName: text(160), title: text(160), mode: z.enum(["road", "rail", "water", "air"]), code: text(120),
  from: z.object({ id: Id, version: PortalRevision, title: z.string() }), to: z.object({ id: Id, version: PortalRevision, title: z.string() }), departureAt: time, arrivalAt: time, cutoffAt: time.nullable(),
  movementState: z.enum(["planned", "delayed", "cancelled"]), capacities: z.array(z.object({ unit: z.string(), declared: z.string().nullable(), confirmed: z.string().nullable() })),
  capacityBasis: z.string(), source: z.object({ origin: z.string(), provider: z.string(), observedAt: time, confirmation: z.string(), connectionStatus: z.string() }),
  cargo: z.string(), dangerousGoods: z.string(), temperatureRequirements: z.string(), containerTypes: z.array(z.string()), maximumWeightTonnes: z.string().nullable(), maximumVolumeM3: z.string().nullable(),
  bookingAvailable: z.boolean(), booking: z.object({ routeId: z.literal("transport-booking-request"), params: z.object({ id: Id, version: z.string() }) }) }).strict();
export type PublicPortalSchedule = z.infer<typeof PublicPortalSchedule>;
export const PublicPortalSchedules = z.object({ rows: z.array(PublicPortalSchedule), total: z.number().int().min(0) }).strict();

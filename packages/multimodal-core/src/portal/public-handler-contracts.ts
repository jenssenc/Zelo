/** 七项匿名读取的同源、有界 JSON 合同候选；不登记服务、执行读取或授予身份。
 * 领域上限复用原 schema／投影；wire 上限来自固定公共 SDK 5a201ab1 的 public-schema。
 * 超界拒绝整个结果，不截断正文或集合。未锁定的来源边界见下方 gaps，不能当成业务门槛。 */
import { z } from "zod";
import { EnterpriseFields } from "../enterprise-contracts";
import { CargoLimits, ScheduleData, TransportCapacity, TransportQuantity, TransportQuery, TransportRecordSchema, TransportSource } from "../transport-resources/contracts";
import { PORTAL_PUBLIC_ARRAY_LIMIT, PublicWebsiteChannel, PortalCategory, PortalContentData, PortalContentFields, PortalPageQuery, PortalReference, PortalRevision,
  PublicPortalCategory, PublicPortalCategoryPage, PublicPortalComments, PublicPortalContent, PublicPortalPage,
  PublicPortalSchedule, PublicPortalSchedules } from "./contracts";
import { MULTIMODAL_PORTAL_PUBLIC_HTTP, PublicTrackingOutput, PublicTrackingQueryInput } from "./http";
export { MULTIMODAL_PORTAL_MEDIA_HTTP, MULTIMODAL_PORTAL_PUBLIC_HTTP, PublicTrackingOutput, PublicTrackingQueryInput, readPublicTrackingIn, portalHttpQuery } from "./http";

// 固定 SDK：assertPublicJsonSchema 的数组／文本上限；不是分类、评论或文本的领域配额。
const wireArrayMax = PORTAL_PUBLIC_ARRAY_LIMIT, wireTextMax = 100_000;
const id = PortalReference.shape.id.max(36); // 原 UUID 格式固定为 36 字符。
function numberMax(schema: z.ZodNumber): number {
  const maximum = schema._def.checks.find(check => check.kind === "max");
  if (!maximum || maximum.kind !== "max") throw new Error("原领域数值上限缺失");
  return maximum.value;
}
function arrayMax<T extends z.ZodTypeAny>(schema: z.ZodArray<T>): number {
  const maximum = schema._def.maxLength?.value;
  if (maximum === undefined) throw new Error("原领域集合上限缺失");
  return maximum;
}
const pageMax = numberMax(PortalPageQuery.shape.limit.removeDefault());
const schedulePageMax = numberMax(TransportQuery.shape.limit.removeDefault());
const mediaMax = arrayMax(PortalContentFields.shape.media);
const revisionTextMax = String(numberMax(PortalRevision)).length;
const mediaPathMax = `/public/portal/content/${"0".repeat(36)}/versions/${"9".repeat(revisionTextMax)}/media/${mediaMax - 1}`.length;
// TransportQuantity 原正则：最多 12 位整数＋小数点＋6 位小数，不归一或重算数量。
const quantity = TransportQuantity.max(12 + 1 + 6);
// total 是 COUNT 转出的 JSON number；只接可精确表达的非负整数，不把它当业务总量配额。
const total = PublicPortalPage.shape.total.max(Number.MAX_SAFE_INTEGER);
const opportunity = PortalContentData.options[4];
const targetAvailable = MULTIMODAL_PORTAL_PUBLIC_HTTP.target.response.options[1];

export const PortalPublicPageInput = PortalPageQuery.extend({
  categoryId: id.optional(), enterpriseId: id.optional(),
  from: PortalPageQuery.shape.from.unwrap().max(wireTextMax).optional(),
  until: PortalPageQuery.shape.until.unwrap().max(wireTextMax).optional()
});
export const PortalPublicDetailInput = PortalPageQuery.pick({ archive: true }).extend({ id, revision: PortalRevision.optional() });
export const PortalPublicCategoriesInput = z.object({}).strict();
export const PortalPublicCommentsInput = PortalReference.pick({ id: true }).extend({ id });
export const PortalPublicTargetInput = PortalReference.extend({ id });
export const PortalPublicSchedulesInput = TransportQuery.omit({ kind: true, state: true }).extend({
  enterpriseId: id.optional(), fromNodeId: id.optional(), toNodeId: id.optional(),
  fromTime: TransportQuery.shape.fromTime.unwrap().max(wireTextMax).optional(),
  toTime: TransportQuery.shape.toTime.unwrap().max(wireTextMax).optional()
});

const content = PublicPortalContent.extend({
  id, revision: PortalRevision, categoryId: id, enterpriseId: id.nullable(),
  // 当前 project 的 service 分支：6 个业务字段＋价格＋最多 4 个联系字段；其余分支更少。
  details: PublicPortalContent.shape.details.max(6 + 1 + 4),
  media: z.array(PublicPortalContent.shape.media.element.extend({
    path: PublicPortalContent.shape.media.element.shape.path.unwrap().max(mediaPathMax).nullable()
  })).max(mediaMax),
  priority: PortalContentFields.shape.priority,
  sourceObservedAt: PublicPortalContent.shape.sourceObservedAt.max(wireTextMax),
  publishedAt: PublicPortalContent.shape.publishedAt.max(wireTextMax),
  originalPublishedAt: PublicPortalContent.shape.originalPublishedAt.max(wireTextMax),
  expiresAt: PublicPortalContent.shape.expiresAt.unwrap().max(wireTextMax).nullable(),
  opportunity: PublicPortalContent.shape.opportunity.unwrap().extend({
    deadline: opportunity.shape.deadline.max(wireTextMax), requiredMaterials: opportunity.shape.materials
  }).strict().nullable(),
  serviceRequest: PublicPortalContent.shape.serviceRequest.unwrap().extend({ enterpriseId: id }).strict().nullable()
});
export const PortalPublicDetailOutput = content;
export const PortalPublicPageOutput = PublicPortalPage.extend({
  rows: z.array(content).max(pageMax), total,
  ordering: PublicPortalPage.shape.ordering.exclude(["interest"]),
  window: PublicPortalPage.shape.window.unwrap().extend({
    from: PublicPortalPage.shape.window.unwrap().shape.from.max(wireTextMax),
    until: PublicPortalPage.shape.window.unwrap().shape.until.max(wireTextMax)
  }).strict().nullable()
});
export const PortalPublicCategoriesOutput = PublicPortalCategoryPage.extend({
  rows: z.array(PublicPortalCategory.extend({ id, contentKinds: PortalCategory.shape.contentKinds })).max(wireArrayMax), total
});
export const PortalPublicCommentsOutput = z.array(PublicPortalComments.element.extend({
  id, revision: PortalRevision, parentId: id.nullable(),
  createdAt: PublicPortalComments.element.shape.createdAt.max(wireTextMax),
  // 匿名 commentsIn 只投影已批准评论，作者固定为“读者”；不携带本人待审评论或真实账号。
  author: z.literal("读者"),
  state: PublicPortalComments.element.shape.state.extract(["approved"])
})).max(wireArrayMax);
export const PortalPublicTargetOutput = z.discriminatedUnion("status", [
  MULTIMODAL_PORTAL_PUBLIC_HTTP.target.response.options[0],
  targetAvailable.extend({
    url: targetAvailable.shape.url.max(wireTextMax), provider: targetAvailable.shape.provider.max(wireTextMax),
    content: PortalReference.extend({ id })
  })
]);

const node = PublicPortalSchedule.shape.from.extend({ id, version: PortalRevision, title: TransportRecordSchema.shape.title }).strict();
const schedule = PublicPortalSchedule.extend({
  id, version: PortalRevision, enterpriseId: id, enterpriseName: EnterpriseFields.shape.legalName,
  title: TransportRecordSchema.shape.title, code: ScheduleData.shape.code, from: node,
  to: PublicPortalSchedule.shape.to.extend({ id, version: PortalRevision, title: TransportRecordSchema.shape.title }).strict(),
  departureAt: ScheduleData.shape.departureAt.max(wireTextMax), arrivalAt: ScheduleData.shape.arrivalAt.max(wireTextMax),
  cutoffAt: ScheduleData.shape.cutoffAt.unwrap().max(wireTextMax).nullable(),
  capacities: z.array(PublicPortalSchedule.shape.capacities.element.extend({
    unit: TransportCapacity.shape.unit, declared: quantity.nullable(), confirmed: quantity.nullable()
  }).strict()).max(arrayMax(ScheduleData.shape.capacities)),
  capacityBasis: ScheduleData.shape.capacityBasis,
  source: PublicPortalSchedule.shape.source.extend({
    origin: TransportSource.shape.origin, provider: TransportSource.shape.provider,
    observedAt: TransportSource.shape.observedAt.max(wireTextMax), confirmation: TransportSource.shape.confirmation,
    connectionStatus: TransportRecordSchema.shape.connectionStatus
  }).strict(),
  cargo: CargoLimits.shape.cargoDescription, dangerousGoods: CargoLimits.shape.dangerousGoods,
  temperatureRequirements: CargoLimits.shape.temperatureRequirements, containerTypes: CargoLimits.shape.containerTypes,
  maximumWeightTonnes: quantity.nullable(), maximumVolumeM3: quantity.nullable(),
  booking: PublicPortalSchedule.shape.booking.extend({
    params: PublicPortalSchedule.shape.booking.shape.params.extend({
      id, version: PublicPortalSchedule.shape.booking.shape.params.shape.version.max(revisionTextMax)
    }).strict()
  }).strict()
});
export const PortalPublicSchedulesOutput = PublicPortalSchedules.extend({ rows: z.array(schedule).max(schedulePageMax), total });

/** 只提供输入／输出 schema；原 CorePublicHandler 的 authorize/read 与同 Native 由根供给。 */
export const PORTAL_PUBLIC_HANDLER_CONTRACTS = {
  channel: { input: z.object({}).strict(), output: PublicWebsiteChannel },
  page: { input: PortalPublicPageInput, output: PortalPublicPageOutput },
  detail: { input: PortalPublicDetailInput, output: PortalPublicDetailOutput },
  categories: { input: PortalPublicCategoriesInput, output: PortalPublicCategoriesOutput },
  comments: { input: PortalPublicCommentsInput, output: PortalPublicCommentsOutput },
  target: { input: PortalPublicTargetInput, output: PortalPublicTargetOutput },
  schedules: { input: PortalPublicSchedulesInput, output: PortalPublicSchedulesOutput },
  tracking: { input: PublicTrackingQueryInput, output: PublicTrackingOutput }
} as const;

/** 有界声明通过不代表下列来源已具备领域门槛或宿主交付条件；根不得据此截断或补零。 */
export const PORTAL_PUBLIC_HANDLER_CONTRACT_GAPS = [
  { operations: ["page", "detail", "comments", "schedules"], source: "contracts.ts／transport-resources/contracts.ts 的 datetime",
    gap: "原 datetime 未限定字符串长度；本片只采用 SDK 100000 字符传输上限，不声明时间字段的领域长度或改写精度。" },
  { operations: ["page", "categories", "schedules"], source: "postgres.ts 的 Number(COUNT(*))",
    gap: "总数没有领域上限或源安全整数检查；本片只拒绝超出 JSON 精确整数范围的结果，根须核原计数，不以分页上限替代 total。" },
  { operations: ["categories", "comments"], source: "public.ts 的全分类循环／commentsIn 与 postgres.ts 的整批评论",
    gap: "原接口没有全集合上限或分页；1000 是 SDK 已有数组传输上限，超界整体拒绝，不能静默 slice 或冒称只剩1000条。" },
  { operations: ["target"], source: "PortalSources.targets.readIn",
    gap: "原返回 url／provider 未声明领域长度；100000 仅为 SDK 文本传输上限，不能套用内容稿 provider 160 作为该真实来源的上限。" },
  { operations: ["page", "detail", "categories", "comments", "target", "schedules"], source: "固定 SDK boundedPublicJson",
    gap: "schema 上限不保证整份结果满足1MiB／20000节点预算；根仍须用原检查器拒绝超界完整结果，不能截断正文、集合或伪造空成功。" }
] as const;

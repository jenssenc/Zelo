/** 客户关系的最小合同。主体只定位身份；名称/标签/经营阶段属于本客户关系，不共享其他关系资料。 */
import { z } from "zod";
import { CoreAiConversationBindingSchema } from "@rental-os/core-contracts/ai";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";

export const CrmPartyKindSchema = z.enum(["organization", "person"]);
export const CrmCustomerNameSchema = z.string().trim().min(1).max(160).regex(/^[^\u0000]*$/, "名称不能包含空字节");
export const CrmCustomerFieldsSchema = z.object({
  name: CrmCustomerNameSchema,
  sourceId: CrmIdSchema,
  lifecycle: z.enum(["prospect", "customer", "inactive"]),
  region: z.string().trim().max(120),
  industry: z.string().trim().max(120),
  tags: z.array(z.string().trim().min(1).max(40)).max(20)
}).strict();
export const CrmCustomerSchema = CrmCustomerFieldsSchema.extend({
  tenantId: CrmIdSchema, id: CrmIdSchema, partyId: CrmIdSchema, kind: CrmPartyKindSchema,
  ownerId: CrmMemberIdSchema, archived: z.boolean(), revision: CrmRevisionSchema,
  mergedIntoId: CrmIdSchema.optional(), mergedAt: z.string().datetime({ precision: 3 }).optional(),
  createdBy: CrmMemberIdSchema, updatedBy: CrmMemberIdSchema, createdAt: z.string().datetime(), updatedAt: z.string().datetime()
}).strict();
export type CrmCustomer = z.infer<typeof CrmCustomerSchema>;
// 续租准备只接受原版本和用户明确勾选的来源。日期字段由用户指定，不推定续租资格或应还日。
const renewalHash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const renewalTime = z.string().datetime({ precision: 3 });
export const CrmRenewalSelectionSchema = z.object({
  observationHash: renewalHash,
  orders: z.array(renewalHash).min(1).max(10),
  timeField: z.enum(["endAt", "effectiveEndAt", "carrierRentalDueAt"]),
  from: renewalTime, until: renewalTime,
}).strict();
export type CrmRenewalSelection = z.infer<typeof CrmRenewalSelectionSchema>;
export const CrmRenewalQuerySchema = z.object({
  expectedRevision: CrmRevisionSchema, selection: CrmRenewalSelectionSchema.optional(),
  // 仅用作销售助手当前授权的版本前提，不接收会话身份、角色或工具。
  configuration: CoreAiConversationBindingSchema.pick({ templateVersion: true, templateDigest: true, configurationRevision: true }).optional(),
}).strict();
export const CrmRenewalCheckSchema = CrmRenewalQuerySchema.required({ selection: true });
export type CrmRenewalCheck = z.infer<typeof CrmRenewalCheckSchema>;
export const CrmRenewalReferenceSchema = CrmRenewalCheckSchema.omit({ configuration: true }).extend({
  customerId: CrmIdSchema, operationId: CrmIdSchema.optional(),
});
export const CrmRenewalReviewSchema = z.object({
  customerId: CrmIdSchema, revision: CrmRevisionSchema, observedAt: renewalTime,
  observationHash: renewalHash, mappingCoverage: z.enum(["complete", "partial"]),
  orders: z.array(z.object({
    hash: renewalHash, workspaceId: z.string().min(1).max(191), orderId: z.string().min(1).max(191),
    revision: renewalTime, mappingRevision: CrmRevisionSchema, status: z.string().min(1).max(64),
    startAt: renewalTime.nullable(), actualRentalStartAt: renewalTime.nullable(), completedAt: renewalTime.nullable(),
    endAt: renewalTime.nullable(), effectiveEndAt: renewalTime.nullable(), carrierRentalDueAt: renewalTime.nullable(),
  }).strict()).max(10),
}).strict();
export type CrmRenewalReview = z.infer<typeof CrmRenewalReviewSchema>;
export const CrmPartySchema = z.object({ tenantId: CrmIdSchema, id: CrmIdSchema,
  kind: CrmPartyKindSchema, name: CrmCustomerNameSchema, revision: CrmRevisionSchema,
  mergedIntoId: CrmIdSchema.optional(), mergedAt: z.string().datetime({ precision: 3 }).optional(),
  createdBy: CrmMemberIdSchema, updatedBy: CrmMemberIdSchema, createdAt: z.string().datetime(), updatedAt: z.string().datetime() }).strict();
export type CrmParty = z.infer<typeof CrmPartySchema>;
// 创建负责人由当前有效CRM成员身份产生；不能通过客户端ownerId/tenantId绕过分派资格。
export const CreateCrmCustomerSchema = CrmCustomerFieldsSchema.extend({ operationId: CrmIdSchema, kind: CrmPartyKindSchema }).strict();
export const UpdateCrmCustomerSchema = CrmCustomerFieldsSchema.extend({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema }).strict();
export const CrmCustomerQuerySchema = z.object({
  search: z.string().trim().max(160).optional(),
  kind: CrmPartyKindSchema.optional(),
  lifecycle: z.enum(["prospect", "customer", "inactive"]).optional(),
  includeArchived: z.boolean().optional(),
  offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(30)
}).strict();
export type CrmCustomerQuery = z.infer<typeof CrmCustomerQuerySchema>;
export const CrmCustomerOptionsSchema = z.object({ sources: z.array(z.object({ id: CrmIdSchema, name: z.string().min(1).max(80) }).strict()).max(100) }).strict();
export const CrmCustomerPageSchema = z.object({ rows: z.array(CrmCustomerSchema).max(100),
  total: z.number().int().safe().nonnegative() }).strict();
export type CrmCustomerPage = z.infer<typeof CrmCustomerPageSchema>;
export const CrmCustomerReceiptSchema = z.object({ operationId: CrmIdSchema,
  action: z.enum(["created", "updated", "archived", "unarchived"]), customerId: CrmIdSchema, revision: CrmRevisionSchema }).strict();
export type CrmCustomerReceipt = z.infer<typeof CrmCustomerReceiptSchema>;
export const CrmCustomerReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmCustomerReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export type CrmCustomerReceiptLookup = z.infer<typeof CrmCustomerReceiptLookupSchema>;

export const CRM_CUSTOMER_PERMISSIONS = [
  { resource: "customer", action: "read", name: "读取获权 CRM 客户" },
  { resource: "customer", action: "create", name: "创建本人负责的 CRM 客户" },
  { resource: "customer", action: "update", name: "修改获权 CRM 客户资料" }
] as const;

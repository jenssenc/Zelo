/** 公共规则只登记原模板的有限委托；触达状态及邮件事实仍属于原run/intent/delivery。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { ScheduleCrmOutreachSchema, CrmOutreachRunViewSchema } from "./outreach-run-contracts";
import { CrmOutreachRelationSchema } from "./outreach-contracts";
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
export const CrmOutreachPublicRuleIdSchema = z.string().regex(/^rule_[a-f0-9-]{36}$(?![\s\S])/);
export const CrmOutreachAutomationInputSchema = ScheduleCrmOutreachSchema.omit({ operationId: true }).extend({
  name: z.string().trim().min(1).max(100), customerId: CrmIdSchema, authorizationId: CrmIdSchema
}).strict();
export type CrmOutreachAutomationInput = z.infer<typeof CrmOutreachAutomationInputSchema>;
export const PublishCrmOutreachRuleSchema = CrmOutreachAutomationInputSchema.extend({ operationId: CrmIdSchema }).strict();
export const CrmOutreachRuleRequestSchema = CrmOutreachAutomationInputSchema.extend({
  id: CrmOutreachPublicRuleIdSchema, ownerId: CrmMemberIdSchema, revision: CrmRevisionSchema,
  enabled: z.boolean(), publishedVersion: CrmRevisionSchema, publishedHash: hash,
  productionKey: hash, delegationHash: hash, createdAt: z.string().datetime({ precision: 3 }),
  updatedAt: z.string().datetime({ precision: 3 })
}).strict();
export type CrmOutreachRuleRequest = z.infer<typeof CrmOutreachRuleRequestSchema>;
export const CrmOutreachRuleViewSchema = z.object({
  rule: CrmOutreachRuleRequestSchema.omit({ productionKey: true, delegationHash: true }),
  run: CrmOutreachRunViewSchema.nullable(),
  ruleWorker: z.enum(["disabled", "stopped", "running"]),
  outreachWorker: z.enum(["disabled", "stopped", "running"]),
  source: z.enum(["current", "changed", "disabled"])
}).strict();
const cursor = z.object({ id: CrmOutreachPublicRuleIdSchema, createdAt: z.string().datetime({ precision: 3 }) }).strict();
export const CrmOutreachRuleQuerySchema = CrmOutreachRelationSchema.extend({ before: cursor.optional(),
  limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmOutreachRulePageSchema = z.object({ rows: z.array(CrmOutreachRuleViewSchema).max(30), next: cursor.nullable() }).strict();
export const CrmOutreachRuleReceiptSchema = z.object({ operationId: CrmIdSchema, ruleId: CrmOutreachPublicRuleIdSchema,
  revision: CrmRevisionSchema, action: z.enum(["published", "disabled"]) }).strict();
export type CrmOutreachRuleReceipt = z.infer<typeof CrmOutreachRuleReceiptSchema>;
export const CrmOutreachRuleReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmOutreachRuleReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const StopCrmOutreachRuleSchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  reason: z.string().trim().min(1).max(240), contactId: CrmIdSchema.optional() }).strict();

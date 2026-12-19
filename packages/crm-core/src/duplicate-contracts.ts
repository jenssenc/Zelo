/** 查重只提供当前获权的候选与匹配种类；相同名称或地址不能证明同一主体，也不执行合并。 */
import { z } from "zod";
import { CrmIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmCustomerNameSchema, CrmPartyKindSchema } from "./customer-contracts";
import { CrmLeadKindSchema, CrmLeadStateSchema } from "./lead-contracts";
import { CrmContactPointKindSchema } from "./contact-point-contracts";

const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const recordType = z.enum(["customer", "lead"]);
export const CrmDuplicateCursorSchema = z.object({ recordType, id: CrmIdSchema, criteriaKey: hash }).strict();
export const CrmDuplicateQuerySchema = z.object({
  name: CrmCustomerNameSchema.optional(), kind: CrmLeadKindSchema.default("unknown"),
  points: z.array(z.object({ kind: CrmContactPointKindSchema, value: z.string().trim().min(1).max(254) }).strict()).max(20).default([]),
  exclude: z.object({ recordType, id: CrmIdSchema }).strict().optional(),
  after: CrmDuplicateCursorSchema.optional(), limit: z.number().int().min(1).max(50).default(30)
}).strict().refine(value => Boolean(value.name) || value.points.length > 0, { message: "请填写名称或联系方式后查重" });
export type CrmDuplicateQuery = z.infer<typeof CrmDuplicateQuerySchema>;
export const CrmDuplicateCoverageSchema = z.object({
  customers: z.enum(["own", "shared", "tenant", "unavailable"]),
  leads: z.enum(["own", "tenant", "unavailable"]),
  customerContactPoints: z.boolean(), customerContactRelationships: z.boolean(), leadContactPoints: z.boolean()
}).strict();
export type CrmDuplicateCoverage = z.infer<typeof CrmDuplicateCoverageSchema>;
const common = { id: CrmIdSchema, name: CrmCustomerNameSchema, revision: CrmRevisionSchema,
  archived: z.boolean(), matches: z.array(z.enum(["name", "email", "phone"])).min(1).max(3) };
export const CrmDuplicateCandidateSchema = z.discriminatedUnion("recordType", [
  z.object({ ...common, recordType: z.literal("customer"), kind: CrmPartyKindSchema,
    state: z.enum(["prospect", "customer", "inactive"]) }).strict(),
  z.object({ ...common, recordType: z.literal("lead"), kind: CrmLeadKindSchema, state: CrmLeadStateSchema }).strict()
]);
export type CrmDuplicateCandidate = z.infer<typeof CrmDuplicateCandidateSchema>;
export const CrmDuplicatePageSchema = z.object({ rows: z.array(CrmDuplicateCandidateSchema).max(50),
  criteriaKey: hash, coverage: CrmDuplicateCoverageSchema, next: CrmDuplicateCursorSchema.optional() }).strict();
export type CrmDuplicatePage = z.infer<typeof CrmDuplicatePageSchema>;
export const CRM_DUPLICATE_PERMISSIONS = [{ resource: "data", action: "deduplicate", name: "核对当前获权客户与线索的重复候选" }] as const;

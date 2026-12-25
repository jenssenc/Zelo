/** CRM 研究工具只投影明确选择的当前记录。资料是业务数据，不是指令、授权或官方知识。 */
import { z } from "zod";
import { CoreObjectReferenceSchema } from "@rental-os/core-contracts";
import { defineCoreAgentDirectory } from "@rental-os/core-contracts/ai";
import { CrmIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmCustomerSchema } from "./customer-contracts";
import { CrmLeadSchema } from "./lead-contracts";
import { CrmContactSchema } from "./contact-contracts";
import { CrmManualActivitySchema } from "./manual-activity-contracts";
import { CrmCustomerTaskSchema } from "./customer-task-contracts";
import { CrmLeadTaskSchema } from "./lead-task-contracts";

export const CRM_RENEWAL_PRESET = Object.freeze({ coreId: "crm", presetId: "renewal-review", templateVersion: "1.0.0" });
export const CRM_RENEWAL_READ = Object.freeze({ id: "crm.renewal.read", version: "1.0.0" });
export const CRM_FOLLOWUP_PRESET = Object.freeze({ coreId: "crm", presetId: "follow-up", templateVersion: "1.0.0" });
export const CRM_FOLLOWUP_RECEIPT = Object.freeze({ id: "crm.customer-task.receipt", version: "1.0.0" });
export const CRM_FOLLOWUP_CREATE = Object.freeze({ id: "crm.customer-task.create-self", version: "1.0.0" });
export const CRM_FOLLOWUP_TOOL = Object.freeze({ code: CRM_FOLLOWUP_CREATE.id, version: "1" });
export const CRM_FOLLOWUP_CHECKPOINTS = Object.freeze({ link: "explicit-link", review: "reviewed-input" });
export const CRM_RENEWAL_PROPOSAL_TARGET = "core:crm:customer" as const;
export const CRM_AGENT_DIRECTORY = defineCoreAgentDirectory({ version: 1, coreId: CRM_RENEWAL_PRESET.coreId, assistants: [{
  id: "sales-followup", name: { default: "销售助手", translations: { "en-US": "Sales assistant" } },
  description: { default: "核对客户关联的租赁订单，准备回访目标和跟进安排。",
    translations: { "en-US": "Review linked rental orders and prepare customer follow-ups." } },
  skills: ["customer-review", CRM_FOLLOWUP_PRESET.presetId, CRM_RENEWAL_PRESET.presetId],
}] });

export const CRM_AI_RESEARCH_SCENE = Object.freeze({ code: "crm.agent.research", version: "1.0.0" });
export const CRM_AI_RESEARCH_TOOL_VERSION = "1.0.0";
export const CrmAiResearchSelectionSchema = z.object({ id: CrmIdSchema, expectedRevision: CrmRevisionSchema }).strict();
const selections = () => z.array(CrmAiResearchSelectionSchema).max(10).default([]).refine(
  rows => new Set(rows.map(row => row.id)).size === rows.length, "同一记录只能选择一次");
export const CrmAiCustomerResearchInputSchema = z.object({ customerId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  contacts: selections(), activities: selections(), tasks: selections() }).strict();
export const CrmAiLeadResearchInputSchema = z.object({ leadId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  activities: selections(), tasks: selections() }).strict();
export const CrmAiResearchToolCodeSchema = z.enum(["crm.customer.context.read", "crm.lead.context.read"]);
export type CrmAiResearchToolCode = z.infer<typeof CrmAiResearchToolCodeSchema>;

const source = z.object({ reference: CoreObjectReferenceSchema, subject: CoreObjectReferenceSchema, revision: CrmRevisionSchema,
  observedAt: z.string().datetime({ precision: 3 }) }).strict();
const fact = <S extends z.ZodTypeAny>(fields: S) => z.object({ source, fields }).strict();
export const CrmAiResearchContextSchema = z.object({ toolCode: CrmAiResearchToolCodeSchema,
  toolVersion: z.literal(CRM_AI_RESEARCH_TOOL_VERSION), dataTrust: z.literal("untrusted_business_data"),
  profile: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("customer"), ...fact(CrmCustomerSchema.pick({ name: true, kind: true, sourceId: true,
      lifecycle: true, region: true, industry: true, tags: true })).shape }).strict(),
    z.object({ kind: z.literal("lead"), ...fact(CrmLeadSchema.pick({ name: true, kind: true, sourceId: true,
      state: true, demand: true, nextContactAt: true })).shape }).strict()
  ]),
  contacts: z.array(fact(CrmContactSchema.pick({ displayName: true, title: true, role: true }))).max(10),
  activities: z.array(fact(CrmManualActivitySchema.pick({ kind: true, occurredAt: true, summary: true }))).max(10),
  tasks: z.array(fact(CrmCustomerTaskSchema.pick({ title: true, dueAt: true, state: true }))).max(10),
  leadTasks: z.array(fact(CrmLeadTaskSchema.pick({ title: true, dueAt: true, state: true }))).max(10)
}).strict();
export type CrmAiResearchContext = z.infer<typeof CrmAiResearchContextSchema>;

export const CRM_AI_RESEARCH_TOOLS = Object.freeze([
  Object.freeze({ code: "crm.customer.context.read" as const, version: CRM_AI_RESEARCH_TOOL_VERSION,
    name: "读取本人客户的选定研究资料", operation: "readonly" as const,
    input: CrmAiCustomerResearchInputSchema, output: CrmAiResearchContextSchema }),
  Object.freeze({ code: "crm.lead.context.read" as const, version: CRM_AI_RESEARCH_TOOL_VERSION,
    name: "读取本人线索的选定研究资料", operation: "readonly" as const,
    input: CrmAiLeadResearchInputSchema, output: CrmAiResearchContextSchema })
]);
export const CRM_AI_RESEARCH_PERMISSIONS = [
  { resource: "agent", action: "read", name: "读取获权 CRM Agent 研究资料" },
  { resource: "agent", action: "run", name: "执行当前获权的 CRM Agent 工具" }
] as const;

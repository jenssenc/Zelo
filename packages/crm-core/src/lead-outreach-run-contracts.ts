/** 线索有限序列保留线索主关联；排期、步骤、租约和原收据复用客户同一执行账。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { ScheduleCrmOutreachSchema, ControlCrmOutreachRunSchema, CrmOutreachRunSchema,
  CrmOutreachRunViewSchema, CrmOutreachRunQuerySchema, CrmOutreachRunPageSchema } from "./outreach-run-contracts";

export const ScheduleCrmLeadOutreachSchema = ScheduleCrmOutreachSchema.omit({ contactId: true }).strict();
export const ControlCrmLeadOutreachRunSchema = ControlCrmOutreachRunSchema.omit({ contactId: true }).strict();
export const CrmLeadOutreachRunSchema = CrmOutreachRunSchema.omit({ customerId: true, contactId: true }).extend({ leadId: CrmIdSchema }).strict();
export type CrmLeadOutreachRun = z.infer<typeof CrmLeadOutreachRunSchema>;
export const CrmLeadOutreachRunViewSchema = CrmOutreachRunViewSchema.omit({ customerId: true, contactId: true }).extend({ leadId: CrmIdSchema }).strict();
export const CrmLeadOutreachRunQuerySchema = CrmOutreachRunQuerySchema.omit({ contactId: true }).strict();
export const CrmLeadOutreachRunPageSchema = CrmOutreachRunPageSchema.extend({ rows: z.array(CrmLeadOutreachRunViewSchema).max(30) }).strict();
export const CrmAnyOutreachRunSchema = z.union([CrmOutreachRunSchema, CrmLeadOutreachRunSchema]);
export type CrmAnyOutreachRun = z.infer<typeof CrmAnyOutreachRunSchema>;
export type CrmOutreachRunScope = { customerId: string; contactId?: string } | { leadId: string };
export const sameCrmOutreachRunScope = (left: CrmOutreachRunScope, right: CrmOutreachRunScope) => "leadId" in left
  ? "leadId" in right && left.leadId === right.leadId
  : "customerId" in right && left.customerId === right.customerId && left.contactId === right.contactId;

/** 线索模板保留线索主关联，发布/额度/收据沿原触达模板合同；不把未转化线索伪装成客户。 */
import { z } from "zod";
import { CrmIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmLeadSchema } from "./lead-contracts";
import { CreateCrmOutreachTemplateSchema, CrmOutreachTemplateDefinitionSchema, CrmOutreachTemplateSchema,
  DecideCrmOutreachTemplateSchema, UseCrmOutreachTemplateSchema, CrmOutreachTemplateReceiptSchema,
  CrmOutreachTemplateQuerySchema, CrmOutreachTemplatePageSchema, CrmOutreachTemplatePreviewSchema,
  CrmOutreachTemplateDetailSchema } from "./outreach-template-contracts";

export const CrmLeadOutreachTemplateVariablesSchema = z.object({ leadName: CrmLeadSchema.shape.name }).strict();
export const CreateCrmLeadOutreachTemplateSchema = CreateCrmOutreachTemplateSchema.omit({ contactId: true, expectedCustomerRevision: true })
  .extend({ expectedLeadRevision: CrmRevisionSchema }).strict();
export const PreviewCrmLeadOutreachTemplateSchema = CreateCrmLeadOutreachTemplateSchema.omit({ operationId: true }).strict();
export const CrmLeadOutreachTemplateDefinitionSchema = CrmOutreachTemplateDefinitionSchema.omit({ customerId: true,
  contactId: true, customerRevision: true, contactRevision: true, template: true }).extend({
  leadId: CrmIdSchema, leadRevision: CrmRevisionSchema,
  template: CrmOutreachTemplateDefinitionSchema.shape.template.extend({ variables: CrmLeadOutreachTemplateVariablesSchema }).strict()
}).strict();
export type CrmLeadOutreachTemplateDefinition = z.infer<typeof CrmLeadOutreachTemplateDefinitionSchema>;
export const CrmLeadOutreachTemplateSchema = CrmOutreachTemplateSchema.extend({ definition: CrmLeadOutreachTemplateDefinitionSchema }).strict();
export type CrmLeadOutreachTemplate = z.infer<typeof CrmLeadOutreachTemplateSchema>;
export const DecideCrmLeadOutreachTemplateSchema = DecideCrmOutreachTemplateSchema.omit({ contactId: true }).strict();
export const UseCrmLeadOutreachTemplateSchema = UseCrmOutreachTemplateSchema.omit({ contactId: true }).strict();
export const CrmLeadOutreachTemplateReceiptSchema = CrmOutreachTemplateReceiptSchema.omit({ customerId: true, contactId: true })
  .extend({ leadId: CrmIdSchema }).strict();
export type CrmLeadOutreachTemplateReceipt = z.infer<typeof CrmLeadOutreachTemplateReceiptSchema>;
export const CrmLeadOutreachTemplateReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmLeadOutreachTemplateReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmLeadOutreachTemplateQuerySchema = CrmOutreachTemplateQuerySchema.omit({ contactId: true }).strict();
export type CrmLeadOutreachTemplateQuery = z.infer<typeof CrmLeadOutreachTemplateQuerySchema>;
export const CrmLeadOutreachTemplatePageSchema = CrmOutreachTemplatePageSchema;
export const CrmLeadOutreachTemplatePreviewSchema = CrmOutreachTemplatePreviewSchema.extend({ variables: CrmLeadOutreachTemplateVariablesSchema }).strict();
export const CrmLeadOutreachTemplateDetailSchema = CrmOutreachTemplateDetailSchema.extend({ authorization: CrmLeadOutreachTemplateSchema }).strict();

// 原账内明确二选一；原客户公开schema和JSON不增加空的线索字段。
export const CrmAnyOutreachTemplateSchema = z.union([CrmOutreachTemplateSchema, CrmLeadOutreachTemplateSchema]);
export const CrmAnyOutreachTemplateReceiptSchema = z.union([CrmOutreachTemplateReceiptSchema, CrmLeadOutreachTemplateReceiptSchema]);
export type CrmAnyOutreachTemplate = z.infer<typeof CrmAnyOutreachTemplateSchema>;
export type CrmAnyOutreachTemplateReceipt = z.infer<typeof CrmAnyOutreachTemplateReceiptSchema>;

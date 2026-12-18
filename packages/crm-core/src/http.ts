/** HTTP 政策、Nest 入口和 OpenAPI 共用本表；配置用途在 HTTP 中仍属 business。 */
import { z } from "zod";
import { CoreHttpContributionSchema, type CoreHttpContribution } from "@rental-os/core-contracts";
import { CRM_CORE_ID, CRM_CORE_VERSION, CrmIdSchema, CrmConfigurationSchema, CrmReceiptLookupSchema,
  CrmSettingsReceiptSchema, UpdateCrmSettingsSchema, PublishCrmPipelineSchema, CrmPipelineHistoryQuerySchema, CrmPipelineHistorySchema } from "./contracts";
import { CRM_CUSTOMER_HTTP } from "./customer-http";
import { CRM_CUSTOMER_ACCESS_HTTP } from "./customer-access-http";
import { CRM_OPPORTUNITY_HTTP } from "./opportunity-http";
import { CRM_CONTACT_HTTP } from "./contact-http";
import { CRM_CONTACT_POINT_HTTP } from "./contact-point-http";
import { CRM_ATTACHMENT_HTTP } from "./attachment-http";
import { CRM_MANUAL_ACTIVITY_HTTP } from "./manual-activity-http";
import { CRM_CUSTOMER_TASK_HTTP } from "./customer-task-http";
import { CRM_CUSTOMER_HISTORY_HTTP } from "./customer-history-http";
import { CRM_TASK_REMINDER_HTTP } from "./task-reminder-http";
import { CRM_CUSTOMER_HANDOFF_HTTP } from "./customer-handoff-http";
import { CRM_LEAD_HTTP } from "./lead-http";
import { CRM_LEAD_CONTACT_POINT_HTTP } from "./lead-contact-point-http";
import { CRM_LEAD_CONVERSION_HTTP } from "./lead-conversion-http";
import { CRM_LEAD_TASK_HTTP } from "./lead-task-http";
import { CRM_TIMELINE_HTTP } from "./timeline-http";
import { CRM_LEAD_RECORD_HTTP } from "./lead-record-http";
import { CRM_DUPLICATE_HTTP } from "./duplicate-http";
import { CRM_IMPORT_HTTP } from "./import-http";
import { CRM_EXPORT_HTTP } from "./export-http";
import { CRM_CUSTOMER_MERGE_HTTP } from "./customer-merge-http";
import { CRM_CUSTOMER_ARCHIVE_HTTP } from "./customer-archive-http";
import { CRM_AUTOMATION_HTTP } from "./automation-http";
import { CRM_OUTREACH_HTTP } from "./outreach-http";
import { CRM_LEAD_OUTREACH_HTTP } from "./lead-outreach-http";
import { CRM_LEAD_OUTREACH_DELIVERY_HTTP } from "./lead-outreach-delivery-http";
import { CRM_OUTREACH_DELIVERY_HTTP } from "./outreach-delivery-http";
import { CRM_OUTREACH_TEMPLATE_HTTP } from "./outreach-template-http";
import { CRM_LEAD_OUTREACH_TEMPLATE_HTTP } from "./lead-outreach-template-http";
import { CRM_OUTREACH_RUN_HTTP } from "./outreach-run-http";
import { CRM_LEAD_OUTREACH_RUN_HTTP } from "./lead-outreach-run-http";
import { CRM_SEGMENT_HTTP } from "./segment-http";
import { CRM_AGENT_GOAL_HTTP } from "./agent-goal-http";
import { CRM_MAINTENANCE_HTTP } from "./maintenance-http";
import { CRM_OUTREACH_AUTOMATION_HTTP } from "./outreach-automation-http";
import { CRM_OUTREACH_FEEDBACK_HTTP } from "./outreach-feedback-http";
import { CRM_LEAD_OUTREACH_FEEDBACK_HTTP } from "./lead-outreach-feedback-http";
import { CRM_ACQUISITION_HTTP } from "./acquisition-http";
import { CRM_ACQUISITION_DISCOVERY_HTTP } from "./acquisition-discovery-http";
export const CRM_HTTP_BASE = "cores/crm";
export const CrmErrorBodySchema = z.object({ code: z.string(), message: z.string() }).strict();
const CRM_SETTINGS_HTTP = {
settings: { method: "GET", path: "settings", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "读取 CRM 配置和当前销售流程版本", response: CrmConfigurationSchema },
updateSettings: { method: "POST", path: "settings", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "按修订更新 CRM 配置", body: UpdateCrmSettingsSchema, response: CrmSettingsReceiptSchema },
publishPipeline: { method: "POST", path: "settings/pipeline/publish", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "按当前修订发布新的销售流程版本", body: PublishCrmPipelineSchema, response: CrmSettingsReceiptSchema },
pipelineHistory: { method: "POST", path: "settings/pipeline/history", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "读取当前和历史销售流程版本", body: CrmPipelineHistoryQuerySchema, response: CrmPipelineHistorySchema },
receipt: { method: "GET", path: "operations/:operationId", resource: "settings", permission: "manage", purpose: "original_receipt", startsNewBusiness: false,
    summary: "核对本人原配置操作", params: z.object({ operationId: CrmIdSchema }).strict(), response: CrmReceiptLookupSchema }
} as const;
export const CRM_HTTP: typeof CRM_SETTINGS_HTTP & typeof CRM_SEGMENT_HTTP & typeof CRM_AGENT_GOAL_HTTP & typeof CRM_MAINTENANCE_HTTP & typeof CRM_LEAD_OUTREACH_RUN_HTTP & typeof CRM_LEAD_OUTREACH_TEMPLATE_HTTP & typeof CRM_LEAD_OUTREACH_FEEDBACK_HTTP & typeof CRM_ACQUISITION_HTTP & typeof CRM_ACQUISITION_DISCOVERY_HTTP & typeof CRM_CUSTOMER_HTTP & typeof CRM_CUSTOMER_ACCESS_HTTP & typeof CRM_CONTACT_HTTP & typeof CRM_CONTACT_POINT_HTTP & typeof CRM_ATTACHMENT_HTTP & typeof CRM_TIMELINE_HTTP & typeof CRM_OPPORTUNITY_HTTP & typeof CRM_MANUAL_ACTIVITY_HTTP & typeof CRM_CUSTOMER_TASK_HTTP & typeof CRM_CUSTOMER_HISTORY_HTTP & typeof CRM_TASK_REMINDER_HTTP & typeof CRM_CUSTOMER_HANDOFF_HTTP & typeof CRM_LEAD_HTTP & typeof CRM_LEAD_CONTACT_POINT_HTTP & typeof CRM_LEAD_CONVERSION_HTTP & typeof CRM_LEAD_TASK_HTTP & typeof CRM_LEAD_RECORD_HTTP & typeof CRM_DUPLICATE_HTTP & typeof CRM_IMPORT_HTTP & typeof CRM_EXPORT_HTTP & typeof CRM_CUSTOMER_MERGE_HTTP & typeof CRM_CUSTOMER_ARCHIVE_HTTP & typeof CRM_AUTOMATION_HTTP & typeof CRM_OUTREACH_HTTP & typeof CRM_LEAD_OUTREACH_HTTP & typeof CRM_LEAD_OUTREACH_DELIVERY_HTTP & typeof CRM_OUTREACH_DELIVERY_HTTP & typeof CRM_OUTREACH_TEMPLATE_HTTP & typeof CRM_OUTREACH_RUN_HTTP & typeof CRM_OUTREACH_AUTOMATION_HTTP & typeof CRM_OUTREACH_FEEDBACK_HTTP = {
  ...CRM_SEGMENT_HTTP,
  ...CRM_AGENT_GOAL_HTTP,
  ...CRM_MAINTENANCE_HTTP,
  ...CRM_LEAD_OUTREACH_RUN_HTTP,
  ...CRM_LEAD_OUTREACH_TEMPLATE_HTTP,
  ...CRM_LEAD_OUTREACH_FEEDBACK_HTTP,
  ...CRM_ACQUISITION_HTTP,
  ...CRM_ACQUISITION_DISCOVERY_HTTP,
  settings: { method: "GET", path: "settings", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "读取 CRM 配置和当前销售流程版本", response: CrmConfigurationSchema },
  updateSettings: { method: "POST", path: "settings", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "按修订更新 CRM 配置", body: UpdateCrmSettingsSchema, response: CrmSettingsReceiptSchema },
  publishPipeline: { method: "POST", path: "settings/pipeline/publish", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "按当前修订发布新的销售流程版本", body: PublishCrmPipelineSchema, response: CrmSettingsReceiptSchema },
  pipelineHistory: { method: "POST", path: "settings/pipeline/history", resource: "settings", permission: "manage", purpose: "business", startsNewBusiness: false,
    summary: "读取当前和历史销售流程版本", body: CrmPipelineHistoryQuerySchema, response: CrmPipelineHistorySchema },
  receipt: { method: "GET", path: "operations/:operationId", resource: "settings", permission: "manage", purpose: "original_receipt", startsNewBusiness: false,
    summary: "核对本人原配置操作", params: z.object({ operationId: CrmIdSchema }).strict(), response: CrmReceiptLookupSchema },
  ...CRM_CUSTOMER_HTTP, ...CRM_CUSTOMER_ACCESS_HTTP, ...CRM_CONTACT_HTTP, ...CRM_CONTACT_POINT_HTTP, ...CRM_ATTACHMENT_HTTP, ...CRM_TIMELINE_HTTP,
  ...CRM_OPPORTUNITY_HTTP, ...CRM_MANUAL_ACTIVITY_HTTP, ...CRM_CUSTOMER_TASK_HTTP, ...CRM_CUSTOMER_HISTORY_HTTP, ...CRM_TASK_REMINDER_HTTP,
  ...CRM_CUSTOMER_HANDOFF_HTTP, ...CRM_LEAD_HTTP, ...CRM_LEAD_CONTACT_POINT_HTTP, ...CRM_LEAD_CONVERSION_HTTP, ...CRM_LEAD_TASK_HTTP, ...CRM_LEAD_RECORD_HTTP, ...CRM_DUPLICATE_HTTP, ...CRM_IMPORT_HTTP, ...CRM_EXPORT_HTTP, ...CRM_CUSTOMER_MERGE_HTTP, ...CRM_CUSTOMER_ARCHIVE_HTTP, ...CRM_AUTOMATION_HTTP, ...CRM_OUTREACH_HTTP, ...CRM_LEAD_OUTREACH_HTTP, ...CRM_LEAD_OUTREACH_DELIVERY_HTTP, ...CRM_OUTREACH_DELIVERY_HTTP, ...CRM_OUTREACH_TEMPLATE_HTTP, ...CRM_OUTREACH_RUN_HTTP, ...CRM_OUTREACH_AUTOMATION_HTTP, ...CRM_OUTREACH_FEEDBACK_HTTP
} as const;
export const crmHttpActionId = (action: keyof typeof CRM_HTTP) => action.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
export function createCrmHttpContribution(): CoreHttpContribution {
  return CoreHttpContributionSchema.parse({ coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION,
    routes: Object.entries(CRM_HTTP).map(([id, route]) => ({ id: crmHttpActionId(id as keyof typeof CRM_HTTP), method: route.method, path: `/${route.path}`,
      audiences: ["operator"], permissions: [{ resource: route.resource, action: route.permission }],
      purpose: route.purpose, startsNewBusiness: route.startsNewBusiness })) });
}

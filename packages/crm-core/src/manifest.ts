/** 来源在发行时注入真实固定提交；清单只声明本包已提供的入口及权限。 */
import { CoreManifestSchema, type CoreManifest } from "@rental-os/core-contracts";
import { CRM_CORE_ID, CRM_CORE_VERSION, CRM_DATA_VERSION, CRM_DATA_READABLE } from "./contracts";
import { CRM_CUSTOMER_PERMISSIONS } from "./customer-contracts";
import { CRM_CUSTOMER_ARCHIVE_PERMISSIONS } from "./customer-archive-contracts";
import { CRM_CUSTOMER_ACCESS_PERMISSIONS } from "./customer-access-contracts";
import { CRM_OPPORTUNITY_PERMISSIONS } from "./opportunity-contracts";
import { CRM_CONTACT_PERMISSIONS } from "./contact-contracts";
import { CRM_CONTACT_POINT_PERMISSIONS } from "./contact-point-contracts";
import { CRM_ATTACHMENT_PERMISSIONS } from "./attachment-contracts";
import { CRM_MANUAL_ACTIVITY_PERMISSIONS } from "./manual-activity-contracts";
import { CRM_CUSTOMER_TASK_PERMISSIONS } from "./customer-task-contracts";
import { CRM_CUSTOMER_HANDOFF_PERMISSIONS } from "./customer-handoff-contracts";
import { CRM_LEAD_PERMISSIONS } from "./lead-contracts";
import { CRM_LEAD_CONTACT_POINT_PERMISSIONS } from "./lead-contact-point-contracts";
import { CRM_TIMELINE_PERMISSIONS } from "./timeline-contracts";
import { CRM_DUPLICATE_PERMISSIONS } from "./duplicate-contracts";
import { CRM_IMPORT_PERMISSIONS } from "./import-contracts";
import { CRM_EXPORT_PERMISSIONS } from "./export-contracts";
import { CRM_CUSTOMER_MERGE_PERMISSIONS } from "./customer-merge-contracts";
import { CRM_AUTOMATION_PERMISSIONS } from "./automation-contracts";
import { CRM_OUTREACH_PERMISSIONS } from "./outreach-contracts";
import { CRM_OUTREACH_DELIVERY_PERMISSIONS } from "./outreach-delivery-contracts";
import { CRM_OUTREACH_TEMPLATE_PERMISSIONS } from "./outreach-template-contracts";
import { CRM_OUTREACH_RUN_PERMISSIONS } from "./outreach-run-contracts";
import { CRM_OUTREACH_FEEDBACK_PERMISSIONS } from "./outreach-feedback-contracts";
import { CRM_ACQUISITION_PERMISSIONS } from "./acquisition-contracts";
import { CRM_SEGMENT_PERMISSIONS } from "./segment-contracts";
import { CRM_MAINTENANCE_PERMISSIONS } from "./maintenance-contracts";
import { CRM_AI_RESEARCH_PERMISSIONS } from "./ai-research-contracts";
import { CRM_AGENT_GOAL_PERMISSIONS } from "./agent-goal-contracts";
// PG17 从核定完整结构开始一条新链；原 56 份迁移保留在固定来源提交。
export const CRM_MIGRATIONS = [
  { id: "crm.pg17-initial", file: "migrations/001-crm-pg17.sql", sha256: "e603698efb9cd71bf6da0d1f4ca822acee8233827049a67f329eacdb712b42a0" }
];
const modules = ["agent-step-native", "agent-run-contracts", "agent-run-native", "agent-task-contracts", "agent-task-native", "agent-goal-boundary", "agent-goal-contracts", "agent-goal-platform", "agent-goal-postgres", "agent-goal-service", "agent-goal-http", "contracts", "contract-values", "ports", "service", "server", "manifest", "http", "nest", "openapi", "postgres", "platform-host", "package", "metadata",
  "ai", "ai-research-contracts", "ai-research-input", "ai-research-postgres", "ai-research-native", "ai-research-platform",
  "maintenance-contracts", "maintenance-platform", "maintenance-evaluation", "maintenance-postgres", "maintenance-service", "maintenance-http", "maintenance-automation", "maintenance-definition",
  "maintenance-actions", "maintenance-effect-postgres", "maintenance-action-observation",
  "maintenance-date-merge", "maintenance-merge-origin",
  "maintenance-control-postgres",
  "segment-contracts", "segment-platform", "segment-evaluation", "segment-postgres", "segment-service", "segment-http", "segment-automation", "segment-automation-definition",
  "acquisition-discovery-contracts", "acquisition-discovery-source", "acquisition-discovery-postgres", "acquisition-discovery-service", "acquisition-discovery-http",
  "acquisition-admission-contracts", "acquisition-admission-postgres", "acquisition-lead-participant", "acquisition-contracts", "acquisition-platform", "acquisition-assessment", "acquisition-scoring", "acquisition-service", "acquisition-postgres", "acquisition-http",
  "events", "automation", "automation-definition", "automation-platform", "automation-contracts", "automation-rule-service", "automation-execution-service", "automation-http",
  "outreach-contracts", "outreach-service", "outreach-platform", "outreach-postgres", "outreach-http",
  "lead-outreach-contracts", "lead-outreach-service", "lead-outreach-postgres", "lead-outreach-http",
  "lead-outreach-delivery-contracts", "lead-outreach-delivery-service", "lead-outreach-delivery-postgres", "lead-outreach-delivery-http", "outreach-dispatch", "outreach-dispatch-postgres",
  "outreach-delivery-contracts", "outreach-delivery-service", "outreach-delivery-postgres", "outreach-delivery-http", "outreach-smtp",
  "outreach-template-contracts", "outreach-template-service", "outreach-template-observation", "outreach-template-postgres", "outreach-template-http", "outreach-template-ledger",
  "lead-outreach-template-contracts", "lead-outreach-template-service", "lead-outreach-template-postgres", "lead-outreach-template-http",
  "outreach-run-contracts", "outreach-run-service", "outreach-run-platform", "outreach-run-postgres", "outreach-run-observation", "outreach-run-http",
  "lead-outreach-run-contracts", "lead-outreach-run-service", "lead-outreach-run-http", "outreach-run-control",
  "outreach-feedback-pending-contracts", "outreach-feedback-pending-postgres",
  "outreach-feedback-contracts", "outreach-feedback-service", "outreach-feedback-platform", "outreach-feedback-postgres", "outreach-feedback-observation", "outreach-feedback-http",
  "lead-outreach-feedback-contracts", "lead-outreach-feedback-http",
  "outreach-run-schedule", "outreach-automation", "outreach-automation-contracts", "outreach-automation-definition", "outreach-automation-postgres",
  "outreach-automation-service", "outreach-automation-observation", "outreach-automation-http",
  "customer-contracts", "customer-ports", "customer-service", "customer-http", "customer-platform", "customer-postgres",
  "customer-access-contracts", "customer-access-service", "customer-access-http",
  "customer-handoff-contracts", "customer-handoff-service", "customer-handoff-postgres", "customer-handoff-http", "opportunity-customer-access",
  "lead-contracts", "lead-ports", "lead-service", "lead-platform", "lead-postgres", "lead-http",
  "lead-contact-point-contracts", "lead-contact-point-service", "lead-contact-point-postgres", "lead-contact-point-http", "contact-destination-postgres",
  "lead-task-contracts", "lead-task-service", "lead-task-postgres", "lead-task-http",
  "lead-record-contracts", "lead-record-postgres", "lead-record-service", "lead-record-http",
  "duplicate-contracts", "duplicate-service", "duplicate-postgres", "duplicate-platform", "duplicate-http",
  "import-contracts", "import-csv", "import-platform", "import-postgres", "import-preview", "import-service", "import-runtime", "import-http",
  "import-execution-contracts", "import-execution-postgres", "import-execution-platform", "import-execution-service",
  "import-revision-contracts", "import-revision-postgres", "import-revision-service",
  "export-contracts", "export-csv", "export-platform", "export-source-postgres", "export-postgres", "export-service", "export-runtime", "export-http",
  "customer-merge-contracts", "customer-merge-platform", "customer-merge-postgres", "customer-merge-commit-postgres", "customer-merge-location", "customer-merge-service", "customer-merge-http",
  "customer-archive-contracts", "customer-archive-service", "customer-archive-postgres", "customer-archive-http", "record-archive-dependencies",
  "opportunity-contracts", "opportunity-task-contracts", "opportunity-task-postgres", "opportunity-service", "opportunity-postgres", "opportunity-http",
  "contact-contracts", "contact-service", "contact-http", "contact-postgres",
  "contact-point-contracts", "contact-point-service", "contact-point-http", "contact-point-postgres",
  "attachment-contracts", "attachment-http", "attachment-runtime",
  "timeline-contracts", "timeline-service", "timeline-postgres", "timeline-platform", "timeline-http", "manual-activity-contracts", "manual-activity-service", "manual-activity-postgres", "manual-activity-http",
  "customer-task-contracts", "customer-task-service", "customer-task-postgres", "customer-task-http",
  "task-reminder-schedule", "task-reminder-postgres", "task-reminder-contracts", "task-reminder-http",
  "customer-history-contracts", "customer-history-service", "customer-history-postgres", "customer-history-http",
  "lead-conversion-contracts", "lead-conversion-service", "lead-conversion-postgres", "lead-conversion-http", "data-plan", "platform-data-port", "collaboration", "collaboration-services",
  "customer-collaboration", "renewal-reads", "renewal-task"];
export function createCrmManifest(source: CoreManifest["source"]): CoreManifest {
  return CoreManifestSchema.parse({
    manifestVersion: 1, id: CRM_CORE_ID, name: "销售 CRM", description: "独立销售 CRM Core：客户、企业联系人与原服务跟进",
    author: "Zelo contributors", version: CRM_CORE_VERSION, source, license: "MIT",
    compatibility: { platform: { minInclusive: "0.3.0", maxExclusive: "0.4.0" },
      contract: { minInclusive: "0.1.1", maxExclusive: "0.2.0" } },
    runtime: { node: { minInclusive: "22.12.0", maxExclusive: "25.0.0" } },
    entries: { server: "dist/index.js", admin: "admin/index.tsx", openapi: "openapi.json", ai: "dist/ai.js", events: "dist/events.js", jobs: "dist/automation.js" },
    permissions: [{ resource: "settings", action: "manage", name: "管理 CRM 业务配置" }, ...CRM_CUSTOMER_PERMISSIONS, ...CRM_AI_RESEARCH_PERMISSIONS, ...CRM_AGENT_GOAL_PERMISSIONS,
      ...CRM_CUSTOMER_ACCESS_PERMISSIONS, ...CRM_CUSTOMER_ARCHIVE_PERMISSIONS, ...CRM_CONTACT_PERMISSIONS, ...CRM_CONTACT_POINT_PERMISSIONS,
      ...CRM_ATTACHMENT_PERMISSIONS, ...CRM_TIMELINE_PERMISSIONS, ...CRM_MANUAL_ACTIVITY_PERMISSIONS, ...CRM_CUSTOMER_TASK_PERMISSIONS, ...CRM_SEGMENT_PERMISSIONS, ...CRM_MAINTENANCE_PERMISSIONS,
      ...CRM_CUSTOMER_HANDOFF_PERMISSIONS, ...CRM_OPPORTUNITY_PERMISSIONS, ...CRM_LEAD_PERMISSIONS, ...CRM_LEAD_CONTACT_POINT_PERMISSIONS, ...CRM_DUPLICATE_PERMISSIONS, ...CRM_IMPORT_PERMISSIONS, ...CRM_EXPORT_PERMISSIONS, ...CRM_CUSTOMER_MERGE_PERMISSIONS, ...CRM_AUTOMATION_PERMISSIONS, ...CRM_OUTREACH_PERMISSIONS, ...CRM_OUTREACH_DELIVERY_PERMISSIONS, ...CRM_OUTREACH_TEMPLATE_PERMISSIONS, ...CRM_OUTREACH_RUN_PERMISSIONS, ...CRM_OUTREACH_FEEDBACK_PERMISSIONS, ...CRM_ACQUISITION_PERMISSIONS],
    scope: { kind: "tenant" },
    data: { version: CRM_DATA_VERSION, readable: CRM_DATA_READABLE, migrations: CRM_MIGRATIONS },
    requires: [],
    assets: ["package.json", "admin/agent-preview.ts", "admin/work-sources.ts", "admin/agent-goal-boundary.tsx", "admin/agent-goals.tsx", "admin/agent-goal-operation.tsx", "admin/maintenance-takeover.tsx", "admin/maintenance.tsx", "admin/maintenance-dates.tsx", "admin/maintenance-operation.tsx", "admin/segments.tsx", "admin/acquisition.tsx", "admin/lead-outreach.tsx", "admin/outreach-feedback-pending.tsx", "admin/outreach-feedback.tsx", "admin/outreach-rules.tsx", "admin/outreach-runs.tsx", "admin/outreach-templates.tsx", "admin/outreach-controls.tsx", "admin/outreach.tsx", "admin/automation.tsx", "admin/automation-executions.tsx", "admin/customer-archive.tsx", "admin/customer-merge.tsx", "admin/exports.tsx", "admin/imports.tsx", "admin/duplicates.tsx", "admin/customers.tsx", "admin/leads.tsx", "admin/lead-operation.tsx", "admin/lead-contact-points.tsx", "admin/lead-conversion.tsx", "admin/lead-attachments.tsx", "admin/customer-access.tsx", "admin/customer-handoff.tsx", "admin/contacts.tsx", "admin/contact-points.tsx",
      "admin/timeline.tsx", "admin/customer-history.tsx", "admin/lead-record-history.tsx", "admin/manual-activities.tsx", "admin/customer-tasks.tsx",
      "admin/renewal-review.tsx", "admin/renewal-task-record.tsx", "admin/renewal-sharing.tsx", "admin/renewal-comparison.tsx",
      "admin/renewal-plan.tsx", "admin/renewal-policy.tsx", "admin/renewal-work.ts", "admin/renewal-mandates.ts",
      "admin/task-reminders.tsx", "admin/task-schedule-time.ts", "admin/activity-attachments.tsx",
      "admin/pipeline-settings.tsx", "admin/opportunities.tsx", "admin/opportunity-resolution.tsx", "admin/opportunity-evidence.tsx", "admin/opportunity-tasks.tsx", "admin/opportunity-migration.tsx", "admin/opportunity-stakeholders.tsx", "admin/opportunity-board.tsx", "admin/opportunity-board.css", ...modules.map(name => `dist/${name}.js`),
      ...["index", ...modules].map(name => `dist/${name}.d.ts`)]
  });
}

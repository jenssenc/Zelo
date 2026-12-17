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
// 前九项保留原身份；后续尚未安装的候选采用固定宽度序号，保证 Prisma 目录顺序与声明顺序一致。
export const CRM_MIGRATIONS = [
  { id: "crm.initial", file: "migrations/001-crm.sql", sha256: "907309f837281f087c72f25675ddd129054b66f85edf69b2fd69cf07646f7a28" },
  { id: "crm.v2-customers", file: "migrations/002-customers.sql", sha256: "99e42256b7e0b0bc54afd070006bff29aa57416d695434035768fb9c4d67b68f" },
  { id: "crm.v3-service-followup", file: "migrations/003-service-followup.sql", sha256: "f80d73d0d60a5d6c107f5959cfd021ace6c9bcbe6ea64f415c9ae510e3f8dff1" },
  { id: "crm.v4-platform-member-ids", file: "migrations/004-platform-member-ids.sql", sha256: "78b017c56c72716cec65af7b9f75df35f2a902c5776d3d2dcb7d78339ac2b99d" },
  { id: "crm.v5-contacts", file: "migrations/005-contacts.sql", sha256: "895183d207b649015c6f65b7c2a5ec55c470942617234ac613cd7a9476c0a09d" },
  { id: "crm.v6-contact-points", file: "migrations/006-contact-points.sql", sha256: "2f9f9d79d3c20038428f887da4e4a334ddb284c93311e73302b0e89a19bbd56d" },
  { id: "crm.v7-attachments", file: "migrations/007-attachments.sql", sha256: "50f8bc5097d6a04107db3e64eedaff4c4cdfc97f041cba9b520ff32b2f8b4151" },
  { id: "crm.v8-customer-access", file: "migrations/008-customer-access.sql", sha256: "d72b90e7f67ce5c6d46c8c578c4cb1d02bfad6debc634b8fbc72681c04e48425" },
  { id: "crm.v9-pipeline-publications", file: "migrations/009-pipeline-publications.sql", sha256: "58801b07298563668ad93838f832f28d8376d21911704f2669b38ea60e65b40f" },
  { id: "crm.w0010-opportunities", file: "migrations/010-opportunities.sql", sha256: "1b39b803790d8d6854c0c11ba85f6750f26e6532a7ed67592aceeef4d7b86322" },
  { id: "crm.w0011-opportunity-close-results", file: "migrations/011-opportunity-close-results.sql", sha256: "03735fdd86d869af09fa4041d6b107f8330a0c50cef6305e7c8466669d661459" },
  { id: "crm.w0012-opportunity-migration-preview", file: "migrations/012-opportunity-migration-preview.sql", sha256: "25238c43a93fe2d7fe95c5c74a2b98e82a97edb85a193f12c362cf08429be4d2" },
  { id: "crm.w0013-opportunity-stakeholders", file: "migrations/013-opportunity-stakeholders.sql", sha256: "7abe589b96dc54d399bd672ca4c5ae7636d2565a9ccad526c731bfc18164bd1c" },
  { id: "crm.w0014-opportunity-board-index", file: "migrations/014-opportunity-board-index.sql", sha256: "5bbab5c87bf2f0ed6d9bf2cac5c40807c7be1e7ad8e7e25a459bce59e733e2bf" },
  { id: "crm.w0015-opportunity-close-files", file: "migrations/015-opportunity-close-files.sql", sha256: "127490e91d6ae08914fde2e9062eebfba7d285505f93c2a613d4b0a925839ae1" },
  { id: "crm.w0016-opportunity-tasks", file: "migrations/016-opportunity-tasks.sql", sha256: "7171be31bdf22e8e2600bf7930ed41523583fb59f1746881e83d6183fdbe84af" },
  { id: "crm.w0017-manual-activities", file: "migrations/017-manual-activities.sql", sha256: "adc1ddfc0c2707069c5dfa3ca6029910d5cd1de0189d9322f9a29cf24bd4f7c2" },
  { id: "crm.w0018-customer-tasks", file: "migrations/018-customer-tasks.sql", sha256: "b547c25a4539ac2e2d349ff4517b2180c2d160e0a44b03ed7e0a7499d18d956e" },
  { id: "crm.w0019-task-reminders", file: "migrations/019-task-reminders.sql", sha256: "5baaaf534748585c6733af5267322e282e7e0635c0376c609654810704e4dfb5" },
  { id: "crm.w0020-customer-handoffs", file: "migrations/020-customer-handoffs.sql", sha256: "fd1951f87e860523de3df069d812de8da2b50d95b0b4dcf9a322acb29f95afc9" },
  { id: "crm.w0021-leads", file: "migrations/021-leads.sql", sha256: "ea8781388735593b5ee4af55c21aab013a4e7021ef9c5e3b9fccda7b1cdab01a" },
  { id: "crm.w0022-lead-contact-points", file: "migrations/022-lead-contact-points.sql", sha256: "1974d42cde046bfb436c09d6087eb6bdeebbc2f78d1cbbc375d1fa2d47241205" },
  { id: "crm.w0023-lead-conversions", file: "migrations/023-lead-conversions.sql", sha256: "7c6d337902be90041391b7631b4972846a3564cc14471543447a2fc4496b5fa3" },
  { id: "crm.w0024-lead-tasks", file: "migrations/024-lead-tasks.sql", sha256: "95a5b6dd6508070e777032904b8978ce25e990ae87743cd39627f7eb940fc62f" },
  { id: "crm.w0025-lead-history-owners", file: "migrations/025-lead-history-owners.sql", sha256: "822dafd7f7de7fca91e8568e32ee6de6526312fce024eab8a5bc8926064c10a7" },
  { id: "crm.w0026-lead-record-handoffs", file: "migrations/026-lead-record-handoffs.sql", sha256: "47f772fb28eb3a4f6004d70e8e02b646d279337c7b8f49327d145e2d67d17897" },
  { id: "crm.w0027-import-batches", file: "migrations/027-import-batches.sql", sha256: "446bb170282751b2d146f900e35ec506118c421b74264acd870961401b76db2d" },
  { id: "crm.w0028-import-execution", file: "migrations/028-import-execution.sql", sha256: "3d922ff144ed3ec6c61a9881e08c6ba09cd0ff838cd666e31fb479e6aabcab5c" },
  { id: "crm.w0029-import-row-revisions", file: "migrations/029-import-row-revisions.sql", sha256: "1395aeff9345ffde3cd93137cd7453ab7686594b97bff4f8e123497bfdd66a87" },
  { id: "crm.w0030-export-jobs", file: "migrations/030-export-jobs.sql", sha256: "3e20de0a8b2524fbd0fbd8c092a11e28a75c5526e082ad0901bb4743e6c74e03" },
  { id: "crm.w0031-customer-merge-previews", file: "migrations/031-customer-merge-previews.sql", sha256: "6be3937ad4c3ef21fe42aa51d106402ef2f1dc1998c0f5b873d525aa8734fde0" },
  { id: "crm.w0032-customer-merge-results", file: "migrations/032-customer-merge-results.sql", sha256: "3010eb4daae4252e8ef618e97974f0593f1070760a4c6113cc2eae3150b6afe6" },
  { id: "crm.w0033-record-archives", file: "migrations/033-record-archives.sql", sha256: "29973e2265b98c67d689ce91c0c65bc5f5b6d47744a262705b677f93bd5592e8" },
  { id: "crm.w0034-first-followup-automation", file: "migrations/034-first-followup-automation.sql", sha256: "7a1d4bcda381ead0a535f0f5d8232ed77fb50ddbd5c56eded4160a5e3b16e1b7" },
  { id: "crm.w0035-automation-execution-operations", file: "migrations/035-automation-execution-operations.sql", sha256: "59af8211e9f4702f9b5248b25d7629c70ad21d09028489e226d8528a0163d246" },
  { id: "crm.w0036-outreach-intents", file: "migrations/036-outreach-intents.sql", sha256: "57f134b3ba6749e365025a40579ec6488a660f500fbeaa8e7ea26273b453df10" },
  { id: "crm.w0037-outreach-delivery-controls", file: "migrations/037-outreach-delivery-controls.sql", sha256: "7cc18599e7845322c2c03c7f45ff8c85939bf9f80dec94e4d0a59d6b4fc139eb" },
  { id: "crm.w0038-outreach-templates", file: "migrations/038-outreach-templates.sql", sha256: "fa621d8f343a68a346f58d0aa583817982ba3aa8f3f849d433b21d59da71494b" },
  { id: "crm.w0039-outreach-runs", file: "migrations/039-outreach-runs.sql", sha256: "4ccfe82f2f11563648146a4e85f0c3ef0863309f769f95b2f10f938ccfe1b6e9" },
  { id: "crm.w0040-outreach-rule-production", file: "migrations/040-outreach-rule-production.sql", sha256: "992be17b16de01bbefd56799a83fae5b1d4674d052ac496433f25bc86b185dde" },
  { id: "crm.w0041-outreach-feedback", file: "migrations/041-outreach-feedback.sql", sha256: "6f15cf47110c747ab9a1978ed38079140144051e401e7a509fdbd95deaccc6d9" },
  { id: "crm.w0042-outreach-feedback-pending", file: "migrations/042-outreach-feedback-pending.sql", sha256: "8b00d863c956c993c7190a5e51ba9f9ac008f916b1a3d38a410d404662b3db01" },
  { id: "crm.w0043-acquisition-candidates", file: "migrations/043-acquisition-candidates.sql", sha256: "c7913f7c22347a260e9a4152ba837fd9f2d95989ec5d47358e16496cc0644b65" },
  { id: "crm.w0044-acquisition-admissions", file: "migrations/044-acquisition-admissions.sql", sha256: "424cac79f17978849efee47b6b869103041576460f04c2764553fce406c455fd" },
  { id: "crm.w0045-acquisition-discovery", file: "migrations/045-acquisition-discovery.sql", sha256: "afe4487f2be5e2c16233b9b133fa42561e683b14c8666dc27527938a979ca7d9" },
  { id: "crm.w0046-lead-outreach-intents", file: "migrations/046-lead-outreach-intents.sql", sha256: "49efbb70424732e2525ee4fa0900189d5df0c5f2d1d9e78e99f06a444bc60d60" },
  { id: "crm.w0047-lead-outreach-delivery", file: "migrations/047-lead-outreach-delivery.sql", sha256: "7fdaa3d10141642e276f13d21b93a07dd389bcd36aac9d585e2ec5bfaf42241d" },
  { id: "crm.w0048-lead-outreach-feedback", file: "migrations/048-lead-outreach-feedback.sql", sha256: "20787a4ed3604dbd64ffd6f691a11ab4165c3882af6c9b600eeeb9e2f7ab1789" },
  { id: "crm.w0049-lead-outreach-templates", file: "migrations/049-lead-outreach-templates.sql", sha256: "2fda16a79eeef80f4e87d7fb477d2b7339333c498534bb5420e1284233e1c83e" },
  { id: "crm.w0050-lead-outreach-runs", file: "migrations/050-lead-outreach-runs.sql", sha256: "85dcd1ac4676291cb3232ea5e054b9865e030667310319ef545aa6c457b4f94c" },
  { id: "crm.w0051-customer-segments", file: "migrations/051-customer-segments.sql", sha256: "b2c6b8fcb3e2faa9460d3154789b9df2db70303797c283cb6bcee5705606afc4" },
  { id: "crm.w0052-customer-maintenance", file: "migrations/052-customer-maintenance.sql", sha256: "8feeafaf5aa93f73cdc61139030141d7f22fe268ba1420b1bad4558fa5fd69c2" },
  { id: "crm.w0053-maintenance-actions", file: "migrations/053-maintenance-actions.sql", sha256: "77fee80ad33303562198fbb806fbc2e3fff37c15b2d9c9ed2424a1896f37755b" },
  { id: "crm.w0054-maintenance-takeover", file: "migrations/054-maintenance-takeover.sql", sha256: "480ecd5b4d339506a746b55e44b2cea187e9906f378b1ffc25007a77271c1faf" },
  { id: "crm.w0055-agent-goals", file: "migrations/055-agent-goals.sql", sha256: "78df4dcd710edbfd25e5b79b4833c864b023a3aaa814e56550a4e904dfd0e84e" },
  { id: "crm.w0056-agent-research-tasks", file: "migrations/056-agent-research-tasks.sql", sha256: "90f32dbb3fca92977b6c5900c74145b6d699aed2b7e0aaa9be53e6784e51de91" }
];
const modules = ["agent-step-native", "agent-run-contracts", "agent-run-native", "agent-task-contracts", "agent-task-native", "agent-goal-boundary", "agent-goal-contracts", "agent-goal-platform", "agent-goal-mysql", "agent-goal-service", "agent-goal-http", "contracts", "contract-values", "ports", "service", "server", "manifest", "http", "nest", "openapi", "mysql", "platform-host", "package", "metadata",
  "ai", "ai-research-contracts", "ai-research-input", "ai-research-mysql", "ai-research-native", "ai-research-platform",
  "maintenance-contracts", "maintenance-platform", "maintenance-evaluation", "maintenance-mysql", "maintenance-service", "maintenance-http", "maintenance-automation", "maintenance-definition",
  "maintenance-actions", "maintenance-effect-mysql", "maintenance-action-observation",
  "maintenance-date-merge", "maintenance-merge-origin",
  "maintenance-control-mysql",
  "segment-contracts", "segment-platform", "segment-evaluation", "segment-mysql", "segment-service", "segment-http", "segment-automation", "segment-automation-definition",
  "acquisition-discovery-contracts", "acquisition-discovery-source", "acquisition-discovery-mysql", "acquisition-discovery-service", "acquisition-discovery-http",
  "acquisition-admission-contracts", "acquisition-admission-mysql", "acquisition-lead-participant", "acquisition-contracts", "acquisition-platform", "acquisition-assessment", "acquisition-scoring", "acquisition-service", "acquisition-mysql", "acquisition-http",
  "events", "automation", "automation-definition", "automation-platform", "automation-contracts", "automation-rule-service", "automation-execution-service", "automation-http",
  "outreach-contracts", "outreach-service", "outreach-platform", "outreach-mysql", "outreach-http",
  "lead-outreach-contracts", "lead-outreach-service", "lead-outreach-mysql", "lead-outreach-http",
  "lead-outreach-delivery-contracts", "lead-outreach-delivery-service", "lead-outreach-delivery-mysql", "lead-outreach-delivery-http", "outreach-dispatch", "outreach-dispatch-mysql",
  "outreach-delivery-contracts", "outreach-delivery-service", "outreach-delivery-mysql", "outreach-delivery-http", "outreach-smtp",
  "outreach-template-contracts", "outreach-template-service", "outreach-template-observation", "outreach-template-mysql", "outreach-template-http", "outreach-template-ledger",
  "lead-outreach-template-contracts", "lead-outreach-template-service", "lead-outreach-template-mysql", "lead-outreach-template-http",
  "outreach-run-contracts", "outreach-run-service", "outreach-run-platform", "outreach-run-mysql", "outreach-run-observation", "outreach-run-http",
  "lead-outreach-run-contracts", "lead-outreach-run-service", "lead-outreach-run-http", "outreach-run-control",
  "outreach-feedback-pending-contracts", "outreach-feedback-pending-mysql",
  "outreach-feedback-contracts", "outreach-feedback-service", "outreach-feedback-platform", "outreach-feedback-mysql", "outreach-feedback-observation", "outreach-feedback-http",
  "lead-outreach-feedback-contracts", "lead-outreach-feedback-http",
  "outreach-run-schedule", "outreach-automation", "outreach-automation-contracts", "outreach-automation-definition", "outreach-automation-mysql",
  "outreach-automation-service", "outreach-automation-observation", "outreach-automation-http",
  "customer-contracts", "customer-ports", "customer-service", "customer-http", "customer-platform", "customer-mysql",
  "customer-access-contracts", "customer-access-service", "customer-access-http",
  "customer-handoff-contracts", "customer-handoff-service", "customer-handoff-mysql", "customer-handoff-http", "opportunity-customer-access",
  "lead-contracts", "lead-ports", "lead-service", "lead-platform", "lead-mysql", "lead-http",
  "lead-contact-point-contracts", "lead-contact-point-service", "lead-contact-point-mysql", "lead-contact-point-http", "contact-destination-mysql",
  "lead-task-contracts", "lead-task-service", "lead-task-mysql", "lead-task-http",
  "lead-record-contracts", "lead-record-mysql", "lead-record-service", "lead-record-http",
  "duplicate-contracts", "duplicate-service", "duplicate-mysql", "duplicate-platform", "duplicate-http",
  "import-contracts", "import-csv", "import-platform", "import-mysql", "import-preview", "import-service", "import-runtime", "import-http",
  "import-execution-contracts", "import-execution-mysql", "import-execution-platform", "import-execution-service",
  "import-revision-contracts", "import-revision-mysql", "import-revision-service",
  "export-contracts", "export-csv", "export-platform", "export-source-mysql", "export-mysql", "export-service", "export-runtime", "export-http",
  "customer-merge-contracts", "customer-merge-platform", "customer-merge-mysql", "customer-merge-commit-mysql", "customer-merge-location", "customer-merge-service", "customer-merge-http",
  "customer-archive-contracts", "customer-archive-service", "customer-archive-mysql", "customer-archive-http", "record-archive-dependencies",
  "opportunity-contracts", "opportunity-task-contracts", "opportunity-task-mysql", "opportunity-service", "opportunity-mysql", "opportunity-http",
  "contact-contracts", "contact-service", "contact-http", "contact-mysql",
  "contact-point-contracts", "contact-point-service", "contact-point-http", "contact-point-mysql",
  "attachment-contracts", "attachment-http", "attachment-runtime",
  "timeline-contracts", "timeline-service", "timeline-mysql", "timeline-platform", "timeline-http", "manual-activity-contracts", "manual-activity-service", "manual-activity-mysql", "manual-activity-http",
  "customer-task-contracts", "customer-task-service", "customer-task-mysql", "customer-task-http",
  "task-reminder-schedule", "task-reminder-mysql", "task-reminder-contracts", "task-reminder-http",
  "customer-history-contracts", "customer-history-service", "customer-history-mysql", "customer-history-http",
  "lead-conversion-contracts", "lead-conversion-service", "lead-conversion-mysql", "lead-conversion-http", "data-plan", "collaboration", "collaboration-services"];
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
    assets: ["package.json", "admin/agent-goal-boundary.tsx", "admin/agent-goals.tsx", "admin/agent-goal-operation.tsx", "admin/maintenance-takeover.tsx", "admin/maintenance.tsx", "admin/maintenance-dates.tsx", "admin/maintenance-operation.tsx", "admin/segments.tsx", "admin/acquisition.tsx", "admin/lead-outreach.tsx", "admin/outreach-feedback-pending.tsx", "admin/outreach-feedback.tsx", "admin/outreach-rules.tsx", "admin/outreach-runs.tsx", "admin/outreach-templates.tsx", "admin/outreach-controls.tsx", "admin/outreach.tsx", "admin/automation.tsx", "admin/automation-executions.tsx", "admin/customer-archive.tsx", "admin/customer-merge.tsx", "admin/exports.tsx", "admin/imports.tsx", "admin/duplicates.tsx", "admin/customers.tsx", "admin/leads.tsx", "admin/lead-operation.tsx", "admin/lead-contact-points.tsx", "admin/lead-conversion.tsx", "admin/lead-attachments.tsx", "admin/customer-access.tsx", "admin/customer-handoff.tsx", "admin/contacts.tsx", "admin/contact-points.tsx",
      "admin/timeline.tsx", "admin/customer-history.tsx", "admin/lead-record-history.tsx", "admin/manual-activities.tsx", "admin/customer-tasks.tsx",
      "admin/task-reminders.tsx", "admin/task-schedule-time.ts", "admin/activity-attachments.tsx",
      "admin/pipeline-settings.tsx", "admin/opportunities.tsx", "admin/opportunity-resolution.tsx", "admin/opportunity-evidence.tsx", "admin/opportunity-tasks.tsx", "admin/opportunity-migration.tsx", "admin/opportunity-stakeholders.tsx", "admin/opportunity-board.tsx", "admin/opportunity-board.css", ...modules.map(name => `dist/${name}.js`),
      ...["index", ...modules].map(name => `dist/${name}.d.ts`)]
  });
}

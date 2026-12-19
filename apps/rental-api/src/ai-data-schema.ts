/** 原公共 AI 与 Rental schema 的纯组合；只核原材料摘要，不加载数据库、Runtime 或生成 Client。
 * 安装迁移、来源及物理观察仍归 ai-data-extension 与各宿主原准备入口。 */
import { createHash } from "node:crypto";
import { composeCorePrismaSchema, type CorePrismaContribution } from "@rental-os/core-contracts/prisma";
import { RENTAL_PRISMA_PUBLIC_RELATIONS } from "@rental-os/rental-core/prisma-schema";
import { composePublicAiPrismaSchema, type PublicAiDataContribution } from "@rental-os/public-ai-data/public-data";

export const RENTAL_AI_EXTENSION_FILES = [
  {
    "file": "prisma/ai-extension/schema.prisma",
    "sha256": "01297bc51241ced53dc1f9932ebf40d9174555c08b669986b8643fe59148f7b4"
  },
  {
    "file": "prisma/ai-extension/20261219000000-pg-initial.sql",
    "sha256": "464c1a8b0e4868b412e4f28d45f039c1aedd2b974aa544cc5080be8d8dfc1cc5"
  },
  {
    "file": "prisma/ai-extension/20261127000000-provenance.json",
    "sha256": "618895a8c8bc99d7c03ca3dd86f4fc0fd609eab2d143b0dd03450070e149e24e"
  }
] as const;
export const RENTAL_AI_EXTENSION_MIGRATION = { id: "rental.20261219000000-pg-ai-extension", ...RENTAL_AI_EXTENSION_FILES[1] } as const;
const rentalRelations = {
  "BusinessWorkspace": [
    "aiInspectionDrafts                AiInspectionDraft[]",
    "aiBusinessFailureEvents           AiBusinessFailureOutbox[]",
    "aiAutomationSubjects              AiAutomationSubject[]",
    "aiKnowledgePolicyAuthorities      AiKnowledgePolicyManagementAuthority[]",
    "aiClientSceneMaterials            AiClientSceneMaterial[]",
    "aiClientTaskPolicies              AiClientTaskPolicy[]",
    "aiInspectionEvidenceBindings      AiInspectionEvidenceBinding[]",
    "aiScopes                          AiScope[]"
  ],
  "RentalCoreStateSnapshot": [
    "aiFailureConfigurationEvents AiBusinessFailureOutbox[] @relation(\"AiFailureConfigurationSnapshot\")"
  ],
  "TenantRentalProfile": [
    "aiFailureConfigurationEvents AiBusinessFailureOutbox[] @relation(\"AiFailureConfigurationProfile\")"
  ],
  "RentalFulfillmentLocation": [
    "aiFailureLocationEvents AiBusinessFailureOutbox[] @relation(\"AiFailureLocation\")"
  ],
  "RentalOrder": [
    "aiFailureFulfillmentEvents AiBusinessFailureOutbox[] @relation(\"AiFailureFulfillment\")"
  ],
  "RentalPaymentRefund": [
    "aiFailureEvents  AiBusinessFailureOutbox[] @relation(\"AiFailureRefund\")"
  ],
  "RentalInspectionRecord": [
    "failureEvents     AiBusinessFailureOutbox[] @relation(\"AiFailureInspection\")"
  ],
  "RentalTenantBusinessSettings": [
    "aiFailureConfigurationEvents AiBusinessFailureOutbox[] @relation(\"AiFailureConfigurationSettings\")"
  ],
  "RentalNotificationLog": [
    "aiFailureEvents      AiBusinessFailureOutbox[]  @relation(\"AiFailureNotification\")"
  ]
} as const;
const publicRelations = {
  "AiClientSceneMaterial": [
    "workspace       BusinessWorkspace @relation(fields: [tenantId, workspaceId], references: [tenantId, id], onDelete: Restrict, onUpdate: Restrict, map: \"ai_client_materials_workspace_fk\")",
    "bookingDrafts   AiClientBookingDraft[]"
  ],
  "AiClientTaskPolicy": [
    "workspace    BusinessWorkspace @relation(fields: [tenantId, workspaceId], references: [tenantId, id], onDelete: Restrict, onUpdate: Restrict, map: \"ai_client_task_policy_workspace_fk\")"
  ],
  "AiAutomationSubject": [
    "workspace             BusinessWorkspace @relation(fields: [tenantId, workspaceId], references: [tenantId, id], onDelete: Restrict, onUpdate: Restrict, map: \"ai_automation_subject_workspace_fk\")"
  ],
  "AiAutomationInput": [
    "event                 AiBusinessFailureOutbox @relation(fields: [tenantId, workspaceId, eventId], references: [tenantId, workspaceId, id], onDelete: Restrict, onUpdate: Restrict, map: \"ai_automation_input_event_fk\")"
  ],
  "AiKnowledgePolicyManagementAuthority": [
    "workspace           BusinessWorkspace @relation(fields: [tenantId, workspaceId], references: [tenantId, id], onDelete: Restrict, onUpdate: Restrict, map: \"ai_kp_authority_workspace_fk\")"
  ],
  "AiTaskOriginalRequest": [
    "quoteSelections          AiTaskQuoteSelection[]"
  ],
  "AiScope": [
    "workspace   BusinessWorkspace? @relation(fields: [tenantId, workspaceId], references: [tenantId, id], onDelete: Restrict, onUpdate: Restrict)"
  ],
  "AiRun": [
    "quoteSelections    AiTaskQuoteSelection[]",
    "reprepareTargets   AiApprovalReprepare[]"
  ],
  "AiStep": [
    "reprepareTargets    AiApprovalReprepare[]"
  ],
  "AiProposalVersion": [
    "originalReprepares AiApprovalReprepare[] @relation(\"AiReprepareOriginal\")",
    "replacementReprepares AiApprovalReprepare[] @relation(\"AiReprepareReplacement\")"
  ],
  "AiProposalAction": [
    "snapshots          AiApprovedOrderSnapshot[]",
    "reprepares         AiApprovalReprepare[]"
  ],
  "FileAsset": [
    "aiInspectionBindings AiInspectionEvidenceBinding[]"
  ]
} as const;
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export interface RentalAiDataExtension {
  readonly owner: "rental";
  readonly schema: string;
  readonly sql: string;
}

export function readRentalAiDataExtension(files: ReadonlyMap<string, Uint8Array>): RentalAiDataExtension {
  const content = new Map<string, string>();
  for (const asset of RENTAL_AI_EXTENSION_FILES) {
    const bytes = files.get(asset.file);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 32 * 1024 * 1024 || hash(bytes) !== asset.sha256)
      throw new Error("Rental AI 固定扩展材料缺失或变化");
    content.set(asset.file, new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }
  for (const file of files.keys()) if (file.startsWith("prisma/ai-extension/") && !content.has(file))
    throw new Error("Rental AI 扩展包含未登记材料");
  return Object.freeze({ owner: "rental", schema: content.get(RENTAL_AI_EXTENSION_FILES[0].file)!,
    sql: content.get(RENTAL_AI_EXTENSION_FILES[1].file)! });
}

export function assertRentalAiDataExtension(extension: RentalAiDataExtension): void {
  if (extension.owner !== "rental" || hash(extension.schema) !== RENTAL_AI_EXTENSION_FILES[0].sha256
    || hash(extension.sql) !== RENTAL_AI_EXTENSION_MIGRATION.sha256)
    throw new Error("Rental AI 扩展材料已变化");
}

/** The generic composer requires relation targets in this same contribution.
 * Bundle Rental's own models with its AI extension before adding back-references. */
export function createRentalAiPrismaContribution(rentalSchema: string, extension: RentalAiDataExtension): CorePrismaContribution {
  assertRentalAiDataExtension(extension);
  if (hash(rentalSchema) !== "3f701d0ce2c800f975a6c27f7996ff0c5c8cc5f1da158e7ebcabbc66f1476328")
    throw new Error("Rental AI 组合的原 Rental schema 已变化");
  let schema = rentalSchema;
  for (const [name, fields] of Object.entries(rentalRelations)) {
    const block = [...schema.matchAll(/^model (\w+) \{[\s\S]*?^\}/gm)].find(match => match[1] === name);
    if (!block) throw new Error("Rental AI 关系缺少原业务模型");
    const existing = new Set(block[0].split(/\r?\n/).flatMap(line => /^\s*(\w+)\s+\w/.exec(line)?.[1] ?? []));
    if (fields.some(field => existing.has(field.split(/\s/)[0]))) throw new Error("Rental AI 关系已存在");
    schema = schema.replace(block[0], block[0].slice(0, -1) + fields.map(field => "  " + field).join("\n") + "\n}");
  }
  const relations: Record<string, readonly string[]> = { ...RENTAL_PRISMA_PUBLIC_RELATIONS };
  for (const [name, fields] of Object.entries(publicRelations)) relations[name] = [...(relations[name] ?? []), ...fields];
  return { id: "rental", schema: schema + "\n" + extension.schema, publicRelations: relations };
}

export function composeRentalPublicAiPrismaSchema(base: string, ai: PublicAiDataContribution,
  rentalSchema: string, extension: RentalAiDataExtension): string {
  return composeCorePrismaSchema(composePublicAiPrismaSchema(base, ai), [createRentalAiPrismaContribution(rentalSchema, extension)]);
}


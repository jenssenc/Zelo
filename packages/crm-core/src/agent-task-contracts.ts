/** 原研究Task只保存元数据与不可变输入引用，不是模型规划、Runner启动或外发授权。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmIdSchema, CrmRevisionSchema } from "./contract-values";
import { CRM_AI_RESEARCH_SCENE } from "./ai-research-contracts";

export const CrmAgentResearchTaskRequestSchema = z.object({ goalId: CrmIdSchema,
  expectedRevision: CrmRevisionSchema.max(4294967295), expectedPlanVersion: CrmRevisionSchema.max(4294967295) }).strict();
export type CrmAgentResearchTaskRequest = z.infer<typeof CrmAgentResearchTaskRequestSchema>;
export function crmAgentResearchTaskCommand(tenantId: string, ownerId: string, raw: unknown) {
  const request = CrmAgentResearchTaskRequestSchema.parse(raw);
  return { creationKey: "crm.research." + requestFingerprint([tenantId, ownerId, request]), sceneCode: CRM_AI_RESEARCH_SCENE.code,
    inputRef: "crm-goal:" + request.goalId + ":" + request.expectedRevision + ":" + request.expectedPlanVersion };
}
export function parseCrmAgentResearchTaskReference(sceneCode: string, inputRef: string) {
  if (sceneCode !== CRM_AI_RESEARCH_SCENE.code) throw Error("crm_agent_research_scene_mismatch");
  const match = /^crm-goal:([A-Za-z0-9_-]{1,36}):([1-9][0-9]{0,9}):([1-9][0-9]{0,9})$(?![\s\S])/.exec(inputRef);
  if (!match) throw Error("crm_agent_research_input_mismatch");
  return CrmAgentResearchTaskRequestSchema.parse({ goalId: match[1], expectedRevision: Number(match[2]), expectedPlanVersion: Number(match[3]) });
}
export const CrmAgentResearchTaskLinkSchema = z.object({ goalId: CrmIdSchema, goalRevision: CrmRevisionSchema.max(4294967295),
  planVersion: CrmRevisionSchema.max(4294967295), creationKey: z.string().regex(/^crm\.research\.[a-f0-9]{64}$(?![\s\S])/),
  taskId: z.string().uuid(), runId: z.string().uuid() }).strict();
export type CrmAgentResearchTaskLink = z.infer<typeof CrmAgentResearchTaskLinkSchema>;

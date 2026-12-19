/** Versioned plan proposal and accepted graph. Neither shape carries authority
 * to read source objects, start Tasks, or execute tools. */
export const AI_COLLABORATION_PLAN_VERSION = 'ai-collaboration-plan-v1' as const;
export const AI_COLLABORATION_ROLES = Object.freeze([
  'coordinator', 'customer_analysis', 'rental_analysis', 'policy_knowledge'
] as const);

export type AiCollaborationRole = typeof AI_COLLABORATION_ROLES[number];
export type AiCollaborationMode = 'single' | 'multi';
export type AiCollaborationGeneration = 1 | 2;
export type AiCollaborationNodeId = `${AiCollaborationRole}:${AiCollaborationGeneration}`;

export interface AiCollaborationPlanNodeProposal {
  readonly role: AiCollaborationRole;
  readonly roleVersion: number;
  readonly generation: AiCollaborationGeneration;
  readonly required: boolean;
  readonly dependsOn: readonly AiCollaborationNodeId[];
}

export interface AiCollaborationPlanProposal {
  readonly contractVersion: typeof AI_COLLABORATION_PLAN_VERSION;
  readonly templateId: string;
  readonly templateVersion: number;
  readonly expectedRevision: number;
  readonly nodes: readonly AiCollaborationPlanNodeProposal[];
}

export interface AiCollaborationPlanNode extends AiCollaborationPlanNodeProposal {
  readonly nodeId: AiCollaborationNodeId;
  readonly taskKey: string;
  readonly dispatchKey: string;
}

export interface AiCollaborationPlan {
  readonly contractVersion: typeof AI_COLLABORATION_PLAN_VERSION;
  readonly collaborationId: string;
  readonly templateId: string;
  readonly templateVersion: number;
  readonly mode: AiCollaborationMode;
  readonly revision: number;
  readonly nodes: readonly AiCollaborationPlanNode[];
}

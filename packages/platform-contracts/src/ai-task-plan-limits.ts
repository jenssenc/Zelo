/** The original Runner's named resource units, shared by plan and goal IR.
 * This shape grants no quota and never converts resources into financial cost. */
import { leafClosed, leafInt } from './ai-leaf-schema';
export interface AiTaskPlanLimitsDraft {
  maxSteps: number; maxCalls: number; maxConcurrent: 1; maxTotalMs: number; maxStepMs: number; maxOutputBytes: number;
}
export const AI_TASK_PLAN_LIMITS_SCHEMA = leafClosed({ maxSteps: leafInt(1, 1000), maxCalls: leafInt(1, 1000),
  maxConcurrent: { type: 'integer', const: 1 }, maxTotalMs: leafInt(1, 86400000), maxStepMs: leafInt(1, 86400000),
  maxOutputBytes: leafInt(1, 16777216) });

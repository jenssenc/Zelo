/** Register Rental's original analysis, saved-quote and approved-order proofs.
 * Shared orchestration owns Task/plan/artifact fences and delivery rechecks;
 * these readers retain Rental facts, source ACL and original operation rules. */
import type { PrismaClient } from '@prisma/client';
import { AI_TOOL_DRAFT_VERSION, type AiTaskBusinessObservationDraft, type AiTaskModelObservationDraft,
  type AiTaskReviewQueryDraft } from '@rental-os/shared';
import { RENTAL_CORE_ID } from '@rental-os/rental-core/core-identity';
import { TaskGoalVerificationReader, type TaskGoalEvidenceSource } from '@rental-os/ai-native-server/task-observation';
import type { AiGoalCriterionVerificationDraft, AiTaskGoalVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';
import { hasTaskCenterPlanDatabase, readTaskCenterPlans } from './task-center-plan.reader';
import { hasTaskCenterQuoteVerificationDatabase, readTaskCenterQuoteVerification,
  type TaskCenterQuoteVerificationReads } from './task-center-quote-verification.reader';

type Database = Parameters<typeof readTaskCenterPlans>[0] & Pick<PrismaClient, 'aiTaskResultArtifact'>
  & Partial<Pick<PrismaClient, 'aiTaskInputRequest' | 'aiTaskInputReceipt'>>;
type Tasks = Pick<AiTaskRepository, 'resolveAccess'>;
export function hasTaskCenterGoalVerificationDatabase(db: Partial<Database>): db is Database {
  return typeof db.aiTaskResultArtifact?.findFirst === 'function' && typeof db.aiStep?.findFirst === 'function' && hasTaskCenterPlanDatabase(db);
}
type OriginalReads = TaskCenterQuoteVerificationReads & {
  model(query: { taskId: string; resultId: string }): Promise<AiTaskModelObservationDraft>;
  business(query: AiTaskReviewQueryDraft): Promise<AiTaskBusinessObservationDraft>;
};
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const modelHash = (result: AiTaskModelObservationDraft) => hash({ taskId: result.taskId, runId: result.runId, resultId: result.resultId,
  sceneCode: result.sceneCode, status: result.status, text: result.text, sources: result.sources });
const businessHash = ({ observedAt: _at, ...result }: AiTaskBusinessObservationDraft) => hash(result);
const item = (criterionId: string, state: AiGoalCriterionVerificationDraft['state']): AiGoalCriterionVerificationDraft => ({ criterionId, state, evidence: null });
// The standard 0.2.3 contribution publishes the same three original proof
// policies as 0.2.2. Retain historical selectors; review each future version.
const supportedCapabilityVersions = ['0.2.2', '0.2.3'] as const;

export async function readTaskCenterGoalVerification(db: Database, tasks: Tasks, taskId: string, reads: OriginalReads,
  clock: () => Date = () => new Date(), signal?: AbortSignal): Promise<AiTaskGoalVerificationDraft> {
  const sources = supportedCapabilityVersions.flatMap((version): TaskGoalEvidenceSource[] => {
    const capability = (id: string) => ({ coreId: RENTAL_CORE_ID, id, version });
    return [
    { selector: { kind: 'scheme_output', capability: capability('rental.quote.prepare'), evidencePolicy: 'original-saved-quote',
        verificationSource: 'original_input_operation' }, evidenceKind: 'original_input_core_receipt',
      read: async ({ access, plans, criterion, signal: currentSignal }) => {
        if (!hasTaskCenterQuoteVerificationDatabase(db)) throw unavailable();
        return readTaskCenterQuoteVerification(db, access, plans, criterion.id, reads, currentSignal);
      } },
    { selector: { kind: 'scheme_output', capability: capability('rental.agent.text'), evidencePolicy: 'original-scene-analysis' },
      evidenceKind: 'source_revalidated_result', tool: { code: 'ai.model.text', version: AI_TOOL_DRAFT_VERSION },
      read: async ({ criterion, plans, node, originalResult }) => {
        if (!node || !originalResult) throw unavailable();
        const observed = await reads.model({ taskId, resultId: originalResult.resultId });
        if (observed.taskId !== taskId || observed.runId !== originalResult.runId || observed.resultId !== originalResult.resultId
          || observed.sceneCode !== plans.task.sceneCode) throw unavailable();
        if (observed.status !== 'available') return item(criterion.id, observed.status);
        if (!observed.text?.value.trim()) throw unavailable();
        // The original scene source rechecks input/invocation and current ACL.
        // Readable model output is neither business truth nor a Core commit.
        return { criterionId: criterion.id, state: 'verified', evidence: { kind: 'source_revalidated_result', nodeId: node.id,
          runId: originalResult.runId, stepId: originalResult.stepId, resultId: originalResult.resultId,
          contentHash: originalResult.contentHash, observationHash: modelHash(observed) } };
      } },
    { selector: { kind: 'business_commit', capability: capability('rental.order.commit'), evidencePolicy: 'original-approved-order' },
      evidenceKind: 'original_core_receipt', tool: { code: 'rental.order.commit', version: AI_TOOL_DRAFT_VERSION },
      read: async ({ criterion, node, step }) => {
        const registration = step?.registration;
        if (!node || registration?.state !== 'observed') throw unavailable();
        const binding = { nodeId: node.id, runId: node.binding.runId, stepId: registration.stepId };
        const receipt = await reads.business({ taskId, runId: binding.runId, stepId: binding.stepId });
        if (receipt.taskId !== taskId || receipt.runId !== binding.runId || receipt.stepId !== binding.stepId || receipt.kind !== 'order') throw unavailable();
        if (receipt.status !== 'committed') {
          const { status, effect } = registration;
          const failed = status === 'failed' || status === 'cancelled';
          // A missing receipt cannot settle a Step which may already have
          // committed. Only a terminal Step with no recorded effect can fail
          // this criterion without leaving an unresolved commit to verify.
          if (receipt.status === 'unknown' || status === 'unknown' || status === 'succeeded'
            || effect === 'committed' || (failed && effect !== 'none')) return item(criterion.id, 'unknown');
          return item(criterion.id, failed ? 'failed' : 'pending');
        }
        return { criterionId: criterion.id, state: 'verified', evidence: { ...binding, kind: 'original_core_receipt', receiptHash: businessHash(receipt),
          resource: { coreId: RENTAL_CORE_ID, resourceType: 'order', resourceId: receipt.order.id } } };
      } },
    ];
  });
  return new TaskGoalVerificationReader(db, tasks, query => readTaskCenterPlans(db, tasks, query.taskId, clock), sources, clock)
    .read({ taskId }, signal);
}

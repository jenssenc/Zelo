/** Read one pending standard proposal through its original TaskCenter read.
 * The pending locator fences the body; it grants neither a decision nor a Run. */
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { AI_APPROVAL_APPLICATION_DRAFT_SCHEMAS, AI_APPROVED_SETTINGS_DRAFT_SCHEMAS, AI_PROPOSAL_DRAFT_SCHEMAS,
  AI_SCOPE_DRAFT_SCHEMAS, validateAiQuoteSelectionHttpValue, type AiTaskHumanReviewDraft } from '@rental-os/shared';
import type { createAiTaskCenterApi } from '@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter';
import { readRentalTaskAttentionApproval, type RentalTaskPendingApprovalBasis } from '../assistant/agent-task-attention';
import type { RentalTaskApprovalLocator } from './task-approval-attention-location';

const bodySchemas = { order: 'AiApprovalApplicationReviewDraft', settings: 'AiApprovedSettingsReviewDraft' } as const;

function createBodyValidators() {
  const ajv = new Ajv({ strict: true });
  addFormats(ajv, ['date-time']);
  const $defs = JSON.parse(JSON.stringify({ ...AI_SCOPE_DRAFT_SCHEMAS, ...AI_PROPOSAL_DRAFT_SCHEMAS,
    ...AI_APPROVAL_APPLICATION_DRAFT_SCHEMAS, ...AI_APPROVED_SETTINGS_DRAFT_SCHEMAS }).replaceAll('#/components/schemas/', '#/$defs/'));
  return { order: ajv.compile({ $defs, $ref: `#/$defs/${bodySchemas.order}` }),
    settings: ajv.compile({ $defs, $ref: `#/$defs/${bodySchemas.settings}` }) };
}
let validateBody: ReturnType<typeof createBodyValidators> | undefined;

export function sameRentalTaskPendingApprovalBasis(left: RentalTaskPendingApprovalBasis, right: RentalTaskPendingApprovalBasis) {
  const a = left.target, b = right.target;
  return a.taskId === b.taskId && a.runId === b.runId && a.stepId === b.stepId && left.stepRevision === right.stepRevision
    && left.checkpointRef === right.checkpointRef && left.expiresAt === right.expiresAt
    && a.proposal.contractVersion === b.proposal.contractVersion && a.proposal.proposalId === b.proposal.proposalId
    && a.proposal.proposalRevision === b.proposal.proposalRevision && a.proposal.reviewedPayloadHash === b.proposal.reviewedPayloadHash;
}

export async function readRentalTaskPendingApprovalReview(api: ReturnType<typeof createAiTaskCenterApi>, locator: RentalTaskApprovalLocator,
  selected: RentalTaskPendingApprovalBasis & { until: number }, signal: AbortSignal, current: () => boolean) {
  const live = () => !signal.aborted && current() && selected.until > performance.now();
  const result = await readRentalTaskAttentionApproval(api, locator, signal, live, {
    async readMaterial(basis) {
      if (!sameRentalTaskPendingApprovalBasis(basis, selected)) throw Error('AI_REVISION_CONFLICT');
      const { taskId, runId, stepId, proposal } = basis.target;
      const value: AiTaskHumanReviewDraft = await api.review({ taskId, runId, stepId }, signal);
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      if (!value || (value.kind !== 'order' && value.kind !== 'settings') || value.businessExecution !== 'not_attested'
        || !(validateBody ??= createBodyValidators())[value.kind](value.review)) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (value.kind === 'order' && value.selection !== undefined && (!validateAiQuoteSelectionHttpValue('AiQuoteSelectionProofRequest', value.selection)
        || value.selection.taskId !== taskId || value.selection.runId !== runId)) throw Error('AI_RESOURCE_UNAVAILABLE');
      const { payload, payloadHash, status } = value.review.proposal;
      const expires = Math.min(Date.parse(payload.expiresAt),
        value.kind === 'order' ? Date.parse(value.review.deterministic.quoteExpiresAt) : Infinity);
      if (value.taskId !== taskId || value.runId !== runId || value.stepId !== stepId || value.taskRevision !== locator.taskRevision
        || value.checkpointRef !== basis.checkpointRef || payload.contractVersion !== proposal.contractVersion || payload.taskId !== taskId
        || payload.proposalId !== proposal.proposalId || payload.revision !== proposal.proposalRevision
        || payloadHash !== proposal.reviewedPayloadHash || status !== 'pending_confirmation' || !Number.isFinite(expires)
        || expires !== Date.parse(basis.expiresAt) || payload.scope.kind !== 'workspace'
        || payload.scope.tenantId !== locator.tenantId || payload.scope.workspaceId !== locator.workspaceId
        || payload.actions.length !== 1 || payload.actions[0].toolCode !== (value.kind === 'order' ? 'rental.order.commit' : 'tenant.notifications.commit'))
        throw Error('AI_REVISION_CONFLICT');
      return value;
    },
  });
  if (!live()) throw Error('AI_SCOPE_CHANGED');
  if (result?.kind !== 'standard' || !result.material || !sameRentalTaskPendingApprovalBasis(result, selected)) throw Error('AI_REVISION_CONFLICT');
  return { value: result.material, until: Math.min(selected.until, result.until) };
}

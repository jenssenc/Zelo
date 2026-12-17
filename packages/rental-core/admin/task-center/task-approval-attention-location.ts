/** The registered management and read-only pages can focus the same original
 * proposal. The locator carries no receipt proof or authority. */
import { RENTAL_CORE_ID, RENTAL_WORKSPACE_CONTAINER_TYPE } from '@rental-os/rental-core';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';

export const RENTAL_TASK_APPROVAL_FOCUS = 'originalRentalApproval';
const returnKey = 'rentalOriginalTaskApproval';
export type RentalTaskApprovalLocator = Readonly<{
  tenantId: string; workspaceId: string; subjectId: string; taskId: string; taskRevision: number; proposalId: string; proposalRevision: number;
}>;
const identifier = (value: unknown, max = 191): value is string => typeof value === 'string' && value.length <= max
  && /^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u.test(value);
const revision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 4294967295;

function encodeApprovalFocus({ tenantId, workspaceId, subjectId, taskId, taskRevision, proposalId, proposalRevision }: RentalTaskApprovalLocator) {
  return JSON.stringify([tenantId, workspaceId, subjectId, taskId, taskRevision, proposalId, proposalRevision]);
}

export const rentalTaskApprovalFocusQuery: NonNullable<PlatformAgentTaskSource['taskAttentionManagementQuery']> =
  ({ scope, subjectId, taskId, taskRevision, original }) => {
    if (original.kind !== 'approval') return;
    const workspaceId = scope.container?.id;
    if (scope.coreId !== RENTAL_CORE_ID || scope.container?.type !== RENTAL_WORKSPACE_CONTAINER_TYPE || !identifier(workspaceId))
      throw Error('AI_SCOPE_CHANGED');
    return [RENTAL_TASK_APPROVAL_FOCUS, encodeApprovalFocus({ tenantId: scope.tenantId, workspaceId, subjectId,
      taskId, taskRevision, proposalId: original.id, proposalRevision: original.revision })];
  };

export function rentalTaskDecisionReceiptPath(path: string, locator: RentalTaskApprovalLocator) {
  return `${path}?${new URLSearchParams({ taskId: locator.taskId, [RENTAL_TASK_APPROVAL_FOCUS]: encodeApprovalFocus(locator) })}`;
}

export function rentalTaskApprovalReturnState(scope: string | undefined, locator: RentalTaskApprovalLocator) {
  if (scope) return { [returnKey]: { scope, focus: encodeApprovalFocus(locator) } };
}

/** Preserve only the original Task/proposal selection across a business page.
 * The read page still checks both the current member and this exact proposal. */
export function readRentalTaskApprovalReturn(state: unknown, scope: string | undefined, taskId: string) {
  if (!scope || !state || typeof state !== 'object' || !Object.hasOwn(state, returnKey)) return;
  const saved = (state as Record<string, unknown>)[returnKey];
  if (!saved || typeof saved !== 'object' || !('scope' in saved) || saved.scope !== scope) return;
  if (!('focus' in saved) || typeof saved.focus !== 'string' || saved.focus.length > 2048) return null;
  const locator = readRentalTaskApprovalFocus(new URLSearchParams({ taskId, [RENTAL_TASK_APPROVAL_FOCUS]: saved.focus }), taskId);
  return locator ? { locator, pair: [RENTAL_TASK_APPROVAL_FOCUS, encodeApprovalFocus(locator)] as const } : null;
}

export function readRentalTaskApprovalFocus(search: URLSearchParams, taskId: string | undefined): RentalTaskApprovalLocator | undefined {
  const focus = search.getAll(RENTAL_TASK_APPROVAL_FOCUS), raw = focus[0];
  if (search.size !== 2 || focus.length !== 1 || !identifier(taskId, 36) || !raw || raw.length > 2048) return;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return; }
  if (!Array.isArray(parsed) || parsed.length !== 7) return;
  const [tenantId, workspaceId, subjectId, boundTaskId, taskRevision, proposalId, proposalRevision]: readonly unknown[] = parsed;
  if (boundTaskId !== taskId || !identifier(tenantId) || !identifier(workspaceId) || !identifier(subjectId)
    || !identifier(proposalId, 36) || !revision(taskRevision) || !revision(proposalRevision)) return;
  return { tenantId, workspaceId, subjectId, taskId, taskRevision, proposalId, proposalRevision };
}

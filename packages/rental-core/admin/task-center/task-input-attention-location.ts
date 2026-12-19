/** Both original pages use the same question locator. It carries no answers,
 * receipt proof or continuation authority. */
import { RENTAL_CORE_ID, RENTAL_WORKSPACE_CONTAINER_TYPE } from '@rental-os/rental-core';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';

export const RENTAL_TASK_INPUT_FOCUS = 'originalRentalInput';
export type RentalTaskInputLocator = Readonly<{
  tenantId: string; workspaceId: string; subjectId: string; taskId: string; taskRevision: number; requestId: string; revision: number;
}>;
const identifier = (value: unknown, max = 191): value is string => typeof value === 'string' && value.length <= max
  && /^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u.test(value);
const revisionNumber = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value)
  && value > 0 && value <= max;

const encodeInputFocus = ({ tenantId, workspaceId, subjectId, taskId, taskRevision, requestId, revision }: RentalTaskInputLocator) =>
  JSON.stringify([tenantId, workspaceId, subjectId, taskId, taskRevision, requestId, revision]);

export const rentalTaskInputFocusQuery: NonNullable<PlatformAgentTaskSource['taskAttentionManagementQuery']> =
  ({ scope, subjectId, taskId, taskRevision, original }) => {
    if (original.kind !== 'input') return;
    const workspaceId = scope.container?.id;
    if (scope.coreId !== RENTAL_CORE_ID || scope.container?.type !== RENTAL_WORKSPACE_CONTAINER_TYPE || !identifier(workspaceId))
      throw Error('AI_SCOPE_CHANGED');
    return [RENTAL_TASK_INPUT_FOCUS, encodeInputFocus({ tenantId: scope.tenantId, workspaceId, subjectId,
      taskId, taskRevision, requestId: original.id, revision: original.revision })];
  };

export function rentalTaskInputReceiptPath(path: string, locator: RentalTaskInputLocator) {
  return `${path}?${new URLSearchParams({ taskId: locator.taskId, [RENTAL_TASK_INPUT_FOCUS]: encodeInputFocus(locator) })}`;
}

export function readRentalTaskInputFocus(search: URLSearchParams, taskId?: string): RentalTaskInputLocator | undefined {
  const raw = search.get(RENTAL_TASK_INPUT_FOCUS);
  if (search.size !== 2 || search.get('taskId') !== taskId || !identifier(taskId, 36) || !raw || raw.length > 2048) return;
  let fields: unknown;
  try { fields = JSON.parse(raw); } catch { return; }
  if (!Array.isArray(fields) || fields.length !== 7) return;
  const [tenantId, workspaceId, subjectId, boundTaskId, taskRevision, requestId, revision]: readonly unknown[] = fields;
  if (boundTaskId !== taskId || !identifier(tenantId) || !identifier(workspaceId) || !identifier(subjectId) || !identifier(requestId, 36)
    || !revisionNumber(taskRevision, 4294967295) || !revisionNumber(revision, 4294967294)) return;
  return { tenantId, workspaceId, subjectId, taskId, taskRevision, requestId, revision };
}

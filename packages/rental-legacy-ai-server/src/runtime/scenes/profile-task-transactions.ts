/** Join the selected operator's existing member-name transaction. A prepared
 * change can identify its own creation and Task, never a generic model call.
 * The original workflow still owns tool admission, approvals and execution. */
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { getRequestIdentity } from '@rental-os/platform-server/request-identity';
import { hasRentalBusinessTenantFence, lockRentalBusinessTenant } from '@rental-os/rental-core/postgres-business-fence';
import { AI_TASK_DRAFT_VERSION, AI_TOOL_DRAFT_VERSION } from '@rental-os/shared';
import { PROFILE_NAME_TOOL_CODE, profileDenied, type ApprovedProfileApplicationDependencies }
  from '../approval-execution/approved-profile-task.authority';
import { profileChangeInputSchema } from '../runner/prisma-task-plan-input.source';
import { holdAiTaskDeploymentAdmission, withAiTaskTransactionAuthority, type AiTaskTransactionReference }
  from '../task-transaction-authority';

export async function withProfileTaskTransactions<T>(d: ApprovedProfileApplicationDependencies,
  command: unknown, consume: () => Promise<T>): Promise<T> {
  if (!hasRentalBusinessTenantFence()) return consume();
  // Preparing a change has no Task reference yet. Its customer transaction
  // takes the same parent lock directly. It gets no Task transaction grant.
  if (!command || typeof command !== 'object' || !('changeId' in command)) return consume();
  const original = profileChangeInputSchema.strip().safeParse(command);
  const identity = getRequestIdentity(), credential = await d.credentials.current();
  if (!original.success || d.scene.code !== 'ordinary_profile_change' || !d.scene.version
    || !identity?.tenantId || !identity.workspaceId || !identity.userId || identity.audience !== 'operator'
    || identity.isSaasAdmin !== false || !identity.permissions || !hasEffectivePermission(identity.permissions, 'rental-os:member:manage')
    || credential.audience !== 'operator') throw profileDenied();
  const { tenantId, workspaceId, userId: actorId } = identity;
  const { changeId, changeHash, customerId } = original.data;
  const binding = requestFingerprint({ tenantId, workspaceId, actorId, scene: d.scene, original: original.data, requestId: credential.requestId });
  const live = async () => {
    const now = await d.credentials.current();
    if (getRequestIdentity() !== identity || now.authorization !== credential.authorization
      || now.requestId !== credential.requestId || now.audience !== 'operator') throw profileDenied();
  };
  return withAiTaskTransactionAuthority({ binding, async begin(tx, first) {
    await live();
    await lockRentalBusinessTenant(tx, tenantId);
    const admission = await holdAiTaskDeploymentAdmission(tx, 'new_work');
    const verifyReference = async (key: AiTaskTransactionReference) => {
      await live();
      admission.requireNewWork();
      const change = await tx.customerApprovedProfileChange.findUnique({ where: { id: changeId },
        select: { id: true, changeHash: true, actorId: true, tenantId: true, workspaceId: true, customerId: true } });
      if (!change || change.id !== changeId || change.changeHash !== changeHash || change.customerId !== customerId
        || change.tenantId !== tenantId || change.workspaceId !== workspaceId || change.actorId !== actorId) throw profileDenied();
      if (key.kind === 'creation') {
        if (key.inputRef !== changeId || key.sceneCode !== d.scene.code) throw profileDenied();
        return;
      }
      if (key.kind === 'invocation') throw profileDenied();
      const scope = await tx.aiScope.findFirst({ where: { kind: 'WORKSPACE', tenantId, workspaceId } });
      if (!scope || scope.kind !== 'WORKSPACE' || scope.tenantId !== tenantId || scope.workspaceId !== workspaceId) throw profileDenied();
      const tasks = await tx.aiTask.findMany({ where: { scopeId: scope.id, inputRef: changeId }, take: 2 });
      const task = tasks[0];
      if (tasks.length !== 1 || !task || task.scopeId !== scope.id || task.scopeKind !== 'WORKSPACE'
        || task.ownerKind !== 'USER' || task.ownerId !== actorId || task.audience !== 'OPERATOR' || task.archivedAt !== null
        || task.sceneCode !== d.scene.code || task.sceneVersion !== d.scene.version || task.contractVersion !== AI_TASK_DRAFT_VERSION
        || task.creationKey !== `profile-create-${changeId}`
        || task.inputRef !== changeId || task.inputHash !== changeHash || task.inputRevision !== 1) throw profileDenied();
      const runs = await tx.aiRun.findMany({ where: { scopeId: scope.id, taskId: task.id }, take: 2 });
      const run = runs[0];
      if (runs.length !== 1 || !run || run.actorKind !== 'USER' || run.actorId !== actorId
        || run.taskId !== task.id || run.scopeId !== scope.id || run.sequence !== 1) throw profileDenied();
      if (key.kind !== 'step') {
        if (key.taskId !== task.id) throw profileDenied();
        return;
      }
      const step = await tx.aiStep.findFirst({ where: { scopeId: scope.id, taskId: task.id, id: key.stepId } });
      if (!step || step.id !== key.stepId || step.taskId !== task.id || step.scopeId !== scope.id
        || step.inputRef !== changeId || step.requestFingerprint !== changeHash || step.toolCode !== PROFILE_NAME_TOOL_CODE
        || step.toolVersion !== AI_TOOL_DRAFT_VERSION) throw profileDenied();
      if (run.id !== step.runId) throw profileDenied();
    };
    await verifyReference(first);
    return { verifyReference, revalidate: () => verifyReference(first) };
  } }, consume);
}

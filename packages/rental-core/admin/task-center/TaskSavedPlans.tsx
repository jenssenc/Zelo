/** Rental only supplies its current workspace/admission fence and original
 * TaskCenter readers. Shared plan/criteria presentation belongs to the platform. */
import { useMemo } from 'react';
import type { AiTaskSnapshotDraft } from '@rental-os/shared';
import { AgentTaskPlan, type AgentTaskPlanSource, type AgentTaskPlanProps } from '@rental-os/platform-admin/core';
import { AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER } from '@rental-os/platform-contracts/ai-task-plan';
import { taskCenterSnapshotKey } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { useRentalTaskCenter } from './runtime';

export function TaskSavedPlans({ taskId, identity, presentationIdentity = identity, presentationSignal, current, onAccessDenied,
  taskSnapshot, beforeRead, afterRead, autoRead = false, resultNavigation, inputReceiptNavigation, stepFocus,
  artifactRenderer = AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER }: {
  taskId: string; identity: string; presentationIdentity?: string; presentationSignal?: AbortSignal;
  current(): boolean; onAccessDenied(): void; taskSnapshot?: AiTaskSnapshotDraft;
  beforeRead?(signal: AbortSignal): Promise<void>; afterRead?(signal: AbortSignal): Promise<void>; autoRead?: boolean;
  resultNavigation?: AgentTaskPlanProps['resultNavigation'];
  inputReceiptNavigation?: AgentTaskPlanProps['inputReceiptNavigation'];
  artifactRenderer?: AgentTaskPlanProps['artifactRenderer'];
  stepFocus?: AgentTaskPlanProps['stepFocus'];
}) {
  const { aiTaskCenterApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalTaskCenter();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), basis = taskSnapshot ? taskCenterSnapshotKey(taskSnapshot) : '';
  const owner = JSON.stringify([identity, taskId, basis, auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, epoch]);
  const presentationOwner = JSON.stringify([presentationIdentity, taskId, auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, epoch]);
  const source = useMemo<AgentTaskPlanSource>(() => ({
    plans: (id, signal) => aiTaskCenterApi.plans(id, signal),
    verification: (id, signal) => aiTaskCenterApi.verification(id, signal),
  }), [aiTaskCenterApi]);
  const permitted = () => {
    const now = useAuthStore.getState();
    return currentSessionEpoch() === epoch && !currentSessionSignal().aborted && current()
      && !!now.token && now.sessionVerified && !!now.user && !now.user.isSaasAdmin && !!now.tenant?.tenantId && !!now.currentWorkspaceId
      && owner === JSON.stringify([identity, taskId, basis, now.tenant.tenantId, now.currentWorkspaceId, now.user, epoch]);
  };
  return <AgentTaskPlan taskId={taskId} identity={owner} source={source} current={permitted} onAccessDenied={onAccessDenied}
    presentationIdentity={presentationOwner} presentationSignal={presentationSignal} taskBasis={taskSnapshot}
    beforeRead={beforeRead} afterRead={afterRead}
    autoRead={autoRead} toolLabels={toolLabels} resultNavigation={resultNavigation} inputReceiptNavigation={inputReceiptNavigation}
    artifactRenderer={artifactRenderer} stepFocus={stepFocus} />;
}

const toolLabels: Record<string, [string, string]> = {
  'ai.model.text': ['理解与分析', 'Interpretation and analysis'], 'rental.catalog.search': ['核对商品目录', 'Check the catalog'],
  'rental.availability.check': ['核对可用量', 'Check availability'], 'rental.order.explain': ['核对订单依据', 'Check original order facts'],
  'tenant.opening.diagnose': ['检查开业条件', 'Check readiness'], 'rental.quote.preview': ['准备原报价', 'Prepare the original quote'],
  'rental.order.commit': ['审批并创建订单', 'Review approval and create the order'],
  'tenant.notifications.commit': ['审批并保存通知设置', 'Review and save notification settings'],
  'membership.profile.commit': ['审批并保存会员资料', 'Review and save the member profile'],
};

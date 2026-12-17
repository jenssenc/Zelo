/** Shared Agent registers the owner's TaskCenter reader and the independent
 * relation readers with the same original session. Sources return task locators. */
import { isAiTaskMetadataPage, type AiTaskAttentionSource, type AiTaskDeliverySource } from '@rental-os/platform-contracts';
import { AI_TASK_ORIGINAL_GOAL_LABELS } from '@rental-os/shared';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';
import type { createRentalAssistantContext } from './host';
import { createRentalRelatedTaskSources } from './related-task-sources';
import { createRentalTaskAttention } from './agent-task-attention';
import { createRentalTaskDeliveries, type RentalDeliveryNavigation } from './agent-task-deliveries';
import { createRentalTaskReadFence } from './agent-task-read-fence';
import { taskListReturnState, taskListScope } from '../task-center/task-list-location';
import { originalTaskDetailQuery, originalTaskDetailState, readOriginalTaskReturnSelection, rentalTaskExceptionRecordQuery } from '../task-center/original-task-detail-location';
import { rentalTaskApprovalFocusQuery, rentalTaskApprovalReturnState } from '../task-center/task-approval-attention-location';
import { rentalTaskInputFocusQuery } from '../task-center/task-input-attention-location';

export const RENTAL_AGENT_TASK_SOURCE_ID = 'original-agent-tasks';
export const rentalTaskSceneLabels = {
  order_explanation: { default: '订单解释', translations: { 'en-US': 'Order explanation' } },
  opening_diagnosis: { default: '开业诊断', translations: { 'en-US': 'Opening diagnosis' } },
  quote_clarification: { default: '租赁报价', translations: { 'en-US': 'Rental quote' } },
  ordinary_profile_change: { default: '资料修改', translations: { 'en-US': 'Profile change' } },
  'ai.capability.text': { default: '模型能力检测', translations: { 'en-US': 'Model capability check' } },
} satisfies NonNullable<PlatformAgentTaskSource['sceneLabels']>;

/** Exact names from the same trusted directory as the Agent task source.
 * Match all translations so a UI language switch cannot change cursor filters. */
export function rentalTaskSearchScenes(query: string): string[] {
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();
  const term = normalize(query);
  return term ? Object.entries(rentalTaskSceneLabels).filter(([, label]) =>
    [label.default, ...Object.values(label.translations)].some(name => normalize(name).includes(term)))
    .map(([code]) => code).sort() : [];
}

export function createRentalAgentTaskSources(context: ReturnType<typeof createRentalAssistantContext>): readonly PlatformAgentTaskSource[] {
  const fence = createRentalTaskReadFence(context.session);
  const attention = createRentalTaskAttention(context.aiTaskCenterApi, fence.requireSubject);
  const deliveries = createRentalTaskDeliveries(context.aiTaskCenterApi, fence.requireSubject, () => {
    const scope = taskListScope(context.session, 'owner');
    return scope && JSON.stringify([scope, context.session.useAuthStore.getState().user]);
  }, listener => context.session.useAuthStore.subscribe(listener));
  const owner: PlatformAgentTaskSource & AiTaskAttentionSource & AiTaskDeliverySource & { deliveryNavigation: RentalDeliveryNavigation } = { coreId: 'rental', id: RENTAL_AGENT_TASK_SOURCE_ID, pageId: 'ai-tasks',
    relations: ['initiator'],
    label: { default: '任务', translations: { 'en-US': 'Tasks' } },
    sceneLabels: rentalTaskSceneLabels, registeredSceneSearch: true,
    taskLabels: { scenes: [AI_TASK_ORIGINAL_GOAL_LABELS.sceneCode], read: (tasks, signal, current) => fence.read(signal, current, active => {
      const sceneCode = AI_TASK_ORIGINAL_GOAL_LABELS.sceneCode;
      if (tasks.some(task => task.sceneCode !== sceneCode)) throw Error('AI_INVALID_INPUT');
      return context.aiTaskCenterApi.originalGoalLabels(tasks.map(task => ({ ...task, sceneCode })), active);
    }) },
    list: (query, signal, current) => fence.read(signal, current, async (active, _live, subjectId) => {
      if (query.relation !== undefined) throw Error('AI_INVALID_INPUT');
      if (query.initiatorId !== undefined && query.initiatorId !== subjectId) throw Error('AI_ACCESS_DENIED');
      const command = { ...query, initiatorId: subjectId };
      const result = await context.aiTaskCenterApi.list(command, active);
      if (!isAiTaskMetadataPage(result, command)) throw Error('AI_RESOURCE_UNAVAILABLE');
      return result;
    }),
    workspace: (taskId, signal, current) => fence.read(signal, current, active => context.aiTaskCenterApi.workspace(taskId, active)),
    taskListReturnState: (state, taskId) => {
      const scope = taskListScope(context.session, 'owner');
      const list = taskListReturnState(state, scope, taskId);
      const { approval, detail } = readOriginalTaskReturnSelection(state, scope, taskId);
      if (approval) return { ...list, ...rentalTaskApprovalReturnState(scope, approval.locator) };
      return detail ? { ...list, ...originalTaskDetailState(scope, taskId, detail) } : list;
    },
    taskRecordReturnQuery: (state, taskId) => {
      const scope = taskListScope(context.session, 'owner');
      const { approval, detail } = readOriginalTaskReturnSelection(state, scope, taskId);
      if (approval) return [approval.pair];
      return detail ? [...originalTaskDetailQuery(detail)] : undefined;
    },
    attentionKinds: attention.attentionKinds,
    taskAttentionManagementQuery: value => rentalTaskApprovalFocusQuery(value) ?? rentalTaskInputFocusQuery(value),
    taskAttentionRecordQuery: value => rentalTaskExceptionRecordQuery(value) ?? rentalTaskApprovalFocusQuery(value) ?? rentalTaskInputFocusQuery(value),
    subscribeAttentionChanges: context.aiTaskCenterApi.subscribeAttentionChanges,
    readAttention: (query, signal, current) => fence.read(signal, current, (active, live) => attention.readAttention(query, active, live)),
    readFilteredAttention: (query, signal, current) => fence.read(signal, current, (active, live) => attention.readFilteredAttention(query, active, live)),
    readDeliveries: (signal, current) => fence.read(signal, current, (active, live) => deliveries.readDeliveries(active, live)),
    deliveryNavigation: {
      readPage: (query, signal, current) => fence.read(signal, current, (active, live) => {
        if (!query || typeof query !== 'object' || Array.isArray(query)
          || Object.keys(query).some(key => key !== 'sceneCode' && key !== 'cursor')
          || query.sceneCode !== undefined && (typeof query.sceneCode !== 'string' || !Object.hasOwn(rentalTaskSceneLabels, query.sceneCode))
          || query.cursor !== undefined && (typeof query.cursor !== 'string' || !/^[0-9a-f]{32}$/u.test(query.cursor)))
          throw Error('AI_INVALID_INPUT');
        return deliveries.deliveryNavigation.readPage(query, active, live);
      }),
      readScenePreview: (scene, signal, current) => fence.read(signal, current, (active, live) => {
        if (!Object.prototype.hasOwnProperty.call(rentalTaskSceneLabels, scene)) throw Error('AI_INVALID_INPUT');
        return deliveries.deliveryNavigation.readScenePreview(scene, active, live);
      }),
      readPreview: (signal, current) => fence.read(signal, current, (active, live) => deliveries.deliveryNavigation.readPreview(active, live)),
      recheck: (task, location, signal, current) => fence.read(signal, current,
        (active, live) => deliveries.deliveryNavigation.recheck(task, location, active, live)),
    },
  };
  return [owner, ...createRentalRelatedTaskSources(context, rentalTaskSceneLabels)];
}

/** Related collections use explicit original read routes, one independently
 * failing source per relation. Server relations remain the only read authority;
 * registration does not assert that storage or the member's grant is available. */
import { isAiTaskMetadataPage, type AiTaskReadRelation } from '@rental-os/platform-contracts';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';
import { isTaskCenterRelatedSourceNotConfigured } from '@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter';
import type { createRentalAssistantContext } from './host';
import { RENTAL_RELATED_TASK_PAGES } from '../task-center/related-task-pages';
import { createRentalTaskReadFence } from './agent-task-read-fence';
import { taskListReturnState, taskListScope } from '../task-center/task-list-location';

export function createRentalRelatedTaskSources(context: ReturnType<typeof createRentalAssistantContext>,
  sceneLabels: NonNullable<PlatformAgentTaskSource['sceneLabels']>): readonly PlatformAgentTaskSource[] {
  const fence = createRentalTaskReadFence(context.session);
  // The selected Rental server currently registers only the explicit participant
  // producer. Assignment and supervision have no trusted source and must not be
  // advertised as readers that will fail on every request.
  const registeredRelations = ['participant'] as const satisfies readonly AiTaskReadRelation[];
  return registeredRelations.map<PlatformAgentTaskSource>(relation => ({ coreId: 'rental', id: `original-tasks-${relation}`,
    pageId: RENTAL_RELATED_TASK_PAGES[relation].id, label: RENTAL_RELATED_TASK_PAGES[relation].title, relations: [relation],
    sceneLabels, registeredSceneSearch: true, originalRecordOnly: true,
    isNotConfigured: isTaskCenterRelatedSourceNotConfigured,
    subscribeAttentionChanges: context.aiTaskCenterApi.subscribeAttentionChanges,
    taskListReturnState: (state, taskId) => taskListReturnState(state, taskListScope(context.session, relation), taskId),
    list: (query, signal, current) => fence.read(signal, current, async active => {
      if (query.initiatorId !== undefined || query.relation !== undefined && query.relation !== relation) throw Error('AI_INVALID_INPUT');
      const command = { ...query, relation }, value = await context.aiTaskCenterApi.list(command, active);
      if (!isAiTaskMetadataPage(value, command)) throw Error('AI_RESOURCE_UNAVAILABLE');
      return value;
    }),
    workspace: (taskId, signal, current) => fence.read(signal, current, async active => {
      const value = await context.aiTaskCenterApi.workspace(taskId, active, relation);
      if (value.conversation !== null) throw Error('AI_RESOURCE_UNAVAILABLE');
      return value;
    }),
  }));
}

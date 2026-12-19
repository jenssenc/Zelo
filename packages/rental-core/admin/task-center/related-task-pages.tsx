/** Direct pages exist only for relation readers registered by the selected
 * assistant. A route is not exposed for a relation with no trusted producer. */
import type { CorePageDescriptor, CoreAdminContribution } from '@rental-os/core-contracts';
import type { CoreRouteComponent } from '@rental-os/platform-admin/core';
import type { AiTaskReadRelation } from '@rental-os/platform-contracts';
import type { createRentalAssistant } from '../assistant';
import { RelatedTaskPage } from './RelatedTaskPage';

// These pages require the current Core assignment. Each relation and Task is
// reauthorized by its original server reader, independently of new-work pages.
export const RENTAL_RELATED_TASK_PAGES: Record<AiTaskReadRelation, CorePageDescriptor> = {
  assignee: { id: 'ai-task-assigned', path: '/ai/task-assigned', title: { default: '分配给我的任务', translations: { 'en-US': 'Assigned tasks' } },
    purpose: 'original_read', permissions: [] },
  participant: { id: 'ai-task-participating', path: '/ai/task-participating', title: { default: '我参与的任务', translations: { 'en-US': 'Participating tasks' } },
    purpose: 'original_read', permissions: [] },
  supervisor: { id: 'ai-task-supervised', path: '/ai/task-supervised', title: { default: '获权监督的任务', translations: { 'en-US': 'Supervised tasks' } },
    purpose: 'original_read', permissions: [] },
};
export function rentalRelatedTaskPages(assistant: ReturnType<typeof createRentalAssistant>): CoreAdminContribution<CoreRouteComponent>['pages'] {
  const registered = new Set(assistant.agentTaskSources.flatMap(source => source.relations ?? []));
  return (Object.keys(RENTAL_RELATED_TASK_PAGES) as AiTaskReadRelation[]).filter(relation => registered.has(relation)).map(relation => {
    function Page() { return <assistant.Provider><RelatedTaskPage relation={relation} /></assistant.Provider>; }
    return { ...RENTAL_RELATED_TASK_PAGES[relation], component: Page };
  });
}

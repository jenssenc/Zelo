/** Adapt the selected host's registered relation policies to the original Task
 * reader. Storage alone does not register a relation producer. */
import type { PrismaClient } from '@prisma/client';
import { AI_TASK_READ_RELATIONS, type AiTaskReadRelation } from '@rental-os/platform-contracts';
import { createPersistedTaskReadRelationSource, EXPLICIT_TASK_RELATION_PRODUCER, type TaskReadRelationPolicy,
  type TaskReadRelationSource } from '@rental-os/ai-native-server/task-observation';
import { AiTaskRepositoryError } from './ai-task.repository';

export const TASK_CENTER_RELATION_NOT_CONFIGURED = 'task_relation_not_configured';

/** Only a known absence from the selected host can produce this marker. */
export class TaskCenterRelationNotConfigured extends AiTaskRepositoryError {
  constructor() { super('AI_RESOURCE_UNAVAILABLE'); }
}

export interface TaskCenterPersistedRelationRegistration {
  readonly relation: AiTaskReadRelation;
  /** The host supplies its enabled producer and current scope/field checks. */
  readonly policy: TaskReadRelationPolicy;
}

export function createTaskCenterRelatedReadSources(input: { db: Partial<Pick<PrismaClient, '$queryRaw'>>;
  registrations?: readonly TaskCenterPersistedRelationRegistration[]; clock?: () => Date }): readonly TaskReadRelationSource[] {
  const raw = input.db.$queryRaw;
  const registrations = input.registrations;
  if (!Array.isArray(registrations) || !registrations.length || typeof raw !== 'function') return [];
  const db = { $queryRaw: raw.bind(input.db) as PrismaClient['$queryRaw'] };
  return AI_TASK_READ_RELATIONS.flatMap(relation => {
    const matches = registrations.filter(item => item?.relation === relation);
    const policy = matches.length === 1 ? matches[0].policy : undefined;
    // A missing or ambiguous registration is unavailable for this relation.
    // Other original task sources continue to use their own policies.
    if (!policy || typeof policy.producerId !== 'string' || !/^[a-z][a-z0-9.-]{0,79}$/u.test(policy.producerId)
      || typeof policy.collection !== 'function' || typeof policy.revalidate !== 'function') return [];
    // Rental registers owner consent only for participant metadata. Assignment
    // and supervision need their own trusted producer and policy registration.
    if (policy.producerId === EXPLICIT_TASK_RELATION_PRODUCER && relation !== 'participant') return [];
    return [createPersistedTaskReadRelationSource({ db, policy, relation, clock: input.clock })];
  });
}

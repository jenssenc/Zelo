/** Adapt the selected host's registered relation policies to the original Task
 * reader. Storage alone does not register a relation producer. */
import type { PrismaClient } from '@prisma/client';
import { AI_TASK_READ_RELATIONS, type AiTaskReadRelation } from '@rental-os/platform-contracts';
import { createPersistedTaskReadRelationSource, type TaskReadRelationPolicy,
  type TaskReadRelationSource } from '@rental-os/ai-native-server/task-observation';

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
    return [createPersistedTaskReadRelationSource({ db, policy, relation, clock: input.clock })];
  });
}

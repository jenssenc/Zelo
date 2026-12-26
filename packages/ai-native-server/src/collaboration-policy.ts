/** Finite tenant policy and its immutable per-collaboration snapshot. Settings
 * never grant business access. Original settlement reads the frozen policy even
 * after the live template is disabled or its authorization has expired. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AI_COLLABORATION_ROLES, type AiCollaborationPlan } from '@rental-os/platform-contracts/ai-collaboration';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_CRM_RENEWAL_TEMPLATE_V1 as template } from './collaboration-plan';
import { AiTaskRepositoryError } from './task-errors';
import { quantityAtoms, sameUnit } from './runtime/budget/budget-quantity';
import { createPublicAiCollaborationResourceBudget } from './collaboration-resource-budget';
import { createPublicAiCollaborationModelBudget } from './collaboration-model-budget';
import type { AiTaskTransactionBoundary } from './task-transactions';

type Tx = Prisma.TransactionClient;
type Root = Prisma.AiCollaborationGetPayload<{}>;
const integer = (max: number) => z.number().int().min(1).max(max);
const resources = z.object({ steps: integer(1000), calls: integer(256), active_ms: integer(86400000),
  output_bytes: integer(16777216) }).strict();
const quantity = z.discriminatedUnion('unit', [
  z.object({ unit: z.literal('tokens'), value: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict(),
  z.object({ unit: z.literal('calls'), value: z.number().int().min(0).max(4294967295) }).strict(),
  z.object({ unit: z.literal('money'), amount: z.string().regex(/^(0|[1-9][0-9]{0,17})\.[0-9]{6}$/u),
    currency: z.string().regex(/^[A-Z]{3}$/u), scale: z.literal(6) }).strict()
]);
const role = z.object({ enabled: z.boolean(), resources, contextBytes: integer(1048576),
  outputTokens: integer(131072), routeRevision: integer(4294967294),
  // This names a server registry entry, never a provider URL or credential.
  routeRef: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u),
  allowOptionalFailure: z.boolean() }).strict();
const policySchema = z.object({
  contractVersion: z.literal('ai-collaboration-policy-v1'),
  // Multi becomes a default only in a later policy version with accepted
  // comparison evidence. Explicit multi requests remain available here.
  defaultMode: z.literal('single'),
  // Explicit opt-in on the frozen policy. Do not insert a default into older snapshots.
  supplementsPerRole: z.literal(1).optional(),
  maxConcurrent: integer(3), maxTenantConcurrent: integer(64),
  maxQueueMs: integer(3600000), maxWallMs: integer(86400000),
  maxLeaseMs: integer(30000), maxReadRetries: z.number().int().min(0).max(3),
  resources: z.object({ total: resources, professionals: resources }).strict(),
  model: z.object({ total: quantity, professionals: quantity, maximumReservations: integer(256) }).strict(),
  roles: z.object({ coordinator: role, customer_analysis: role, rental_analysis: role, policy_knowledge: role }).strict(),
  approval: z.literal('original_member_original_policy'),
  businessAction: z.literal('crm_customer_task_create_self_v1')
}).strict();
export type AiCollaborationPolicyConfiguration = z.infer<typeof policySchema>;
const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');

export function parseAiCollaborationPolicy(value: unknown): AiCollaborationPolicyConfiguration {
  const parsed = policySchema.safeParse(value);
  if (!parsed.success) throw invalid();
  const policy = parsed.data;
  if (!policy.roles.coordinator.enabled || policy.roles.coordinator.allowOptionalFailure
    || policy.maxConcurrent > policy.maxTenantConcurrent || policy.maxQueueMs > policy.maxWallMs
    || policy.maxLeaseMs > policy.maxWallMs || policy.model.maximumReservations < policy.resources.total.calls
    || !sameUnit(policy.model.total, policy.model.professionals)
    || quantityAtoms(policy.model.professionals) >= quantityAtoms(policy.model.total)) throw invalid();
  if (policy.supplementsPerRole) {
    const specialists = AI_COLLABORATION_ROLES.filter(name => name !== 'coordinator' && policy.roles[name].enabled);
    if (!specialists.length || specialists.some(name => {
      const { steps, calls, active_ms, output_bytes } = policy.roles[name].resources;
      return steps < 2 || calls < 2 || active_ms < 4 || output_bytes < 2;
    })) throw invalid();
  }
  for (const resource of Object.keys(policy.resources.total) as (keyof z.infer<typeof resources>)[]) {
    if (policy.resources.professionals[resource] >= policy.resources.total[resource]
      || policy.roles.coordinator.resources[resource] > policy.resources.total[resource] - policy.resources.professionals[resource]
      || AI_COLLABORATION_ROLES.some(name => name !== 'coordinator'
        && policy.roles[name].resources[resource] > policy.resources.professionals[resource])) throw invalid();
  }
  return policy;
}

/** A live policy may stop work. It cannot replace a running root's policy or
 * turn an old limit into today's larger limit. */
export function readAiCollaborationOriginalPolicy(root: Readonly<Root>) {
  if (!root.policySnapshot || !root.policyHash || requestFingerprint(root.policySnapshot) !== root.policyHash) throw unavailable();
  try { return parseAiCollaborationPolicy(root.policySnapshot); } catch { throw unavailable(); }
}

/** 首次领取按原派发登记时刻计时，边界毫秒仍可领取。换会话和租约不重置排队时间。 */
export function collaborationQueueDeadline(createdAt: Date, maxQueueMs: number) {
  return new Date(createdAt.getTime() + maxQueueMs);
}

export function assertAiCollaborationPolicyPlan(policy: AiCollaborationPolicyConfiguration, plan: AiCollaborationPlan) {
  if (plan.templateId !== template.id || plan.templateVersion !== template.version
    || plan.nodes.some(node => !policy.roles[node.role]?.enabled
      || node.generation === 2 && (node.role === 'coordinator' || !policy.supplementsPerRole)
      || !node.required && !policy.roles[node.role].allowOptionalFailure)) throw invalid();
}

/** Uses the policy on the already locked original root; does not look up live
 * settings for settlement and never stores a parallel usage total. */
export function createPublicAiCollaborationBudgets(input: { db: PrismaClient; transactions: AiTaskTransactionBoundary<Tx> }) {
  const resourceBudget = createPublicAiCollaborationResourceBudget({ ...input, async readOriginalLimits(_tx, root) {
    const policy = readAiCollaborationOriginalPolicy(root);
    const counters = (value: z.infer<typeof resources>) => ({ steps: BigInt(value.steps), calls: BigInt(value.calls),
      active_ms: BigInt(value.active_ms), output_bytes: BigInt(value.output_bytes) });
    return { total: counters(policy.resources.total), professionals: counters(policy.resources.professionals),
      roles: { coordinator: counters(policy.roles.coordinator.resources), customer_analysis: counters(policy.roles.customer_analysis.resources),
        rental_analysis: counters(policy.roles.rental_analysis.resources), policy_knowledge: counters(policy.roles.policy_knowledge.resources) } };
  } });
  const modelBudget = createPublicAiCollaborationModelBudget({ ...input, resourceBudget,
    async readOriginalLimits(_tx, root) { return readAiCollaborationOriginalPolicy(root).model; } });
  return Object.freeze({ resourceBudget, modelBudget });
}

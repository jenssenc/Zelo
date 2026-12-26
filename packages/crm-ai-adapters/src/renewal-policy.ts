/** 将租户对续租模板的选择收窄到已登记的岗位、本人待办与当前文本模型。
 * 配置沿公共 AI 的租户设置事务，成员交办仍须独立核对技能分配和业务权限。 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { beginTenantConfigurationTransaction, createTenantConfigurationTransactions,
  type TenantConfigurationTransactionParticipant } from '@rental-os/ai-native-server/tenant-configuration-transactions';
import { createPublicAiCollaborationSettings, readCollaborationTextRouteOn } from '@rental-os/ai-native-server/collaboration-settings';
import { parseAiCollaborationPolicy, readAiCollaborationOriginalPolicy,
  type AiCollaborationPolicyConfiguration } from '@rental-os/ai-native-server/collaboration-policy';
import { readAiCollaborationModelUsage } from '@rental-os/ai-native-server/collaboration-model-budget';
import { readAiCollaborationResourceBreakdown } from '@rental-os/ai-native-server/collaboration-resource-budget';
import type { createPublicTenantTaskAuthority } from '@rental-os/ai-native-server/public-tenant-task-authority';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import type { AiCollaborationPlan } from '@rental-os/platform-contracts/ai-collaboration';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import type { createCrmRenewalTaskParticipant } from '@rental-os/crm-core/collaboration';
import { CrmRenewalPolicyChangeSchema, CrmRenewalPolicyLimitsSchema, CrmRenewalWatchPolicyChangeSchema,
  CrmRenewalTaskRecordSchema, CrmError, crmRenewalBudgetBlocker,
  type CrmRenewalPolicyChange, type CrmRenewalPolicy, type CrmRenewalTaskRecord } from '@rental-os/crm-core/contracts';
import type { CrmHttpApplication } from '@rental-os/crm-core/nest';
import type { createRenewalWatch } from './renewal-watch';
import { readWatchPolicyOn, saveWatchPolicyOn } from './renewal-watch-policy';

type Tx = Prisma.TransactionClient;
type Service = Pick<NonNullable<CrmHttpApplication['renewalTasks']>, 'policy' | 'changePolicy' | 'operations' | 'watchPolicy' | 'changeWatchPolicy'>;
type Context = { tenantId: string; actorId: string };
type Authority = ReturnType<typeof createPublicTenantTaskAuthority>;
type Enable = Extract<CrmRenewalPolicyChange, { action: 'enable' }>;
const denied = () => new CrmError('denied', '需要企业参数和 CRM 配置管理权限');
const changed = () => new CrmError('revision_conflict', '续租协作配置或模型已变化，请重新核对');

type Root = Prisma.AiCollaborationGetPayload<{}>;
type Participant = Pick<CrmRenewalTaskRecord['participants'][number], 'role' | 'taskId' | 'required' | 'status'>;
export async function readRenewalUsageOn(tx: Tx, root: Root, tenantId: string, participants: Participant[]) {
  const limits = readAiCollaborationOriginalPolicy(root);
  const usage = await readAiCollaborationResourceBreakdown(tx, root, participants, limits);
  const ids = participants.flatMap(member => member.taskId ? [member.taskId] : []);
  const modelUsage = ids.includes(root.rootTaskId) ? await readAiCollaborationModelUsage(tx, root, ids, tenantId, limits.model) : null;
  return { modelUsage, resourceUsage: usage?.total ?? null, supplementsPerRole: limits.supplementsPerRole, maxQueueMs: limits.maxQueueMs,
    roleUsage: usage ? { roles: usage.roles, professional: usage.professional } : undefined };
}

export async function readRenewalPlanOn(tx: Tx, root: Root) {
  const { scopeId, rootTaskId: taskId } = root;
  const version = await tx.aiCollaborationPlan.findUnique({ where: { scopeId_collaborationId_revision: {
    scopeId, collaborationId: taskId, revision: root.planRevision } } });
  const plan = version?.content as unknown as AiCollaborationPlan;
  if (!version || !plan || hash(plan) !== version.contentHash || plan.collaborationId !== taskId || plan.revision !== root.planRevision
    || plan.templateId !== root.templateId || plan.templateVersion !== root.templateVersion || plan.mode !== root.mode
    || !Array.isArray(plan.nodes) || !plan.nodes.length || plan.nodes.length > 7
    || new Set(plan.nodes.map(node => node.nodeId)).size !== plan.nodes.length
    || plan.nodes.some(node => node.nodeId !== node.role + ':' + node.generation)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  return plan;
}

/** 原任务已核权。预检不发放执行资格，实际预占仍在 Gateway 和 Runner 原事务内裁定。 */
export async function assertRenewalUsageOn(tx: Tx, scopeId: string, taskId: string, tenantId: string, requiresModel: boolean,
  supplement?: Exclude<Participant['role'], 'coordinator'>) {
  const root = await tx.aiCollaboration.findUnique({ where: { scopeId_id: { scopeId, id: taskId } } });
  if (!root || root.rootTaskId !== taskId || root.cancelRequestedAt) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  const plan = await readRenewalPlanOn(tx, root);
  const dispatches = await tx.aiCollaborationDispatch.findMany({ where: { scopeId, collaborationId: taskId },
    select: { nodeId: true, dispatchKey: true, taskId: true, task: { select: { status: true, creationKey: true, ownerId: true } } }, take: 8 });
  if (dispatches.some(row => !plan.nodes.some(node => node.nodeId === row.nodeId && node.dispatchKey === row.dispatchKey
    && node.taskKey === row.task.creationKey && row.task.ownerId === root.ownerId && (node.role === 'coordinator') === (row.taskId === taskId))))
    throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  const participants = plan.nodes.map((node): Participant => {
    const row = dispatches.find(item => item.nodeId === node.nodeId);
    return { role: node.role, required: node.required, taskId: node.role === 'coordinator' ? taskId : row?.taskId,
      status: row ? CrmRenewalTaskRecordSchema.shape.status.parse(row.task.status.toLowerCase()) : null };
  });
  if (supplement) {
    if (participants.some(item => item.role === 'coordinator' ? item.status !== null : item.status !== 'succeeded')
      || !participants.some(item => item.role === supplement)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    participants.push({ role: supplement, status: null, required: true });
  }
  if (crmRenewalBudgetBlocker({ ...await readRenewalUsageOn(tx, root, tenantId, participants), participants }, requiresModel))
    throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
}

// 专业补充需企业显式预留调用和步骤。两次分析共享原岗位时间与产出上限。
// 公共策略要求预留正数专业资源，关闭全部专业岗位时模型额度严格为零。
function configuration(limits: Enable['limits'], { routeRef, routeRevision }: Pick<Enable['route'], 'routeRef' | 'routeRevision'>) {
  const count = Number(limits.customerAnalysis) + Number(limits.rentalAnalysis) + Number(limits.policyKnowledge);
  const analyses = limits.allowSupplements ? 2 : 1;
  const calls = count * analyses, pool = Math.max(1, count), professionalCalls = Math.max(1, calls);
  const resources = (slots: number, steps: number, calls = slots) => ({ steps, calls,
    active_ms: slots * limits.activeSeconds * 1000, output_bytes: slots * limits.outputBytes });
  const role = (enabled: boolean, coordinator = false) => {
    const attempts = coordinator || !enabled ? 1 : analyses;
    return { enabled, routeRef, routeRevision, allowOptionalFailure: false, contextBytes: limits.contextBytes,
      outputTokens: limits.outputTokens, resources: resources(1, coordinator ? 2 : attempts, attempts) };
  };
  return parseAiCollaborationPolicy({ contractVersion: 'ai-collaboration-policy-v1', defaultMode: 'single',
    ...(limits.allowSupplements && { supplementsPerRole: 1 }),
    maxConcurrent: 1, maxTenantConcurrent: limits.tenantConcurrency, maxQueueMs: limits.queueSeconds * 1000,
    maxWallMs: limits.wallMinutes * 60000, maxLeaseMs: 30000, maxReadRetries: 0,
    resources: { total: resources(1 + pool, 2 + professionalCalls, 1 + professionalCalls),
      professionals: resources(pool, professionalCalls, professionalCalls) },
    model: { total: { unit: 'calls', value: 1 + calls }, professionals: { unit: 'calls', value: calls }, maximumReservations: 1 + professionalCalls },
    roles: { coordinator: role(true, true), customer_analysis: role(limits.customerAnalysis),
      rental_analysis: role(limits.rentalAnalysis), policy_knowledge: role(limits.policyKnowledge) },
    approval: 'original_member_original_policy', businessAction: 'crm_customer_task_create_self_v1' });
}

function editableLimits(policy: AiCollaborationPolicyConfiguration) {
  const lead = policy.roles.coordinator;
  const parsed = CrmRenewalPolicyLimitsSchema.safeParse({ customerAnalysis: policy.roles.customer_analysis.enabled,
    ...(policy.supplementsPerRole && { allowSupplements: true }),
    rentalAnalysis: policy.roles.rental_analysis.enabled, policyKnowledge: policy.roles.policy_knowledge.enabled,
    tenantConcurrency: policy.maxTenantConcurrent,
    wallMinutes: policy.maxWallMs / 60000, queueSeconds: policy.maxQueueMs / 1000,
    activeSeconds: lead.resources.active_ms / 1000, outputBytes: lead.resources.output_bytes,
    contextBytes: lead.contextBytes, outputTokens: lead.outputTokens });
  // 不把其他受信版本的独立岗位额度投影成同额再覆盖。
  return parsed.success && hash(configuration(parsed.data, lead)) === hash(policy) ? parsed.data : null;
}

export function createRenewalPolicy(input: {
  db: PrismaClient; clock(): Date; authority: Authority;
  watch?: ReturnType<typeof createRenewalWatch>;
  crm: Parameters<typeof createCrmRenewalTaskParticipant<Tx>>[0];
  assertDataAvailable(tx: Tx): Promise<void>;
  entitlementOn(tx: Tx, tenantId: string): Promise<number>;
}): Service {
  const { db, crm, clock } = input;
  async function manage<T>(request: Parameters<Service['policy']>[0], principal: Parameters<Service['policy']>[1],
    work: (settings: ReturnType<typeof createPublicAiCollaborationSettings>, context: Context,
      participant: TenantConfigurationTransactionParticipant<Tx>, authorize: (subject: Context) => Promise<void>) => Promise<T>,
    enable?: Enable) {
    if (principal.audience !== 'operator') throw denied();
    const context = { tenantId: principal.tenantId, actorId: principal.subjectId };
    const bound = await input.authority.bind(request);
    try {
      const participant = createTenantConfigurationTransactions<Tx>({ principalAuthority: crm.principals,
        requiredPermission: 'system:params:manage', async assertDataAvailable(tx) {
          await input.assertDataAvailable(tx);
          const lease = await crm.principals.lock(tx, principal, context.tenantId);
          const user = await lease.revalidate();
          if (!hasEffectivePermission(user.permissions, 'crm:settings:manage')) throw denied();
          await crm.access.requireMember(tx, user, 'crm');
          await crm.access.requireBusinessAdmission(tx, 'crm');
          const binding = await crm.access.binding(tx, { tenantId: context.tenantId, coreId: 'crm' });
          if (!binding || binding.container) throw denied();
        } });
      const authorize = async (subject: Context) => {
        const current = await bound.identities.resolve();
        if (subject.actorId !== current.actor.userId || subject.tenantId !== current.scope.tenantId
          || !hasEffectivePermission(current.access.permissions, 'crm:settings:manage')) throw denied();
      };
      const settings = createPublicAiCollaborationSettings({ db, participant, clock, authorize,
        async assertConfiguration(tx, subject, policy) {
          const route = await readCollaborationTextRouteOn(tx, subject.tenantId);
          if (!route || !enable || hash(route) !== hash(enable.route) || hash(policy) !== hash(configuration(enable.limits, route)))
            throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
          await input.entitlementOn(tx, subject.tenantId);
        } });
      const result = await work(settings, context, participant, authorize);
      bound.assertCurrent();
      return result;
    } catch (error) {
      if (error instanceof AiTaskRepositoryError && error.code === 'AI_REVISION_CONFLICT') throw changed();
      if (error instanceof AiTaskRepositoryError && error.code === 'AI_INVALID_INPUT') throw new CrmError('state_conflict', '请核对时限和各岗位资源上限');
      if (error instanceof Error && 'code' in error && error.code === 'FORBIDDEN') throw denied();
      throw error;
    } finally { bound.close(); }
  }
  // 巡检只依赖原租户管理权和数据就绪，关闭模型或未创建模型作用域时仍可停用巡检。
  function manageWatch<T>(request: Parameters<Service['policy']>[0], principal: Parameters<Service['policy']>[1],
    work: (tx: Tx, context: Context) => Promise<T>) {
    return manage(request, principal, async (_, context, participant, authorize) => {
      await authorize(context);
      const result = await db.$transaction(async tx => {
        const lease = await beginTenantConfigurationTransaction(tx, context, participant);
        try {
          const saved = await work(tx, context);
          await lease.revalidate();
          return saved;
        } finally { lease.close(); }
      }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
      await authorize(context);
      return result;
    });
  }
  return {
    watchPolicy(request, principal) {
      return manageWatch(request, principal, (tx, ctx) => readWatchPolicyOn(tx, ctx.tenantId));
    },
    changeWatchPolicy(request, principal, raw) {
      const command = CrmRenewalWatchPolicyChangeSchema.parse(raw);
      return manageWatch(request, principal, (tx, ctx) => saveWatchPolicyOn(tx, ctx, command));
    },
    operations(request, principal) {
      return manage(request, principal, async (settings, context) => ({ ...await settings.operations(context),
        watch: input.watch?.watchStatus() ?? { state: 'not_installed' as const, lastScanAt: null } }));
    },
    policy(request, principal) {
      return manage(request, principal, async (settings, context): Promise<CrmRenewalPolicy> => {
        const value = await settings.read(context, { includeTextRoute: true });
        const role = value.configured ? value.configuration.roles.coordinator : null;
        return { revision: value.revision, enabled: value.enabled, currentTime: clock().toISOString(), route: value.route ?? null,
          routeCurrent: !!value.route && role?.routeRef === value.route.routeRef && role.routeRevision === value.route.routeRevision,
          expiresAt: value.configured ? value.expiresAt.toISOString() : null,
          limits: value.configured ? editableLimits(value.configuration) : null };
      });
    },
    changePolicy(request, principal, raw) {
      const command = CrmRenewalPolicyChangeSchema.parse(raw), { expectedRevision } = command;
      if (command.action === 'disable') return manage(request, principal, (settings, context) => settings.disable(context, { expectedRevision }));
      return manage(request, principal, async (settings, context) => {
        const previous = await settings.read(context);
        if (previous.configured && !editableLimits(previous.configuration)) throw changed();
        return settings.save(context, { expectedRevision, enabled: true, expiresAt: new Date(command.expiresAt),
          configuration: configuration(command.limits, command.route) });
      }, command);
    }
  };
}

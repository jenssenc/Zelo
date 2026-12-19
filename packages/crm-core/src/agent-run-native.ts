/** 原研究输入/计划发布与Run准备计量；复用公共仓储，不启动Runner、模型、业务写入或外发。 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { HttpException } from "@nestjs/common";
import type { PlatformCoreBusinessAudit } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { withAiTaskHeldPreparationDefinition, type AiTaskRunnerLease, type AiTaskRunnerPlan,
  type AiTaskPreparationDefinition } from "@rental-os/platform-server/ai-runtime";
import type { createPublicTenantTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { createPublicAiTaskMeasuredRunnerPorts } from "@rental-os/ai-native-server/task-measured-effects";
import { createPublicAiTaskTransitions, createPublicAiTaskRunnerOutcomePort } from "@rental-os/ai-native-server/task-transitions";
import { aiTaskRunPlanSchema, type TaskRunPlanAuthority } from "@rental-os/ai-native-server/task-runner-resources";
import type { AiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { AiTaskExecutionBudgetError } from "@rental-os/ai-native-server/task-resource-ledger";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CrmAgentGoalService } from "./agent-goal-service";
import { CrmError } from "./contracts";
import type { CrmAiResearchReader } from "./ai-research-postgres";
import type { CrmAgentResearchTaskRequest } from "./agent-task-contracts";
import { CRM_AI_RESEARCH_TOOLS } from "./ai-research-contracts";
import { createCrmAiResearchExecutor } from "./ai-research-native";
import { CRM_AGENT_RESEARCH_RUN_POLICY, prepareCrmAgentResearchRun, type CrmAgentResearchRunLimits } from "./agent-run-contracts";

type Tx = Prisma.TransactionClient;
type Authority = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>["bind"]>>;
type Context = Awaited<ReturnType<Authority["principalOn"]>>;
type Link = { request: CrmAgentResearchTaskRequest; scopeId: string; inputHash: string; runId: string };
const denied = () => new AiTaskExecutionBudgetError("AI_ACCESS_DENIED");
const transactionOptions = { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 5000 } as const;

/** 由原Task来源选装；readTaskOn只提供同一事务已核原引用，不替代原目标和主体复权。 */
export function createCrmAgentResearchRunPreparation(input: {
  db: PrismaClient; authority: Authority; transactions: AiTaskTransactionBoundary<Tx>;
  goals: Pick<CrmAgentGoalService<Tx>, "researchRunSourceOn">; audit: PlatformCoreBusinessAudit<Tx>;
  principals: Pick<PlatformPrincipalAuthority<Tx>, "current">; research: CrmAiResearchReader<Tx>;
  limits: CrmAgentResearchRunLimits; readTaskOn(tx: Tx, context: Context, taskId: string): Promise<Link>; clock?: () => Date;
}) {
  const { db, authority, transactions, goals, audit, clock = () => new Date() } = input;
  const active = (signal?: AbortSignal) => { authority.assertCurrent(); if (signal?.aborted) throw denied(); };
  const once = <T>(work: () => Promise<T>) => transactions.withAiTaskTransactionAuthority(authority.transaction, work);
  const sourceFailure = (error: unknown): never => {
    if (error instanceof CrmError && ["denied", "not_found", "revision_conflict", "state_conflict", "not_initialized"].includes(error.code)
      || error instanceof HttpException && [401, 403].includes(error.getStatus())
      || error instanceof Error && "code" in error && error.code === "AI_ACCESS_DENIED") throw denied();
    throw error;
  };
  const source = async (taskId: string, runId: string, lease?: AiTaskRunnerLease, transaction?: Tx) => {
    active();
    const read = async (tx: Tx) => {
      const context = await authority.actionOn(tx, taskId, "transition_task");
      if (context.scope.kind !== "tenant" || context.actor.kind !== "user" || context.audience !== "operator"
        || !("access" in context) || !context.access.permissions.includes("crm:agent:run")) throw denied();
      const tenantContext: Context = { ...context, audience: "operator", actor: context.actor, scope: context.scope };
      const link = await input.readTaskOn(tx, tenantContext, taskId);
      if (link.runId !== runId) throw denied();
      const who = { tenantId: context.scope.tenantId, subjectId: context.actor.userId, audience: "operator" as const };
      const original = await goals.researchRunSourceOn(tx, who, link.request);
      if (original.inputHash !== link.inputHash) throw denied();
      const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeId: link.scopeId, ownerKind: "USER", ownerId: who.subjectId,
        archivedAt: null, cancelRequestedAt: null, status: { in: ["QUEUED", "RUNNING"] } }, select: { revision: true } });
      const run = await tx.aiRun.findFirst({ where: { id: runId, taskId, scopeId: link.scopeId, actorKind: "USER", actorId: who.subjectId,
        sequence: 1, status: { in: ["QUEUED", "RUNNING"] }, endedAt: null, inputReceiptId: null, resourceOriginRunId: null,
        gatewayRouteRef: null, promptVersion: null }, select: { revision: true, fencingToken: true, leaseOwnerId: true, leaseExpiresAt: true } });
      if (!task || !run || lease && (lease.taskId !== taskId || lease.runId !== runId || lease.revision !== run.revision
        || lease.fencingToken !== run.fencingToken.toFixed(0) || lease.holderId !== run.leaseOwnerId || !run.leaseExpiresAt
        || run.leaseExpiresAt <= clock() || lease.expiresAt && Date.parse(lease.expiresAt) !== run.leaseExpiresAt.getTime())) throw denied();
      const prepared = prepareCrmAgentResearchRun(original, { taskId, runId, tenantId: who.tenantId, ownerId: who.subjectId }, input.limits);
      const saved = await tx.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { scopeId: link.scopeId, taskId, runId } } });
      if (saved) {
        const parsed = aiTaskRunPlanSchema.safeParse(saved.payload), { bindingHash, ...expected } = prepared.definition;
        if (!parsed.success || saved.planHash !== requestFingerprint(parsed.data) || saved.authorityHash !== bindingHash
          || saved.policyVersion !== CRM_AGENT_RESEARCH_RUN_POLICY
          || requestFingerprint({ taskId: parsed.data.taskId, runId: parsed.data.runId, steps: parsed.data.steps, limits: parsed.data.limits })
            !== requestFingerprint(expected)) throw denied();
        const rows = await tx.aiTaskActionInput.findMany({ where: { scopeId: link.scopeId, taskId, runId }, take: 33 });
        if (rows.length !== prepared.inputs.length || prepared.inputs.some(value => {
          const row = rows.find(row => row.registrationRef === value.registrationRef);
          return !row || row.id !== value.id || row.toolCode !== value.toolCode || row.toolVersion !== value.toolVersion
            || row.fingerprint !== value.fingerprint || row.policyRevision !== 1 || row.expiresAt.toISOString() !== prepared.expiresAt
            || requestFingerprint(row.payload) !== requestFingerprint(value.payload);
        })) throw denied();
      }
      await authority.actionOn(tx, taskId, "transition_task"); active();
      return { ...prepared, scopeId: link.scopeId, taskRevision: task.revision, who, inputHash: link.inputHash, request: link.request };
    };
    if (transaction) return read(transaction).catch(sourceFailure);
    return once(() => db.$transaction(tx => transactions.withAiTaskTransaction(tx, { kind: "task_control", taskId }, () => read(tx)), transactionOptions))
      .catch(sourceFailure);
  };
  const proof = async (plan: AiTaskRunnerPlan | AiTaskPreparationDefinition, lease: AiTaskRunnerLease, tx?: Tx) => {
    const expected = await source(lease.taskId, lease.runId, lease, tx), { bindingHash, ...base } = expected.definition;
    const actual = "bindingHash" in plan ? plan : { taskId: plan.taskId, runId: plan.runId, steps: plan.steps, limits: plan.limits };
    // Task修订在后继步骤中变化；原计划/额度不因此变更。发布时的Task CAS由原仓储核定。
    if (requestFingerprint(actual) !== requestFingerprint("bindingHash" in plan ? expected.definition : base)) throw denied();
    return { authorityHash: bindingHash, policyVersion: CRM_AGENT_RESEARCH_RUN_POLICY, expiresAt: expected.expiresAt };
  };
  const planAuthority: Parameters<typeof createPublicAiTaskMeasuredRunnerPorts>[0]['planAuthority'] = { authorize: proof, authorizePreparation: proof };
  const native = authority.measuredEffects(db, transactions, transactionOptions);
  const tools = createCrmAiResearchExecutor({ db, authority, transactions, principals: input.principals, research: input.research, clock });
  const ports = createPublicAiTaskMeasuredRunnerPorts({ db, transactions, scopes: authority.resourceScopes, planAuthority,
    actions: native.actions, execution: native.execution, tools, wall: clock,
    nativeEffectReads: { authority: native.authority, tools: CRM_AI_RESEARCH_TOOLS.map(({ code, version }) => ({ code, version })) },
    toolCatalog: { async resolve(code, version) { return CRM_AI_RESEARCH_TOOLS.some(tool => tool.code === code && tool.version === version)
      ? { modelCall: false } : null; } } });
  const transitions = createPublicAiTaskTransitions({ db, authority, transactions, clock });
  const taskOutcome = createPublicAiTaskRunnerOutcomePort(transitions, ports.tasks, { observeMetadata: true });
  return Object.freeze({ ports, taskOutcome, withAuthority: once, planAuthority,
    /** 原Runner在持有租约并启动Run后调用；构造回调本身不claim、计量或执行。 */
    async prepare(taskId: string, runId: string) {
      const selected = await source(taskId, runId);
      return withAiTaskHeldPreparationDefinition(async held => {
        active(held.signal);
        if (held.lease.taskId !== taskId || held.lease.runId !== runId) throw denied();
        const { bindingHash: _, ...plan } = selected.definition;
        await ports.plans.savePlan({ ...plan, taskRevision: held.taskRevision }, held.lease, async (tx, scopeId) => {
          active(held.signal);
          const live = await source(taskId, runId, held.lease, tx);
          if (scopeId !== selected.scopeId || requestFingerprint(live.definition) !== requestFingerprint(selected.definition)) throw denied();
          const policy = await tx.aiTaskActionPolicy.findUnique({ where: { scopeId_taskId_operation: { scopeId, taskId, operation: "transition_task" } } });
          if (!policy || policy.revision !== 1 || policy.expiresAt.toISOString() !== live.expiresAt
            || requestFingerprint(policy.requiredPermissions) !== requestFingerprint(live.permissions)) throw denied();
          if (await tx.aiTaskActionInput.count({ where: { scopeId, taskId, runId } })) throw denied();
          for (const value of live.inputs) await tx.aiTaskActionInput.create({ data: { scopeId, taskId, runId, id: value.id,
            registrationRef: value.registrationRef, toolCode: value.toolCode, toolVersion: value.toolVersion, fingerprint: value.fingerprint,
            policyRevision: policy.revision, expiresAt: policy.expiresAt, payload: value.payload } });
          await audit.recordCoreBusinessReceipt(tx, { tenantId: live.who.tenantId, userId: live.who.subjectId, coreId: "crm",
            targetType: "crm-agent-research-plan", targetId: live.request.goalId, operationId: runId, revision: live.request.expectedRevision,
            fingerprint: requestFingerprint({ definition: live.definition, inputs: live.inputs }), state: "run_inputs_published" });
          if (requestFingerprint((await source(taskId, runId, held.lease, tx)).definition) !== requestFingerprint(selected.definition)) throw denied();
          active(held.signal);
        });
        active(held.signal);
      }, selected.definition);
    }
  });
}

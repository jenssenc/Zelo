/** 将真实 CRM 读取交给公共计量 Runner。只消费已保存的 Task/Step/输入及当前原签名主体。
 * 不创建Task、派发模型、保存批准、执行写入或恢复unknown；这些仍由各原参加者负责。 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { TaskRegisteredExecutor } from "@rental-os/ai-native-server/task-measured-effects";
import type { createPublicTenantTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { aiStepActionId } from "@rental-os/ai-native-server/task-steps";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_AI_RESEARCH_SCENE, CRM_AI_RESEARCH_TOOLS, CRM_AI_RESEARCH_TOOL_VERSION, type CrmAiResearchToolCode } from "./ai-research-contracts";
import { prepareCrmAiResearchInput } from "./ai-research-input";
import type { CrmAiResearchReader } from "./ai-research-postgres";

type Tx = Prisma.TransactionClient;
type BoundTenant = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>["bind"]>>;
type Invocation = Parameters<NonNullable<Awaited<ReturnType<TaskRegisteredExecutor["resolve"]>>>["execute"]>[0];
type Database = Pick<PrismaClient, "$transaction">;
const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");

export function createCrmAiResearchExecutor(input: { db: Database; authority: BoundTenant;
  transactions: AiTaskTransactionBoundary<Tx>; principals: Pick<PlatformPrincipalAuthority<Tx>, "current">;
  research: CrmAiResearchReader<Tx>; clock?: () => Date }): TaskRegisteredExecutor {
  if (typeof input.db?.$transaction !== "function" || !isStrictAiTaskTransactionBoundary(input.transactions) || typeof input.authority?.actionOn !== "function"
    || typeof input.authority.assertCurrent !== "function" || typeof input.principals?.current !== "function"
    || typeof input.research?.readOn !== "function") throw denied();
  const { db, authority, transactions, principals, research } = input, clock = input.clock ?? (() => new Date());
  const active = (signal: AbortSignal) => { authority.assertCurrent(); if (signal.aborted) throw denied(); };
  const original = async (tx: Tx, invocation: Invocation, code: CrmAiResearchToolCode, signal: AbortSignal) => {
    active(signal);
    const context = await authority.actionOn(tx, invocation.taskId, "transition_task"), principal = principals.current();
    if (context.scope.kind !== "tenant" || context.actor.kind !== "user" || context.audience !== "operator"
      || !("access" in context)
      || context.scope.tenantId !== principal.tenantId || context.actor.userId !== principal.subjectId
      || principal.audience !== "operator" || !context.access.permissions.includes("crm:agent:run")
      || invocation.lease.taskId !== invocation.taskId || invocation.lease.runId !== invocation.runId
      || invocation.clarifications?.length) throw denied();
    const task = await tx.aiTask.findFirst({ where: { id: invocation.taskId, scopeKind: "TENANT", audience: "OPERATOR",
      ownerKind: "USER", ownerId: principal.subjectId, scope: { is: { kind: "TENANT", tenantId: principal.tenantId, workspaceId: null } },
      sceneCode: CRM_AI_RESEARCH_SCENE.code, sceneVersion: CRM_AI_RESEARCH_SCENE.version, archivedAt: null, cancelRequestedAt: null,
      status: "RUNNING" }, select: { id: true, scopeId: true, revision: true,
        scope: { select: { kind: true, scopeKey: true, tenantId: true, workspaceId: true } } } });
    if (!task) throw denied();
    const key = { scopeId: task.scopeId, taskId: task.id, runId: invocation.runId };
    const row = await tx.aiTaskActionInput.findFirst({ where: { ...key, id: invocation.inputRef, toolCode: code,
      toolVersion: CRM_AI_RESEARCH_TOOL_VERSION, fingerprint: invocation.fingerprint } });
    const step = await tx.aiStep.findFirst({ where: { ...key, id: invocation.stepId, actionId: invocation.actionId,
      inputRef: invocation.inputRef, requestFingerprint: invocation.fingerprint, toolCode: code, toolVersion: CRM_AI_RESEARCH_TOOL_VERSION,
      status: "RUNNING", resultRef: null },
      select: { revision: true, effect: true } });
    const run = await tx.aiRun.findFirst({ where: { scopeId: key.scopeId, taskId: key.taskId, id: invocation.runId, actorKind: "USER", actorId: principal.subjectId,
      leaseOwnerId: invocation.lease.holderId, revision: invocation.lease.revision, status: "RUNNING", endedAt: null },
      select: { fencingToken: true, leaseExpiresAt: true } });
    const policy = await tx.aiTaskActionPolicy.findFirst({ where: { scopeId: task.scopeId, taskId: task.id, operation: "transition_task" },
      select: { revision: true, expiresAt: true, requiredPermissions: true } });
    if (!row || !step || step.effect !== "NONE" || !run?.leaseExpiresAt || !policy || !(row.expiresAt instanceof Date)
      || !(row.expiresAt > clock()) || !(policy.expiresAt > clock()) || !(run.leaseExpiresAt > clock())
      || run.leaseExpiresAt.toISOString() !== invocation.lease.expiresAt || run.fencingToken.toString() !== invocation.lease.fencingToken
      || row.policyRevision !== policy.revision || aiStepActionId(task.scope, task.id, row.registrationRef) !== invocation.actionId
      || !Array.isArray(policy.requiredPermissions)) throw denied();
    const prepared = prepareCrmAiResearchInput(code, row.payload), permissions = policy.requiredPermissions;
    if (prepared.fingerprint !== row.fingerprint || requestFingerprint(row.payload) !== requestFingerprint(prepared.payload)
      || prepared.permissions.some(permission => !permissions.includes(permission))) throw denied();
    active(signal);
    return { principal, prepared, proof: requestFingerprint(JSON.parse(JSON.stringify({ scope: context.scope,
      actor: context.actor, access: context.access, task, input: row, step,
      run: { ...run, fencingToken: run.fencingToken.toString() }, policy }))) };
  };
  return Object.freeze({ async resolve(code: string, version: string) {
    const definition = CRM_AI_RESEARCH_TOOLS.find(tool => tool.code === code && tool.version === version);
    if (!definition) return null;
    return { operation: definition.operation, async execute(invocation: Invocation, signal: AbortSignal) {
      active(signal);
      return transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: "task_control", taskId: invocation.taskId }, async () => {
          const initial = await original(tx, invocation, definition.code, signal);
          const result = await research.readOn(tx, initial.principal, definition.code, initial.prepared.payload);
          if ((await original(tx, invocation, definition.code, signal)).proof !== initial.proof) throw denied();
          active(signal);
          return { kind: "succeeded" as const, payload: JSON.parse(JSON.stringify(result)) };
        }), { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 5000 }));
    } };
  } });
}

/** 原公共Task与CRM引用同事务；Run准备/只读执行须显式选装，不启动Worker、模型或外发。 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { HttpException } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreBusinessAudit } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { createPublicTenantTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { createPublicAiTaskPersistence, type AiTaskRepositoryOperation } from "@rental-os/ai-native-server/task-persistence";
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary, type AiTaskTransactionReference } from "@rental-os/ai-native-server/task-transactions";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import type { CrmAgentGoalService } from "./agent-goal-service";
import type { CrmAiResearchReader } from "./ai-research-postgres";
import { createCrmAgentResearchRunPreparation } from "./agent-run-native";
import { CrmAgentResearchRunLimitsSchema, prepareCrmAgentResearchRun, CRM_AGENT_RESEARCH_ORIGINAL_READ_EXPIRES_AT,
  type CrmAgentResearchRunLimits } from "./agent-run-contracts";
import { CRM_AI_RESEARCH_SCENE } from "./ai-research-contracts";
import { CrmAgentResearchTaskRequestSchema, CrmAgentResearchTaskLinkSchema, crmAgentResearchTaskCommand,
  parseCrmAgentResearchTaskReference, type CrmAgentResearchTaskRequest } from "./agent-task-contracts";

type Tx = Prisma.TransactionClient;
type BoundTenant = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>["bind"]>>;
type Context = Awaited<ReturnType<BoundTenant["principalOn"]>>;
type Database = Pick<PrismaClient, "$transaction" | "aiScope" | "aiTask" | "aiRun" | "aiTaskActionPolicy" | "aiStep" | "aiTaskResultArtifact">;
const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");
const principal = (context: Context): CorePrincipal => {
  if (context.scope.kind !== "tenant" || context.actor.kind !== "user" || context.audience !== "operator" || !("access" in context)) throw denied();
  return { tenantId: context.scope.tenantId, subjectId: context.actor.userId, audience: "operator" };
};

export function createCrmAgentResearchTaskSource(input: { db: Database; transactions: AiTaskTransactionBoundary<Tx>;
  goals: Pick<CrmAgentGoalService<Tx>, "researchTaskSourceOn"> & Partial<Pick<CrmAgentGoalService<Tx>, "researchRunSourceOn">>;
  audit: PlatformCoreBusinessAudit<Tx>; clock?: () => Date;
  /** 只有同一完整公共AI Client及实际研究/主体参加者才能选装原Run准备。 */
  runPreparation?: { db: PrismaClient; principals: Pick<PlatformPrincipalAuthority<Tx>, "current">;
    research: CrmAiResearchReader<Tx>; limits: CrmAgentResearchRunLimits; executeResearch?: true } }) {
  if (!isStrictAiTaskTransactionBoundary(input.transactions) || typeof input.db?.$transaction !== "function"
    || typeof input.goals?.researchTaskSourceOn !== "function" || typeof input.audit?.recordCoreBusinessReceipt !== "function")
    throw new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
  const { db, transactions, goals, audit } = input, clock = input.clock ?? (() => new Date());
  const runSource = goals.researchRunSourceOn, selectedRun = input.runPreparation;
  if (selectedRun && (selectedRun.db !== db || typeof runSource !== "function" || typeof selectedRun.principals?.current !== "function"
    || typeof selectedRun.research?.readOn !== "function")) throw new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
  const runLimits = selectedRun && CrmAgentResearchRunLimitsSchema.parse(selectedRun.limits);
  const now = () => { const value = clock(); if (!Number.isFinite(value.getTime())) throw denied(); return value; };
  const authorityError = (error: unknown): never => {
    if (error instanceof CrmError && ["denied", "not_found", "revision_conflict", "state_conflict", "not_initialized"].includes(error.code)
      || error instanceof HttpException && [401, 403].includes(error.getStatus())) throw denied();
    throw error;
  };
  const sourceOn = async (tx: Tx, context: Context, request: CrmAgentResearchTaskRequest, purpose: "business" | "original_receipt") => {
    try {
      if (selectedRun && runSource && purpose === "business") {
        const source = await runSource.call(goals, tx, principal(context), request);
        return { ...request, inputHash: source.inputHash, expiresAt: source.expiresAt };
      }
      return await goals.researchTaskSourceOn(tx, principal(context), request, purpose);
    }
    catch (error) { return authorityError(error); }
  };
  const parse = (sceneCode: string, inputRef: string) => { try { return parseCrmAgentResearchTaskReference(sceneCode, inputRef); } catch { throw denied(); } };
  const readLinkOn = async (tx: Tx, context: Context, request: CrmAgentResearchTaskRequest) => {
    const who = principal(context), command = crmAgentResearchTaskCommand(who.tenantId, who.subjectId, request);
    const [row] = await tx.$queryRaw<Array<{ goalRevision: bigint | number; planVersion: bigint | number; creationKey: string; inputRef: string;
      inputHash: string; scopeId: string; taskId: string; runId: string }>>`SELECT "goal_revision" AS "goalRevision","plan_version" AS "planVersion",
      "creation_key" AS "creationKey","input_ref" AS "inputRef","input_hash" AS "inputHash","scope_id" AS "scopeId","task_id" AS "taskId","run_id" AS "runId"
      FROM "crm_agent_research_tasks" WHERE "tenant_id"=${who.tenantId} AND "owner_id"=${who.subjectId}
        AND "goal_id"=${request.goalId} AND "goal_revision"=${request.expectedRevision}`;
    if (!row) return;
    const proof = await sourceOn(tx, context, request, "original_receipt");
    if (row.creationKey !== command.creationKey || row.inputRef !== command.inputRef || row.inputHash !== proof.inputHash
      || Number(row.planVersion) !== request.expectedPlanVersion) throw denied();
    return { request, link: CrmAgentResearchTaskLinkSchema.parse({ goalId: request.goalId, goalRevision: Number(row.goalRevision), planVersion: Number(row.planVersion),
      creationKey: row.creationKey, taskId: row.taskId, runId: row.runId }), scopeId: row.scopeId, inputHash: row.inputHash };
  };
  const taskOn = async (tx: Tx, context: Context, taskId: string) => {
    const who = principal(context);
    const [row] = await tx.$queryRaw<Array<{ goalId: string; revision: bigint | number; version: bigint | number }>>`SELECT "goal_id" AS "goalId",
      "goal_revision" AS revision,"plan_version" AS version FROM "crm_agent_research_tasks"
      WHERE "tenant_id"=${who.tenantId} AND "owner_id"=${who.subjectId} AND "task_id"=${taskId}`;
    if (!row) throw denied();
    const request = CrmAgentResearchTaskRequestSchema.parse({ goalId: row.goalId, expectedRevision: Number(row.revision), expectedPlanVersion: Number(row.version) });
    const original = await readLinkOn(tx, context, request);
    if (!original || original.link.taskId !== taskId) throw denied();
    const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeId: original.scopeId, scopeKind: "TENANT", audience: "OPERATOR",
      ownerKind: "USER", ownerId: who.subjectId, sceneCode: CRM_AI_RESEARCH_SCENE.code, sceneVersion: CRM_AI_RESEARCH_SCENE.version,
      inputRef: crmAgentResearchTaskCommand(who.tenantId, who.subjectId, request).inputRef, inputHash: original.inputHash,
      inputRevision: request.expectedRevision, creationKey: original.link.creationKey, archivedAt: null,
      scope: { is: { kind: "TENANT", tenantId: who.tenantId, workspaceId: null } } }, select: { id: true } });
    if (!task) throw denied(); return original;
  };
  return Object.freeze({
    /** 同一公共tenant工厂核原引用；原Step仓储沿task/task_control，不接纳模型调用或恢复新围栏。 */
    async assertReference(tx: Tx, context: Context, reference: AiTaskTransactionReference) {
      if (reference.kind === "creation") { await sourceOn(tx, context, parse(reference.sceneCode, reference.inputRef), "business"); return; }
      if (reference.kind === "task_control" && reference.operation === undefined) { await taskOn(tx, context, reference.taskId); return; }
      if (selectedRun && reference.kind === "task") {
        const original = await taskOn(tx, context, reference.taskId); await sourceOn(tx, context, original.request, "business"); return;
      }
      if (selectedRun && reference.kind === "task_control" && reference.operation === "release_run") {
        await taskOn(tx, context, reference.taskId); return;
      }
      throw denied();
    },
    async assertTaskAction(_reader: unknown, context: Context, taskId: string, operation: AiTaskRepositoryOperation, tx?: Tx) {
      const originalRead = operation === "read_metadata" || selectedRun && ["read_step_terminal", "release_run"].includes(operation);
      const work = selectedRun && ["claim_run", "transition_task"].includes(operation);
      if (!originalRead && !work || operation === "release_run" && !("access" in context && context.access.permissions.includes("crm:agent:run"))) throw denied();
      const read = async (transaction: Tx) => {
        const original = await taskOn(transaction, context, taskId);
        if (work) await sourceOn(transaction, context, original.request, "business");
      };
      if (tx) { await read(tx); return; }
      await db.$transaction(read, { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 5000 });
    },
    bind(authority: BoundTenant) {
      if (typeof authority?.principalOn !== "function" || typeof authority.assertCurrent !== "function" || !authority.transaction) throw denied();
      const observe = async (request: CrmAgentResearchTaskRequest, purpose: "business" | "original_receipt", tx?: Tx) => {
        authority.assertCurrent();
        const work = async (transaction: Tx) => {
          const context = await authority.principalOn(transaction), proof = await sourceOn(transaction, context, request, purpose);
          await authority.principalOn(transaction); authority.assertCurrent(); return { context, proof };
        };
        try {
          if (purpose === "original_receipt") return await db.$transaction(work, { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 5000 });
          const reference = { kind: "creation" as const, inputRef: "crm-goal:" + request.goalId + ":" + request.expectedRevision + ":" + request.expectedPlanVersion,
            sceneCode: CRM_AI_RESEARCH_SCENE.code };
          if (tx) return await transactions.withHeldAiTaskTransaction(tx, reference, () => work(tx));
          return await transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(transaction =>
            transactions.withAiTaskTransaction(transaction, reference, () => work(transaction)), { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 5000 }));
        } catch (error) {
          // 原边界先复验身份，再进入来源回调；已知撤权在外围映射，不能误报为存储未知。
          return authorityError(error);
        }
      };
      const creation = {
        async resolve(sceneCode: string, inputRef: string, tx?: Tx) {
          const { context, proof } = await observe(parse(sceneCode, inputRef), "business", tx);
          return { context, creationAllowed: true as const, sceneCode, sceneVersion: CRM_AI_RESEARCH_SCENE.version,
            inputRef, inputRevision: proof.expectedRevision, inputHash: proof.inputHash };
        },
        async assertCreationOpen(tx: Tx, command: { creationKey: string; sceneCode: string; inputRef: string }) {
          const request = parse(command.sceneCode, command.inputRef), { context } = await observe(request, "business", tx), who = principal(context);
          if (requestFingerprint(command) !== requestFingerprint(crmAgentResearchTaskCommand(who.tenantId, who.subjectId, request))) throw denied();
        },
        async registerActions(tx: Tx, created: { taskId: string; runId: string; scopeId: string; inputRef: string }) {
          const request = parse(CRM_AI_RESEARCH_SCENE.code, created.inputRef), { context, proof } = await observe(request, "business", tx), who = principal(context);
          const command = crmAgentResearchTaskCommand(who.tenantId, who.subjectId, request);
          const verify = async () => {
            const task = await tx.aiTask.findFirst({ where: { id: created.taskId, scopeId: created.scopeId, scopeKind: "TENANT", audience: "OPERATOR",
              ownerKind: "USER", ownerId: who.subjectId, sceneCode: command.sceneCode, sceneVersion: CRM_AI_RESEARCH_SCENE.version,
              inputRef: command.inputRef, inputRevision: request.expectedRevision, inputHash: proof.inputHash, creationKey: command.creationKey,
              status: "QUEUED", revision: 1, archivedAt: null, cancelRequestedAt: null, resultRef: null,
              scope: { is: { kind: "TENANT", tenantId: who.tenantId, workspaceId: null } } }, select: { id: true } });
            const run = await tx.aiRun.findFirst({ where: { id: created.runId, scopeId: created.scopeId, taskId: created.taskId,
              actorKind: "USER", actorId: who.subjectId, sequence: 1, revision: 1, status: "QUEUED", fencingToken: "0",
              leaseOwnerId: null, leaseExpiresAt: null, startedAt: null, endedAt: null, gatewayRouteRef: null, promptVersion: null,
              inputReceiptId: null, resourceOriginRunId: null }, select: { id: true } });
            if (!task || !run) throw denied();
          };
          await verify();
          if (await tx.$executeRaw`INSERT INTO "crm_agent_research_tasks" ("tenant_id","goal_id","goal_revision","plan_version","owner_id","creation_key",
            "input_ref","input_hash","scope_id","task_id","run_id","created_at") VALUES (${who.tenantId},${request.goalId},${request.expectedRevision},
            ${request.expectedPlanVersion},${who.subjectId},${command.creationKey},${command.inputRef},${proof.inputHash},
            ${created.scopeId},${created.taskId},${created.runId},(CAST(${now()} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'))` !== 1) throw denied();
          const expiresAt = proof.expiresAt ? new Date(proof.expiresAt) : null;
          if (!expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now().getTime()) throw denied();
          // 未选装Run时沿原元数据截止；选装后的原计量/租约收尾另有当前读权，不续期新工作。
          const originalExpiresAt = selectedRun ? new Date(CRM_AGENT_RESEARCH_ORIGINAL_READ_EXPIRES_AT) : expiresAt;
          await tx.aiTaskActionPolicy.create({ data: { scopeId: created.scopeId, taskId: created.taskId, operation: "read_metadata", revision: 1,
            requiredPermissions: ["crm:agent:read"], expiresAt: originalExpiresAt } });
          if (selectedRun && runSource && runLimits) {
            const source = await runSource.call(goals, tx, who, request);
            const prepared = prepareCrmAgentResearchRun(source, { taskId: created.taskId, runId: created.runId,
              tenantId: who.tenantId, ownerId: who.subjectId }, runLimits);
            for (const operation of ["claim_run", "transition_task", "release_run", "read_step_terminal"] as const)
              await tx.aiTaskActionPolicy.create({ data: { scopeId: created.scopeId, taskId: created.taskId, operation, revision: 1,
                requiredPermissions: operation === "read_step_terminal" ? ["crm:agent:read"]
                  : operation === "release_run" ? ["crm:agent:read", "crm:agent:run"] : prepared.permissions,
                expiresAt: operation === "read_step_terminal" || operation === "release_run" ? originalExpiresAt : expiresAt } });
          }
          await audit.recordCoreBusinessReceipt(tx, { tenantId: who.tenantId, userId: who.subjectId, coreId: "crm", targetType: "crm-agent-research-task",
            targetId: request.goalId, operationId: created.taskId, revision: request.expectedRevision, fingerprint: proof.inputHash, state: "metadata_created" });
          await observe(request, "business", tx); await verify();
        }
      };
      const persistence = createPublicAiTaskPersistence({ db, transactions, actions: authority.actions, creation,
        creationReceipt: { async resolve(sceneCode: string, inputRef: string) {
          const { context, proof } = await observe(parse(sceneCode, inputRef), "original_receipt");
          return { context, sceneCode, sceneVersion: CRM_AI_RESEARCH_SCENE.version, inputRef, inputRevision: proof.expectedRevision, inputHash: proof.inputHash };
        } }, clock });
      const commandFor = async (raw: unknown) => {
        authority.assertCurrent(); const request = CrmAgentResearchTaskRequestSchema.parse(raw), context = await authority.identities.resolve(), who = principal(context);
        return { request, command: crmAgentResearchTaskCommand(who.tenantId, who.subjectId, request) };
      };
      const originalLink = (request: CrmAgentResearchTaskRequest) => db.$transaction(async tx => {
        const context = await authority.principalOn(tx), original = await readLinkOn(tx, context, request);
        await authority.principalOn(tx); authority.assertCurrent(); if (!original) throw denied(); return original.link;
      }, { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 5000 });
      const runPreparation = selectedRun && runSource && runLimits ? createCrmAgentResearchRunPreparation({ db: selectedRun.db,
        authority, transactions, goals: { researchRunSourceOn: runSource.bind(goals) }, audit,
        principals: selectedRun.principals, research: selectedRun.research, limits: runLimits, clock, executeResearch: selectedRun.executeResearch,
        async readTaskOn(tx, context, taskId) {
          const original = await taskOn(tx, context, taskId);
          return { request: original.request, scopeId: original.scopeId, inputHash: original.inputHash, runId: original.link.runId };
        } }) : undefined;
      const execution = runPreparation?.execution ? "readonly_research" as const : "unavailable" as const;
      return Object.freeze({ async create(raw: unknown) {
        const { request, command } = await commandFor(raw), task = await persistence.create(authority.transaction, command), link = await originalLink(request);
        if (task.taskId !== link.taskId || task.runId !== link.runId) throw denied(); return { link, task, execution };
      }, async readOriginal(raw: unknown) {
        const { request, command } = await commandFor(raw), receipt = await persistence.readCreation(command);
        if (receipt.state !== "observed") return { ...receipt, link: null, execution: "unavailable" as const };
        const link = await originalLink(request);
        if (receipt.task.taskId !== link.taskId || receipt.task.runId !== link.runId) throw denied();
        return { ...receipt, link, execution };
      }, ...(runPreparation ? { runPreparation } : {}) });
    }
  });
}

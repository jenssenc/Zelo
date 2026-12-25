/** 受权关联与协作观察。运行/恢复委托给同一02 runtime，不建立worker或第二份结果账。 */
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { registerCoreCollaborations, CollaborationIdSchema, CollaborationRunSchema,
  type CollaborationDefinition, type CollaborationObjectParticipant, type CollaborationRegistry, type CollaborationRun } from "@rental-os/core-contracts/collaboration";
import { registerCoreEvents } from "@rental-os/core-contracts/events";
import { registerCoreAutomationActions, type AutomationActionInvocation, type AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { PlatformAutomationManagementAuthority, type AutomationIdentityTransaction } from "../automation/authority";
import { AUTOMATION_TRANSACTION_OPTIONS, parseAutomationJson, readAutomationVersion,
  type AutomationDatabase, type StoredAutomationExecution } from "../automation/store";
import type { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import type { PlatformAutomationRuntime } from "../automation/runtime";
import { CollaborationMappings } from "./mappings";
import { CollaborationObjects } from "./objects";
import { CollaborationRuns } from "./runs";

type StepExecution = Pick<StoredAutomationExecution,
  "id" | "actionKey" | "dispatchedAt" | "reason" | "status" | "result" | "ruleId" | "ruleVersion" | "attempt"> & { stepId: string };

export interface CollaborationCoreParticipants<Tx extends AutomationIdentityTransaction> {
  registry: CollaborationRegistry;
  objects: readonly CollaborationObjectParticipant<Tx>[];
  /** 双方当前发布/成员/字段/动作权限，静态注册不是当前准入。原结果用途不重新开放新业务。 */
  assertDefinition(transaction: Tx, user: SystemUserRow, definition: CollaborationDefinition, purpose: AutomationObservationPurpose): Promise<void>;
}
export function createPlatformCollaboration<Tx extends AutomationIdentityTransaction>(options: {
  database: AutomationDatabase<Tx>; principals: PlatformPrincipalAuthority<Tx>;
  automation: PlatformAutomationRuntime<Tx>; cores?: CollaborationCoreParticipants<Tx>;
}) {
  const authority = new PlatformAutomationManagementAuthority(options.principals), registry = options.cores?.registry ??
    registerCoreCollaborations({ manifests: [], events: registerCoreEvents([]), actions: registerCoreAutomationActions([]), definitions: [] });
  const objects = new CollaborationObjects(options.cores?.objects ?? []), mappings = new CollaborationMappings(options.database, authority, registry, objects);
  const runs = new CollaborationRuns(registry, objects);
  const run = <T>(work: (transaction: Tx, user: SystemUserRow) => Promise<T>) => options.database.$transaction(transaction =>
    authority.withCurrent(transaction, user => work(transaction, user)), AUTOMATION_TRANSACTION_OPTIONS);
  const actor = (user: SystemUserRow) => ({ tenantId: user.tenantId, userId: user.id, audience: "operator" as const });
  const visible = async <T>(transaction: Tx, user: SystemUserRow, value: CollaborationRun, dispatched: boolean,
    work: (definition: CollaborationDefinition) => Promise<T>) => {
    const definition = registry.resolve(value.definitionId, value.definitionVersion);
    if (!definition || !options.cores || value.tenantId !== user.tenantId) throw new ForbiddenException("协作版本或租户范围不可用");
    const purpose = dispatched ? "original_receipt" : "business";
    await options.cores.assertDefinition(transaction, user, definition, purpose);
    const observe = () => work(definition);
    return value.mapping ? objects.withPair(transaction, definition, actor(user), { source: value.source, target: value.mapping.target }, purpose, "read", observe)
      : objects.withObject(transaction, definition.source, { actor: actor(user), reference: value.source, purpose, intent: "read", fields: [] }, observe);
  };
  // 读锁定协作的同一份步骤快照，派发用途和返回状态必须一致。写入仍经 selectMapping 复核原执行。
  const withSteps = async <T>(transaction: Tx, user: SystemUserRow, value: CollaborationRun,
    work: (definition: CollaborationDefinition, executions: ReadonlyMap<string, StepExecution>) => Promise<T>) => {
    const rows = await transaction.$queryRaw<StepExecution[]>`
      SELECT s."stepId", e."id", e."actionKey", e."dispatchedAt", e."reason", e."ruleId", e."ruleVersion",
             j."status", j."attempt", j."result"
      FROM collaboration_steps s
      JOIN automation_executions e ON e."tenantId" = s."tenantId" AND e."id" = s."automationExecutionId"
      JOIN "AsyncJob" j ON j."tenantId" = e."tenantId" AND j."id" = e."id" AND j."jobType" = 'automation.execute'
      WHERE s."tenantId" = ${user.tenantId} AND s."runId" = ${value.id}`;
    return visible(transaction, user, value, rows.some(row => row.dispatchedAt !== null),
      definition => work(definition, new Map(rows.map(row => [row.stepId, row]))));
  };
  const stepSummary = (stepId: string, execution: StepExecution | undefined) => {
    const result = execution ? parseAutomationJson<{ originalResult?: unknown; reference?: unknown }>(execution.result ?? {}) : null;
    const candidate = result?.reference ?? result?.originalResult;
    const reference = candidate && typeof candidate === "object" && "type" in candidate && "id" in candidate
      && typeof candidate.type === "string" && typeof candidate.id === "string" ? { type: candidate.type, id: candidate.id } : null;
    return { stepId, executionId: execution?.id ?? null, actionKey: execution?.actionKey ?? null,
      state: execution?.status ?? "not_started", reason: execution?.reason ?? null, originalResult: reference,
      recovery: execution?.dispatchedAt ? "read_original_result" as const : "not_dispatched" as const };
  };
  const detail = (id: string) => run(async (transaction, user) => {
    const value = await runs.read(transaction, user.tenantId, CollaborationIdSchema.parse(id));
    if (!value) throw new NotFoundException("协作不存在或不可读");
    return withSteps(transaction, user, value, async (definition, executions) => {
      const steps = definition.steps.map(step => stepSummary(step.id, executions.get(step.id)));
      const state = steps.some(step => step.state === "unknown") ? "unknown" : steps.every(step => step.state === "success") ? "succeeded"
        : steps.some(step => step.state === "success") ? "partial" : value.status === "linked" ? "pending" : value.status;
      return { run: value, steps, state };
    });
  });
  const stepControl = async (id: string, stepId: string, action: "resume" | "reconcile") => {
    const view = await detail(id), selected = view.steps.find(step => step.stepId === stepId);
    if (!selected?.executionId) throw new NotFoundException("步骤尚无原执行");
    // 原服务再次核当前身份/对象，未知不得走resume，新动作不借reconcile放行。
    return action === "reconcile" ? options.automation.rules.reconcile(selected.executionId) : options.automation.controls.resume(selected.executionId);
  };
  return { mappings, runs,
    catalog: () => run(async (transaction, user) => {
      const definitions: CollaborationDefinition[] = [];
      for (const definition of registry.entries) {
        try { await options.cores!.assertDefinition(transaction, user, definition, "business"); definitions.push(definition); }
        catch (error) { if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error; }
      }
      return { definitions };
    }),
    list: (cursor = "") => run(async (transaction, user) => {
      if (cursor) CollaborationIdSchema.parse(cursor);
      if (!registry.entries.length) return { rows: [] as CollaborationRun[], nextCursor: null };
      // 只取本页原派发标志。每行仍须逐项核验定义、双方对象及当前权限。
      const candidates = await transaction.$queryRaw<Array<{ id: string; value: unknown; dispatched: boolean }>>`
        SELECT r."id", r."value", EXISTS (
          SELECT 1 FROM collaboration_steps s
          JOIN automation_executions e ON e."tenantId" = s."tenantId" AND e."id" = s."automationExecutionId"
          JOIN "AsyncJob" j ON j."tenantId" = e."tenantId" AND j."id" = e."id" AND j."jobType" = 'automation.execute'
          WHERE s."tenantId" = r."tenantId" AND s."runId" = r."id" AND e."dispatchedAt" IS NOT NULL
        ) AS "dispatched"
        FROM collaboration_runs r WHERE r."tenantId" = ${user.tenantId} AND r."id" > ${cursor}
        ORDER BY r."id" LIMIT 31`;
      const rows: CollaborationRun[] = [];
      for (const candidate of candidates.slice(0, 30)) {
        const value = CollaborationRunSchema.parse(parseAutomationJson(candidate.value));
        if (value.id !== candidate.id) throw new ForbiddenException("协作记录与原标识不一致");
        try { rows.push(await visible(transaction, user, value, candidate.dispatched, async () => value)); }
        catch (error) { if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error; }
      }
      return { rows, nextCursor: candidates.length > 30 ? candidates[29].id : null };
    }),
    detail, stepControl,
    selectMapping: (id: string, input: { revision: number; mappingId: string; mappingRevision: number }) => run(async (transaction, user) => {
      const value = await runs.read(transaction, user.tenantId, CollaborationIdSchema.parse(id));
      if (!value || value.revision !== input.revision) throw new ForbiddenException("协作版本已变化");
      return withSteps(transaction, user, value, async (definition, executions) => {
        const first = definition.steps[0], execution = executions.get(first.id);
        if (!execution) throw new NotFoundException("缺少原自动化执行");
        const version = await readAutomationVersion(transaction, user.tenantId, execution.ruleId, execution.ruleVersion);
        const invocation: AutomationActionInvocation = { actor: actor(user), actionKey: execution.actionKey, executionId: execution.id,
          ruleId: execution.ruleId, ruleVersion: execution.ruleVersion, ruleHash: version.definitionHash,
          actionVersion: first.action.version, input: {}, event: null, attempt: execution.attempt };
        return runs.selectMapping(transaction, value, invocation, input.mappingId, input.mappingRevision);
      });
    }),
    /** 供原Core删除前依赖观察调用，只返回阻断计数、不释放其他Core业务定位。 */
    async dependencies(transaction: Tx, tenantId: string, coreId: string) {
      const rows = await transaction.$queryRaw<Array<{ mappings: bigint | number; runs: bigint | number }>>`
        SELECT (SELECT COUNT(*) FROM collaboration_mappings WHERE "tenantId" = ${tenantId}
          AND ("sourceCoreId" = ${coreId} OR "targetCoreId" = ${coreId})) AS "mappings",
          (SELECT COUNT(*) FROM collaboration_runs WHERE "tenantId" = ${tenantId}
          AND ("sourceCoreId" = ${coreId} OR "targetCoreId" = ${coreId})) AS "runs"`;
      return { mappings: Number(rows[0].mappings), runs: Number(rows[0].runs), retainOriginalReaders: Number(rows[0].runs) > 0 };
    }
  };
}
export type PlatformCollaborationRuntime<Tx extends AutomationIdentityTransaction = AutomationIdentityTransaction> = ReturnType<typeof createPlatformCollaboration<Tx>>;

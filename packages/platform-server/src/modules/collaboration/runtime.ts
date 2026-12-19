/** 受权关联与协作观察。运行/恢复委托给同一02 runtime，不建立worker或第二份结果账。 */
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { registerCoreCollaborations, CollaborationIdSchema, CollaborationRunSchema,
  type CollaborationDefinition, type CollaborationObjectParticipant, type CollaborationRegistry, type CollaborationRun } from "@rental-os/core-contracts/collaboration";
import { registerCoreEvents } from "@rental-os/core-contracts/events";
import { registerCoreAutomationActions, type AutomationActionInvocation, type AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { PlatformAutomationManagementAuthority, type AutomationIdentityTransaction } from "../automation/authority";
import { AUTOMATION_TRANSACTION_OPTIONS, parseAutomationJson, readAutomationExecution, readAutomationVersion,
  type AutomationDatabase, type StoredAutomationExecution } from "../automation/store";
import type { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import type { PlatformAutomationRuntime } from "../automation/runtime";
import { CollaborationMappings } from "./mappings";
import { CollaborationObjects } from "./objects";
import { CollaborationRuns } from "./runs";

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
  const visible = async <T>(transaction: Tx, user: SystemUserRow, value: CollaborationRun, work: () => Promise<T>) => {
    const definition = registry.resolve(value.definitionId, value.definitionVersion);
    if (!definition || !options.cores || value.tenantId !== user.tenantId) throw new ForbiddenException("协作版本或租户范围不可用");
    const rows = await transaction.$queryRaw<Array<{ automationExecutionId: string }>>`SELECT "automationExecutionId" FROM collaboration_steps
      WHERE "tenantId" = ${user.tenantId} AND "runId" = ${value.id}`;
    let dispatched = false;
    for (const row of rows) dispatched ||= Boolean((await readAutomationExecution(transaction, user.tenantId, row.automationExecutionId))?.dispatchedAt);
    const purpose = dispatched ? "original_receipt" : "business";
    await options.cores.assertDefinition(transaction, user, definition, purpose);
    return value.mapping ? objects.withPair(transaction, definition, actor(user), { source: value.source, target: value.mapping.target }, purpose, "read", work)
      : objects.withObject(transaction, definition.source, { actor: actor(user), reference: value.source, purpose, intent: "read", fields: [] }, work);
  };
  const stepSummary = (stepId: string, execution: StoredAutomationExecution | null) => {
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
    return visible(transaction, user, value, async () => {
      const definition = mappings.definition(value.definitionId, value.definitionVersion), steps = [];
      for (const step of definition.steps) {
        const link = await runs.step(transaction, value, step.id);
        steps.push(stepSummary(step.id, link && await readAutomationExecution(transaction, value.tenantId, link.automationExecutionId)));
      }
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
      const candidates = await transaction.$queryRaw<Array<{ value: unknown }>>`SELECT "value" FROM collaboration_runs
        WHERE "tenantId" = ${user.tenantId} AND "id" > ${cursor} ORDER BY "id" LIMIT 31`;
      const rows: CollaborationRun[] = [];
      for (const candidate of candidates.slice(0, 30)) {
        const value = CollaborationRunSchema.parse(parseAutomationJson(candidate.value));
        try { rows.push(await visible(transaction, user, value, async () => value)); }
        catch (error) { if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error; }
      }
      return { rows, nextCursor: candidates.length > 30 ? CollaborationRunSchema.parse(parseAutomationJson(candidates[29].value)).id : null };
    }),
    detail, stepControl,
    selectMapping: (id: string, input: { revision: number; mappingId: string; mappingRevision: number }) => run(async (transaction, user) => {
      const value = await runs.read(transaction, user.tenantId, CollaborationIdSchema.parse(id));
      if (!value || value.revision !== input.revision) throw new ForbiddenException("协作版本已变化");
      return visible(transaction, user, value, async () => {
        const first = mappings.definition(value.definitionId, value.definitionVersion).steps[0], link = await runs.step(transaction, value, first.id);
        const execution = link && await readAutomationExecution(transaction, user.tenantId, link.automationExecutionId);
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

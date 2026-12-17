/** 原Task创建、观察与显式续办；不创建Run/Step/批准账，unknown绝不换号或自动派发。 */
import { z } from "zod";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { createCatalogArtifactConsumer } from "../catalog/artifacts";
import { ContinueTask, Continuation, Key, PreparedGoal, PreparationQuery, TaskListQuery, TaskQuery, WorkEntry,
  OperatorAssistantError, denied, unavailable, type ScopeProof } from "./contracts";
import { same, withOperator } from "./authority";
import { OPERATOR_SCENES, readOperatorPublication } from "./contribution";
import { assertPrepared, createOperatorPreparation } from "./preparation";
import type { OperatorIntegration, OperatorCreationObservation } from "./ports";
import { OperatorContinueObservation } from "./wire";

const runnerClaim = z.object({ taskId: Key.max(36), runId: Key.max(36), holderId: Key,
  expectedTaskRevision: z.number().int().positive(), expectedRunRevision: z.number().int().positive(),
  expectedFencingToken: z.string().regex(/^(0|[1-9][0-9]{0,19})$/), leaseMs: z.number().int().min(1).max(120000),
  recovery: z.literal(false).optional() }).strict();
const confirmationClaim = z.object({ taskId: Key.max(36), stepId: Key.max(36), expectedTaskRevision: z.number().int().positive(),
  expectedStepRevision: z.number().int().positive(), checkpointRef: Key,
  lease: z.object({ taskId: Key.max(36), runId: Key.max(36), holderId: Key, revision: z.number().int().positive(),
    fencingToken: z.string().regex(/^(0|[1-9][0-9]{0,19})$/), expiresAt: z.string().datetime({ offset: true }) }).strict() }).strict();
export function createOperatorTaskConsumer(integration: OperatorIntegration) {
  const { session } = integration, preparations = createOperatorPreparation(integration);
  const artifacts = integration.artifacts ? createCatalogArtifactConsumer(session.authority, integration.artifacts) : undefined;
  async function binding(context: AiExecutionContext, scope: ScopeProof, taskId: string) {
    const prepared = PreparedGoal.parse(await preparations.required().forTask(context, taskId));
    assertPrepared(prepared, scope);
    await preparations.required().authorizeSources(context, scope, prepared.request);
    return prepared;
  }
  async function boundSnapshot(context: AiExecutionContext, scope: ScopeProof, taskId: string) {
    const prepared = await binding(context, scope, taskId), snapshot = await session.observation.snapshot({ taskId });
    if (snapshot.taskId !== taskId || snapshot.sceneCode !== prepared.locator.sceneCode || snapshot.sceneVersion !== "1") denied();
    const original = await session.tasks.readCreation(prepared.locator);
    if (original.state !== "observed" || original.task?.taskId !== taskId) denied();
    if (!same(prepared, await binding(context, scope, taskId))) throw new OperatorAssistantError("changed", "原任务输入已变化");
    return { prepared, snapshot };
  }
  async function workEntries(context: AiExecutionContext, scope: ScopeProof, query: TaskQuery) {
    if (!integration.work) return { state: "not_connected" as const, entries: [] as WorkEntry[] };
    const entries = z.array(WorkEntry).max(40).parse(await integration.work.read(context, scope, query));
    if (new Set(entries.map(value => value.reference)).size !== entries.length) denied();
    for (const entry of entries) await integration.work.authorize(context, scope, entry);
    if (!same(entries, await integration.work.read(context, scope, query))) throw new OperatorAssistantError("changed", "原批准或待办已变化");
    return { state: "available" as const, entries };
  }
  async function observe(context: AiExecutionContext, scope: ScopeProof, query: PreparationQuery): Promise<OperatorCreationObservation> {
    const prepared = await preparations.inspect(context, scope, query.preparationKey);
    if (prepared.state !== "observed") unavailable("原准备尚未核实，只能沿原准备号继续查询");
    const original = await session.tasks.readCreation(prepared.prepared.locator);
    await preparations.required().authorizeSources(context, scope, prepared.prepared.request);
    return { preparationKey: query.preparationKey, locator: prepared.prepared.locator, original, retryable: false };
  }
  return {
    preparations,
    async authorizeOriginalTask(raw: unknown) {
      const query = TaskQuery.parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        await boundSnapshot(context, scope, query.taskId);
      }, { taskId: query.taskId, operation: "read_metadata" });
    },
    async list(raw: unknown) {
      const query = TaskListQuery.parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        // 原列表已按本人/tenant/audience限定；每行仍按独立业务范围复权，不把某场景当角色授权。
        const { selection, ...pageQuery } = query;
        const page = await session.observation.list({ ...pageQuery, sceneCode: OPERATOR_SCENES[selection.role].sceneCode });
        const items = [];
        for (const item of page.items) {
          if (item.sceneCode !== OPERATOR_SCENES[selection.role].sceneCode) denied();
          try { await binding(context, scope, item.taskId); items.push(item); }
          catch (error) {
            if (error instanceof OperatorAssistantError && error.code === "denied") continue;
            // Core的对象撤权只撤下这一行；未知存储错误不能伪装空列表。
            if (error instanceof Error && "code" in error && ["denied", "AI_ACCESS_DENIED"].includes(String(error.code))) continue;
            throw error;
          }
        }
        return { ...page, items };
      });
    },
    async snapshot(raw: unknown) {
      const query = TaskQuery.parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        const { prepared, snapshot } = await boundSnapshot(context, scope, query.taskId);
        const publication = await readOperatorPublication(integration, context, scope, "inspect");
        const continuations = publication.state === "available" && integration.continuation
          ? z.array(Continuation).max(4).parse(await integration.continuation.read(context, prepared, snapshot)) : [];
        for (const value of continuations) if (value.taskId !== query.taskId || value.taskRevision !== snapshot.revision) denied();
        if (new Set(continuations.map(value => value.continuationRef)).size !== continuations.length) denied();
        const work = await workEntries(context, scope, query);
        await binding(context, scope, query.taskId);
        return { snapshot, scope, fields: prepared.fields, goal: prepared.request.goal, publication,
          continuationState: integration.continuation ? "connected" as const : "not_connected" as const,
          continuations, work, multiAgent: "not_connected" as const, modelTextIsBusinessReceipt: false as const };
      }, { taskId: query.taskId, operation: "read_metadata" });
    },
    async events(raw: unknown) {
      const query = TaskQuery.extend({ after: z.string().regex(/^(0|[1-9][0-9]{0,19})$/), limit: z.number().int().min(1).max(50).default(20) }).strict().parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        const before = await binding(context, scope, query.taskId);
        const page = await session.observation.events({ taskId: query.taskId, after: query.after, limit: query.limit });
        if (!same(before, await binding(context, scope, query.taskId))) denied();
        return page;
      }, { taskId: query.taskId, operation: "read_events" });
    },
    async observeCreation(raw: unknown) {
      const query = PreparationQuery.parse(raw);
      return withOperator(integration, query.selection, (context, scope) => observe(context, scope, query));
    },
    async create(raw: unknown, signal?: AbortSignal) {
      const query = PreparationQuery.parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        const before = await observe(context, scope, query);
        if (before.original.state !== "not_observed") return { ...before, dispatch: "not_invoked" as const };
        const saved = await preparations.inspect(context, scope, query.preparationKey);
        if (saved.state !== "observed") denied();
        const prepared = saved.prepared;
        if (Date.parse(prepared.expiresAt) <= (integration.clock?.() ?? new Date()).getTime()
          || prepared.scope.authorityHash !== scope.authorityHash) throw new OperatorAssistantError("changed", "准备已过期或当前业务权限变化，请核对原准备");
        const publication = await readOperatorPublication(integration, context, scope, "create");
        if (publication.state !== "available") throw new OperatorAssistantError("unpublished", publication.reason);
        signal?.throwIfAborted();
        const disposition = await preparations.required().enterCreate(context, prepared);
        if (disposition !== "first_create") return { ...await observe(context, scope, query), dispatch: "not_invoked" as const };
        // 围栏之后的任意失应答均不重试create。Task创建只写metadata，尚不调用模型或业务工具。
        try { await session.tasks.create(session.authority.transaction, prepared.locator); }
        catch { return { ...await observe(context, scope, query), dispatch: "unknown" as const }; }
        return { ...await observe(context, scope, query), dispatch: "created" as const };
      });
    },
    async continue(raw: unknown, signal?: AbortSignal) {
      const query = ContinueTask.parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        const { prepared, snapshot } = await boundSnapshot(context, scope, query.taskId);
        if (snapshot.revision !== query.expectedTaskRevision) throw new OperatorAssistantError("changed", "原任务修订已变化，请重新读取");
        const continuation = integration.continuation ?? unavailable("原Task显式派发/C05续办参加者尚未接入");
        const publication = await readOperatorPublication(integration, context, scope, "continue");
        if (publication.state !== "available") throw new OperatorAssistantError("unpublished", publication.reason);
        const available = z.array(Continuation).max(4).parse(await continuation.read(context, prepared, snapshot));
        const selected = available.find(value => value.continuationRef === query.continuationRef && value.taskId === query.taskId && value.taskRevision === snapshot.revision);
        if (!selected) denied();
        signal?.throwIfAborted();
        let admitted;
        try { admitted = await continuation.admit(context, prepared, query); }
        catch { return { taskId: query.taskId, continuationRef: query.continuationRef, state: "unknown" as const, retryable: false as const }; }
        if (admitted.state !== "admitted") return { taskId: query.taskId, continuationRef: query.continuationRef, state: "observe_only" as const, retryable: false as const };
        if (!same(admitted.continuation, selected) || admitted.command.kind !== selected.kind) denied();
        try {
          let outcome;
          if (admitted.command.kind === "confirmation") {
            const command = confirmationClaim.parse(admitted.command.input);
            if (command.taskId !== query.taskId || command.lease.taskId !== query.taskId || command.lease.runId !== selected.runId
              || command.expectedTaskRevision !== query.expectedTaskRevision) denied();
            outcome = await continuation.runner.continueConfirmation(command, signal);
          } else {
            const command = runnerClaim.parse(admitted.command.input);
            if (command.taskId !== query.taskId || command.runId !== selected.runId || command.expectedTaskRevision !== query.expectedTaskRevision) denied();
            outcome = admitted.command.kind === "start" ? await continuation.runner.run(command, signal) : await continuation.runner.continuePending(command, signal);
          }
          return { taskId: query.taskId, continuationRef: query.continuationRef, state: "observed" as const, outcome, retryable: false as const };
        } catch { return { taskId: query.taskId, continuationRef: query.continuationRef, state: "unknown" as const, retryable: false as const }; }
      }, { taskId: query.taskId, operation: "read_metadata" });
    },
    async continuationReceipt(raw: unknown) {
      const query = ContinueTask.parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        const { prepared } = await boundSnapshot(context, scope, query.taskId);
        const source = integration.continuation ?? unavailable("原续办结果读取接点尚未接入");
        const observed = OperatorContinueObservation.parse(await source.observe(context, prepared, query));
        if (observed.taskId !== query.taskId || observed.continuationRef !== query.continuationRef) denied();
        await binding(context, scope, query.taskId); return observed;
      }, { taskId: query.taskId, operation: "read_step_terminal" });
    },
    async result(raw: unknown) {
      const query = TaskQuery.extend({ resultId: Key }).strict().parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        const { snapshot } = await boundSnapshot(context, scope, query.taskId);
        if (!snapshot.steps.some(step => step.resultId === query.resultId)) denied();
        if (!artifacts) return { state: "not_connected" as const, result: null };
        const original = await session.tasks.readResult({ taskId: query.taskId, resultId: query.resultId });
        if (original.taskId !== query.taskId || original.resultId !== query.resultId) denied();
        if (original.status !== "succeeded" || !original.completeMeasurement || original.payload === null)
          return { state: "not_ready" as const, originalStatus: original.status, result: null };
        const result = await artifacts.read({ taskId: query.taskId, resultId: query.resultId });
        if (result.definitionCode !== OPERATOR_SCENES[query.selection.role].ownerCode) denied();
        const after = await session.tasks.readResult({ taskId: query.taskId, resultId: query.resultId });
        if (after.contentHash !== original.contentHash || after.status !== "succeeded" || !after.completeMeasurement || after.payload === null) denied();
        await binding(context, scope, query.taskId);
        return { state: "released" as const, result };
      }, { taskId: query.taskId, operation: "read_step_terminal" });
    },
    async entry(raw: unknown) {
      const query = TaskQuery.extend({ reference: Key }).strict().parse(raw);
      return withOperator(integration, query.selection, async (context, scope) => {
        await boundSnapshot(context, scope, query.taskId);
        const entries = await workEntries(context, scope, query), entry = entries.entries.find(value => value.reference === query.reference);
        if (!entry) unavailable("原批准、业务待办或页面当前不可用");
        await integration.work!.authorize(context, scope, entry); return entry;
      }, { taskId: query.taskId, operation: "read_metadata" });
    }
  };
}

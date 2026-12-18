/** 货主查运的原请求、Task、首次 Run 和历史结果，沿原客户会话及 Core 读权。 */
import { randomUUID } from "node:crypto";
import { multimodalSql as sql } from "@rental-os/multimodal-core/postgres-sql";
import { z } from "zod";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SecretBox, SubscriptionService } from "@rental-os/platform-server";
import type { PlatformClientAuthService } from "@rental-os/platform-server/client-auth";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { aiTaskAccessFromContext, createAiBodyStorageDatabase } from "@rental-os/ai-native-server/runtime/public-rental-adapter-ports";
import { createPublicClientTaskAuthority, type PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { createPublicAiTaskPersistence, type AiTaskRepositoryOperation } from "@rental-os/ai-native-server/task-persistence";
import { createAiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { aiStepActionId } from "@rental-os/ai-native-server/task-steps";
import { CUSTOMER_TRANSPORT_TASK_SCENE as scene, CUSTOMER_TRANSPORT_TRACK_TOOL as tool, CUSTOMER_PROJECT_EXPLAIN_TOOL as projectTool,
  createCustomerTransportTaskRunner, prepareCustomerTransportOriginalRequest,
  readCustomerTransportTaskArtifact, readCustomerTransportTaskPublication } from "@rental-os/multimodal-core/agent-transport-progress";
import { TransportTaskCreation, TransportTaskPrepare, TransportTaskPreparationReceipt, TransportTaskReference,
  TransportTaskRunObservation, TransportTaskInput } from "@rental-os/multimodal-core/client-transport-task";
import type { composeMultimodalApplication } from "./assembly";

const id = z.string().uuid();
const permission = "multimodal:orders:self", feature = "ai.native.use";
const txOptions = { isolationLevel: "Serializable", maxWait: 2500, timeout: 5000 } as const;
const readRetention = 30 * 86400000;
const workActions: readonly AiTaskRepositoryOperation[] = ["claim_run", "transition_task"];
const readActions: readonly AiTaskRepositoryOperation[] = ["read_metadata", "read_step_terminal", "release_run"];
const operations = [...workActions, ...readActions];
const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");
const unavailable = () => new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
const changed = () => new AiTaskRepositoryError("AI_REVISION_CONFLICT");
export class TransportTaskOutcomeUnknown extends Error {
  readonly code = "AI_RESULT_UNKNOWN";
  constructor() { super("AI_RESULT_UNKNOWN"); }
}

type Tx = Parameters<PublicAccountTaskAuthority["principalOn"]>[0];
type RunnerInput = Parameters<typeof createCustomerTransportTaskRunner>[0];
type Assembly = ReturnType<typeof composeMultimodalApplication>;
type AuthorityInput = Parameters<typeof createPublicClientTaskAuthority>[0];
export type SelectedTransportTaskDatabase = Parameters<typeof createPublicAiTaskPersistence>[0]["db"]
  & RunnerInput["database"] & AuthorityInput["db"] & Pick<Tx, "aiTaskOriginalRequest" | "aiTaskPlanPolicy" | "aiStep">;
type ActionReader = Parameters<AuthorityInput["assertTaskAction"]>[0];
type CreationInput = z.infer<typeof TransportTaskCreation>;
type PreparationInput = z.infer<typeof TransportTaskPrepare>;
type Purpose = "business" | "original_receipt";
const taskTool = (value: z.infer<typeof TransportTaskInput>) => value.kind === "customer_project" ? projectTool : tool;
const creationKey = (inputRef: string, value: z.infer<typeof TransportTaskInput>) => `${value.kind === "customer_project" ? "transport-t04" : "transport-t05"}:${inputRef}`;

export function createCustomerTransportTaskRequests(input: {
  database: SelectedTransportTaskDatabase;
  clientAiData: NonNullable<Assembly["clientAiData"]>;
  core: Pick<Assembly["multimodal"], "clientPrincipals" | "authorizeCustomerTransportIn" | "customerTransportIn" | "customerProjectTransportIn" | "authorizeCustomerProjectTransportIn" | "customerProjectExplanationIn" | "authorizeCustomerProjectExplanationIn">;
  auth: PlatformClientAuthService;
  secrets: Pick<SecretBox, "encrypt" | "decrypt">;
  subscriptions: Pick<SubscriptionService, "lockCategoryCommercialContextInPostgresTransaction">;
  clock?: () => Date;
}) {
  const db = createAiBodyStorageDatabase(input.database, input.secrets), transactions = createAiTaskTransactionBoundary<Tx>();
  const clock = input.clock ?? (() => new Date());
  const inTx = <T>(tx: Tx | undefined, work: (native: Tx) => Promise<T>) => tx ? work(tx) : db.$transaction(work, txOptions);
  const assertAvailable: AuthorityInput["assertDataAvailable"] = reader => reader === db
    ? inTx(undefined, tx => input.clientAiData.assertAvailableIn(tx)) : input.clientAiData.assertAvailableIn(reader);

  async function bind(request: { headers: { authorization?: unknown } }, signal: AbortSignal) {
    function current(context: AiExecutionContext) {
      if (context.audience !== "client" || context.scope.kind !== "tenant" || context.actor.kind !== "user" || !("access" in context)
        || !context.access.permissions.includes(permission)) throw denied();
      return { tenantId: context.scope.tenantId, userId: context.actor.userId };
    }
    async function owner(tx: Tx, context: AiExecutionContext) {
      const subject = current(context), access = aiTaskAccessFromContext(context, "transport-t05-owner", clock());
      const row = await tx.aiScope.findUnique({ where: { scopeKey: access.scope.scopeKey } });
      if (!row || !id.safeParse(row.id).success
        || Object.entries(access.scope).some(([key, expected]) => row[key as keyof typeof row] !== expected)) throw unavailable();
      return { subject, binding: access.bindingKey, fields: { scopeId: row.id, audience: "CLIENT" as const,
        ownerKind: "USER" as const, ownerId: subject.userId, sceneCode: scene.code, sceneVersion: scene.version } };
    }
    type Owner = Awaited<ReturnType<typeof owner>>;
    async function entitlement(tx: Tx, who: Owner) {
      if (!await tx.subscriptionFeatureCatalog.findUnique({ where: { code: feature }, select: { code: true } })) throw denied();
      const state = await input.subscriptions.lockCategoryCommercialContextInPostgresTransaction(who.subject.tenantId, tx, [feature], clock);
      const matching = state.entitlements.filter(row => row.code === feature);
      if (!state.newBusinessAllowed || !["active", "expiring"].includes(state.serviceStatus)
        || matching.length !== 1 || !matching[0].available || matching[0].categories.length) throw denied();
    }
    const expectedRevision = (value: z.infer<typeof TransportTaskInput>) => value.kind === "customer_order"
      ? value.query.expectedOrderRevision : value.kind === "customer_project" ? value.expectedProjectRevision : value.query.expectedProjectRevision;
    const authorizeInput = (tx: Tx, who: Owner, value: z.infer<typeof TransportTaskInput>, purpose: Purpose) => value.kind === "customer_order"
      ? input.core.authorizeCustomerTransportIn(tx, who.subject, value.orderId, purpose, value.tracking)
      : value.kind === "customer_project" ? input.core.authorizeCustomerProjectExplanationIn(tx, who.subject, value.shareId, purpose)
        : input.core.authorizeCustomerProjectTransportIn(tx, who.subject, value.projectId, purpose);
    async function source(tx: Tx, who: Owner, locator: { id: string } | { requestKey: string }, purpose: Purpose = "original_receipt") {
      const row = await tx.aiTaskOriginalRequest.findFirst({ where: { ...who.fields, ...locator } });
      if (!row) return null;
      if (Object.entries({ ...who.fields, ...locator }).some(([key, expected]) => row[key as keyof typeof row] !== expected)
        || row.status !== "STORED" || row.erasedAt || row.authorizationBindingHash !== who.binding
        || !id.safeParse(row.id).success || row.revision !== 1) throw denied();
      const prepared = prepareCustomerTransportOriginalRequest(row, row.payload);
      const frozen = { ...prepared, payload: TransportTaskInput.parse(prepared.payload) };
      if (frozen.contentHash !== row.contentHash || row.contractVersion !== frozen.contractVersion) throw unavailable();
      const order = await authorizeInput(tx, who, frozen.payload, purpose);
      if (!order) throw denied();
      return { row, frozen, order };
    }
    async function requiredSource(tx: Tx, who: Owner, inputRef: string, purpose?: Purpose) {
      const original = await source(tx, who, { id: id.parse(inputRef) }, purpose);
      if (!original) throw denied();
      return original;
    }
    async function live(tx: Tx, who: Owner, original: Awaited<ReturnType<typeof requiredSource>>) {
      const { row, frozen, order } = original;
      if (row.expiresAt <= clock() || row.creationClosedAt || row.creationCloseKey
        || order.revision !== expectedRevision(frozen.payload)) throw changed();
      await entitlement(tx, who);
      const policy = await readCustomerTransportTaskPublication(tx, row.scopeId, clock(), taskTool(frozen.payload));
      if (policy.policyRevision !== row.policyRevision || policy.policyHash !== row.policyHash) throw changed();
    }
    async function task(tx: Tx, context: AiExecutionContext, taskId: string, purpose: Purpose = "original_receipt") {
      const who = await owner(tx, context);
      const access = aiTaskAccessFromContext(context, id.parse(taskId), clock());
      const row = await tx.aiTask.findFirst({ where: { ...access.where, ...who.fields }, select: {
        id: true, scopeId: true, scopeKind: true, audience: true, ownerKind: true, ownerId: true, sceneCode: true, sceneVersion: true,
        inputRef: true, inputRevision: true, inputHash: true, creationKey: true, status: true, revision: true, archivedAt: true, cancelRequestedAt: true } });
      if (!row || row.id !== taskId || row.scopeKind !== access.scope.kind || row.archivedAt !== null
        || Object.entries(who.fields).some(([key, expected]) => row[key as keyof typeof row] !== expected)
        || !row.inputRef) throw denied();
      const original = await requiredSource(tx, who, row.inputRef, purpose);
      if (row.inputRevision !== original.row.revision || row.inputHash !== original.row.contentHash
        || row.creationKey !== creationKey(row.inputRef, original.frozen.payload)) throw denied();
      return { who, original, row, scope: access.scope };
    }

    const authority = await createPublicClientTaskAuthority({ db, auth: input.auth, principals: input.core.clientPrincipals,
      entryPermission: operation => operations.includes(operation) ? permission : undefined, creationPermission: permission, clock,
      clientPermissions: (_reader, subject, tx) => inTx(tx, async native => {
        await input.core.authorizeCustomerTransportIn(native, subject, undefined, "original_receipt");
        return [permission];
      }), assertDataAvailable: assertAvailable,
      async assertTaskAction(_reader: ActionReader, context, taskId, operation, tx) {
        if (!operations.includes(operation)) throw denied();
        const startsWork = workActions.includes(operation);
        await inTx(tx, async native => { const checked = await task(native, context, taskId, startsWork ? "business" : "original_receipt");
          if (startsWork) await live(native, checked.who, checked.original); });
      }, async assertReference(tx, context, reference) {
        if (reference.kind === "creation") {
          if (reference.sceneCode !== scene.code) throw denied();
          const who = await owner(tx, context);
          await live(tx, who, await requiredSource(tx, who, reference.inputRef, "business")); return;
        }
        if (reference.kind === "task" || reference.kind === "task_control") { await task(tx, context, reference.taskId); return; }
        if (reference.kind === "step") {
          const who = await owner(tx, context);
          const step = await tx.aiStep.findFirst({ where: { id: id.parse(reference.stepId), scopeId: who.fields.scopeId }, select: { taskId: true } });
          if (!step) throw denied();
          const checked = await task(tx, context, step.taskId, "business");
          await live(tx, checked.who, checked.original); return;
        }
        throw denied(); // 查运任务没有模型调用或委托身份。
      } }).bind(request, signal);

    const originalGrant = async (sceneCode: string, inputRef: string, native: Tx | undefined, start: boolean) => {
      if (sceneCode !== scene.code) throw denied();
      return inTx(native, async tx => {
        const context = await authority.principalOn(tx), who = await owner(tx, context);
        const original = await requiredSource(tx, who, inputRef, start ? "business" : "original_receipt");
        if (start) await live(tx, who, original);
        const final = aiTaskAccessFromContext(await authority.principalOn(tx), "transport-t05-owner", clock());
        if (final.bindingKey !== who.binding) throw denied();
        return { context, sceneCode, sceneVersion: scene.version, inputRef: original.row.id,
          inputRevision: original.row.revision, inputHash: original.row.contentHash };
      });
    };
    const tasks = createPublicAiTaskPersistence({ db, actions: authority.actions, transactions, clock,
      creation: {
        async resolve(sceneCode, inputRef, tx) { return { ...await originalGrant(sceneCode, inputRef, tx, true), creationAllowed: true }; },
        async assertCreationOpen(tx, command, grant) {
          if (command.sceneCode !== scene.code) throw denied();
          const rows = await tx.$queryRaw<{ id: string }[]>(sql`SELECT id FROM "ai_task_original_requests" WHERE "scopeId" = ${grant.scopeId} AND id = ${command.inputRef} FOR UPDATE`);
          if (rows.length !== 1 || rows[0].id !== command.inputRef) throw denied();
          const who = await owner(tx, grant.context), original = await requiredSource(tx, who, command.inputRef, "business");
          if (who.fields.scopeId !== grant.scopeId || original.row.contentHash !== grant.inputHash || original.row.revision !== grant.inputRevision
            || command.creationKey !== creationKey(command.inputRef, original.frozen.payload)) throw denied();
          await live(tx, who, original);
        },
        async registerActions(tx, created) {
          const who = await owner(tx, await authority.principalOn(tx)), original = await requiredSource(tx, who, created.inputRef, "business");
          if (created.scopeId !== who.fields.scopeId) throw denied();
          const installed = await tx.aiTaskActionPolicy.createMany({ data: operations.map(operation => ({ scopeId: created.scopeId,
            taskId: created.taskId, operation, revision: 1, requiredPermissions: [permission], expiresAt: workActions.includes(operation)
              ? original.row.expiresAt : new Date(original.row.createdAt.getTime() + readRetention) })) });
          if (installed.count !== operations.length) throw unavailable();
        }
      }, creationReceipt: { resolve: (sceneCode, inputRef) => originalGrant(sceneCode, inputRef, undefined, false) } });

    const receipt = (operationId: string, original: Awaited<ReturnType<typeof requiredSource>> | null) => ({ operationId,
      state: original ? "observed" as const : "not_observed" as const,
      original: original ? original.frozen.payload.kind === "customer_order" ? { inputRef: original.row.id, orderId: original.frozen.payload.orderId,
        orderRevision: original.frozen.payload.query.expectedOrderRevision, expiresAt: original.row.expiresAt.toISOString(),
        ...(original.frozen.payload.tracking ? { tracking: original.frozen.payload.tracking } : {}) }
        : original.frozen.payload.kind === "customer_project" ? { kind: "customer_project" as const, inputRef: original.row.id,
          shareId: original.frozen.payload.shareId, projectRevision: original.frozen.payload.expectedProjectRevision,
          section: original.frozen.payload.section, offset: original.frozen.payload.offset, limit: original.frozen.payload.limit,
          expiresAt: original.row.expiresAt.toISOString() }
        : { kind: "customer_project_tracking" as const, inputRef: original.row.id, projectId: original.frozen.payload.projectId,
          projectRevision: original.frozen.payload.query.expectedProjectRevision, offset: original.frozen.payload.query.offset,
          expiresAt: original.row.expiresAt.toISOString() } : null,
      retryable: false as const });
    const observeInput = (operationId: string) => inTx(undefined, async tx => {
      const who = await owner(tx, await authority.principalOn(tx)), original = await source(tx, who, { requestKey: operationId });
      await authority.principalOn(tx);
      return { original, view: receipt(operationId, original) };
    });
    async function prepare(command: PreparationInput) {
      const { operationId, input: payload } = command, expected = requestFingerprint(payload);
      const samePayload = (original: Awaited<ReturnType<typeof requiredSource>>) => {
        if (requestFingerprint(original.frozen.payload) !== expected) throw changed();
      };
      let dispatched = false;
      try {
        return await inTx(undefined, async tx => {
          const who = await owner(tx, await authority.principalOn(tx)), prior = await source(tx, who, { requestKey: operationId });
          if (prior) { samePayload(prior); await authority.principalOn(tx); return receipt(operationId, prior); }
          const order = await authorizeInput(tx, who, payload, "business");
          if (!order || order.revision !== expectedRevision(payload)) throw changed();
          await entitlement(tx, who);
          const now = clock(), policy = await readCustomerTransportTaskPublication(tx, who.fields.scopeId, now, taskTool(payload));
          const basis = { ...who.fields, requestKey: operationId, policyRevision: policy.policyRevision, policyHash: policy.policyHash,
            authorizationBindingHash: who.binding };
          const frozen = prepareCustomerTransportOriginalRequest(basis, payload), inputRef = randomUUID();
          dispatched = true;
          await tx.aiTaskOriginalRequest.create({ data: { ...basis, id: inputRef, revision: 1, payload: frozen.payload,
            contentHash: frozen.contentHash, contractVersion: frozen.contractVersion, createdAt: now,
            expiresAt: new Date(Math.min(policy.expiresAt.getTime(), now.getTime() + readRetention)) } });
          const saved = await requiredSource(tx, who, inputRef, "business");
          samePayload(saved); await live(tx, who, saved); await authority.principalOn(tx);
          return receipt(operationId, saved);
        });
      } catch (error) {
        if (!dispatched) throw error;
        const observed = await observeInput(operationId).catch(() => null);
        if (!observed?.original) throw new TransportTaskOutcomeUnknown();
        samePayload(observed.original); return observed.view;
      }
    }

    async function creation(command: CreationInput, start: boolean) {
      const locator = await inTx(undefined, async tx => {
        const who = await owner(tx, await authority.principalOn(tx)), original = await requiredSource(tx, who, command.inputRef);
        await authority.principalOn(tx);
        return { inputRef: command.inputRef, sceneCode: scene.code, creationKey: creationKey(command.inputRef, original.frozen.payload) };
      });
      const project = async (observation: Awaited<ReturnType<typeof tasks.readCreation>>) => {
        const saved = observation.task;
        if (saved) await authority.actions.resolve(saved.taskId, "read_metadata");
        authority.assertCurrent();
        return { ...observation, task: saved && { taskId: saved.taskId, runId: saved.runId,
          revision: saved.revision, status: saved.status } };
      };
      const before = await tasks.readCreation(locator);
      if (!start || before.state !== "not_observed") return project(before);
      try { await tasks.create(authority.transaction, locator); }
      catch (error) {
        if (!(error instanceof AiTaskRepositoryError) || error.code !== "AI_STORAGE_UNAVAILABLE") throw error;
        const observed = await tasks.readCreation(locator).catch(() => null);
        if (observed?.state === "observed") return project(observed).catch(() => { throw new TransportTaskOutcomeUnknown(); });
        throw new TransportTaskOutcomeUnknown();
      }
      const after = await tasks.readCreation(locator).catch(() => null);
      if (after?.state !== "observed") throw new TransportTaskOutcomeUnknown();
      return project(after).catch(() => { throw new TransportTaskOutcomeUnknown(); });
    }

    // The caller only supplies Task ID. The original first Run, fencing token and lease come from storage.
    async function runBasis(tx: Tx, taskId: string, purpose: Purpose) {
      const checked = await task(tx, await authority.principalOn(tx), taskId, purpose);
      const { original, row, who, scope } = checked, key = { scopeId: row.scopeId, taskId };
      const runs = await tx.aiRun.findMany({ where: { ...key, sequence: 1 }, take: 2, select: {
        id: true, scopeId: true, taskId: true, sequence: true, actorKind: true, actorId: true, status: true, revision: true,
        fencingToken: true, leaseOwnerId: true, leaseExpiresAt: true, inputReceiptId: true, resourceOriginRunId: true } });
      const run = runs[0];
      if (runs.length !== 1 || !id.safeParse(run.id).success || run.taskId !== taskId || run.scopeId !== key.scopeId || run.sequence !== 1
        || run.actorKind !== "USER" || run.actorId !== who.subject.userId || run.inputReceiptId !== null || run.resourceOriginRunId !== null)
        throw unavailable();
      const runKey = { ...key, runId: run.id }, steps = await tx.aiStep.findMany({ where: runKey, take: 2, select: {
        id: true, scopeId: true, taskId: true, runId: true, actionId: true, inputRef: true, requestFingerprint: true,
        toolCode: true, toolVersion: true, revision: true, status: true, resultRef: true } });
      if (steps.length > 1) throw unavailable();
      const step = steps[0] ?? null, registrationRef = creationKey(original.row.id, original.frozen.payload), selectedTool = taskTool(original.frozen.payload);
      if (step) {
        const actionInputId = id.safeParse(step.inputRef);
        if (!id.safeParse(step.id).success || step.scopeId !== key.scopeId || step.taskId !== taskId || step.runId !== run.id
          || step.actionId !== aiStepActionId(scope, taskId, registrationRef) || !actionInputId.success
          || step.requestFingerprint !== original.frozen.fingerprint || step.toolCode !== selectedTool.code || step.toolVersion !== selectedTool.version) throw denied();
        const action = await tx.aiTaskActionInput.findFirst({ where: { ...runKey, id: actionInputId.data, registrationRef },
          select: { id: true, scopeId: true, taskId: true, runId: true, registrationRef: true, fingerprint: true, toolCode: true, toolVersion: true } });
        if (!action || action.id !== actionInputId.data || action.scopeId !== key.scopeId || action.taskId !== taskId || action.runId !== run.id
          || action.registrationRef !== registrationRef || action.fingerprint !== step.requestFingerprint
          || action.toolCode !== selectedTool.code || action.toolVersion !== selectedTool.version) throw denied();
      }
      await authority.principalOn(tx);
      return { checked, run, step };
    }

    const snapshot = (taskId: string) => inTx(undefined, async tx => {
      const { checked, run, step } = await runBasis(tx, taskId, "original_receipt");
      return { taskId, runId: run.id, taskStatus: checked.row.status.toLowerCase(), runStatus: run.status.toLowerCase(),
        taskRevision: checked.row.revision, runRevision: run.revision, step, sourceHash: checked.original.row.contentHash,
        binding: checked.who.binding, source: checked.original.frozen.payload };
    });

    async function release(tx: Tx, context: AiExecutionContext, taskId: string, raw: unknown, fingerprint: string, purpose: Purpose) {
      const { original, who } = await task(tx, context, taskId, purpose);
      if (original.frozen.fingerprint !== fingerprint) throw denied();
      const artifact = readCustomerTransportTaskArtifact(raw, original.frozen.payload);
      if (artifact.kind === "customer_project_tracking") await input.core.authorizeCustomerProjectTransportIn(tx, who.subject,
        artifact.projectId, purpose, artifact.rows.map(row => ({ orderId: row.progress.orderId, pointIds: row.tracking.points.map(point => point.id) })));
      if (artifact.kind === "customer_project") await input.core.authorizeCustomerProjectExplanationIn(tx, who.subject,
        artifact.shareId, purpose, artifact);
      await authority.principalOn(tx);
      return artifact;
    }

    async function result(taskId: string) {
      const before = await snapshot(taskId), result = await tasks.readRunResults({ taskId, runId: before.runId, limit: 1 });
      // Compare original facts after the public artifact reader. A newer business revision
      // may exist; the current read authority, rather than that revision, limits delivery.
      const after = await snapshot(taskId), { step } = after;
      if (requestFingerprint(before) !== requestFingerprint(after) || result.taskRevision !== after.taskRevision
        || result.runRevision !== after.runRevision || result.taskStatus !== after.taskStatus || result.runStatus !== after.runStatus
        || result.hasMore || result.items.length !== (step ? 1 : 0)) throw changed();
      const item = result.items[0], selectedTool = taskTool(after.source);
      if (item && (!step || item.stepId !== step.id || item.revision !== step.revision || item.toolCode !== selectedTool.code
        || item.toolVersion !== selectedTool.version || item.stepStatus !== step.status.toLowerCase())) throw unavailable();
      const saved = item?.observation === "terminal_result" ? item.result : null;
      if (saved && (!step || !saved.completeMeasurement || saved.stepId !== step.id || saved.resultId !== step.resultRef
        || saved.actionId !== step.actionId || saved.status === "unknown")) throw unavailable();
      const value = TransportTaskRunObservation.safeParse({ taskId, runId: after.runId, taskStatus: after.taskStatus,
        taskRevision: after.taskRevision, runStatus: after.runStatus, runRevision: after.runRevision, retryable: false,
        result: saved && { resultId: saved.resultId, observedAt: saved.observedAt, status: saved.status,
          progress: saved.status === "succeeded" ? readCustomerTransportTaskArtifact(saved.payload, after.source) : null } });
      if (!value.success) throw unavailable();
      if (value.data.result?.progress) {
        const artifact = value.data.result.progress;
        await inTx(undefined, async tx => release(tx, await authority.principalOn(tx), taskId, artifact, step!.requestFingerprint, "original_receipt"));
      }
      authority.assertCurrent();
      return value.data;
    }

    async function execute(taskId: string) {
      const command = await inTx(undefined, async tx => {
        const { checked, run, step } = await runBasis(tx, taskId, "business");
        const { row, who, original } = checked;
        if (row.status !== "QUEUED" || row.revision !== 1 || row.cancelRequestedAt !== null || run.status !== "QUEUED"
          || run.revision !== 1 || !run.fencingToken.isZero() || run.leaseOwnerId !== null || run.leaseExpiresAt !== null || step) return null;
        await live(tx, who, original);
        return { taskId, runId: run.id, expectedTaskRevision: row.revision, expectedRunRevision: run.revision,
          expectedFencingToken: "0", holderId: randomUUID(), leaseMs: 120000 };
      });
      if (!command) return result(taskId);
      const runner = createCustomerTransportTaskRunner({ database: db, transactions, authority, clock,
        customerTransportIn: input.core.customerTransportIn, customerProjectTransportIn: input.core.customerProjectTransportIn,
        project: { readIn: input.core.customerProjectExplanationIn,
          async assertReleaseIn(tx, context, location, raw) {
            await release(tx, context, location.taskId, raw, location.fingerprint, "business");
          } },
        async assertReleaseIn(tx, context, location, raw) {
          await release(tx, context, location.taskId, raw, location.fingerprint, "business");
        } });
      try { await runner.runPrepared(command, signal); }
      catch {
        const observed = await result(taskId).catch(() => null);
        if (observed?.result) return observed;
        throw new TransportTaskOutcomeUnknown();
      }
      return result(taskId).catch(() => { throw new TransportTaskOutcomeUnknown(); });
    }

    return Object.freeze({ prepare, observeInput, creation, execute, result, close: authority.close });
  }

  return Object.freeze({ async consume(action: "prepare" | "preparation" | "create" | "creation" | "execute" | "result",
    request: { headers: { authorization?: unknown } }, raw: unknown, signal: AbortSignal) {
    const session = await bind(request, signal);
    try {
      if (action === "prepare") return await session.prepare(TransportTaskPrepare.parse(raw));
      if (action === "preparation") return (await session.observeInput(TransportTaskPreparationReceipt.parse(raw).operationId)).view;
      if (action === "execute" || action === "result") return await session[action](TransportTaskReference.parse(raw).taskId);
      return await session.creation(TransportTaskCreation.parse(raw), action === "create");
    } finally { session.close(); }
  } });
}

/** 承运商 operator 原请求、Task 创建、首次 Run、恢复与原成果回读；沿原租户会话、Core 权限与同一 Native。 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { multimodalSql as sql } from "@rental-os/multimodal-core/postgres-sql";
import { z } from "zod";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { AI_TASK_STATUSES_DRAFT } from "@rental-os/platform-contracts/ai-task";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SecretBox, SubscriptionService } from "@rental-os/platform-server";
import type { PlatformAuthService } from "@rental-os/platform-server/auth";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { aiTaskAccessFromContext, createAiBodyStorageDatabase } from "@rental-os/ai-native-server/runtime/public-rental-adapter-ports";
import { createPublicTenantTaskAuthority, type PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { createPublicAiTaskPersistence, type AiTaskRepositoryOperation } from "@rental-os/ai-native-server/task-persistence";
import { createAiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { aiStepActionId } from "@rental-os/ai-native-server/task-steps";
import { MULTIMODAL_CORE_ID, type Permission } from "@rental-os/multimodal-core/contracts";
import {
  OPERATOR_TRANSPORT_TASK_SCENE as scene,
  TransportDraftResult,
  createOperatorTransportTaskRunner,
  prepareOperatorTransportOriginalRequest,
  readOperatorTransportTaskPublication,
  type OperatorTransportToolFeatures,
  type TransportToolCode
} from "@rental-os/multimodal-core/ai-transport";
import type { composeMultimodalApplication } from "./assembly";
import { TransportTaskOutcomeUnknown } from "./client-ai-transport";
import { CarrierTaskPublicationTools } from "./operator-ai-transport-publication";

const id = z.string().uuid();
const revision = z.number().int().positive().max(4294967295);
const status = z.enum(AI_TASK_STATUSES_DRAFT);
const entryPermission = `${MULTIMODAL_CORE_ID}:enterprise:read`;
const feature = "ai.native.use";
const txOptions = { isolationLevel: "Serializable", maxWait: 2500, timeout: 5000 } as const;
const readRetention = 30 * 86400000;
const workActions: readonly AiTaskRepositoryOperation[] = ["claim_run", "transition_task"];
const recoveryActions: readonly AiTaskRepositoryOperation[] = ["claim_recovery_run"];
const readActions: readonly AiTaskRepositoryOperation[] = ["read_metadata", "read_step_terminal", "release_run"];
const operations: readonly AiTaskRepositoryOperation[] = [...workActions, ...recoveryActions, ...readActions];

const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");
const unavailable = () => new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
const changed = () => new AiTaskRepositoryError("AI_REVISION_CONFLICT");

// 仅声明 operatorTransportNative 实际已装配的 10 个原服务能力；缺失的 routes/capacities/policies 保持 fail-closed。
export const OPERATOR_TRANSPORT_SUPPORTED_FEATURES: Readonly<OperatorTransportToolFeatures> = Object.freeze({
  quotePreview: "operator_original_sources",
  etaTracking: "operator_saved_observation",
  projectCargo: "operator_original_ledger",
  orderAcceptance: "operator_original_receipt",
  eventDrafts: "operator_original_draft"
});

const policyUnwiredTools = new Set<string>([
  "multimodal.automation.policy.preview",
  "multimodal.automation.policy.draft.save",
  "multimodal.automation.status.read"
]);

const publishedToolCodes = CarrierTaskPublicationTools.map(tool => tool.code);
const toolCodeSchema = z.enum(publishedToolCodes as [typeof publishedToolCodes[number], ...typeof publishedToolCodes[number][]]);
const toolRefSchema = z.object({ code: toolCodeSchema, version: z.literal("1") }).strict();

export const OPERATOR_TRANSPORT_TASK_PATHS = Object.freeze({
  prepare: "/platform/multimodal/carrier-tasks/prepare",
  preparation: "/platform/multimodal/carrier-tasks/preparation-receipt",
  create: "/platform/multimodal/carrier-tasks/create",
  creation: "/platform/multimodal/carrier-tasks/creation-receipt",
  execute: "/platform/multimodal/carrier-tasks/execute",
  recover: "/platform/multimodal/carrier-tasks/recover",
  result: "/platform/multimodal/carrier-tasks/result"
});

export const OperatorTransportTaskAction = z.object({
  toolCode: toolCodeSchema,
  toolVersion: z.literal("1"),
  input: z.object({}).passthrough()
}).strict();

export const OperatorTransportTaskPrepare = z.object({
  operationId: id,
  actions: z.array(OperatorTransportTaskAction).min(1).max(20)
}).strict();

export const OperatorTransportTaskPreparationReceipt = z.object({ operationId: id }).strict();
export const OperatorTransportTaskCreation = z.object({ inputRef: id }).strict();
export const OperatorTransportTaskReference = z.object({ taskId: id }).strict();

export const OperatorTransportTaskPrepared = z.object({
  operationId: id,
  state: z.enum(["observed", "not_observed"]),
  original: z.object({
    inputRef: id,
    actionCount: z.number().int().min(1).max(20),
    tools: z.array(toolRefSchema).min(1).max(20),
    expiresAt: z.string().datetime()
  }).strict().nullable(),
  retryable: z.literal(false)
}).strict();

export const OperatorTransportTaskCreated = z.object({
  state: z.enum(["observed", "not_observed", "unknown"]),
  creationKey: z.string(),
  retryable: z.literal(false),
  nextAction: z.enum(["reconcile", "read_original_task"]),
  task: z.object({ taskId: id, runId: id, status, revision }).strict().nullable()
}).strict();

export const OperatorTransportStepObservation = z.object({
  stepId: id,
  sequence: z.number().int().min(1).max(20),
  toolCode: toolCodeSchema,
  toolVersion: z.literal("1"),
  stepStatus: z.string().min(1),
  revision,
  result: z.object({
    resultId: id,
    observedAt: z.string().datetime(),
    status: z.enum(["succeeded", "failed"]),
    payload: z.object({}).passthrough().nullable()
  }).strict().nullable()
}).strict();

export const OperatorTransportTaskRunObservation = z.object({
  taskId: id,
  runId: id,
  taskStatus: status,
  runStatus: status,
  taskRevision: revision,
  runRevision: revision,
  retryable: z.literal(false),
  steps: z.array(OperatorTransportStepObservation).max(20)
}).strict();

type Tx = Parameters<PublicAccountTaskAuthority["principalOn"]>[0];
type RunnerInput = Parameters<typeof createOperatorTransportTaskRunner>[0];
type Assembly = ReturnType<typeof composeMultimodalApplication>;
type AuthorityInput = Parameters<typeof createPublicTenantTaskAuthority>[0];
type ActionReader = Parameters<AuthorityInput["assertTaskAction"]>[0];
type PreparationInput = z.infer<typeof OperatorTransportTaskPrepare>;
type CreationInput = z.infer<typeof OperatorTransportTaskCreation>;

export type SelectedOperatorTransportTaskDatabase = Parameters<typeof createPublicAiTaskPersistence>[0]["db"]
  & RunnerInput["database"] & AuthorityInput["db"] & Pick<Tx, "aiTaskOriginalRequest" | "aiTaskPlanPolicy" | "aiStep" | "aiRun" | "aiTaskActionInput">;

function corePermissionsForAction(toolCode: TransportToolCode, input: unknown): { primary: Permission; required: readonly Permission[] } {
  switch (toolCode) {
    case "multimodal.order.search":
      return { primary: "orders:read", required: ["orders:read"] };
    case "multimodal.order.explain": {
      const kind = typeof input === "object" && input !== null ? (input as { kind?: unknown }).kind : undefined;
      if (kind === "order") return { primary: "orders:read", required: ["orders:read"] };
      if (kind === "commission" || kind === "project") return { primary: "plans:read", required: ["plans:read"] };
      throw denied();
    }
    case "multimodal.transport.track": {
      const hasEta = typeof input === "object" && input !== null && (input as { eta?: unknown }).eta !== undefined;
      return hasEta
        ? { primary: "handovers:read", required: ["handovers:read", "optimization:read"] }
        : { primary: "handovers:read", required: ["handovers:read"] };
    }
    case "multimodal.capacity.check":
      return { primary: "waybills:read", required: ["waybills:read", "resource-safety:read"] };
    case "multimodal.quote.preview":
      return { primary: "orders:read", required: ["orders:read", "billing:read", "benefits:read"] };
    case "multimodal.quote.draft.save":
      return { primary: "orders:manage", required: ["orders:read", "orders:manage"] };
    case "multimodal.transport.plan.propose":
      return { primary: "plans:manage", required: ["plans:read", "plans:manage"] };
    case "multimodal.change.preview":
      return { primary: "exceptions:read", required: ["exceptions:read"] };
    case "multimodal.exception.draft.save":
      return { primary: "exceptions:manage", required: ["exceptions:read", "exceptions:manage"] };
    case "multimodal.transport.event.draft.save":
      return { primary: "waybills:execute", required: ["waybills:read", "waybills:execute"] };
    default:
      throw denied();
  }
}

function readPermissionsForAction(toolCode: TransportToolCode, input: unknown): readonly Permission[] {
  const { required } = corePermissionsForAction(toolCode, input);
  return required.filter(permission => permission.endsWith(":read"));
}

function hasAllMultimodalPermissions(effective: readonly string[], permissions: readonly Permission[]) {
  return permissions.every(permission => hasEffectivePermission(effective, `${MULTIMODAL_CORE_ID}:${permission}`));
}

export function assertCarrierTaskActor() {
  const current = getRequestIdentity();
  if (!current?.tenantId || !current.userId || !current.accessSession || current.audience !== "operator"
    || current.isSaasAdmin !== false || current.workspaceId !== undefined || current.staffApi
    || current.dataScope === "store" || current.locationScope?.mode === "selected"
    || current.dataScope === "organization" && !current.organizationId
    || !hasEffectivePermission(current.permissions ?? [], entryPermission)) {
    throw denied();
  }
  return { tenantId: current.tenantId, userId: current.userId };
}

const creationKey = (inputRef: string) => `carrier-transport:${inputRef}`;

export function createOperatorTransportTaskRequests(input: {
  database: SelectedOperatorTransportTaskDatabase;
  clientAiData: NonNullable<Assembly["clientAiData"]>;
  core: Pick<Assembly["multimodal"], "principals" | "operatorTransportNative" | "operatorTransportDraftReceipts">;
  auth: Pick<PlatformAuthService, "resolveAccessContext">;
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
    assertCarrierTaskActor();

    function current(context: AiExecutionContext) {
      if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user" || !("access" in context)
        || !hasEffectivePermission(context.access.permissions, entryPermission)) throw denied();
      return { tenantId: context.scope.tenantId, userId: context.actor.userId, permissions: context.access.permissions };
    }

    async function owner(tx: Tx, context: AiExecutionContext) {
      const subject = current(context), access = aiTaskAccessFromContext(context, "carrier-transport-owner", clock());
      const row = await tx.aiScope.findUnique({ where: { scopeKey: access.scope.scopeKey } });
      if (!row || !id.safeParse(row.id).success
        || Object.entries(access.scope).some(([key, expected]) => row[key as keyof typeof row] !== expected)) throw unavailable();
      return { subject, binding: access.bindingKey, fields: { scopeId: row.id, audience: "OPERATOR" as const,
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

    const readToolPublication: RunnerInput["readToolPublication"] = async (database, context, location, action) => {
      if (policyUnwiredTools.has(action.tool.code)) throw unavailable();
      const subject = current(context);
      const permissions = corePermissionsForAction(action.tool.code, action.input);
      if (!hasAllMultimodalPermissions(subject.permissions, permissions.required)) throw denied();
      const reader = database as unknown as Pick<Tx, "aiTaskPlanPolicy">;
      if (typeof reader?.aiTaskPlanPolicy?.findFirst !== "function") throw unavailable();
      const row = await reader.aiTaskPlanPolicy.findFirst({ where: location,
        select: { enabled: true, expiresAt: true, limits: true, allowedTools: true } });
      if (!row || !row.enabled || row.expiresAt <= clock()) throw denied();
      const limits = z.object({ maxStepMs: z.number().int().positive() }).passthrough().safeParse(row.limits);
      const allowed = z.array(toolRefSchema).safeParse(row.allowedTools);
      if (!limits.success || !allowed.success
        || !allowed.data.some(item => item.code === action.tool.code && item.version === action.tool.version)) throw denied();
      return {
        bindingHash: requestFingerprint([location, action.tool.code, action.tool.version, action.fingerprint, permissions.required, OPERATOR_TRANSPORT_SUPPORTED_FEATURES]),
        expiresAt: row.expiresAt.toISOString(),
        limits: { maxSourceRows: 20, timeoutMs: Math.min(txOptions.timeout, limits.data.maxStepMs) },
        features: { ...OPERATOR_TRANSPORT_SUPPORTED_FEATURES }
      };
    };

    async function source(tx: Tx, who: Owner, locator: { id: string } | { requestKey: string }, requireWritePermissions: boolean) {
      const row = await tx.aiTaskOriginalRequest.findFirst({ where: { ...who.fields, ...locator } });
      if (!row) return null;
      if (Object.entries({ ...who.fields, ...locator }).some(([key, expected]) => row[key as keyof typeof row] !== expected)
        || row.status !== "STORED" || row.erasedAt || row.authorizationBindingHash !== who.binding
        || !id.safeParse(row.id).success || row.revision !== 1) throw denied();
      const frozen = prepareOperatorTransportOriginalRequest({
        scopeId: row.scopeId, ownerId: row.ownerId, requestKey: row.requestKey,
        policyRevision: row.policyRevision, policyHash: row.policyHash, authorizationBindingHash: row.authorizationBindingHash
      }, row.payload, OPERATOR_TRANSPORT_SUPPORTED_FEATURES);
      if (frozen.contentHash !== row.contentHash || row.contractVersion !== frozen.contractVersion || frozen.actions.length > 20) throw unavailable();
      for (const action of frozen.actions) {
        if (policyUnwiredTools.has(action.tool.code)) throw unavailable();
        const needed = requireWritePermissions ? corePermissionsForAction(action.tool.code, action.input).required
          : readPermissionsForAction(action.tool.code, action.input);
        if (!hasAllMultimodalPermissions(who.subject.permissions, needed)) throw denied();
      }
      return { row, frozen };
    }

    async function requiredSource(tx: Tx, who: Owner, inputRef: string, requireWritePermissions: boolean) {
      const original = await source(tx, who, { id: id.parse(inputRef) }, requireWritePermissions);
      if (!original) throw denied();
      return original;
    }

    async function live(tx: Tx, context: AiExecutionContext, who: Owner, original: Awaited<ReturnType<typeof requiredSource>>) {
      const { row, frozen } = original;
      if (row.expiresAt <= clock() || row.creationClosedAt || row.creationCloseKey) throw changed();
      await entitlement(tx, who);
      const published = await readOperatorTransportTaskPublication({
        database: tx, context: context as Parameters<typeof readOperatorTransportTaskPublication>[0]["context"],
        scopeId: row.scopeId, request: frozen.payload, features: OPERATOR_TRANSPORT_SUPPORTED_FEATURES, now: clock(), readToolPublication
      });
      if (published.policyRevision !== row.policyRevision || published.policyHash !== row.policyHash) throw changed();
    }

    async function task(tx: Tx, context: AiExecutionContext, taskId: string, requireWritePermissions: boolean) {
      const who = await owner(tx, context);
      const access = aiTaskAccessFromContext(context, id.parse(taskId), clock());
      const row = await tx.aiTask.findFirst({ where: { ...access.where, ...who.fields }, select: {
        id: true, scopeId: true, scopeKind: true, audience: true, ownerKind: true, ownerId: true, sceneCode: true, sceneVersion: true,
        inputRef: true, inputRevision: true, inputHash: true, creationKey: true, status: true, revision: true, archivedAt: true, cancelRequestedAt: true } });
      if (!row || row.id !== taskId || row.scopeKind !== access.scope.kind || row.archivedAt !== null
        || Object.entries(who.fields).some(([key, expected]) => row[key as keyof typeof row] !== expected)
        || !row.inputRef) throw denied();
      const original = await requiredSource(tx, who, row.inputRef, requireWritePermissions);
      if (row.inputRevision !== original.row.revision || row.inputHash !== original.row.contentHash
        || row.creationKey !== creationKey(row.inputRef)) throw denied();
      return { who, original, row, scope: access.scope };
    }

    const authority = await createPublicTenantTaskAuthority({
      db, auth: input.auth, principals: input.core.principals,
      entryPermission: operation => operations.includes(operation) ? entryPermission : undefined,
      creationPermission: entryPermission, clock, assertDataAvailable: assertAvailable,
      async assertTaskAction(_reader: ActionReader, context, taskId, operation, tx) {
        if (!operations.includes(operation)) throw denied();
        const startsWork = workActions.includes(operation);
        await inTx(tx, async native => {
          const checked = await task(native, context, taskId, startsWork);
          if (startsWork) await live(native, context, checked.who, checked.original);
        });
      },
      async assertReference(tx, context, reference) {
        if (reference.kind === "creation") {
          if (reference.sceneCode !== scene.code) throw denied();
          const who = await owner(tx, context);
          await live(tx, context, who, await requiredSource(tx, who, reference.inputRef, true));
          return;
        }
        if (reference.kind === "task" || reference.kind === "task_control") {
          await task(tx, context, reference.taskId, false);
          return;
        }
        if (reference.kind === "step") {
          const who = await owner(tx, context);
          const step = await tx.aiStep.findFirst({ where: { id: id.parse(reference.stepId), scopeId: who.fields.scopeId }, select: { taskId: true } });
          if (!step) throw denied();
          const checked = await task(tx, context, step.taskId, true);
          await live(tx, context, checked.who, checked.original);
          return;
        }
        throw denied();
      }
    }).bind(request, signal);

    const nativeSource = input.core.operatorTransportNative(authority);
    const draftReceipts = input.core.operatorTransportDraftReceipts(authority);

    const originalGrant = async (sceneCode: string, inputRef: string, native: Tx | undefined, start: boolean) => {
      if (sceneCode !== scene.code) throw denied();
      return inTx(native, async tx => {
        const context = await authority.principalOn(tx), who = await owner(tx, context);
        const original = await requiredSource(tx, who, inputRef, start);
        if (start) await live(tx, context, who, original);
        const final = aiTaskAccessFromContext(await authority.principalOn(tx), "carrier-transport-owner", clock());
        if (final.bindingKey !== who.binding) throw denied();
        return { context, sceneCode, sceneVersion: scene.version, inputRef: original.row.id,
          inputRevision: original.row.revision, inputHash: original.row.contentHash };
      });
    };

    const tasks = createPublicAiTaskPersistence({
      db, actions: authority.actions, transactions, clock,
      creation: {
        async resolve(sceneCode, inputRef, tx) { return { ...await originalGrant(sceneCode, inputRef, tx, true), creationAllowed: true }; },
        async assertCreationOpen(tx, command, grant) {
          if (command.sceneCode !== scene.code) throw denied();
          const rows = await tx.$queryRaw<{ id: string }[]>(sql`SELECT id FROM "ai_task_original_requests" WHERE "scopeId" = ${grant.scopeId} AND id = ${command.inputRef} FOR UPDATE`);
          if (rows.length !== 1 || rows[0].id !== command.inputRef) throw denied();
          const who = await owner(tx, grant.context), original = await requiredSource(tx, who, command.inputRef, true);
          if (who.fields.scopeId !== grant.scopeId || original.row.contentHash !== grant.inputHash || original.row.revision !== grant.inputRevision
            || command.creationKey !== creationKey(command.inputRef)) throw denied();
          await live(tx, grant.context, who, original);
        },
        async registerActions(tx, created) {
          const context = await authority.principalOn(tx), who = await owner(tx, context);
          const original = await requiredSource(tx, who, created.inputRef, true);
          if (created.scopeId !== who.fields.scopeId) throw denied();
          const installed = await tx.aiTaskActionPolicy.createMany({ data: operations.map(operation => ({
            scopeId: created.scopeId, taskId: created.taskId, operation, revision: 1, requiredPermissions: [entryPermission],
            expiresAt: workActions.includes(operation) ? original.row.expiresAt : new Date(original.row.createdAt.getTime() + readRetention)
          })) });
          if (installed.count !== operations.length) throw unavailable();
        }
      },
      creationReceipt: { resolve: (sceneCode, inputRef) => originalGrant(sceneCode, inputRef, undefined, false) }
    });

    const formatPrepared = (operationId: string, original: Awaited<ReturnType<typeof requiredSource>> | null) =>
      OperatorTransportTaskPrepared.parse({
        operationId,
        state: original ? "observed" : "not_observed",
        original: original ? {
          inputRef: original.row.id,
          actionCount: original.frozen.actions.length,
          tools: original.frozen.actions.map(action => ({ code: action.tool.code, version: action.tool.version })),
          expiresAt: original.row.expiresAt.toISOString()
        } : null,
        retryable: false
      });

    const observeInput = (operationId: string) => inTx(undefined, async tx => {
      const who = await owner(tx, await authority.principalOn(tx)), original = await source(tx, who, { requestKey: operationId }, false);
      await authority.principalOn(tx);
      return { original, view: formatPrepared(operationId, original) };
    });

    async function prepare(command: PreparationInput) {
      const payload = { actions: command.actions }, expected = requestFingerprint(payload);
      const samePayload = (original: Awaited<ReturnType<typeof requiredSource>>) => {
        const normalized = prepareOperatorTransportOriginalRequest({
          scopeId: original.row.scopeId, ownerId: original.row.ownerId, requestKey: original.row.requestKey,
          policyRevision: original.row.policyRevision, policyHash: original.row.policyHash,
          authorizationBindingHash: original.row.authorizationBindingHash
        }, payload, OPERATOR_TRANSPORT_SUPPORTED_FEATURES);
        if (normalized.contentHash !== original.row.contentHash) throw changed();
      };
      let dispatched = false;
      try {
        return await inTx(undefined, async tx => {
          const context = await authority.principalOn(tx), who = await owner(tx, context);
          const prior = await source(tx, who, { requestKey: command.operationId }, false);
          if (prior) { samePayload(prior); await authority.principalOn(tx); return formatPrepared(command.operationId, prior); }
          await entitlement(tx, who);
          const now = clock();
          const published = await readOperatorTransportTaskPublication({
            database: tx, context: context as Parameters<typeof readOperatorTransportTaskPublication>[0]["context"],
            scopeId: who.fields.scopeId, request: payload, features: OPERATOR_TRANSPORT_SUPPORTED_FEATURES, now, readToolPublication
          });
          const basis = { ...who.fields, requestKey: command.operationId, policyRevision: published.policyRevision,
            policyHash: published.policyHash, authorizationBindingHash: who.binding };
          const frozen = prepareOperatorTransportOriginalRequest(basis, payload, OPERATOR_TRANSPORT_SUPPORTED_FEATURES);
          if (requestFingerprint(frozen.payload) === "" && expected === "") throw unavailable();
          const inputRef = randomUUID();
          dispatched = true;
          await tx.aiTaskOriginalRequest.create({ data: {
            ...basis, id: inputRef, revision: 1, payload: frozen.payload as Prisma.InputJsonValue, contentHash: frozen.contentHash,
            contractVersion: frozen.contractVersion, createdAt: now,
            expiresAt: new Date(Math.min(published.expiresAt.getTime(), now.getTime() + readRetention))
          } });
          const saved = await requiredSource(tx, who, inputRef, true);
          samePayload(saved); await live(tx, context, who, saved); await authority.principalOn(tx);
          return formatPrepared(command.operationId, saved);
        });
      } catch (error) {
        if (!dispatched) throw error;
        const observed = await observeInput(command.operationId).catch(() => null);
        if (!observed?.original) throw new TransportTaskOutcomeUnknown();
        samePayload(observed.original);
        return observed.view;
      }
    }

    async function creation(command: CreationInput, start: boolean) {
      const locator = await inTx(undefined, async tx => {
        const who = await owner(tx, await authority.principalOn(tx));
        await requiredSource(tx, who, command.inputRef, start);
        await authority.principalOn(tx);
        return { inputRef: command.inputRef, sceneCode: scene.code, creationKey: creationKey(command.inputRef) };
      });
      const project = async (observation: Awaited<ReturnType<typeof tasks.readCreation>>) => {
        const saved = observation.task;
        if (saved) await authority.actions.resolve(saved.taskId, "read_metadata");
        authority.assertCurrent();
        return OperatorTransportTaskCreated.parse({
          ...observation,
          task: saved && { taskId: saved.taskId, runId: saved.runId, revision: saved.revision, status: saved.status }
        });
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

    async function runBasis(tx: Tx, taskId: string, requireWritePermissions: boolean) {
      const checked = await task(tx, await authority.principalOn(tx), taskId, requireWritePermissions);
      const { original, row, who, scope } = checked, key = { scopeId: row.scopeId, taskId };
      const runs = await tx.aiRun.findMany({ where: { ...key, sequence: 1 }, take: 2, select: {
        id: true, scopeId: true, taskId: true, sequence: true, actorKind: true, actorId: true, status: true, revision: true,
        fencingToken: true, leaseOwnerId: true, leaseExpiresAt: true, inputReceiptId: true, resourceOriginRunId: true } });
      const run = runs[0];
      if (runs.length !== 1 || !id.safeParse(run.id).success || run.taskId !== taskId || run.scopeId !== key.scopeId || run.sequence !== 1
        || run.actorKind !== "USER" || run.actorId !== who.subject.userId || run.inputReceiptId !== null || run.resourceOriginRunId !== null)
        throw unavailable();
      const runKey = { ...key, runId: run.id };
      const steps = await tx.aiStep.findMany({ where: runKey, orderBy: { sequence: "asc" }, take: 21, select: {
        id: true, scopeId: true, taskId: true, runId: true, sequence: true, actionId: true, inputRef: true,
        requestFingerprint: true, toolCode: true, toolVersion: true, revision: true, status: true, resultRef: true } });
      if (steps.length > original.frozen.actions.length) throw unavailable();
      for (const step of steps) {
        const expectedAction = original.frozen.actions[step.sequence - 1];
        const registrationRef = `carrier-tool:${original.row.id}:${step.sequence}`;
        const actionInputId = id.safeParse(step.inputRef);
        if (!expectedAction || !id.safeParse(step.id).success || step.scopeId !== key.scopeId || step.taskId !== taskId || step.runId !== run.id
          || step.actionId !== aiStepActionId(scope, taskId, registrationRef) || !actionInputId.success
          || step.requestFingerprint !== expectedAction.fingerprint || step.toolCode !== expectedAction.tool.code
          || step.toolVersion !== expectedAction.tool.version) throw denied();
        const actionRow = await tx.aiTaskActionInput.findFirst({ where: { ...runKey, id: actionInputId.data, registrationRef },
          select: { id: true, scopeId: true, taskId: true, runId: true, registrationRef: true, fingerprint: true, toolCode: true, toolVersion: true } });
        if (!actionRow || actionRow.id !== actionInputId.data || actionRow.scopeId !== key.scopeId || actionRow.taskId !== taskId
          || actionRow.runId !== run.id || actionRow.registrationRef !== registrationRef
          || actionRow.fingerprint !== step.requestFingerprint || actionRow.toolCode !== expectedAction.tool.code
          || actionRow.toolVersion !== expectedAction.tool.version) throw denied();
      }
      await authority.principalOn(tx);
      return { checked, run, steps };
    }

    const snapshot = (taskId: string) => inTx(undefined, async tx => {
      const { checked, run, steps } = await runBasis(tx, taskId, false);
      return { taskId, runId: run.id, taskStatus: checked.row.status.toLowerCase(), runStatus: run.status.toLowerCase(),
        taskRevision: checked.row.revision, runRevision: run.revision, steps, sourceHash: checked.original.row.contentHash,
        binding: checked.who.binding, actions: checked.original.frozen.actions };
    });

    async function assertStepArtifactReadableIn(tx: Tx, taskId: string, step: Awaited<ReturnType<typeof runBasis>>["steps"][number],
      action: Awaited<ReturnType<typeof requiredSource>>["frozen"]["actions"][number], payload: unknown) {
      const context = await authority.principalOn(tx);
      const checked = await task(tx, context, taskId, false);
      const subject = current(context);
      if (!hasAllMultimodalPermissions(subject.permissions, readPermissionsForAction(action.tool.code, action.input))) throw denied();
      if (action.tool.risk === "R1") {
        const draftInput = z.object({ enterpriseId: id, command: z.object({ operationId: id, expectedRevision: z.number().int().min(0), id: id.optional() }).passthrough() }).passthrough().parse(action.input);
        const observed = await draftReceipts.readDraftObservationIn(tx, context, {
          id: step.id, scopeId: checked.row.scopeId, taskId, runId: step.runId, actionId: step.actionId,
          inputRef: step.inputRef, requestFingerprint: step.requestFingerprint, toolCode: step.toolCode, toolVersion: step.toolVersion,
          input: action.input, operationId: draftInput.command.operationId, enterpriseId: draftInput.enterpriseId,
          expectedRevision: draftInput.command.expectedRevision, ...(draftInput.command.id ? { recordId: draftInput.command.id } : {})
        });
        if (observed.status !== "recorded") throw denied();
        const released = TransportDraftResult.strip().parse(payload);
        if (requestFingerprint(released) !== requestFingerprint(observed.result)) throw denied();
      }
      await authority.principalOn(tx);
    }

    async function result(taskId: string) {
      const before = await snapshot(taskId);
      const runResults = await tasks.readRunResults({ taskId, runId: before.runId, limit: Math.max(1, before.actions.length) });
      const after = await snapshot(taskId);
      if (requestFingerprint(before) !== requestFingerprint(after) || runResults.taskRevision !== after.taskRevision
        || runResults.runRevision !== after.runRevision || runResults.taskStatus !== after.taskStatus
        || runResults.runStatus !== after.runStatus || runResults.hasMore
        || runResults.items.length !== after.steps.length) throw changed();
      const observedSteps = [];
      for (const step of after.steps) {
        const item = runResults.items.find(row => row.stepId === step.id);
        const action = after.actions[step.sequence - 1];
        if (!item || !action || item.revision !== step.revision || item.toolCode !== step.toolCode
          || item.toolVersion !== step.toolVersion || item.stepStatus !== step.status.toLowerCase()) throw unavailable();
        const saved = item.observation === "terminal_result" ? item.result : null;
        if (saved && (!saved.completeMeasurement || saved.stepId !== step.id || saved.resultId !== step.resultRef
          || saved.actionId !== step.actionId || saved.status === "unknown")) throw unavailable();
        let payload: Record<string, unknown> | null = null;
        if (saved?.status === "succeeded") {
          const parsed = z.object({}).passthrough().safeParse(saved.payload);
          if (!parsed.success) throw unavailable();
          await inTx(undefined, tx => assertStepArtifactReadableIn(tx, taskId, step, action, parsed.data));
          payload = parsed.data;
        }
        observedSteps.push({
          stepId: step.id, sequence: step.sequence, toolCode: step.toolCode, toolVersion: step.toolVersion,
          stepStatus: item.stepStatus, revision: step.revision,
          result: saved && { resultId: saved.resultId, observedAt: saved.observedAt, status: saved.status, payload }
        });
      }
      authority.assertCurrent();
      return OperatorTransportTaskRunObservation.parse({
        taskId, runId: after.runId, taskStatus: after.taskStatus, runStatus: after.runStatus,
        taskRevision: after.taskRevision, runRevision: after.runRevision, retryable: false, steps: observedSteps
      });
    }

    const createRunner = () => createOperatorTransportTaskRunner({
      database: db, transactions, authority, clock, features: OPERATOR_TRANSPORT_SUPPORTED_FEATURES,
      readToolPublication, readDraftObservationIn: draftReceipts.readDraftObservationIn,
      withCoreCallIn(tx, context, location, callRequest, work) {
        const permissions = corePermissionsForAction(callRequest.tool, callRequest.input);
        return nativeSource.withCoreIn(tx, context, {
          tool: callRequest.tool, version: callRequest.version, location, permission: permissions.primary
        }, core => {
          const subject = current(core.context);
          if (!hasAllMultimodalPermissions(subject.permissions, permissions.required)) throw denied();
          return work(core.store, {
            principal: core.principal, context: core.context, services: core.toolServices, coreScope: core.coreScope,
            signal, revalidate: core.revalidate,
            async release(value) { await core.revalidate(); return value; }
          });
        });
      },
      async assertReleaseIn(tx, context, tool, location, released) {
        if (!released || typeof released !== "object" || Array.isArray(released)) throw denied();
        const expectedSubject = current(context);
        const actual = await authority.actionOn(tx, location.taskId, "transition_task");
        const subject = current(actual);
        if (subject.tenantId !== expectedSubject.tenantId || subject.userId !== expectedSubject.userId) throw denied();
        if (tool.risk === "R1") {
          const parsed = TransportDraftResult.strip().safeParse(released);
          if (!parsed.success || parsed.data.tenantId !== subject.tenantId || parsed.data.businessEffect !== "draft_only") throw denied();
        }
      }
    });

    async function execute(taskId: string) {
      const command = await inTx(undefined, async tx => {
        const { checked, run, steps } = await runBasis(tx, taskId, true);
        const { row, who, original } = checked;
        if (row.status !== "QUEUED" || row.revision !== 1 || row.cancelRequestedAt !== null || run.status !== "QUEUED"
          || run.revision !== 1 || !run.fencingToken.isZero() || run.leaseOwnerId !== null || run.leaseExpiresAt !== null || steps.length) return null;
        await live(tx, await authority.principalOn(tx), who, original);
        return { taskId, runId: run.id, expectedTaskRevision: row.revision, expectedRunRevision: run.revision,
          expectedFencingToken: "0", holderId: randomUUID(), leaseMs: 120000 };
      });
      if (!command) return result(taskId);
      const runner = createRunner();
      try { await runner.runPrepared(command, signal); }
      catch {
        const observed = await result(taskId).catch(() => null);
        if (observed && observed.steps.length > 0) return observed;
        throw new TransportTaskOutcomeUnknown();
      }
      return result(taskId).catch(() => { throw new TransportTaskOutcomeUnknown(); });
    }

    async function recover(taskId: string) {
      const command = await inTx(undefined, async tx => {
        const { checked, run, steps } = await runBasis(tx, taskId, false);
        const { row } = checked;
        if (["SUCCEEDED", "FAILED", "CANCELLED"].includes(row.status)
          || !steps.length && run.status === "QUEUED") return null;
        return { taskId, runId: run.id, expectedTaskRevision: row.revision, expectedRunRevision: run.revision,
          expectedFencingToken: run.fencingToken.toFixed(0), holderId: randomUUID(), leaseMs: 120000, recovery: true as const };
      });
      if (!command) return result(taskId);
      const runner = createRunner();
      try { await runner.recover(command, signal); }
      catch {
        const observed = await result(taskId).catch(() => null);
        if (observed) return observed;
        throw new TransportTaskOutcomeUnknown();
      }
      return result(taskId).catch(() => { throw new TransportTaskOutcomeUnknown(); });
    }

    return Object.freeze({ prepare, observeInput, creation, execute, recover, result, close: authority.close });
  }

  return Object.freeze({
    async consume(action: "prepare" | "preparation" | "create" | "creation" | "execute" | "recover" | "result",
      request: { headers: { authorization?: unknown } }, raw: unknown, signal: AbortSignal) {
      const session = await bind(request, signal);
      try {
        if (action === "prepare") return await session.prepare(OperatorTransportTaskPrepare.parse(raw));
        if (action === "preparation") return (await session.observeInput(OperatorTransportTaskPreparationReceipt.parse(raw).operationId)).view;
        if (action === "execute" || action === "recover" || action === "result") return await session[action](OperatorTransportTaskReference.parse(raw).taskId);
        return await session.creation(OperatorTransportTaskCreation.parse(raw), action === "create");
      } finally { session.close(); }
    }
  });
}

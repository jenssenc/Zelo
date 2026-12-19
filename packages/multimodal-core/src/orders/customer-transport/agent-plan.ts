/** 从已发布货主场景与原请求准备 T05／可选 T04；只在原 Runner 的计划事务写原输入。 */
import { randomUUID } from "node:crypto";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { aiTaskRunnerLimitsSchema, aiTaskRunPlanSchema, type createPublicAiTaskRunnerResources } from "@rental-os/ai-native-server/task-runner-resources";
import type { AiStepRegistrationAuthority, AiStepRegistrationCommand } from "@rental-os/ai-native-server/task-steps";
import { withAiTaskHeldPreparationDefinition, type AiTaskPreparationDefinition } from "@rental-os/platform-server/ai-runtime";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { CUSTOMER_TRANSPORT_TRACK_TOOL as tool, CUSTOMER_PROJECT_EXPLAIN_TOOL, prepareCustomerTransportTaskInput,
  type createCustomerTransportTaskExecutor } from "./agent";

export const CUSTOMER_TRANSPORT_TASK_SCENE = Object.freeze({ code: "multimodal.shipper", version: "1", audience: "client" } as const);
const scene = CUSTOMER_TRANSPORT_TASK_SCENE;
const version = "multimodal-original-input-1";
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const revision = z.number().int().min(1).max(4294967294);
const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u);
const select = <T extends Record<string, z.ZodTypeAny>>(shape: T) =>
  Object.fromEntries(Object.keys(shape).map(key => [key, true]));
const notAvailable = (): never => { throw new MultimodalError("denied", "当前货主运输任务、原请求或工具发布不可用"); };
type ReadModel = { findFirst(query: object): Promise<unknown> };
type WriteModel = { create(command: object): Promise<unknown> };
type Tx = Parameters<PublicAccountTaskAuthority["actionOn"]>[0];
type Plans = Pick<ReturnType<typeof createPublicAiTaskRunnerResources>["plans"], "savePlan">;
type PlanAuthority = Parameters<typeof createPublicAiTaskRunnerResources>[0]["planAuthority"];
type PublishedTool = Parameters<typeof createCustomerTransportTaskExecutor>[0]["authorizePublishedIn"];
type ProjectPublishedTool = NonNullable<Parameters<typeof createCustomerTransportTaskExecutor>[0]["project"]>["authorizePublishedIn"];
const taskShape = { id: Id, scopeId: Id, scopeKind: z.literal("TENANT"), audience: z.literal("CLIENT"), ownerKind: z.literal("USER"),
  ownerId: z.string().min(1), sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version), inputRef: Id,
  inputRevision: revision, inputHash: digest, archivedAt: z.date().nullable(), cancelRequestedAt: z.date().nullable() };
const originalShape = { id: Id, scopeId: Id, audience: z.literal("CLIENT"), ownerKind: z.literal("USER"), ownerId: z.string().min(1),
  sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version), contractVersion: z.literal(version), revision, contentHash: digest,
  requestKey: z.string().min(1).max(128), authorizationBindingHash: digest, policyRevision: revision, policyHash: digest,
  payload: z.unknown(), status: z.literal("STORED"), erasedAt: z.null(), creationClosedAt: z.date().nullable(), expiresAt: z.date() };
const policyShape = { scopeId: Id, sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version), revision, enabled: z.boolean(),
  allowedTools: z.array(z.object({ code, version: code }).strict()).min(1).max(1000), limits: aiTaskRunnerLimitsSchema, expiresAt: z.date() };
const planShape = { scopeId: Id, taskId: Id, runId: Id, planHash: digest, authorityHash: digest, policyVersion: code, payload: aiTaskRunPlanSchema };
const inputShape = { id: Id, scopeId: Id, taskId: Id, runId: Id, registrationRef: z.string().min(1), toolCode: z.enum([tool.code, CUSTOMER_PROJECT_EXPLAIN_TOOL.code]),
  toolVersion: z.literal(tool.version), fingerprint: digest, payload: z.unknown(), policyRevision: revision, expiresAt: z.date() };
function model(database: unknown, name: string) {
  const found = (database as Record<string, ReadModel | undefined> | null)?.[name];
  if (typeof found?.findFirst !== "function") return notAvailable();
  return found;
}
async function read<T extends Record<string, z.ZodTypeAny>>(database: unknown, name: string, where: object, shape: T, relations?: object) {
  const row = z.object(shape).strict().safeParse(await model(database, name).findFirst({ where, select: { ...select(shape), ...relations } }));
  if (!row.success) return notAvailable();
  return row.data;
}

/** 原请求调用者保存该摘要，并以它绑定正式 Task.inputHash；输入中没有会话或发布参数。 */
export function prepareCustomerTransportOriginalRequest(binding: {
  scopeId: string; ownerId: string; requestKey: string; policyRevision: number; policyHash: string; authorizationBindingHash: string;
}, raw: unknown) {
  const { tool: _tool, ...frozen } = prepareCustomerTransportTaskInput(raw);
  return { ...frozen, contractVersion: version, contentHash: requestFingerprint({ version, sceneCode: scene.code, sceneVersion: scene.version,
    scopeId: binding.scopeId, ownerId: binding.ownerId, requestKey: binding.requestKey, policyRevision: binding.policyRevision,
    policyHash: binding.policyHash, authorizationBindingHash: binding.authorizationBindingHash, payload: frozen.payload }) };
}

/** 读取底座已经发布的现行版本。调用者先持有该 scope 的原主体与场景权威。 */
export async function readCustomerTransportTaskPublication(database: object, scopeId: string, now: Date = new Date(),
  selectedTool: typeof tool | typeof CUSTOMER_PROJECT_EXPLAIN_TOOL = tool) {
  const key = { scopeId, sceneCode: scene.code, sceneVersion: scene.version };
  const row = await read(database, "aiTaskPlanPolicy", key, policyShape);
  const allowed = row.allowedTools.map(value => JSON.stringify([value.code, value.version]));
  if (row.scopeId !== scopeId || !row.enabled || row.expiresAt <= now || new Set(allowed).size !== allowed.length
    || !row.allowedTools.some(value => value.code === selectedTool.code && value.version === selectedTool.version)
    || row.limits.maxStepMs > row.limits.maxTotalMs) return notAvailable();
  const policyHash = requestFingerprint({ ...key, revision: row.revision, enabled: row.enabled, expiresAt: row.expiresAt.toISOString(),
    limits: row.limits, tools: row.allowedTools });
  return { policyHash, policyRevision: row.revision, limits: row.limits, expiresAt: row.expiresAt };
}

export function createCustomerTransportTaskPreparation(input: { database: object; authority: PublicAccountTaskAuthority;
  customerProjects?: "customer_owned_project"; clock?: () => Date }) {
  const { database, authority, clock = () => new Date() } = input;
  if (authority?.audience !== "client" || !authority.actions?.resolve || !authority.actionOn) return notAvailable();
  const sourceFor = async (taskId: string, operation: "transition_task" | "read_step_terminal", tx?: Tx) => {
    authority.assertCurrent();
    const context = await (tx ? authority.actionOn(tx, taskId, operation) : authority.actions.resolve(taskId, operation));
    if (context.audience !== "client" || context.scope.kind !== "tenant" || context.actor.kind !== "user") return notAvailable();
    const ownerId = context.actor.userId, tenantId = context.scope.tenantId, reader = tx ?? database;
    const scope = { id: Id, kind: z.literal("TENANT"), tenantId: z.string().min(1), workspaceId: z.null() };
    const task = await read(reader, "aiTask", { id: taskId, ownerId, scope: { kind: "TENANT", tenantId, workspaceId: null } },
      { ...taskShape, scope: z.object(scope).strict() }, { scope: { select: select(scope) } });
    if (task.id !== taskId || task.ownerId !== ownerId || task.scope.id !== task.scopeId || task.scope.tenantId !== tenantId || task.archivedAt)
      return notAvailable();
    const original = await read(reader, "aiTaskOriginalRequest", { id: task.inputRef, scopeId: task.scopeId, ownerId }, originalShape);
    const frozen = prepareCustomerTransportOriginalRequest(original, original.payload);
    const selectedTool = frozen.payload.kind === "customer_project" ? CUSTOMER_PROJECT_EXPLAIN_TOOL : tool;
    if (selectedTool.code === CUSTOMER_PROJECT_EXPLAIN_TOOL.code && input.customerProjects !== "customer_owned_project") return notAvailable();
    if (original.id !== task.inputRef || original.scopeId !== task.scopeId || original.ownerId !== ownerId || original.revision !== task.inputRevision
      || original.contentHash !== task.inputHash || original.contentHash !== frozen.contentHash) return notAvailable();
    return { task, original, frozen, tool: selectedTool, context,
      registrationRef: `${selectedTool.code === tool.code ? "transport-t05" : "transport-t04"}:${original.id}`, reader };
  };

  const live = async (source: Awaited<ReturnType<typeof sourceFor>>, runId: string) => {
    const now = clock(), { original, task, reader, registrationRef, tool: selectedTool } = source;
    if (task.cancelRequestedAt || original.creationClosedAt || original.expiresAt <= now) return notAvailable();
    const policy = await readCustomerTransportTaskPublication(reader, task.scopeId, now, selectedTool);
    if (original.policyRevision !== policy.policyRevision || original.policyHash !== policy.policyHash) return notAvailable();
    const expiresAt = new Date(Math.min(original.expiresAt.getTime(), policy.expiresAt.getTime()));
    const steps = [{ registrationRef, toolCode: selectedTool.code, toolVersion: selectedTool.version, operation: selectedTool.operation }];
    const bindingHash = requestFingerprint({ scopeId: task.scopeId, taskId: task.id, runId, source: original.contentHash, policy: policy.policyHash, steps });
    const definition: AiTaskPreparationDefinition = { taskId: task.id, runId, steps, limits: policy.limits, bindingHash };
    return { definition, authorityHash: bindingHash, policyVersion: `multimodal-${selectedTool.code === tool.code ? "t05" : "t04"}:${policy.policyRevision}`,
      policyRevision: policy.policyRevision, expiresAt };
  };

  const preparedProof: PlanAuthority["authorizePreparation"] = async (definition, lease, tx) => {
    const proof = await live(await sourceFor(lease.taskId, "transition_task", tx), lease.runId);
    if (requestFingerprint(proof.definition) !== requestFingerprint(definition)) return notAvailable();
    return { authorityHash: proof.authorityHash, policyVersion: proof.policyVersion, expiresAt: proof.expiresAt.toISOString() };
  };
  const planAuthority: PlanAuthority = { authorizePreparation: preparedProof,
    async authorize(plan, lease, tx) {
      const proof = await live(await sourceFor(lease.taskId, "transition_task", tx), lease.runId);
      const { taskRevision: _revision, ...shape } = aiTaskRunPlanSchema.parse(plan);
      if (requestFingerprint({ ...shape, bindingHash: proof.authorityHash }) !== requestFingerprint(proof.definition)) return notAvailable();
      return { authorityHash: proof.authorityHash, policyVersion: proof.policyVersion, expiresAt: proof.expiresAt.toISOString() };
    } };

  async function verifiedPlan(source: Awaited<ReturnType<typeof sourceFor>>, runId: string, registrationRef: string, requireLive: boolean) {
    const key = { scopeId: source.task.scopeId, taskId: source.task.id, runId };
    const saved = await read(source.reader, "aiTaskRunPlan", key, planShape);
    const step = saved.payload.steps[0];
    if (saved.scopeId !== key.scopeId || saved.taskId !== key.taskId || saved.runId !== runId || saved.payload.taskId !== key.taskId
      || saved.payload.runId !== runId || requestFingerprint(saved.payload) !== saved.planHash || saved.payload.steps.length !== 1
      || registrationRef !== source.registrationRef || step?.registrationRef !== registrationRef
      || step.toolCode !== source.tool.code || step.toolVersion !== source.tool.version || step.operation !== source.tool.operation) return notAvailable();
    const action = await read(source.reader, "aiTaskActionInput", { ...key, registrationRef }, inputShape);
    if (action.scopeId !== key.scopeId || action.taskId !== key.taskId || action.runId !== runId || action.registrationRef !== registrationRef
      || action.toolCode !== source.tool.code || action.toolVersion !== source.tool.version
      || action.policyRevision !== source.original.policyRevision || action.fingerprint !== source.frozen.fingerprint
      || prepareCustomerTransportTaskInput(action.payload).fingerprint !== action.fingerprint) return notAvailable();
    const proof = requireLive ? await live(source, runId) : null;
    if (proof && (saved.authorityHash !== proof.authorityHash || saved.policyVersion !== proof.policyVersion
      || action.expiresAt.getTime() !== proof.expiresAt.getTime() || requestFingerprint(saved.payload.limits) !== requestFingerprint(proof.definition.limits)))
      return notAvailable();
    return { action, saved, proof };
  }

  async function stepGrant(command: AiStepRegistrationCommand, tx: Tx | undefined, requireLive: boolean) {
    const source = await sourceFor(command.taskId, requireLive ? "transition_task" : "read_step_terminal", tx);
    const { saved, action } = await verifiedPlan(source, command.lease.runId, command.registrationRef, requireLive);
    return { context: source.context, taskId: command.taskId, registrationRef: command.registrationRef, toolCode: source.tool.code, toolVersion: source.tool.version,
      inputRef: action.id, requestFingerprint: action.fingerprint, expiresAt: action.expiresAt.toISOString(),
      authorizationKey: requestFingerprint([saved.planHash, saved.authorityHash, action.id, action.fingerprint]) };
  }
  const registration: Required<AiStepRegistrationAuthority> = {
    async resolve(command, tx) { return { ...await stepGrant(command, tx, true), registrationAllowed: true }; },
    async resolveOriginal(command, tx) {
      const { expiresAt: _expires, ...stored } = await stepGrant(command, tx, false);
      return { ...stored, registrationAllowed: false };
    }
  };
  const authorizeTool: PublishedTool & ProjectPublishedTool = async (tx, context, descriptor, location) => {
    if (descriptor !== tool && descriptor !== CUSTOMER_PROJECT_EXPLAIN_TOOL
      || location.sceneCode !== scene.code || location.sceneVersion !== scene.version) return notAvailable();
    const source = await sourceFor(location.taskId, "transition_task", tx);
    if (descriptor !== source.tool) return notAvailable();
    const identity = ({ authorizedAt: _time, requestId: _request, ...value }: AiExecutionContext) => requestFingerprint(value);
    if (identity(source.context) !== identity(context)) return notAvailable();
    const { action, proof } = await verifiedPlan(source, location.runId, location.registrationRef, true);
    if (!proof || action.id !== location.inputRef || action.fingerprint !== location.fingerprint || action.policyRevision !== location.policyRevision)
      return notAvailable();
    return { bindingHash: proof.authorityHash, policyRevision: proof.policyRevision, expiresAt: proof.expiresAt.toISOString(), maxSourceRows: 50 };
  };

  async function prepare(taskId: string, runId: string, plans: Plans) {
    Id.parse(taskId); Id.parse(runId);
    const selected = await live(await sourceFor(taskId, "transition_task"), runId);
    return withAiTaskHeldPreparationDefinition(async held => {
      const { lease, signal } = held;
      signal?.throwIfAborted();
      if (lease.taskId !== taskId || lease.runId !== runId) return notAvailable();
      const { bindingHash: _, ...shape } = selected.definition;
      const plan = aiTaskRunPlanSchema.parse({ ...shape, taskRevision: held.taskRevision });
      await plans.savePlan(plan, lease, async (tx, scopeId) => {
        signal?.throwIfAborted();
        const source = await sourceFor(taskId, "transition_task", tx), current = await live(source, runId);
        if (scopeId !== source.task.scopeId || current.authorityHash !== selected.authorityHash) return notAvailable();
        const actions = (tx as unknown as { aiTaskActionInput?: WriteModel }).aiTaskActionInput;
        if (typeof actions?.create !== "function") return notAvailable();
        const id = randomUUID();
        const saved = await actions.create({ data: { id, scopeId, taskId, runId, registrationRef: source.registrationRef,
          toolCode: source.tool.code, toolVersion: source.tool.version, fingerprint: source.frozen.fingerprint, payload: source.frozen.payload,
          policyRevision: current.policyRevision, expiresAt: current.expiresAt }, select: { id: true } });
        if (z.object({ id: Id }).strict().safeParse(saved).data?.id !== id) return notAvailable();
        signal?.throwIfAborted();
      });
    }, selected.definition);
  }

  return Object.freeze({ prepare, planAuthority, registration, authorizePublishedIn: authorizeTool as PublishedTool,
    authorizeProjectPublishedIn: authorizeTool as ProjectPublishedTool });
}

/** 承运商原请求→原Task计划／逐步输入；只登记R0/R1，不执行运输、另领预算或产生业务操作号。 */
import { randomUUID } from "node:crypto";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { aiTaskRunnerLimitsSchema, aiTaskRunPlanSchema, type createPublicAiTaskRunnerResources } from "@rental-os/ai-native-server/task-runner-resources";
import type { AiStepRegistrationAuthority, AiStepRegistrationCommand } from "@rental-os/ai-native-server/task-steps";
import { withAiTaskHeldPreparationDefinition, type AiTaskHeldPreparation, type AiTaskPreparationDefinition } from "@rental-os/platform-server/ai-runtime";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { OperatorTransportToolCapabilitySchema, prepareOperatorTransportTaskInput,
  type OperatorTransportTaskTool, type OperatorTransportToolFeatures, type OperatorTransportToolCapability, type OperatorTransportTaskSource } from "./task-tools";

// 与既有multimodal.carrier场景保持同一code/version；不在这里发布场景。
export const OPERATOR_TRANSPORT_TASK_SCENE = Object.freeze({ code: "multimodal.carrier", version: "1", audience: "operator" } as const);
const scene = OPERATOR_TRANSPORT_TASK_SCENE, version = "multimodal-carrier-original-1";
const digest = z.string().regex(/^[0-9a-f]{64}$/), revision = z.number().int().min(1).max(4294967294);
const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/);
const denied = (): never => { throw new MultimodalError("denied", "当前承运任务、原请求、步骤或工具发布不可用"); };
type Tx = Parameters<PublicAccountTaskAuthority["actionOn"]>[0];
type Context = Parameters<OperatorTransportTaskSource["authorizePublishedIn"]>[1];
type ReadModel = { findFirst(query: object): Promise<unknown> };
type WriteModel = { create(query: object): Promise<unknown> };
type Plans = Pick<ReturnType<typeof createPublicAiTaskRunnerResources>["plans"], "savePlan">;
type PlanAuthority = Parameters<typeof createPublicAiTaskRunnerResources>[0]["planAuthority"];
const taskShape = { id: Id, scopeId: Id, scopeKind: z.literal("TENANT"), audience: z.literal("OPERATOR"), ownerKind: z.literal("USER"),
  ownerId: z.string().min(1), sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version), inputRef: Id,
  inputRevision: revision, inputHash: digest, archivedAt: z.date().nullable(), cancelRequestedAt: z.date().nullable() };
const originalShape = { id: Id, scopeId: Id, audience: z.literal("OPERATOR"), ownerKind: z.literal("USER"), ownerId: z.string().min(1),
  sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version), contractVersion: z.literal(version), revision, contentHash: digest,
  requestKey: z.string().min(1).max(128), authorizationBindingHash: digest, policyRevision: revision, policyHash: digest, payload: z.unknown(),
  status: z.literal("STORED"), erasedAt: z.null(), creationClosedAt: z.date().nullable(), expiresAt: z.date() };
const policyShape = { scopeId: Id, sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version), revision, enabled: z.boolean(),
  allowedTools: z.array(z.object({ code, version: code }).strict()).min(1).max(1000), limits: aiTaskRunnerLimitsSchema, expiresAt: z.date() };
const planShape = { scopeId: Id, taskId: Id, runId: Id, planHash: digest, authorityHash: digest, policyVersion: code, payload: aiTaskRunPlanSchema };
const inputShape = { id: Id, scopeId: Id, taskId: Id, runId: Id, registrationRef: z.string().min(1).max(191), toolCode: code, toolVersion: z.literal("1"),
  fingerprint: digest, payload: z.unknown(), policyRevision: revision, expiresAt: z.date() };
const originalInput = z.object({ actions: z.array(z.object({ toolCode: code, toolVersion: z.literal("1"), input: z.unknown() }).strict()).min(1).max(1000) }).strict();
// 只供不可变历史的协议解码；当前执行仍用真实发布的能力子集，不把这些值当授权。
const knownFeatures: OperatorTransportToolFeatures = { routeComparison: "operator_confirmed_contract", quotePreview: "operator_original_sources",
  etaTracking: "operator_saved_observation", projectCargo: "operator_original_ledger", orderAcceptance: "operator_original_receipt",
  capacityObservation: "operator_resource_window", eventDrafts: "operator_original_draft" };
type Action = { tool: OperatorTransportTaskTool; input: unknown; fingerprint: string };
export interface PreparedOperatorTransportOriginalRequest {
  payload: z.infer<typeof originalInput>; actions: readonly Action[]; contractVersion: typeof version; contentHash: string;
}
function normalize(raw: unknown, features: OperatorTransportToolFeatures) {
  const source = originalInput.parse(raw), operations = new Set<string>();
  const actions = source.actions.map(action => {
    // 当前T09只接本人客户；未接业务员代录时不能形成承运任务的可执行步骤。
    if (action.toolCode === "multimodal.demand.draft.save") return denied();
    const frozen = prepareOperatorTransportTaskInput(action.toolCode, action.toolVersion, action.input, features);
    if (frozen.tool.risk === "R1") {
      const operationId = z.object({ command: z.object({ operationId: Id }).passthrough() }).passthrough().parse(frozen.payload).command.operationId;
      if (operations.has(operationId)) return denied();
      operations.add(operationId);
    }
    return { tool: frozen.tool, input: frozen.payload, fingerprint: frozen.fingerprint };
  });
  return { actions, payload: { actions: actions.map(action => ({ toolCode: action.tool.code, toolVersion: action.tool.version, input: action.input })) } };
}

/** 原请求生产者只保存规范化JSON和摘要；绑定字段由真实创建权威提供，不接受模型自报。 */
export function prepareOperatorTransportOriginalRequest(binding: {
  scopeId: string; ownerId: string; requestKey: string; policyRevision: number; policyHash: string; authorizationBindingHash: string;
}, raw: unknown, features: OperatorTransportToolFeatures = {}): PreparedOperatorTransportOriginalRequest {
  const authority = z.object({ scopeId: Id, ownerId: z.string().min(1).max(191), requestKey: z.string().min(1).max(128),
    policyRevision: revision, policyHash: digest, authorizationBindingHash: digest }).strict().parse({ scopeId: binding.scopeId, ownerId: binding.ownerId,
      requestKey: binding.requestKey, policyRevision: binding.policyRevision, policyHash: binding.policyHash, authorizationBindingHash: binding.authorizationBindingHash });
  const frozen = normalize(raw, features);
  return { ...frozen, contractVersion: version, contentHash: requestFingerprint({ version, sceneCode: scene.code, sceneVersion: scene.version,
    ...authority, payload: frozen.payload }) };
}
async function read<Shape extends Record<string, z.ZodTypeAny>>(database: unknown, name: string, where: object, shape: Shape, relations?: object) {
  const model = (database as Record<string, ReadModel | undefined>)?.[name];
  if (typeof model?.findFirst !== "function") return denied();
  const value = z.object(shape).strict().safeParse(await model.findFirst({ where, select: { ...Object.fromEntries(Object.keys(shape).map(key => [key, true])), ...relations } }));
  return value.success ? value.data : denied();
}
export interface OperatorTransportTaskCapabilities {
  /** 原角色／企业／对象、工具发布和权益的真实来源；相同Native时不得另开HTTP或复制当前模型权限。 */
  readToolPublication(database: object, context: Context, location: { scopeId: string; sceneCode: typeof scene.code; sceneVersion: typeof scene.version },
    action: { tool: OperatorTransportTaskTool; input: unknown; fingerprint: string }): Promise<OperatorTransportToolCapability>;
}
export interface OperatorTransportTaskPublication {
  policyHash: string; policyRevision: number; limits: z.infer<typeof aiTaskRunnerLimitsSchema>; expiresAt: Date;
  capabilities: readonly OperatorTransportToolCapability[];
}
/** 现行原计划政策和逐工具发布同时成立；读取不写政策、登记输入或授予业务范围。 */
export async function readOperatorTransportTaskPublication(input: OperatorTransportTaskCapabilities & {
  database: object; context: Context; scopeId: string; request: unknown; features?: OperatorTransportToolFeatures; now?: Date;
}): Promise<OperatorTransportTaskPublication> {
  const { database, context, scopeId, now = new Date() } = input;
  if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user" || typeof input.readToolPublication !== "function") return denied();
  Id.parse(scopeId); const frozen = normalize(input.request, input.features ?? {}), key = { scopeId, sceneCode: scene.code, sceneVersion: scene.version };
  const row = await read(database, "aiTaskPlanPolicy", key, policyShape);
  const tools = row.allowedTools.map(tool => JSON.stringify([tool.code, tool.version]));
  if (row.scopeId !== scopeId || !row.enabled || row.expiresAt <= now || new Set(tools).size !== tools.length
    || row.limits.maxStepMs > row.limits.maxTotalMs || frozen.actions.length > row.limits.maxSteps || frozen.actions.length > row.limits.maxCalls) return denied();
  const capabilities: OperatorTransportToolCapability[] = [];
  for (const action of frozen.actions) {
    if (!row.allowedTools.some(tool => tool.code === action.tool.code && tool.version === action.tool.version)) return denied();
    const capability = OperatorTransportToolCapabilitySchema.parse(await input.readToolPublication(database, context, key, action));
    if (Date.parse(capability.expiresAt) <= now.getTime() || capability.limits.timeoutMs > row.limits.maxStepMs
      || Object.entries(capability.features).some(([name, value]) => value !== input.features?.[name as keyof OperatorTransportToolFeatures])) return denied();
    if (prepareOperatorTransportTaskInput(action.tool.code, action.tool.version, action.input, capability.features).fingerprint !== action.fingerprint) return denied();
    capabilities.push(capability);
  }
  const policyHash = requestFingerprint({ ...key, revision: row.revision, enabled: row.enabled, expiresAt: row.expiresAt.toISOString(),
    limits: row.limits, tools: row.allowedTools, capabilities: frozen.actions.map((action, index) => ({ code: action.tool.code, version: action.tool.version,
      fingerprint: action.fingerprint, capability: capabilities[index] })) });
  return { policyHash, policyRevision: row.revision, limits: row.limits,
    expiresAt: new Date(Math.min(row.expiresAt.getTime(), ...capabilities.map(capability => Date.parse(capability.expiresAt)))), capabilities };
}
export interface OperatorTransportTaskPreparation {
  prepare(taskId: string, runId: string, plans: Plans): Promise<AiTaskHeldPreparation>;
  planAuthority: PlanAuthority; registration: Required<AiStepRegistrationAuthority>;
  authorizePublishedIn: OperatorTransportTaskSource["authorizePublishedIn"];
}

export function createOperatorTransportTaskPreparation(input: OperatorTransportTaskCapabilities & {
  database: object; authority: PublicAccountTaskAuthority; features?: OperatorTransportToolFeatures; clock?: () => Date;
}): OperatorTransportTaskPreparation {
  const { database, authority, clock = () => new Date() } = input;
  if (authority?.audience !== "operator" || typeof authority.actions?.resolve !== "function" || typeof authority.actionOn !== "function"
    || typeof authority.assertCurrent !== "function" || typeof input.readToolPublication !== "function") return denied();
  const sourceFor = async (taskId: string, operation: "transition_task" | "read_step_terminal", tx?: Tx) => {
    authority.assertCurrent(); const context = await (tx ? authority.actionOn(tx, taskId, operation) : authority.actions.resolve(taskId, operation));
    if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user") return denied();
    const ownerId = context.actor.userId, tenantId = context.scope.tenantId, reader = tx ?? database;
    const scope = { id: Id, kind: z.literal("TENANT"), tenantId: z.string().min(1), workspaceId: z.null() };
    const task = await read(reader, "aiTask", { id: taskId, ownerId, scope: { kind: "TENANT", tenantId, workspaceId: null } },
      { ...taskShape, scope: z.object(scope).strict() }, { scope: { select: Object.fromEntries(Object.keys(scope).map(key => [key, true])) } });
    if (task.id !== taskId || task.ownerId !== ownerId || task.scope.id !== task.scopeId || task.scope.tenantId !== tenantId || task.archivedAt) return denied();
    const original = await read(reader, "aiTaskOriginalRequest", { id: task.inputRef, scopeId: task.scopeId, ownerId }, originalShape);
    const frozen = prepareOperatorTransportOriginalRequest(original, original.payload, knownFeatures);
    if (original.id !== task.inputRef || original.scopeId !== task.scopeId || original.ownerId !== ownerId || original.revision !== task.inputRevision
      || original.contentHash !== task.inputHash || original.contentHash !== frozen.contentHash) return denied();
    authority.assertCurrent();
    const steps = frozen.actions.map((action, index) => ({ registrationRef: "carrier-tool:" + original.id + ":" + (index + 1),
      toolCode: action.tool.code, toolVersion: action.tool.version, operation: action.tool.operation }));
    return { task, original, frozen, context: context as Context, steps, reader };
  };
  const live = async (source: Awaited<ReturnType<typeof sourceFor>>, runId: string) => {
    const { original, task, reader } = source, now = clock();
    if (task.cancelRequestedAt || original.creationClosedAt || original.expiresAt <= now) return denied();
    const policy = await readOperatorTransportTaskPublication({ ...input, database: reader, context: source.context, scopeId: task.scopeId,
      request: original.payload, now });
    if (original.policyRevision !== policy.policyRevision || original.policyHash !== policy.policyHash) return denied();
    const expiresAt = new Date(Math.min(original.expiresAt.getTime(), policy.expiresAt.getTime()));
    const bindingHash = requestFingerprint({ scopeId: task.scopeId, taskId: task.id, runId, source: original.contentHash,
      policy: policy.policyHash, steps: source.steps, limits: policy.limits });
    const definition: AiTaskPreparationDefinition = { taskId: task.id, runId, steps: source.steps, limits: policy.limits, bindingHash };
    return { definition, authorityHash: bindingHash, policyVersion: "multimodal-carrier:" + policy.policyRevision, policyRevision: policy.policyRevision,
      expiresAt, capabilities: policy.capabilities };
  };
  const planAuthority: PlanAuthority = {
    async authorizePreparation(definition, lease, tx) {
      const proof = await live(await sourceFor(lease.taskId, "transition_task", tx), lease.runId);
      if (requestFingerprint(proof.definition) !== requestFingerprint(definition)) return denied();
      return { authorityHash: proof.authorityHash, policyVersion: proof.policyVersion, expiresAt: proof.expiresAt.toISOString() };
    },
    async authorize(plan, lease, tx) {
      if (plan.taskId !== lease.taskId || plan.runId !== lease.runId) return denied();
      const proof = await live(await sourceFor(lease.taskId, "transition_task", tx), lease.runId), { taskRevision: _revision, ...shape } = aiTaskRunPlanSchema.parse(plan);
      if (requestFingerprint({ ...shape, bindingHash: proof.authorityHash }) !== requestFingerprint(proof.definition)) return denied();
      return { authorityHash: proof.authorityHash, policyVersion: proof.policyVersion, expiresAt: proof.expiresAt.toISOString() };
    }
  };
  const verifiedPlan = async (source: Awaited<ReturnType<typeof sourceFor>>, runId: string, registrationRef: string, requireLive: boolean) => {
    const key = { scopeId: source.task.scopeId, taskId: source.task.id, runId }, saved = await read(source.reader, "aiTaskRunPlan", key, planShape);
    const index = source.steps.findIndex(step => step.registrationRef === registrationRef);
    const authorityHash = requestFingerprint({ ...key, source: source.original.contentHash, policy: source.original.policyHash, steps: source.steps, limits: saved.payload.limits });
    if (index < 0 || saved.scopeId !== key.scopeId || saved.taskId !== key.taskId || saved.runId !== runId || saved.payload.taskId !== key.taskId
      || saved.payload.runId !== runId || requestFingerprint(saved.payload) !== saved.planHash || requestFingerprint(saved.payload.steps) !== requestFingerprint(source.steps)
      || saved.authorityHash !== authorityHash || saved.policyVersion !== "multimodal-carrier:" + source.original.policyRevision) return denied();
    const action = await read(source.reader, "aiTaskActionInput", { ...key, registrationRef }, inputShape), originalAction = source.frozen.actions[index];
    if (action.scopeId !== key.scopeId || action.taskId !== key.taskId || action.runId !== runId || action.registrationRef !== registrationRef
      || action.toolCode !== originalAction.tool.code || action.toolVersion !== originalAction.tool.version || action.policyRevision !== source.original.policyRevision
      || action.fingerprint !== originalAction.fingerprint
      || prepareOperatorTransportTaskInput(action.toolCode, action.toolVersion, action.payload, knownFeatures).fingerprint !== action.fingerprint) return denied();
    const proof = requireLive ? await live(source, runId) : null;
    if (proof && (saved.authorityHash !== proof.authorityHash || saved.policyVersion !== proof.policyVersion
      || action.expiresAt.getTime() !== proof.expiresAt.getTime() || requestFingerprint(saved.payload.limits) !== requestFingerprint(proof.definition.limits))) return denied();
    return { action, saved, proof, index };
  };
  const stepGrant = async (command: AiStepRegistrationCommand, tx: Tx | undefined, requireLive: boolean) => {
    const source = await sourceFor(command.taskId, requireLive ? "transition_task" : "read_step_terminal", tx);
    const { action, saved } = await verifiedPlan(source, command.lease.runId, command.registrationRef, requireLive);
    return { context: source.context, taskId: command.taskId, registrationRef: command.registrationRef, toolCode: action.toolCode, toolVersion: action.toolVersion,
      inputRef: action.id, requestFingerprint: action.fingerprint, expiresAt: action.expiresAt.toISOString(),
      authorizationKey: requestFingerprint([saved.planHash, saved.authorityHash, action.id, action.fingerprint]) };
  };
  const registration: Required<AiStepRegistrationAuthority> = {
    async resolve(command, tx) { return { ...await stepGrant(command, tx, true), registrationAllowed: true }; },
    async resolveOriginal(command, tx) { const { expiresAt: _expiry, ...grant } = await stepGrant(command, tx, false); return { ...grant, registrationAllowed: false }; }
  };
  const authorizePublishedIn: OperatorTransportTaskSource["authorizePublishedIn"] = async (tx, context, tool, location) => {
    if (location.sceneCode !== scene.code || location.sceneVersion !== scene.version) return denied();
    const source = await sourceFor(location.taskId, "transition_task", tx), identity = ({ authorizedAt: _time, requestId: _request, ...value }: AiExecutionContext) => requestFingerprint(value);
    if (identity(source.context) !== identity(context)) return denied();
    const { action, proof, index } = await verifiedPlan(source, location.runId, location.registrationRef, true), expected = source.frozen.actions[index].tool;
    if (!proof || action.id !== location.inputRef || action.fingerprint !== location.fingerprint || action.policyRevision !== location.policyRevision
      || tool.code !== expected.code || tool.version !== expected.version || tool.risk !== expected.risk || tool.operation !== expected.operation) return denied();
    return { ...proof.capabilities[index], bindingHash: proof.authorityHash, policyRevision: proof.policyRevision, expiresAt: proof.expiresAt.toISOString() };
  };
  async function prepare(taskId: string, runId: string, plans: Plans) {
    Id.parse(taskId); Id.parse(runId);
    const selected = await live(await sourceFor(taskId, "transition_task"), runId);
    return withAiTaskHeldPreparationDefinition(async held => {
      const { lease, signal } = held; signal?.throwIfAborted();
      if (lease.taskId !== taskId || lease.runId !== runId) return denied();
      const { bindingHash: _binding, ...shape } = selected.definition;
      const plan = aiTaskRunPlanSchema.parse({ ...shape, taskRevision: held.taskRevision });
      await plans.savePlan(plan, lease, async (tx, scopeId) => {
        signal?.throwIfAborted(); const source = await sourceFor(taskId, "transition_task", tx), current = await live(source, runId);
        if (scopeId !== source.task.scopeId || current.authorityHash !== selected.authorityHash) return denied();
        const actions = (tx as unknown as { aiTaskActionInput?: WriteModel }).aiTaskActionInput;
        if (typeof actions?.create !== "function") return denied();
        for (const [index, action] of source.frozen.actions.entries()) {
          signal?.throwIfAborted(); const id = randomUUID();
          const saved = await actions.create({ data: { id, scopeId, taskId, runId, registrationRef: source.steps[index].registrationRef,
            toolCode: action.tool.code, toolVersion: action.tool.version, fingerprint: action.fingerprint, payload: action.input,
            policyRevision: current.policyRevision, expiresAt: current.expiresAt }, select: { id: true } });
          if (z.object({ id: Id }).strict().safeParse(saved).data?.id !== id) return denied();
        }
        if ((await live(await sourceFor(taskId, "transition_task", tx), runId)).authorityHash !== selected.authorityHash) return denied();
        signal?.throwIfAborted();
      });
    }, selected.definition);
  }
  return Object.freeze({ prepare, planAuthority, registration, authorizePublishedIn });
}

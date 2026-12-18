/** 承运商原R0/R1工具的持久Task执行参加者；发布、业务范围和成果门禁来自真实宿主，同一Native只派发一次原工具。 */
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import type { AiTaskRunnerObservedResult, TaskRegisteredExecutor } from "@rental-os/ai-native-server/task-measured-effects";
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { withMultimodalNative } from "../../postgres";
import type { MultimodalRepository } from "../../service";
import { createTransportContribution, transportReadToolDefinitions, type TransportReadToolDefinition } from "./contribution";
import type { TransportToolAuthority, TransportToolCall } from "./ports";

const featuresSchema = z.object({ routeComparison: z.literal("operator_confirmed_contract").optional(),
  quotePreview: z.literal("operator_original_sources").optional(), etaTracking: z.literal("operator_saved_observation").optional(),
  projectCargo: z.literal("operator_original_ledger").optional(), orderAcceptance: z.literal("operator_original_receipt").optional(),
  capacityObservation: z.literal("operator_resource_window").optional(), eventDrafts: z.literal("operator_original_draft").optional() }).strict();
export type OperatorTransportToolFeatures = z.infer<typeof featuresSchema>;
const hash = z.string().regex(/^[0-9a-f]{64}$/);
type Payload = Extract<AiTaskRunnerObservedResult, { payload: unknown }>["payload"];
const jsonValue: z.ZodType<Payload | null> = z.lazy(() => z.union([z.string(), z.number().finite(), z.boolean(), z.null(), z.array(jsonValue), z.record(jsonValue)]));
const payloadSchema = jsonValue.refine((value): value is Payload => value !== null, "Task成果须为原JSON值");
const limitsSchema = z.object({ maxSourceRows: z.number().int().min(1).max(50), timeoutMs: z.number().int().positive() }).strict();
const publication = z.object({ bindingHash: hash, policyRevision: z.number().int().positive(), expiresAt: z.string().datetime(),
  limits: limitsSchema, features: featuresSchema.default({}) }).strict();
/** 原场景发布参加者供给能力快照；计划和执行复用同一合同，不从请求读取授权。 */
export const OperatorTransportToolCapabilitySchema = publication.omit({ policyRevision: true });
export type OperatorTransportToolCapability = z.infer<typeof OperatorTransportToolCapabilitySchema>;
type Tx = Parameters<PublicAccountTaskAuthority["actionOn"]>[0];
type OperatorContext = Awaited<ReturnType<PublicAccountTaskAuthority["actionOn"]>> & { audience: "operator" };
type ReadModel = { findFirst(query: object): Promise<unknown> };
const stepSource = z.object({ scopeId: Id, task: z.object({ sceneCode: z.string().min(1), sceneVersion: z.string().min(1) }).strict() }).strict();
const inputSource = z.object({ id: Id, scopeId: Id, taskId: Id, runId: Id, toolCode: z.string(), toolVersion: z.string(), fingerprint: hash,
  expiresAt: z.date(), registrationRef: z.string().min(1), policyRevision: z.number().int().positive(), payload: z.unknown() }).strict();
type Command = Parameters<NonNullable<Awaited<ReturnType<TaskRegisteredExecutor["resolve"]>>>["execute"]>[0];
export type OperatorTransportTaskLocation = Pick<Command, "taskId" | "runId" | "stepId" | "actionId" | "inputRef" | "fingerprint"> & {
  sceneCode: string; sceneVersion: string; registrationRef: string; policyRevision: number;
};
const denied = (): never => { throw new MultimodalError("denied", "当前承运Task、原输入、工具发布或同事务业务参加者已不可用"); };

export type OperatorTransportTaskTool = TransportReadToolDefinition & { operation: "readonly" | "idempotent" };
export interface PreparedOperatorTransportTaskInput { tool: OperatorTransportTaskTool; payload: unknown; fingerprint: string }

/** 规范化不授予调用权；仅原非R2目录及显式已装配的企业输入可进入Task计划。 */
export function operatorTransportTaskTool(code: string, version: string, features: OperatorTransportToolFeatures = {}): OperatorTransportTaskTool | null {
  if (version !== "1") return null;
  const definition = transportReadToolDefinitions(featuresSchema.parse(features)).find(tool => tool.code === code);
  return definition ? { ...definition, operation: definition.risk === "R0" ? "readonly" as const : "idempotent" as const } : null;
}
export function prepareOperatorTransportTaskInput(code: string, version: string, raw: unknown, features: OperatorTransportToolFeatures = {}): PreparedOperatorTransportTaskInput {
  const tool = operatorTransportTaskTool(code, version, features);
  if (!tool) return denied();
  const payload = tool.input.parse(raw);
  return { tool, payload, fingerprint: requestFingerprint([tool.code, tool.version, payload]) };
}
type Tool = NonNullable<ReturnType<typeof operatorTransportTaskTool>>;
type CallRequest = Parameters<TransportToolAuthority["withCall"]>[0];

export interface OperatorTransportTaskSource {
  /** 当前场景、原发布、权益和累计限额由宿主读取；payload和Agent角色均不能提供该授权。 */
  authorizePublishedIn(tx: Tx, context: OperatorContext, tool: Tool, location: OperatorTransportTaskLocation): Promise<z.infer<typeof publication>>;
  /** 原Core执行器须在这个Native构建store/业务身份/services。公共Task身份本身没有运输地点授予。 */
  withCoreCallIn<Result>(tx: Tx, context: OperatorContext, location: OperatorTransportTaskLocation, request: CallRequest,
    work: (store: MultimodalRepository, call: TransportToolCall) => Promise<Result>): Promise<Result>;
  /** 原Core release后，再核本次发布允许的成果字段、用途和文件ACL；失败使同事务草稿整体回滚。 */
  assertReleaseIn(tx: Tx, context: OperatorContext, tool: Tool, location: OperatorTransportTaskLocation, result: unknown): Promise<void>;
}

export function createOperatorTransportTaskExecutor(input: OperatorTransportTaskSource & {
  database: { $transaction<Result>(work: (tx: Tx) => Promise<Result>, options: { isolationLevel: "Serializable"; maxWait: number; timeout: number }): Promise<Result> };
  transactions: AiTaskTransactionBoundary<Tx>; authority: PublicAccountTaskAuthority;
  /** 仅声明宿主已装配能力的上界；执行仍以当前发布的子集为准，默认不启用扩展。 */
  features?: OperatorTransportToolFeatures;
  transactionOptions?: { maxWait: number; timeout: number };
  clock?: () => Date;
}): TaskRegisteredExecutor {
  const { authority, transactions, database, clock = () => new Date() } = input;
  if (authority?.audience !== "operator" || typeof authority.actionOn !== "function" || typeof authority.assertCurrent !== "function"
    || !isStrictAiTaskTransactionBoundary(transactions) || typeof database?.$transaction !== "function"
    || typeof input.authorizePublishedIn !== "function" || typeof input.withCoreCallIn !== "function" || typeof input.assertReleaseIn !== "function") return denied();
  const supported = featuresSchema.parse(input.features ?? {});
  const options = { isolationLevel: "Serializable" as const, ...z.object({ maxWait: z.number().int().positive(), timeout: z.number().int().positive() }).strict()
    .parse(input.transactionOptions ?? { maxWait: 2500, timeout: 5000 }) };

  async function current(tx: Tx, command: Command, signal: AbortSignal, tool: Tool) {
    signal.throwIfAborted(); authority.assertCurrent();
    const context = await authority.actionOn(tx, command.taskId, "transition_task");
    if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user") return denied();
    const subject = { tenantId: context.scope.tenantId, userId: context.actor.userId }, now = clock(), leaseEnd = Date.parse(command.lease.expiresAt);
    if (!(leaseEnd > now.getTime())) return denied();
    // 选装AI事务必须提供原模型；不要求零Core默认Prisma声明含这些表。
    const { aiStep, aiTaskActionInput } = tx as unknown as { aiStep?: ReadModel; aiTaskActionInput?: ReadModel };
    if (typeof aiStep?.findFirst !== "function" || typeof aiTaskActionInput?.findFirst !== "function") return denied();
    const step = stepSource.safeParse(await aiStep.findFirst({ where: { id: command.stepId, taskId: command.taskId, runId: command.runId,
      actionId: command.actionId, inputRef: command.inputRef, requestFingerprint: command.fingerprint, toolCode: tool.code, toolVersion: tool.version,
      status: "RUNNING", resultRef: null,
      task: { audience: "OPERATOR", ownerKind: "USER", ownerId: subject.userId, status: "RUNNING", cancelRequestedAt: null,
        scope: { kind: "TENANT", tenantId: subject.tenantId, workspaceId: null } },
      run: { status: "RUNNING", actorKind: "USER", actorId: subject.userId, leaseOwnerId: command.lease.holderId,
        fencingToken: command.lease.fencingToken, leaseExpiresAt: { gte: new Date(leaseEnd) } } },
      select: { scopeId: true, task: { select: { sceneCode: true, sceneVersion: true } } } }));
    if (!step.success) return denied();
    const key = { id: command.inputRef, scopeId: step.data.scopeId, taskId: command.taskId, runId: command.runId,
      toolCode: tool.code, toolVersion: tool.version, fingerprint: command.fingerprint };
    const stored = inputSource.safeParse(await aiTaskActionInput.findFirst({ where: key, select: { id: true, scopeId: true, taskId: true, runId: true,
      toolCode: true, toolVersion: true, fingerprint: true, expiresAt: true, registrationRef: true, policyRevision: true, payload: true } }));
    if (!stored.success) return denied();
    const original = stored.data;
    if (original.expiresAt <= now || Object.entries(key).some(([name, value]) => original[name as keyof typeof key] !== value)) return denied();
    const location = { taskId: command.taskId, runId: command.runId, stepId: command.stepId, actionId: command.actionId, inputRef: command.inputRef,
      fingerprint: command.fingerprint, ...step.data.task, registrationRef: original.registrationRef, policyRevision: original.policyRevision };
    const grant = publication.parse(await input.authorizePublishedIn(tx, context as OperatorContext, tool, location));
    if (grant.policyRevision !== original.policyRevision || Date.parse(grant.expiresAt) < original.expiresAt.getTime()
      || grant.limits.timeoutMs > options.timeout || Object.entries(grant.features).some(([name, value]) => value !== supported[name as keyof typeof supported])) return denied();
    const frozen = prepareOperatorTransportTaskInput(tool.code, tool.version, original.payload, grant.features);
    if (frozen.fingerprint !== command.fingerprint) return denied();
    signal.throwIfAborted(); authority.assertCurrent();
    const { requestId: _request, authorizedAt: _at, ...identity } = context;
    return { context: context as OperatorContext, subject, location, frozen, grant,
      sourceHash: requestFingerprint([identity, location, grant, original.expiresAt.toISOString()]) };
  }

  return Object.freeze({ async resolve(code: string, version: string) {
    const tool = operatorTransportTaskTool(code, version, supported);
    if (!tool) return null;
    return { operation: tool.operation, async execute(raw: Command, signal: AbortSignal) {
      const command = structuredClone(raw);
      if (command.clarifications?.length || command.lease.taskId !== command.taskId || command.lease.runId !== command.runId) return denied();
      return transactions.withAiTaskTransactionAuthority(authority.transaction, () => database.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: "step", stepId: command.stepId }, async () => {
          const first = await current(tx, command, signal, tool);
          const revalidateTask = async () => { if ((await current(tx, command, signal, tool)).sourceHash !== first.sourceHash) return denied(); };
          let called = false;
          const contribution = createTransportContribution({ ...first.grant.features, limits: first.grant.limits, authority: {
            async withCall(request, work) {
              if (called || request.tool !== tool.code || request.version !== tool.version
                || requestFingerprint([request.tool, request.version, request.input]) !== command.fingerprint
                || requestFingerprint(request.limits) !== requestFingerprint(first.grant.limits)) return denied();
              called = true; let entered = false;
              const result = await input.withCoreCallIn(tx, first.context, first.location, request, (store, call) =>
                withMultimodalNative(store, async native => {
                  if (entered || native !== tx) return denied();
                  entered = true;
                  const subject = () => {
                    if (call.principal.audience !== "operator" || call.principal.tenantId !== first.subject.tenantId
                      || call.principal.subjectId !== first.subject.userId || call.context.audience !== "operator"
                      || call.context.scope.kind !== "tenant" || call.context.scope.tenantId !== first.subject.tenantId
                      || call.context.actor.kind !== "user" || call.context.actor.userId !== first.subject.userId) return denied();
                  };
                  const revalidate = async () => {
                    signal.throwIfAborted(); call.signal.throwIfAborted(); subject(); await revalidateTask();
                    await call.revalidate(); subject(); signal.throwIfAborted(); call.signal.throwIfAborted(); await revalidateTask();
                  };
                  await revalidate();
                  return work({ ...call, signal, revalidate, async release(value) {
                    await revalidate(); const released = await call.release(value); await revalidate();
                    await input.assertReleaseIn(tx, first.context, tool, first.location, structuredClone(released));
                    await revalidate(); return released;
                  } });
                }));
              if (!entered) return denied();
              await revalidateTask(); return result;
            }
          } });
          const registered = contribution.tools.find(item => item.code === tool.code && item.version === tool.version);
          if (!registered) return denied();
          const result = await registered.invoke(first.frozen.payload);
          if (!called) return denied();
          await revalidateTask(); return { kind: "succeeded" as const, payload: payloadSchema.parse(result) };
        }), options));
    } };
  } });
}

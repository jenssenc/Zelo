/** R1原草稿步骤证据；复用原计量／步骤校验，unknown只读核对，不调用保存或推定未派发。 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { AI_TASK_FACT_SCHEMA, AI_ERROR_CODES, type AiFactReference, type AiStepStateDraft } from "@rental-os/platform-contracts/ai-task";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { TaskStepEvidenceAuthority, type AiStepTransitionAuthority, type AiStepTransitionCommand, type AiStepTransitionGrant } from "@rental-os/ai-native-server/task-steps";
import { aiTaskRunPlanSchema } from "@rental-os/ai-native-server/task-runner-resources";
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import type { AiTaskRunnerEffectPort } from "@rental-os/platform-server/ai-runtime";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { TRANSPORT_TOOL_DEFINITIONS, TransportDraftResult } from "./contracts";
import type { OperatorTransportTaskPreparation } from "./task-plan";

type Tx = Parameters<PublicAccountTaskAuthority["actionOn"]>[0];
type Db = ConstructorParameters<typeof TaskStepEvidenceAuthority>[0];
type Model = { findFirst(query: object): Promise<unknown> };
type Step = { id: string; scopeId: string; taskId: string; runId: string; actionId: string; inputRef: string | null; requestFingerprint: string; toolCode: string; toolVersion: string };
export interface TransportDraftEvidenceRequest extends Step { input: unknown; operationId: string; enterpriseId: string; expectedRevision: number; recordId?: string }
export type TransportDraftObservation = { status: "recorded"; result: z.infer<typeof TransportDraftResult>; fact: AiFactReference }
  | { status: "unavailable" }
  | { status: "not_dispatched"; operationId: string; fingerprint: string; witnessRef: string; witnessHash: string };
export interface TransportDraftEvidenceSource {
  /** 必须核当前Core企业／对象／字段权限与原命令、收据及不可变对象。not_dispatched只接受原持久未派发证据，缺收据不能产生它。 */
  readDraftObservationIn(tx: Tx, context: AiExecutionContext, request: TransportDraftEvidenceRequest): Promise<TransportDraftObservation>;
}
const denied = (): never => { throw new MultimodalError("denied", "原草稿结果或任务证据当前不可用"); };
const digest = z.string().regex(/^[0-9a-f]{64}$/), decimal = z.custom<{ toFixed(scale: number): string }>(value =>
  !!value && typeof (value as { toFixed?: unknown }).toFixed === "function");
const inputSchema = z.object({ id: Id, scopeId: Id, taskId: Id, runId: Id, toolCode: z.string(), toolVersion: z.string(),
  fingerprint: digest, registrationRef: z.string().min(1), payload: z.unknown() }).strict();
const kindByTool: Readonly<Record<string, string>> = { "multimodal.quote.draft.save": "quote", "multimodal.transport.plan.propose": "plan",
  "multimodal.exception.draft.save": "incident-draft", "multimodal.automation.policy.draft.save": "carrier-policy", "multimodal.transport.event.draft.save": "transport-event-draft" };
const descriptor = (code: string, version: string) => TRANSPORT_TOOL_DEFINITIONS.find(tool => tool.code === code && tool.version === version && tool.risk === "R1" && tool.code !== "multimodal.demand.draft.save");
const identity = ({ requestId: _id, authorizedAt: _time, ...value }: AiExecutionContext) => requestFingerprint(value);
async function read<Shape extends z.ZodRawShape>(tx: Tx, name: string, where: object, shape: Shape, relations?: object) {
  const model = (tx as unknown as Record<string, Model | undefined>)[name];
  if (typeof model?.findFirst !== "function") return denied();
  const row = z.object(shape).strict().safeParse(await model.findFirst({ where, select: { ...Object.fromEntries(Object.keys(shape).map(key => [key, true])), ...relations } }));
  return row.success ? row.data : denied();
}
async function originalInput(tx: Tx, step: Step): Promise<TransportDraftEvidenceRequest> {
  const tool = descriptor(step.toolCode, step.toolVersion);
  if (!tool || !step.inputRef) return denied();
  const row = await read(tx, "aiTaskActionInput", { id: step.inputRef, scopeId: step.scopeId, taskId: step.taskId, runId: step.runId,
    toolCode: step.toolCode, toolVersion: step.toolVersion, fingerprint: step.requestFingerprint }, inputSchema.shape);
  if (row.id !== step.inputRef || row.scopeId !== step.scopeId || row.taskId !== step.taskId || row.runId !== step.runId
    || row.toolCode !== step.toolCode || row.toolVersion !== step.toolVersion || row.fingerprint !== step.requestFingerprint) return denied();
  const payload = tool.input.parse(row.payload);
  if (requestFingerprint([tool.code, tool.version, payload]) !== step.requestFingerprint) return denied();
  const value = z.object({ enterpriseId: Id, command: z.object({ operationId: Id, expectedRevision: z.number().int().min(0), id: Id.optional() }).passthrough() }).passthrough().parse(payload);
  return { ...step, input: payload, operationId: value.command.operationId, enterpriseId: value.enterpriseId,
    expectedRevision: value.command.expectedRevision, ...(value.command.id ? { recordId: value.command.id } : {}) };
}
function checkedObservation(value: TransportDraftObservation, request: TransportDraftEvidenceRequest, context: AiExecutionContext, now: Date) {
  if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user") return denied();
  if (value.status === "unavailable") return value;
  if (value.status === "not_dispatched") {
    const witness = z.object({ status: z.literal("not_dispatched"), operationId: Id, fingerprint: digest,
      witnessRef: z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/), witnessHash: digest }).strict().parse(value);
    if (witness.operationId !== request.operationId || witness.fingerprint !== request.requestFingerprint) return denied();
    return witness;
  }
  const result = TransportDraftResult.parse(value.result), fact = value.fact;
  if (result.tenantId !== context.scope.tenantId || result.enterpriseId !== request.enterpriseId || result.operationId !== request.operationId
    || result.revision !== request.expectedRevision + 1 || request.recordId && result.recordId !== request.recordId
    || result.receiptReference !== "multimodal:operation:" + request.operationId
    || !validateAiLeafSchemaValue(AI_TASK_FACT_SCHEMA, fact, AI_EXECUTION_CONTEXT_SCHEMAS)
    || fact.scope.kind !== "tenant" || fact.scope.tenantId !== context.scope.tenantId || fact.resourceId !== result.recordId
    || fact.resourceType !== "core:multimodal:" + kindByTool[request.toolCode] || fact.basis.kind !== "snapshot"
    || fact.basis.version !== String(result.revision) || !(Date.parse(fact.observedAt) <= now.getTime())) return denied();
  return { status: "recorded" as const, result, fact };
}

export function createTransportDraftStepEvidence(input: TransportDraftEvidenceSource & {
  database: Db & { $transaction<Result>(work: (tx: Tx) => Promise<Result>, options: { isolationLevel: "Serializable"; maxWait: number; timeout: number }): Promise<Result> };
  authority: PublicAccountTaskAuthority; transactions: AiTaskTransactionBoundary<Tx>; preparation: OperatorTransportTaskPreparation;
  /** 只能来自同一原公开计量工厂；读原artifact／计量，不派发工具。 */
  reconcile: NonNullable<AiTaskRunnerEffectPort["reconcile"]>; clock?: () => Date;
}): AiStepTransitionAuthority {
  const { database, authority, transactions, preparation, clock = () => new Date() } = input;
  if (authority?.audience !== "operator" || !isStrictAiTaskTransactionBoundary(transactions) || typeof input.readDraftObservationIn !== "function"
    || typeof input.reconcile !== "function" || typeof preparation.registration.resolveOriginal !== "function") return denied();
  type Held = { fact?: AiFactReference };
  class DraftEvidence extends TaskStepEvidenceAuthority<string> {
    private readonly observations = new AsyncLocalStorage<Held>();
    protected get possibleEffect() { return true; }
    protected accepts(step: { toolCode: string; toolVersion: string }, operation: string) { return !!descriptor(step.toolCode, step.toolVersion) && operation === "idempotent"; }
    protected current(taskId: string, reason: AiStepTransitionCommand["reason"], tx?: Tx) {
      const operation = reason === "start" ? "transition_task" : "read_step_terminal";
      return tx ? authority.actionOn(tx, taskId, operation) : authority.actions.resolve(taskId, operation);
    }
    protected planTransaction(tx?: Tx) { return tx; }
    protected async additionalEvidence(step: Step, artifact: { payload: unknown; outcome: string; completeMeasurement: boolean } | null,
      _charges: unknown[], context: AiExecutionContext, tx?: Tx) {
      if (!tx) return denied();
      const request = await originalInput(tx, step);
      if (!artifact) return { operationId: request.operationId, inputRef: request.inputRef, fingerprint: request.requestFingerprint };
      const observation = checkedObservation(await input.readDraftObservationIn(tx, context, request), request, context, clock());
      if (artifact.completeMeasurement && artifact.outcome === "SUCCEEDED") {
        if (observation.status !== "recorded") return denied();
        const released = TransportDraftResult.strip().parse(artifact.payload);
        if (requestFingerprint(released) !== requestFingerprint(observation.result)) return denied();
        this.observations.getStore()!.fact = observation.fact;
      } else if (artifact.completeMeasurement && artifact.outcome === "FAILED" && observation.status !== "not_dispatched") return denied();
      return { operationId: request.operationId, fingerprint: request.requestFingerprint, observation };
    }
    async resolve(command: Readonly<AiStepTransitionCommand>, tx?: Tx): Promise<AiStepTransitionGrant> {
      if (!tx) return database.$transaction(native => transactions.withAiTaskTransaction(native,
        { kind: "task_control", taskId: command.taskId }, () => this.resolve(command, native)), { isolationLevel: "Serializable", maxWait: 2500, timeout: 5000 });
      return this.observations.run({}, async () => {
        if (command.reason === "reconciled_committed" || command.reason === "reconciled_not_committed") return this.reconciled(command, tx!);
        const grant = await super.resolve(command, tx);
        if (grant.next.outcome.status === "succeeded") {
          const fact = this.observations.getStore()!.fact;
          if (!fact) return denied();
          grant.next = { ...grant.next, outcome: { status: "succeeded", effect: "committed", facts: [fact] } };
        } else if ("error" in grant.next.outcome) grant.next.outcome.error.message = grant.next.outcome.status === "unknown"
          ? "原草稿结果与任务计量待核，沿原操作查询，不自动重新办理。" : "原草稿步骤未完成，请沿原入口核对。";
        return grant;
      });
    }
    /** UNKNOWN只消费原计量器读回的完整artifact及Core原事实；不替它补时间／输出量或重发。 */
    private async reconciled(command: Readonly<AiStepTransitionCommand>, tx: Tx): Promise<AiStepTransitionGrant> {
      authority.assertCurrent(); const context = await authority.actionOn(tx, command.taskId, "read_step_terminal");
      if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user") return denied();
      const task = await read(tx, "aiTask", { id: command.taskId, ownerKind: "USER", ownerId: context.actor.userId, audience: "OPERATOR",
        scope: { kind: "TENANT", tenantId: context.scope.tenantId, workspaceId: null } }, { id: Id, scopeId: Id, revision: z.number().int().positive(),
        ownerKind: z.literal("USER"), ownerId: z.string(), audience: z.literal("OPERATOR"), scopeKind: z.literal("TENANT"),
        status: z.enum(["RUNNING", "WAITING_EXTERNAL", "CANCEL_REQUESTED"]), cancelRequestedAt: z.date().nullable() });
      if (task.id !== command.taskId || task.ownerId !== context.actor.userId) return denied();
      const key = { scopeId: task.scopeId, taskId: task.id, runId: command.lease.runId };
      const run = await read(tx, "aiRun", { scopeId: key.scopeId, taskId: key.taskId, id: key.runId }, { id: Id, scopeId: Id, taskId: Id,
        actorKind: z.literal("USER"), actorId: z.string(), leaseOwnerId: z.string(), fencingToken: decimal, leaseExpiresAt: z.date(), status: z.enum(["RUNNING", "QUEUED"]) });
      if (run.id !== key.runId || run.scopeId !== key.scopeId || run.taskId !== key.taskId || run.actorId !== context.actor.userId
        || run.leaseOwnerId !== command.lease.holderId || run.fencingToken.toFixed(0) !== command.lease.fencingToken || run.leaseExpiresAt <= clock()) return denied();
      const step = await read(tx, "aiStep", { ...key, id: command.stepId }, { id: Id, scopeId: Id, taskId: Id, runId: Id, actionId: z.string(),
        inputRef: Id, requestFingerprint: digest, toolCode: z.string(), toolVersion: z.string(), sequence: z.number().int().positive(),
        revision: z.number().int().positive(), status: z.literal("UNKNOWN"), effect: z.literal("POSSIBLE"), errorCode: z.literal("AI_RESULT_UNKNOWN"), resultRef: Id });
      if (step.id !== command.stepId || step.scopeId !== key.scopeId || step.taskId !== key.taskId || step.runId !== key.runId
        || step.revision !== command.expectedStepRevision || !descriptor(step.toolCode, step.toolVersion)) return denied();
      const action = await read(tx, "aiTaskActionInput", { ...key, id: step.inputRef }, inputSchema.shape);
      const original = await preparation.registration.resolveOriginal({ taskId: task.id, registrationRef: action.registrationRef,
        expectedTaskRevision: task.revision, lease: command.lease }, tx);
      if (original.inputRef !== step.inputRef || original.requestFingerprint !== step.requestFingerprint || original.toolCode !== step.toolCode
        || original.toolVersion !== step.toolVersion || identity(original.context) !== identity(context)) return denied();
      const saved = await read(tx, "aiTaskRunPlan", key, { scopeId: Id, taskId: Id, runId: Id, planHash: digest, authorityHash: digest,
        policyVersion: z.string(), payload: aiTaskRunPlanSchema });
      const plans = saved.payload.steps.filter(plan => plan.registrationRef === action.registrationRef && plan.toolCode === step.toolCode && plan.toolVersion === step.toolVersion && plan.operation === "idempotent");
      if (saved.scopeId !== key.scopeId || saved.taskId !== key.taskId || saved.runId !== key.runId || saved.payload.taskId !== key.taskId
        || saved.payload.runId !== key.runId || requestFingerprint(saved.payload) !== saved.planHash || plans.length !== 1) return denied();
      const observed = await input.reconcile(plans[0], new AbortController().signal, { taskId: task.id, ...command.lease, expiresAt: run.leaseExpiresAt.toISOString() });
      if (observed.kind !== "succeeded" && observed.kind !== "failed" || observed.resultRef !== command.evidenceId || step.resultRef !== command.evidenceId) return denied();
      const artifact = await read(tx, "aiTaskResultArtifact", { ...key, stepId: step.id, id: command.evidenceId }, { id: Id, scopeId: Id, taskId: Id,
        runId: Id, stepId: Id, actionId: z.string(), stepFingerprint: digest, leaseOwnerId: z.string(), fencingToken: decimal,
        outcome: z.enum(["SUCCEEDED", "FAILED"]), completeMeasurement: z.literal(true), payload: z.unknown(), contentHash: digest,
        outputBytes: z.bigint().min(0n), activeMs: z.bigint().min(0n), errorCode: z.string().nullable() });
      const fence = artifact.fencingToken.toFixed(0), bytes = Buffer.byteLength(JSON.stringify(artifact.payload));
      if (artifact.id !== command.evidenceId || artifact.scopeId !== key.scopeId || artifact.taskId !== key.taskId || artifact.runId !== key.runId
        || artifact.stepId !== step.id || artifact.actionId !== step.actionId || artifact.stepFingerprint !== step.requestFingerprint
        || !/^[1-9][0-9]{0,19}$/.test(fence) || BigInt(fence) > BigInt(command.lease.fencingToken)
        || fence === command.lease.fencingToken && artifact.leaseOwnerId !== command.lease.holderId
        || requestFingerprint(artifact.payload) !== artifact.contentHash || BigInt(bytes) !== artifact.outputBytes || bytes !== observed.outputBytes
        || bytes > saved.payload.limits.maxOutputBytes || artifact.activeMs > BigInt(saved.payload.limits.maxStepMs)) return denied();
      const request = await originalInput(tx, step), observation = checkedObservation(await input.readDraftObservationIn(tx, context, request), request, context, clock());
      let outcome: AiStepStateDraft["outcome"];
      if (observed.kind === "succeeded") {
        if (command.reason !== "reconciled_committed" || artifact.outcome !== "SUCCEEDED" || artifact.errorCode !== null || observation.status !== "recorded"
          || requestFingerprint(TransportDraftResult.strip().parse(artifact.payload)) !== requestFingerprint(observation.result)) return denied();
        outcome = { status: "succeeded", effect: "committed", facts: [observation.fact] };
      } else {
        if (command.reason !== "reconciled_not_committed" || artifact.outcome !== "FAILED" || observation.status !== "not_dispatched"
          || !AI_ERROR_CODES.includes(artifact.errorCode as typeof AI_ERROR_CODES[number]) || artifact.errorCode === "AI_RESULT_UNKNOWN") return denied();
        outcome = { status: "failed", effect: "none", error: { code: artifact.errorCode as Exclude<typeof AI_ERROR_CODES[number], "AI_RESULT_UNKNOWN">,
          message: "原草稿步骤未派发，请沿原入口处理。", missingFields: [], retryable: false, nextAction: "manual" } };
      }
      const final = await authority.actionOn(tx, task.id, "read_step_terminal");
      if (identity(final) !== identity(context) || run.leaseExpiresAt <= clock()) return denied();
      const previous: AiStepStateDraft = { stepId: step.id, runId: step.runId, sequence: step.sequence, revision: step.revision, toolCode: step.toolCode,
        toolVersion: step.toolVersion, actionId: step.actionId, requestFingerprint: step.requestFingerprint,
        outcome: { status: "unknown", effect: "possible", error: { code: "AI_RESULT_UNKNOWN", message: "原草稿结果与任务计量待核。", missingFields: [], retryable: false, nextAction: "reconcile" } } };
      return { context: final, transitionAllowed: true, authorizationKey: "draft-reconciled-" + requestFingerprint([saved.planHash, artifact.contentHash, observation]),
        taskId: task.id, evidenceId: command.evidenceId, evidenceRevision: step.revision, reason: command.reason,
        expiresAt: run.leaseExpiresAt.toISOString(), previous, next: { ...previous, revision: step.revision + 1, outcome },
        previousResultRef: step.resultRef, resultRef: artifact.id };
    }
  }
  return new DraftEvidence(database, authority.actions, { ...preparation.planAuthority, resolveOriginal: preparation.registration.resolveOriginal }, clock);
}

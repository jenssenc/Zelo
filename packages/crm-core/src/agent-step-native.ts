/** 两个CRM只读研究工具的原Step授权与结果证据；状态/CAS/事件仍由公共仓储处理。
 * 不登记模型、外发或业务写工具，不把旧结果核对变成再次读取客户资料。 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { AI_ERROR_CODES, type AiErrorCode, type AiStepStateDraft } from "@rental-os/platform-contracts/ai-task";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { createPublicAiTaskSteps, aiStepActionId, AiStepOriginalRegistrationUnavailableError,
  type AiStepRegistrationCommand, type AiStepTransitionCommand } from "@rental-os/ai-native-server/task-steps";
import type { createPublicTenantTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import type { AiTaskTransactionBoundary } from "@rental-os/ai-native-server/task-transactions";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { aiTaskAccessFromContext } from "@rental-os/ai-native-server/task-observation";
import { CRM_AI_RESEARCH_TOOLS, CrmAiResearchContextSchema, type CrmAiResearchContext } from "./ai-research-contracts";
import type { prepareCrmAgentResearchRun } from "./agent-run-contracts";

type Tx = Prisma.TransactionClient;
type Authority = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>["bind"]>>;
type Context = Awaited<ReturnType<Authority["principalOn"]>>;
type Source = ReturnType<typeof prepareCrmAgentResearchRun> & { context: Context; scopeId: string; saved: boolean };
const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");
const unavailable = () => new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
const identity = ({ authorizedAt: _time, requestId: _request, ...value }: AiExecutionContext) => requestFingerprint(value);
const admitsTool = (code: string, version: string) => CRM_AI_RESEARCH_TOOLS.some(tool => tool.code === code && tool.version === version);

/** 校验原测量结果仍只覆盖原输入；不查询当前客户，不返回存储中的正文。 */
function resultMatches(result: CrmAiResearchContext, source: Source, selected: Source["inputs"][number]) {
  const payload = selected.payload, tenantId = source.context.scope.tenantId;
  const customer = "customerId" in payload;
  const subject = { objectType: customer ? "customer" : "lead", objectId: customer ? payload.customerId : payload.leadId };
  const reference = (value: CrmAiResearchContext["profile"]["source"], type: string, id: string, revision: number) => {
    const refs = [value.reference, value.subject];
    return value.revision === revision && refs.every(ref => ref.coreId === "crm" && ref.tenantId === tenantId && !ref.container)
      && value.reference.objectType === type && value.reference.objectId === id
      && value.subject.objectType === subject.objectType && value.subject.objectId === subject.objectId;
  };
  const rows = (facts: Array<{ source: CrmAiResearchContext["profile"]["source"] }>, selections: Array<{ id: string; expectedRevision: number }>, type: string) =>
    facts.length === selections.length && new Set(facts.map(fact => fact.source.reference.objectId)).size === facts.length
      && selections.every(selection => facts.some(fact => reference(fact.source, type, selection.id, selection.expectedRevision)));
  if (result.toolCode !== selected.toolCode || result.toolVersion !== selected.toolVersion || result.profile.kind !== subject.objectType
    || !reference(result.profile.source, subject.objectType, subject.objectId, payload.expectedRevision)
    || !rows(result.contacts, customer ? payload.contacts : [], "contact")
    || !rows(result.activities, payload.activities, "activity")
    || !rows(result.tasks, customer ? payload.tasks : [], "customer-task")
    || !rows(result.leadTasks, customer ? [] : payload.tasks, "lead-task")) throw denied();
}

/** source由同一原Run组合提供，原输入/计划在其当前事务中再次核定。 */
export function createCrmAgentResearchSteps(input: { db: PrismaClient; authority: Authority; transactions: AiTaskTransactionBoundary<Tx>;
  source(taskId: string, runId: string, purpose: "business" | "original_receipt", tx: Tx): Promise<Source>; clock?: () => Date }) {
  const { db, authority, transactions, source, clock = () => new Date() } = input;
  const observe = <T>(taskId: string, tx: Tx | undefined, work: (native: Tx) => Promise<T>): Promise<T> => {
    authority.assertCurrent();
    return tx ? work(tx) : transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(native =>
      transactions.withAiTaskTransaction(native, { kind: "task_control", taskId }, () => work(native)),
    { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 5000 }));
  };
  const registered = async (command: AiStepRegistrationCommand, original: boolean, tx: Tx) => {
    const current = await source(command.taskId, command.lease.runId, original ? "original_receipt" : "business", tx);
    if (!current.saved) throw new AiStepOriginalRegistrationUnavailableError();
    const selected = current.inputs.find(row => row.registrationRef === command.registrationRef);
    if (!selected || !admitsTool(selected.toolCode, selected.toolVersion)) throw denied();
    return { current, selected, grant: { context: current.context, taskId: command.taskId, registrationRef: command.registrationRef,
      toolCode: selected.toolCode, toolVersion: selected.toolVersion, inputRef: selected.id, requestFingerprint: selected.fingerprint,
      authorizationKey: requestFingerprint({ binding: current.definition.bindingHash, input: selected.id, fingerprint: selected.fingerprint }),
      expiresAt: current.expiresAt } };
  };
  const registration = {
    resolve: (command: AiStepRegistrationCommand, tx?: Tx) => observe(command.taskId, tx, async native =>
      ({ ...(await registered(command, false, native)).grant, registrationAllowed: true as const })),
    resolveOriginal: (command: AiStepRegistrationCommand, tx?: Tx) => observe(command.taskId, tx, async native => {
      const { expiresAt: _, ...grant } = (await registered(command, true, native)).grant;
      return { ...grant, registrationAllowed: false as const };
    })
  };
  const transition = { resolve: (command: AiStepTransitionCommand, tx?: Tx) => observe(command.taskId, tx, async native => {
    if (!["start", "result_observed"].includes(command.reason)) throw unavailable();
    const start = command.reason === "start", current = await source(command.taskId, command.lease.runId,
      start ? "business" : "original_receipt", native);
    if (!current.saved) throw unavailable();
    const key = { scopeId: current.scopeId, taskId: command.taskId, runId: command.lease.runId };
    const step = await native.aiStep.findFirst({ where: { ...key, id: command.stepId } });
    const actionScope = aiTaskAccessFromContext(current.context, command.taskId, clock()).scope;
    const selected = current.inputs.find(row => aiStepActionId(actionScope, command.taskId, row.registrationRef) === step?.actionId);
    const run = await native.aiRun.findFirst({ where: { id: key.runId, scopeId: key.scopeId, taskId: key.taskId,
      actorKind: "USER", actorId: current.context.actor.userId, sequence: 1 } });
    // 原仓储在自己的写事务中已先CAS增加Run修订；证据只承认那个原元组。
    if (!step || !selected || step.inputRef !== selected.id || step.requestFingerprint !== selected.fingerprint
      || step.toolCode !== selected.toolCode || step.toolVersion !== selected.toolVersion || step.revision !== command.expectedStepRevision
      || step.status !== (start ? "PENDING" : "RUNNING") || step.effect !== "NONE" || step.resultRef !== null || step.errorCode !== null
      || !run || run.revision !== command.lease.revision + (tx ? 1 : 0) || run.fencingToken.toFixed(0) !== command.lease.fencingToken
      || run.leaseOwnerId !== command.lease.holderId || !run.leaseExpiresAt || run.leaseExpiresAt <= clock()
      || !["QUEUED", "RUNNING"].includes(run.status)) throw denied();
    const previous: AiStepStateDraft = { stepId: step.id, runId: step.runId, sequence: step.sequence, revision: step.revision,
      actionId: step.actionId, requestFingerprint: step.requestFingerprint, toolCode: step.toolCode, toolVersion: step.toolVersion,
      outcome: { status: start ? "pending" : "running", effect: "none" } };
    let outcome: AiStepStateDraft["outcome"] = { status: "running", effect: "none" };
    let resultRef: string | null = null, evidence: unknown = null;
    if (start) {
      if (command.evidenceId !== "start-" + step.id) throw denied();
    } else {
      const artifact = await native.aiTaskResultArtifact.findFirst({ where: { ...key, stepId: step.id, id: command.evidenceId } });
      if (!artifact || artifact.actionId !== step.actionId || artifact.stepFingerprint !== step.requestFingerprint
        || !artifact.completeMeasurement || !["SUCCEEDED", "FAILED"].includes(artifact.outcome)
        || artifact.contentHash !== requestFingerprint(artifact.payload)
        || artifact.outputBytes !== BigInt(Buffer.byteLength(JSON.stringify(artifact.payload), "utf8"))
        || artifact.outputBytes < 0n || artifact.outputBytes > BigInt(current.definition.limits.maxOutputBytes)
        || artifact.activeMs < 0n || artifact.activeMs > BigInt(current.definition.limits.maxStepMs)
        || artifact.fencingToken.lessThan(1) || artifact.fencingToken.greaterThan(run.fencingToken)
        || artifact.fencingToken.equals(run.fencingToken) && artifact.leaseOwnerId !== run.leaseOwnerId) throw unavailable();
      const charges = await native.aiTaskExecutionCharge.findMany({ where: { ...key, stepId: step.id }, take: 4 });
      if (charges.length !== 3 || new Set(charges.map(row => row.resource)).size !== 3
        || charges.some(row => !["STEPS", "ACTIVE_MS", "OUTPUT_BYTES"].includes(row.resource) || row.gatewayInvocationId !== null
          || row.actionId !== step.actionId || row.stepFingerprint !== step.requestFingerprint || row.leaseOwnerId !== artifact.leaseOwnerId
          || !row.fencingToken.equals(artifact.fencingToken) || !["RESERVED", "RECORDED", "UNKNOWN"].includes(row.status))) throw unavailable();
      if (artifact.outcome === "SUCCEEDED") {
        if (artifact.errorCode !== null) throw denied();
        resultMatches(CrmAiResearchContextSchema.parse(artifact.payload), current, selected);
        outcome = { status: "succeeded", effect: "none", facts: [] };
      } else {
        if (!AI_ERROR_CODES.includes(artifact.errorCode as AiErrorCode) || artifact.errorCode === "AI_RESULT_UNKNOWN") throw unavailable();
        outcome = { status: "failed", effect: "none", error: { code: artifact.errorCode as Exclude<AiErrorCode, "AI_RESULT_UNKNOWN">,
          message: "原研究读取未完成，请核对原步骤结果。", retryable: false, nextAction: "manual", missingFields: [] } };
      }
      resultRef = artifact.id;
      evidence = { id: artifact.id, contentHash: artifact.contentHash, outputBytes: artifact.outputBytes.toString(),
        activeMs: artifact.activeMs.toString(), outcome: artifact.outcome, errorCode: artifact.errorCode,
        holder: artifact.leaseOwnerId, fence: artifact.fencingToken.toFixed(0),
        charges: charges.map(row => ({ id: row.chargeId, fingerprint: row.requestFingerprint, resource: row.resource, status: row.status }))
          .sort((a, b) => a.id.localeCompare(b.id)) };
    }
    const verified = await authority.actionOn(native, key.taskId, start ? "transition_task" : "read_step_terminal");
    if (identity(verified) !== identity(current.context) || run.leaseExpiresAt <= clock()) throw denied();
    return { context: verified, transitionAllowed: true as const,
      authorizationKey: "crm-research-" + requestFingerprint({ binding: current.definition.bindingHash, input: selected.id, evidence }),
      taskId: key.taskId, evidenceId: command.evidenceId, evidenceRevision: step.revision,
      expiresAt: new Date(Math.min(run.leaseExpiresAt.getTime(), start ? Date.parse(current.expiresAt) : Infinity)).toISOString(),
      reason: command.reason, previous, next: { ...previous, revision: previous.revision + 1, outcome }, previousResultRef: null, resultRef };
  }) };
  return createPublicAiTaskSteps({ db, transactions, registration, transition, admitsTool, clock,
    replay: { resolve: (command, tx) => observe(command.taskId, tx, async native => (await registered(command, true, native)).grant.context) },
    delivery: { resolve: (taskId, operation) => {
      if (operation !== "read_step_terminal") throw denied();
      return observe(taskId, undefined, native => authority.actionOn(native, taskId, operation));
    } }
  });
}

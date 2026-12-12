/** 承运商R0／R1接原持久Runner；原Task／Step／计量／事实由各自参加者负责，不创建模型驱动或新业务账。 */
import { createPublicAiTaskMeasuredRunnerPorts } from "@rental-os/ai-native-server/task-measured-effects";
import { createPublicAiTaskRunnerStepPorts, createPublicAiTaskSteps, TaskStepEvidenceAuthority,
  type AiStepTransitionCommand, type AiTaskRunnerRepositoryCommandFactory } from "@rental-os/ai-native-server/task-steps";
import { createPublicAiTaskRunnerOutcomePort, createPublicAiTaskTransitions } from "@rental-os/ai-native-server/task-transitions";
import { createPersistentAiTaskRunner, type AiTaskRunnerInput, type AiTaskRunnerLease } from "@rental-os/platform-server/ai-runtime";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { TRANSPORT_TOOL_DEFINITIONS } from "./contracts";
import { createOperatorTransportTaskExecutor } from "./task-tools";
import { createOperatorTransportTaskPreparation, type OperatorTransportTaskCapabilities } from "./task-plan";
import { createTransportDraftStepEvidence, type TransportDraftEvidenceSource } from "./task-draft-evidence";

type Executor = Parameters<typeof createOperatorTransportTaskExecutor>[0];
type Database = Parameters<typeof createPublicAiTaskMeasuredRunnerPorts>[0]["db"];
type Tx = Parameters<Executor["authority"]["actionOn"]>[0];
const denied = (): never => { throw new MultimodalError("denied", "当前承运任务没有匹配的原已发布步骤或收据参加者"); };
const metadata = (code: string, version: string) => TRANSPORT_TOOL_DEFINITIONS.find(tool => tool.code === code && tool.version === version
  && tool.risk !== "R2" && tool.code !== "multimodal.demand.draft.save");

export function createOperatorTransportTaskRunner(input: Omit<Executor, "database" | "authorizePublishedIn"> & OperatorTransportTaskCapabilities
  & TransportDraftEvidenceSource & { database: Database }) {
  const { database, authority, transactions, clock = () => new Date() } = input;
  if (typeof input.readDraftObservationIn !== "function") return denied();
  const preparation = createOperatorTransportTaskPreparation(input);
  const tools = createOperatorTransportTaskExecutor({ ...input, authorizePublishedIn: preparation.authorizePublishedIn });
  // 这里只列原协议以读取历史；新执行的发布、能力上界和业务范围仍在原准备／执行器逐项检查。
  const admits = (code: string, version: string) => !!metadata(code, version);
  const measured = createPublicAiTaskMeasuredRunnerPorts({ db: database, scopes: authority.resourceScopes, transactions, actions: authority.actions,
    execution: { authorize: taskId => authority.actions.resolve(taskId, "transition_task") }, planAuthority: preparation.planAuthority, tools,
    toolCatalog: { async resolve(code, version) { return admits(code, version) ? { modelCall: false } : null; } }, wall: clock });
  class ReadEvidence extends TaskStepEvidenceAuthority<string> {
    protected accepts(step: { toolCode: string; toolVersion: string }, operation: string) { return metadata(step.toolCode, step.toolVersion)?.risk === "R0" && operation === "readonly"; }
    protected current(taskId: string, reason: AiStepTransitionCommand["reason"], tx?: Tx) {
      const operation = reason === "start" ? "transition_task" : "read_step_terminal";
      return tx ? authority.actionOn(tx, taskId, operation) : authority.actions.resolve(taskId, operation);
    }
    protected planTransaction(tx?: Tx) { return tx; }
  }
  const readEvidence = new ReadEvidence(database, authority.actions, { ...preparation.planAuthority, resolveOriginal: preparation.registration.resolveOriginal }, clock);
  const draftEvidence = createTransportDraftStepEvidence({ ...input, preparation, reconcile: measured.effects.reconcile.bind(measured.effects) });
  const steps = createPublicAiTaskSteps({ db: database, transactions, registration: preparation.registration, admitsTool: admits,
    replay: { resolve: (command, tx) => tx ? authority.actionOn(tx, command.taskId, "read_step_terminal") : authority.actions.resolve(command.taskId, "read_step_terminal") },
    transition: { async resolve(command, tx) {
      const operation = command.reason === "start" ? "transition_task" : "read_step_terminal";
      if (tx) await authority.actionOn(tx, command.taskId, operation); else await authority.actions.resolve(command.taskId, operation);
      const reader = (tx ?? database) as unknown as { aiStep?: { findFirst(query: object): Promise<unknown> } };
      if (typeof reader.aiStep?.findFirst !== "function") return denied();
      const row = z.object({ toolCode: z.string(), toolVersion: z.string() }).strict().parse(await reader.aiStep.findFirst({ where: {
        id: command.stepId, taskId: command.taskId, runId: command.lease.runId }, select: { toolCode: true, toolVersion: true } }));
      const tool = metadata(row.toolCode, row.toolVersion);
      if (!tool) return denied();
      return (tool.risk === "R0" ? readEvidence : draftEvidence).resolve(command, tx);
    } }, delivery: authority.actions, clock });
  const leaseInput = ({ runId, holderId, revision, fencingToken }: AiTaskRunnerLease) => ({ runId, holderId, revision, fencingToken });
  const commands: AiTaskRunnerRepositoryCommandFactory = {
    async register(plan, lease) {
      const tool = metadata(plan.toolCode, plan.toolVersion);
      if (!tool || plan.operation !== (tool.risk === "R0" ? "readonly" : "idempotent")) return denied();
      const current = await measured.tasks.readMetadata(lease.taskId);
      return { taskId: lease.taskId, registrationRef: plan.registrationRef, expectedTaskRevision: current.revision, lease: leaseInput(lease) };
    },
    transition(kind, ref, lease, resultRef) {
      const tool = metadata(ref.plan.toolCode, ref.plan.toolVersion);
      if (!tool || kind === "pause" || kind !== "start" && !resultRef || kind === "unknown" && tool.risk !== "R1") return denied();
      const reason = kind === "start" ? "start" : kind === "unknown" ? "result_unknown"
        : ref.registered.existingStatus === "unknown" ? kind === "succeed" ? "reconciled_committed" : "reconciled_not_committed" : "result_observed";
      return { taskId: lease.taskId, stepId: ref.registered.stepId, expectedTaskRevision: ref.registered.taskRevision,
        expectedStepRevision: ref.registered.stepRevision, evidenceId: kind === "start" ? "start-" + ref.registered.stepId : resultRef!,
        reason, lease: leaseInput(lease) };
    }
  };
  const transitions = createPublicAiTaskTransitions({ db: database, transactions, authority, clock });
  const runner = createPersistentAiTaskRunner({ ...createPublicAiTaskRunnerStepPorts(steps, { tasks: measured.tasks, commands }),
    plan: measured.plans, effects: measured.effects, resources: measured.resources,
    taskOutcome: createPublicAiTaskRunnerOutcomePort(transitions, measured.tasks) });
  return Object.freeze({ runPrepared(command: AiTaskRunnerInput, signal?: AbortSignal) {
    const fixed = structuredClone(command);
    if (fixed.recovery) return denied();
    return transactions.withAiTaskTransactionAuthority(authority.transaction, async () => {
      signal?.throwIfAborted(); const prepare = await preparation.prepare(fixed.taskId, fixed.runId, measured.plans);
      return runner.runPrepared(fixed, prepare, signal);
    });
  }, recover(command: AiTaskRunnerInput, signal?: AbortSignal) {
    const fixed = structuredClone(command);
    if (fixed.recovery !== true) return denied();
    return transactions.withAiTaskTransactionAuthority(authority.transaction, () => runner.run(fixed, signal));
  } });
}

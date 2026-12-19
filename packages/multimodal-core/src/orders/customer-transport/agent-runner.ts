/** T05 与可选 T04 接入同一持久 Runner；用原 Task、Run、Step 和结果计量，保留原成果门禁。 */
import { createPublicAiTaskMeasuredRunnerPorts } from "@rental-os/ai-native-server/task-measured-effects";
import { createPublicAiTaskRunnerStepPorts, createPublicAiTaskSteps, TaskStepEvidenceAuthority,
  type AiStepTransitionCommand, type AiTaskRunnerRepositoryCommandFactory } from "@rental-os/ai-native-server/task-steps";
import { createPublicAiTaskRunnerOutcomePort, createPublicAiTaskTransitions } from "@rental-os/ai-native-server/task-transitions";
import { createPersistentAiTaskRunner, type AiTaskRunnerInput, type AiTaskRunnerLease } from "@rental-os/platform-server/ai-runtime";
import { MultimodalError } from "../../contracts";
import { CUSTOMER_TRANSPORT_TRACK_TOOL as tool, CUSTOMER_PROJECT_EXPLAIN_TOOL, customerTransportTaskTool, createCustomerTransportTaskExecutor } from "./agent";
import { createCustomerTransportTaskPreparation } from "./agent-plan";

type Executor = Parameters<typeof createCustomerTransportTaskExecutor>[0];
type Database = Parameters<typeof createPublicAiTaskMeasuredRunnerPorts>[0]["db"];
type Tx = Parameters<Executor["authority"]["actionOn"]>[0];
const denied = (): never => { throw new MultimodalError("denied", "当前运输任务没有匹配的原已发布只读步骤"); };

export function createCustomerTransportTaskRunner(input: Omit<Executor, "database" | "authorizePublishedIn" | "project"> & {
  database: Database; project?: Omit<NonNullable<Executor["project"]>, "authorizePublishedIn">;
}) {
  const { database, authority, transactions, clock = () => new Date() } = input;
  const preparation = createCustomerTransportTaskPreparation({ ...input,
    customerProjects: input.project ? "customer_owned_project" : undefined });
  const tools = createCustomerTransportTaskExecutor({ ...input, authorizePublishedIn: preparation.authorizePublishedIn,
    project: input.project ? { ...input.project, authorizePublishedIn: preparation.authorizeProjectPublishedIn } : undefined });
  const admits = (code: string, version: string) => !!customerTransportTaskTool(code, version, !!input.project);
  const measured = createPublicAiTaskMeasuredRunnerPorts({ db: database, scopes: authority.resourceScopes, transactions,
    actions: authority.actions, execution: { authorize: taskId => authority.actions.resolve(taskId, "transition_task") },
    planAuthority: preparation.planAuthority, tools, toolCatalog: {
      async resolve(code, version) { return admits(code, version) ? { modelCall: false } : null; }
    }, wall: clock });

  class TransportStepEvidence extends TaskStepEvidenceAuthority<typeof tool.code | typeof CUSTOMER_PROJECT_EXPLAIN_TOOL.code> {
    protected accepts(step: { toolCode: string; toolVersion: string }, operation: string) {
      return admits(step.toolCode, step.toolVersion) && operation === tool.operation;
    }
    protected current(taskId: string, reason: AiStepTransitionCommand["reason"], tx?: Tx) {
      const action = reason === "start" ? "transition_task" : "read_step_terminal";
      return tx ? authority.actionOn(tx, taskId, action) : authority.actions.resolve(taskId, action);
    }
    protected planTransaction(tx?: Tx) { return tx; }
  }

  const steps = createPublicAiTaskSteps({ db: database, transactions, registration: preparation.registration, admitsTool: admits,
    replay: { resolve: (command, tx) => tx ? authority.actionOn(tx, command.taskId, "read_step_terminal")
      : authority.actions.resolve(command.taskId, "read_step_terminal") },
    transition: new TransportStepEvidence(database, authority.actions,
      { ...preparation.planAuthority, resolveOriginal: preparation.registration.resolveOriginal }, clock),
    delivery: authority.actions, clock });
  const leaseInput = ({ runId, holderId, revision, fencingToken }: AiTaskRunnerLease) => ({ runId, holderId, revision, fencingToken });
  const commands: AiTaskRunnerRepositoryCommandFactory = {
    async register(plan, lease) {
      if (!admits(plan.toolCode, plan.toolVersion) || plan.operation !== tool.operation) return denied();
      const current = await measured.tasks.readMetadata(lease.taskId);
      return { taskId: lease.taskId, registrationRef: plan.registrationRef, expectedTaskRevision: current.revision, lease: leaseInput(lease) };
    },
    transition(kind, ref, lease, resultRef) {
      if (kind === "pause" || kind === "unknown" || !admits(ref.plan.toolCode, ref.plan.toolVersion)
        || (kind !== "start" && !resultRef)) return denied();
      return { taskId: lease.taskId, stepId: ref.registered.stepId, expectedTaskRevision: ref.registered.taskRevision,
        expectedStepRevision: ref.registered.stepRevision, evidenceId: kind === "start" ? `start-${ref.registered.stepId}` : resultRef!,
        reason: kind === "start" ? "start" : "result_observed", lease: leaseInput(lease) };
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
      signal?.throwIfAborted();
      const prepare = await preparation.prepare(fixed.taskId, fixed.runId, measured.plans);
      return runner.runPrepared(fixed, prepare, signal);
    });
  } });
}

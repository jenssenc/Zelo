/** 原宿主接点：不提供新任务/批准账；持久输入、一次派发与当前权威缺失时拒绝创建或续办。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiTaskSnapshotDraft } from "@rental-os/platform-contracts/ai-task";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import type { createPublicAiTaskPersistence } from "@rental-os/ai-native-server/task-persistence";
import type { createPublicTaskObservation } from "@rental-os/ai-native-server/task-observation";
import type { AiTaskRunner, AiTaskRunnerInput, AiTaskRunnerConfirmationRequest } from "@rental-os/platform-server/ai-runtime";
import type { ArtifactReleaseSources } from "../catalog/ports";
import type { createOperatorToolContributions } from "./contribution";
import type { OperatorProposalIntegration } from "./proposals";
import type { CarrierScopePage, CarrierScopeQuery, ContinueTask, Continuation, CreationLocator, PreparationObservation, PrepareGoal, PreparedGoal, Publication, ScopeProof, Selection, TaskQuery, WorkEntry } from "./contracts";

export interface OperatorSession {
  authority: PublicAccountTaskAuthority;
  principal: CorePrincipal;
  tasks: ReturnType<typeof createPublicAiTaskPersistence>;
  observation: ReturnType<typeof createPublicTaskObservation>;
}
export interface OperatorScopes {
  /** 本人成员选择器；不可借监管全局页把其他企业列为可经营对象。 */
  enterprises?(principal: CorePrincipal, query: CarrierScopeQuery): Promise<CarrierScopePage>;
  /** 沿原Core执行器核MM02当前成员/岗位、政府独立读权或运营独立读权。 */
  read(principal: CorePrincipal, selection: Selection): Promise<ScopeProof>;
}
export interface OperatorInputs {
  /** 原不可变输入生产者：按当前人+preparationKey唯一保存目标/字段/来源/范围摘要；
   * 同键同内容只返原输入，同键不同内容拒绝。不能将此口接到Task metadata或另建任务账。 */
  save(context: AiExecutionContext, value: { request: PrepareGoal; scope: ScopeProof; inputHash: string; fields: PreparedGoal["fields"] }): Promise<PreparedGoal>;
  read(context: AiExecutionContext, preparationKey: string): Promise<PreparationObservation>;
  /** 保存/创建/每次读取都复核原字段、业务对象及知识/文件用途ACL。空sources只代表人工澄清目标。 */
  authorizeSources(context: AiExecutionContext, scope: ScopeProof, request: PrepareGoal): Promise<void>;
  /** 必须从原Task.inputRef读取原保存输入；不接受请求/模型临时替换绑定。 */
  forTask(context: AiExecutionContext, taskId: string): Promise<PreparedGoal>;
  /** 原输入的持久首创围栏；unknown或已有提交标记一律observe_only，不能凭无Task重置。 */
  enterCreate(context: AiExecutionContext, prepared: PreparedGoal): Promise<"first_create" | "observe_only">;
}
export interface OperatorPublication {
  /** 实际场景/负责人/模板/工具精确版本、权益、当前资源。code存在不代表已发布。 */
  read(context: AiExecutionContext, scope: ScopeProof, purpose: "prepare" | "create" | "continue" | "inspect"): Promise<Publication>;
}
export type ContinuationAdmission = { state: "observe_only" } | {
  state: "admitted"; continuation: Continuation;
  command: { kind: "start" | "pending"; input: AiTaskRunnerInput } | { kind: "confirmation"; input: AiTaskRunnerConfirmationRequest };
};
export interface OperatorContinuation {
  /** 原计划/资源及C05待办读口。未知派发、撤权或未批准不返回可执行定位。 */
  read(context: AiExecutionContext, prepared: PreparedGoal, snapshot: AiTaskSnapshotDraft): Promise<readonly Continuation[]>;
  /** 原持久一次派发参加者。复核原Task/Run/Step/CAS、当前工具与C05，冻结原意图号。
   * confirmation只返原已持有lease与checkpoint；pending须原未发送证明，不能把unknown改成pending。 */
  admit(context: AiExecutionContext, prepared: PreparedGoal, request: ContinueTask): Promise<ContinuationAdmission>;
  /** 原持久派发/确认继续收据。无记录仍unknown；不得仅凭Task最终状态归因这一次续办。 */
  observe(context: AiExecutionContext, prepared: PreparedGoal, request: ContinueTask): Promise<{
    taskId: string; continuationRef: string; state: "observed" | "unknown" | "observe_only"; retryable: false;
    outcome?: { status: string };
  }>;
  runner: Pick<AiTaskRunner, "run" | "continuePending" | "continueConfirmation">;
}
export interface OperatorWorkEntries {
  /** 从原Task/Step/C05及业务待办返回当前获权登记页；不能解析模型href或把批准当执行。 */
  read(context: AiExecutionContext, scope: ScopeProof, query: TaskQuery): Promise<readonly WorkEntry[]>;
  authorize(context: AiExecutionContext, scope: ScopeProof, entry: WorkEntry): Promise<void>;
}
export interface OperatorIntegration {
  session: OperatorSession;
  scopes: OperatorScopes;
  inputs?: OperatorInputs;
  publication?: OperatorPublication;
  continuation?: OperatorContinuation;
  artifacts?: ArtifactReleaseSources;
  work?: OperatorWorkEntries;
  approvals?: OperatorProposalIntegration;
  contributions: ReturnType<typeof createOperatorToolContributions>;
  clock?: () => Date;
}
export type OriginalTaskCreation = Awaited<ReturnType<OperatorSession["tasks"]["readCreation"]>>;
export interface OperatorCreationObservation { preparationKey: string; locator: CreationLocator; original: OriginalTaskCreation; retryable: false }

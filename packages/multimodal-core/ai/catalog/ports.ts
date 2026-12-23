/** 只列本Core需要的原持久来源，宿主须在原Native/委托回调中提供。
 * 无默认实现、无永久布尔授权；读口不能隐藏另一执行器或创建新的Task/批准。 */
import type { Prisma } from "@prisma/client";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiTaskCreationAuthority, AiTaskCreationReceiptAuthority } from "@rental-os/ai-native-server/task-persistence";
import type { TaskRunPlanAuthority } from "@rental-os/ai-native-server/task-runner-resources";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import type { AiTaskRunnerPlan } from "@rental-os/platform-server/ai-runtime";
import type { ArtifactEnvelope, ArtifactSource, CatalogPlan, OwnerCode, Subject } from "./contracts";
export interface CatalogOriginalSources {
  /** 创建/原收据共用原不可变输入；若交易已传入，必须在此Native读取而非另起事务。 */
  input(sceneCode: string, inputRef: string, purpose: "create" | "read_original", tx?: Prisma.TransactionClient): Promise<{
    context: AiExecutionContext; subject: Subject; ownerCode: OwnerCode; sceneCode: string; sceneVersion: "1";
    inputRef: string; inputRevision: number; inputHash: string;
  }>;
  /** 原Task/Run记录与MM21保存的确定性计划；不是请求/模型传来的任意计划。 */
  plan(taskId: string, runId: string, tx?: Prisma.TransactionClient): Promise<{ context: AiExecutionContext; plan: CatalogPlan;
    sceneCode: string; sceneVersion: "1"; original: AiTaskRunnerPlan; previous?: CatalogPlan }>;
  /** 当前已发布场景/定义/模板/工具精确版本和权益；返回的hash必须含subject及此原计划。 */
  publication(context: AiExecutionContext, input: { sceneCode: string; sceneVersion: "1"; ownerCode: OwnerCode;
    subject: Subject; inputRef: string; planHash: string | null }, purpose: "create" | "read_original" | "run", tx?: Prisma.TransactionClient): Promise<{
      authorityHash: string; policyVersion: string; expiresAt: string;
    }>;
  /** 当前原MM02成员/岗位或独立监管/运营权、对象字段；subject只是定位，不是授权。 */
  revalidate(context: AiExecutionContext, subject: Subject, tx?: Prisma.TransactionClient): Promise<void>;
  /** 原意图归属/MM17当前政策与原累计资源、Gateway预算；不在此占额或执行。 */
  inspectRun(context: AiExecutionContext, plan: CatalogPlan, tx?: Prisma.TransactionClient): Promise<void>;
}
export interface OriginalTaskParticipants {
  authority: PublicAccountTaskAuthority;
  creation: AiTaskCreationAuthority;
  creationReceipt: AiTaskCreationReceiptAuthority;
  planAuthority: Required<Pick<TaskRunPlanAuthority, "authorize" | "authorizePreparation">>;
}
export interface ArtifactReleaseSources {
  /** 原Task绑定的已保存计划，不能由HTTP/model提交一个较宽计划替代。 */
  plan(context: AiExecutionContext, taskId: string): Promise<{ plan: CatalogPlan; sceneCode: string }>;
  /** 原Artifact来源清单/正文保护/计量及当前发布，由原Task/Step结果重新读取，含全部派生来源。 */
  original(context: AiExecutionContext, taskId: string, resultId: string): Promise<ArtifactEnvelope>;
  /** 原成果依赖链上全部受限来源，不接受客户端提供的来源列表，也不能仅保留公开引用。 */
  inherited(context: AiExecutionContext, taskId: string, resultId: string): Promise<readonly ArtifactSource[]>;
  /** 每个来源同时核数据ACL、所需字段和授权用途；撤回/撤权不能继续外发历史成果。 */
  source(context: AiExecutionContext, subject: Subject, source: ArtifactSource, purpose: string): Promise<void>;
  /** 原T24读取结果；不能以模型或成果中写的success冒充原业务收据。 */
  receipt(context: AiExecutionContext, subject: Subject, operationId: string): Promise<ArtifactEnvelope["receiptReferences"][number]>;
  revalidate(context: AiExecutionContext, subject: Subject): Promise<void>;
}

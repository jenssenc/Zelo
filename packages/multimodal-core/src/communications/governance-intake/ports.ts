/** 全部回调参加调用者已有的 Native；不得另开 execution、制造 operator 或写第二份 operations。 */
import type { CommunicationReceipt } from "../contracts";
import type { MultimodalCommunicationService } from "../service";
import type { OperationsSources } from "../../reporting/operations/service";
import type { OperationsCaseContext, OperationsCaseExecution } from "../../reporting/operations-cases/ports";
import type { OperationsCaseDraft, SubmitOperationsCase } from "../../reporting/operations-cases/contracts";
import type { GovernanceContent, GovernanceIntakeAuthority, GovernanceMaterialRelease, GovernanceReleaseAudience, GovernanceResponsibilityDecision } from "./contracts";
export interface GovernanceIntakeAuthorities {
  /** 原业务责任来源；完整绑定本次内容、来源版本、现任责任和拟接收人。不是草稿作者自行指定的权威。 */
  responsibilityIn(context: OperationsCaseContext, content: GovernanceContent): Promise<GovernanceResponsibilityDecision | undefined>;
  /** 逐来源读取原版本并复核向完整共享受众释放的当前许可；附件须另沿原文件 ACL，本合同不接受 URL。 */
  materialIn(context: OperationsCaseContext, input: { content: GovernanceContent; source: GovernanceContent["sources"][number];
    responsibility: GovernanceResponsibilityDecision; audience: GovernanceReleaseAudience;
    /** 只由原草稿仓储提供历史材料；新保存/提交不传，仍须精确匹配当前来源。 */
    snapshot?: import("../../reporting/operations/contracts").OperationsRow }): Promise<GovernanceMaterialRelease | undefined>;
}
export interface CreateAssignedGovernanceSupport {
  command: SubmitOperationsCase;
  draft: OperationsCaseDraft;
  authority: GovernanceIntakeAuthority;
  /** 唯一 operations 的原请求摘要，生产者不得用新号再调用 createSupport/actSupport。 */
  fingerprint: string;
}
export interface GovernanceSupportProducer {
  /** 中心唯一写入者：保存原工单及完整治理引用/材料、待接手责任、原事件、原审计与原收据，一次提交。 */
  createAssignedSupportIn(context: OperationsCaseContext, input: CreateAssignedGovernanceSupport): Promise<CommunicationReceipt>;
}
export interface GovernanceIntakeDependencies {
  operations: OperationsSources;
  authorities: GovernanceIntakeAuthorities;
  communication: Pick<MultimodalCommunicationService, "assertSupport" | "assertReceipt" | "sources">;
  /** 未装配时仍允许原草稿保存/回读，正式提交明确拒绝。 */
  producer?: GovernanceSupportProducer;
  clock?: () => Date;
}
export interface GovernanceIntakeApplicationDependencies extends GovernanceIntakeDependencies { execution: OperationsCaseExecution }

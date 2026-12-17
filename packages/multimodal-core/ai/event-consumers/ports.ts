/** 接入原事务、对象服务、Task 与成果门禁；缺正式权威时不从事件字段生成身份。 */
import type { Prisma } from "@prisma/client";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiTaskCreationAuthority, AiTaskResultProjection, createPublicAiTaskPersistence } from "@rental-os/ai-native-server/task-persistence";
import type { AiTaskTransactionAuthority } from "@rental-os/ai-native-server/task-transactions";
import type { AiTaskRunner, AiTaskRunnerInput } from "@rental-os/platform-server/ai-runtime";
import type { EventAnalysisText, EventWorkItem, eventTaskLocator } from "./contracts";
import type { EventContext, EventNatives } from "../../src/communications/work-items/ports";
export type { EventContext, EventNatives, CommittedCommunication, EventRecords, EventServices } from "../../src/communications/work-items/ports";
/** MM21当前会话/正式持久委托、场景发布、权益、同Native及原动作注册；不是客户端数据。 */
export interface EventTaskAuthority {
  withCurrent<T>(native: Prisma.TransactionClient | undefined, purpose: "create" | "read_original", locator: { sceneCode: string; inputRef: string },
    work: (context: EventContext, identity: AiExecutionContext) => Promise<T>): Promise<T>;
  registerActions: NonNullable<AiTaskCreationAuthority["registerActions"]>;
  /** 参加MM17/21原唯一意图分配并核原持久首启标记，只允许当前成员的只读分析；不可默认允许或新建政策。 */
  assertAnalysisIn(native: Prisma.TransactionClient, item: EventWorkItem, identity: AiExecutionContext): Promise<void>;
  natives: EventNatives;
}
export type EventTaskPersistence = ReturnType<typeof createPublicAiTaskPersistence>;
export interface EventTaskSession {
  tasks: EventTaskPersistence;
  transaction: AiTaskTransactionAuthority<Prisma.TransactionClient>;
}
export interface EventTaskFirstStart {
  /** 由MM21原持久请求/动作节点或原自动化派发状态决定首次调用，并先提交原派发标记。
   * 每个locator至多一次first_start；中断/unknown均observe_only。不能用不存在的Task行或用户传入fresh作凭据。
   * 不在Core新建该标记、表或身份；缺正式参加者时不调用create/Runner。 */
  enter(item: EventWorkItem, locator: ReturnType<typeof eventTaskLocator>): Promise<"first_start" | "observe_only">;
}
export type EventTaskCreated = Awaited<ReturnType<EventTaskPersistence["create"]>>;
export interface EventAnalysisRunner {
  /** 已装配的唯一公共Runner；不能为事件再new一个运行器。 */
  runner: Pick<AiTaskRunner, "run">;
  /** MM21原计划/工具发布、当前成员、资源和源权；只给本原Task有限readonly步骤及存储中的领取版本。 */
  prepareOriginal(item: EventWorkItem, task: EventTaskCreated): Promise<AiTaskRunnerInput>;
}
export interface EventResultRelease {
  /** 沿MM21成果门禁逐来源当前复权；不得把原artifact的任意payload直接作为对客结果。 */
  release(item: EventWorkItem, result: AiTaskResultProjection): Promise<EventAnalysisText>;
}

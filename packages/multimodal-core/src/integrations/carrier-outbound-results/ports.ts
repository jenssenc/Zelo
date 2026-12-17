/** 宿主传出同Native原权限与领域参加者；此目录不启动事务、作业、网络或业务替身。 */
import type { AutomationActionInvocation } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierOutboundAuthority, CarrierOutboundContext } from "../carriers/outbound";
import type { OutboundDomainResult, OutboundResultBinding, OutboundResultSnapshot, PreparedOutboundCommand, PreparedOutboundEvent } from "./contracts";
export interface OutboundResultRepository<Native extends AutomationTransaction> {
  readonly native: Native; readonly tenantId: string;
  read(operationId: string, lock?: boolean): Promise<OutboundResultSnapshot | undefined>;
  operationForOutbox(outboxId: string, executionId: string): Promise<string | undefined>;
  commandOperations(connectionId: string, from: string, cutoffAt: string): Promise<Array<{ operationId: string; firstRecordedAt: string }>>;
  commandOperationsForEvent(connectionId: string, eventId: string, cutoffAt: string): Promise<Array<{ operationId: string; firstRecordedAt: string }>>;
  firstRecordedAt(operationId: string): Promise<string | undefined>;
  commandRequest(operationId: string, lock?: boolean): Promise<PreparedOutboundCommand | undefined>;
  commandRequestForExecution(executionId: string): Promise<PreparedOutboundCommand | undefined>;
  insertCommandRequest(request: PreparedOutboundCommand): Promise<void>;
  eventRequest(operationId: string, lock?: boolean): Promise<PreparedOutboundEvent | undefined>;
  eventRequestForExecution(executionId: string): Promise<PreparedOutboundEvent | undefined>;
  insertEventRequest(request: PreparedOutboundEvent): Promise<void>;
  retainEvent(eventId: string): Promise<boolean>;
  retainExecution(executionId: string): Promise<boolean>;
  insert(binding: OutboundResultBinding): Promise<void>;
  append(snapshot: OutboundResultSnapshot, expectedRevision: number): Promise<void>;
}
export interface OutboundResultOptions<Native extends AutomationTransaction> {
  actionId: string; version: number;
  joinIn(native: Native, tenantId: string, write: boolean): Promise<CarrierContext<Native>>;
  repositoryIn?(context: CarrierContext<Native>, write: boolean): OutboundResultRepository<Native>;
  domain: {
    /** 原领域真实业务执行，必须幂等且参加当前Native；不从远端状态直接生成本地完成。 */
    applyResultIn: CarrierOutboundAuthority<Native>["applyResultIn"];
    /** 回读原operations及领域结果；缺原收据返回undefined，不以当前对象拼造历史收据。 */
    readOriginalIn(native: Native, context: CarrierOutboundContext, invocation: AutomationActionInvocation): Promise<OutboundDomainResult | undefined>;
  };
}
/** 原已核权上下文的读取参加者，只依赖同Native持久仓储，不要求或发布业务执行器。 */
export type OutboundResultReadOptions<Native extends AutomationTransaction> = Pick<OutboundResultOptions<Native>, "repositoryIn">;

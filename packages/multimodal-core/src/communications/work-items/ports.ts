/** 普通待办只引用根已有领域与同Native；不依赖Task、模型、批准或另一个业务账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { MultimodalAccess, MultimodalRepository, MultimodalService } from "../../service";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalOperationIndex } from "../../operation-index";
import type { ReportReference } from "../../reporting/contracts";
import type { EventWorkItem } from "./contracts";

export interface EventContext { store: MultimodalRepository; access: MultimodalAccess; principal: CorePrincipal }
export interface EventNatives {
  withNative<T>(context: EventContext, work: (native: MultimodalSqlTransaction & AutomationTransaction) => Promise<T>): Promise<T>;
}
export interface CommittedCommunication {
  event: CoreEventEnvelope; operationId: string; fingerprint: string; operationIndex: MultimodalOperationIndex;
}
export interface EventRecords extends EventNatives {
  /** 已知原事件／事项必须有一致的原号元数据；缺索引不证明未执行。 */
  operationIndex(context: EventContext, operationId: string): Promise<MultimodalOperationIndex>;
  /** 精确事项／要求修订对应的已存原号；不能把事项ID或事件ID当作操作号。 */
  supervisionOperation(context: EventContext, enterpriseId: string, caseId: string, revision: number): Promise<string>;
  communication(context: EventContext, eventId: string): Promise<CommittedCommunication | undefined>;
  delivery(context: EventContext, eventId: string): Promise<EventWorkItem["delivery"]>;
}
export interface EventServices {
  core: Pick<MultimodalService, "orders" | "communications" | "reporting">;
  reporting: {
    /** 原报告范围与精确版本下钻，包含本域期间；不调用另开事务的普通reference。 */
    referenceIn(context: EventContext, reference: ReportReference): Promise<{ tenantId: string; enterpriseId: string;
      reference: ReportReference; sourceVersion: string } | undefined>;
  };
}

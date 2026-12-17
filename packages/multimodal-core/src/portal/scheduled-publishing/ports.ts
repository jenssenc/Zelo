/** 原调度、持久委托与Core锁的窄接点；规则字面量不生成主体、事务或发布权限。 */
import type { AutomationActor, AutomationAuthorityRequest, AutomationRuleDefinition, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { PortalContext } from "../ports";
import type { ScheduledPublicationBinding, ScheduledPublicationConfirmation } from "./contracts";

export type ScheduledPublishingPurpose = "prepare" | "execute" | "read_original_result";
export interface ScheduledPublishingNatives<Native extends AutomationTransaction> {
  withNative<T>(context: PortalContext, work: (native: Native) => Promise<T>): Promise<T>;
}
export interface ScheduledPublishingRuleCommands<Native extends AutomationTransaction> {
  confirmIn(native: Native, actor: AutomationActor, definition: AutomationRuleDefinition): Promise<ScheduledPublicationBinding>;
  cancelIn(native: Native, actor: AutomationActor, confirmation: ScheduledPublicationConfirmation, binding: ScheduledPublicationBinding): Promise<void>;
}
export interface ScheduledPublishingAuthority<Native extends AutomationTransaction> {
  withCurrentAuthority: CoreAutomationActionParticipant<Native>["withCurrentAuthority"];
  /** 持有原Core租户锁与实际Portal仓储至flush、末次复权及提交；original结果不借新发布权。 */
  contextIn(native: Native, invocation: AutomationAuthorityRequest, purpose: ScheduledPublishingPurpose): Promise<PortalContext>;
}

/** 宿主接入原Native及当前委托；这里的端口不授予身份，不接浏览器令牌或模拟后台用户。 */
import type { AutomationActor, AutomationAuthorityRequest, CoreAutomationActionParticipant, AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { PublishingContext } from "../publishing/ports";
import type { ReportJobBinding } from "../publishing/contracts";

export type ReportJobPurpose = "prepare" | "execute" | "read_original_result";
export interface ReportJobNatives<Native extends AutomationTransaction> {
  /** 必须核原repository→Native映射，不能从传入对象臆造一个事务。 */
  withNative<T>(context: PublishingContext, work: (native: Native) => Promise<T>): Promise<T>;
}
export interface ReportRuleCommands<Native extends AutomationTransaction> {
  /** 同一Native调用原规则服务保存+发布；返回原规则/不可变发布版。 */
  confirmIn(native: Native, actor: AutomationActor, definition: AutomationRuleDefinition, previous: ReportJobBinding | null): Promise<ReportJobBinding>;
  pauseIn(native: Native, actor: AutomationActor, binding: ReportJobBinding): Promise<void>;
}
export interface ReportJobAuthority<Native extends AutomationTransaction> {
  withCurrentAuthority: CoreAutomationActionParticipant<Native>["withCurrentAuthority"];
  /** 原委托身份/Core准入/当前报表范围，且持有原Core租户锁直到flush、末次复权和提交。 */
  contextIn(native: Native, invocation: AutomationAuthorityRequest, purpose: ReportJobPurpose): Promise<PublishingContext>;
}

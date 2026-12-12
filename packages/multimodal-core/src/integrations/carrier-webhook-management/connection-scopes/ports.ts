/** 原Native、当前人类及原审计由宿主供给；不创建身份、事务、通用授权或回填历史。 */
import type { CarrierSourceNative } from "../../carrier-sources/ports";
import type { CarrierWebhookManagementOptions } from "../ports";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../../../service";
import type { CarrierConnectionScopeReceipt } from "./contracts";
export interface CarrierConnectionScopeOptions<Native extends CarrierSourceNative>
  extends Pick<CarrierWebhookManagementOptions<Native>, "principals" | "authentication" | "contextIn"> {
  /** 原OperationLog/Core审计参加同一Native，失败须拒绝；不是空回调或第二审计账。 */
  auditIn(native: Native, receipt: CarrierConnectionScopeReceipt): Promise<void>;
}
export interface CarrierConnectionScopeServicesContext<Native extends CarrierSourceNative> extends CarrierConnectionScopeOptions<Native> {
  execution: MultimodalExecution;
  /** 返回原execution仓储已登记的同一Native，不能另开事务或将根Client强转。 */
  nativeIn(store: MultimodalRepository, access: MultimodalAccess, principal: CorePrincipal): Promise<Native>;
}

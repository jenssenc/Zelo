/** 标准Webhook只消费同Native原仓储、公共当前账号与服务租约；不创建身份、事务、队列或发送器。 */
import type { MultimodalRepository } from "../../service";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative, CarrierSourceOptions } from "../carrier-sources/ports";
export interface CarrierWebhookContext<Native> extends CarrierContext<Native> { store: MultimodalRepository }
export interface CarrierWebhookOptions<Native extends CarrierSourceNative> {
  authentication: CarrierSourceOptions<Native>["authentication"];
  /** 宿主原业务准入和Tenant锁内交同一Native及已登记Core仓储；不能另开事务。 */
  joinIn(native: Native, tenantId: string): Promise<CarrierWebhookContext<Native>>;
}

/** 薄handlers只消费原交接实例的只读双磅方法；不注册宿主、事务或通用执行入口。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { HandoverWeighingPreview } from "./contracts";
import { HandoverWeighingParams } from "./http-contracts";
import type { HandoverWeighings } from "./service";
export { MULTIMODAL_HANDOVER_WEIGHING_HTTP } from "./http-contracts";

export function createHandoverWeighingHttpHandlers(service: HandoverWeighings) {
  return {
    handoverWeighingGet(principal: CorePrincipal, params: unknown): Promise<HandoverWeighingPreview> {
      const value = HandoverWeighingParams.parse(params); return service.get(principal, value.enterpriseId, value.id);
    },
    handoverWeighingPreview(principal: CorePrincipal, params: unknown, input: unknown): Promise<HandoverWeighingPreview> {
      const value = HandoverWeighingParams.parse(params); return service.preview(principal, value.enterpriseId, value.id, input);
    }
  };
}

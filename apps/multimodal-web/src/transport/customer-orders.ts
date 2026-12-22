/** 官网普通订单接续装配：页面与准入复用原OrdersClient包装，结果槽沿同一HTTP、会话和原操作读取。 */
import { createOrdersClientPort, type OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import type { ClientShellProps } from "@rental-os/platform-client-web/customer";
import { withCustomerDemandAddressContinuation } from "./demand-address-continuation";
import { withCustomerDemandContinuation } from "./demand-continuation";
import { withCustomerOrderSignature } from "./order-signature";
import { withCustomerServiceDelivery } from "./service-delivery";
import { withCustomerSavedDemandResult } from "./demand-result";
import { withCustomerAcceptedQuoteResult } from "./quote-result";

const demands = withCustomerDemandContinuation(withCustomerDemandAddressContinuation(createOrdersClientPort));
const signatures = withCustomerOrderSignature(demands);
// 来源页与地址返回共用同一工厂；准备、执行与原号读取继续使用原端口。
export const createCustomerOrdersClientPort: typeof createOrdersClientPort = withCustomerServiceDelivery(signatures);

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerOrderResults(http: OrdersClientRequest, previous: Supplement): Supplement {
  const savedDemands = withCustomerSavedDemandResult(http, createOrdersClientPort, previous);
  return withCustomerAcceptedQuoteResult(http, createOrdersClientPort, savedDemands);
}

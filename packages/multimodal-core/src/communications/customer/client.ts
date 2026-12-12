/** 浏览器正式出口候选：仅Client合同、HTTP和业务投影，不导入服务端仓储/执行器。 */
import type { ClientRoute } from "@rental-os/platform-client-contracts";
import { createCustomerCommunicationTransport, type CustomerCommunicationClientRequest } from "./client-common";
import { customerInboxRoutes } from "./client-inbox";
import { customerSupportRoutes, type CustomerSupportNavigation } from "./client-support";
export { CUSTOMER_COMMUNICATION_ROUTES, type CustomerCommunicationClientRequest } from "./client-common";
export type { CustomerSupportNavigation } from "./client-support";
export function createCustomerCommunicationClientRoutes(http: CustomerCommunicationClientRequest, navigation: CustomerSupportNavigation = {}): ClientRoute[] {
  const port = createCustomerCommunicationTransport(http);
  return [...customerInboxRoutes(port), ...customerSupportRoutes(port, navigation)];
}

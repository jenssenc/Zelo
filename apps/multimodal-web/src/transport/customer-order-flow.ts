/** 货主需求、项目、合同与班期的普通入口装配；页面和准入共用原端口，业务执行及原号不另建。 */
import type { OrdersClientOptions, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import type { ClientShellProps } from "@rental-os/platform-client-web/customer";
import { createCustomerOrdersClientPort, withCustomerOrderResults } from "./customer-orders";
import { createCustomerBookingPorts, withCustomerBookingResults } from "./customer-bookings";
import { withCustomerProjects, withCustomerProjectResults } from "./customer-projects";

const orders = withCustomerProjects(createCustomerOrdersClientPort);
export function createCustomerOrderFlowPorts(http: OrdersClientRequest, options: OrdersClientOptions = {}) {
  return createCustomerBookingPorts(http, orders, options);
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerOrderFlowResults(http: OrdersClientRequest, previous: Supplement): Supplement {
  const orderResults = withCustomerOrderResults(http, previous);
  const projectResults = withCustomerProjectResults(http, orderResults);
  return withCustomerBookingResults(http, projectResults);
}

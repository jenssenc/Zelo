/** 官网项目普通办理装配；页面与准入共用原订单工厂，结果槽只读原操作及当前本人项目。 */
import { createOrdersClientPort, type OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import type { ClientShellProps } from "@rental-os/platform-client-web/customer";
import { withCustomerProjectInquiry } from "./project-inquiry";
import { withCustomerProjectCoordination } from "./project-coordination";
import { withCustomerConfiguredProjectResult } from "./project-result";

/** 可接原客户订单/班期组合；不创建额外会话、客户端或操作存储。 */
export function withCustomerProjects(factory: typeof createOrdersClientPort): typeof createOrdersClientPort {
  return withCustomerProjectCoordination(withCustomerProjectInquiry(factory));
}
export const createCustomerProjectsClientPort = withCustomerProjects(createOrdersClientPort);

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerProjectResults(http: OrdersClientRequest, previous: Supplement): Supplement {
  // 原结果只需原项目读口；不把其他可选合同装配变为同号核对的前置。
  return withCustomerConfiguredProjectResult(http, createOrdersClientPort, previous);
}

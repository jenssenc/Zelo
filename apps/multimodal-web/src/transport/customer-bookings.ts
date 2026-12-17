/** 官网班期接续的窄装配；订单/申请页面与准入共用原工厂，结果槽只读原号，不新建业务或会话。 */
import { createBookingsClientPort } from "@rental-os/multimodal-core/client-bookings";
import { createOrdersClientPort, type OrdersClientOptions, type OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { ClientError } from "@rental-os/platform-client-contracts";
import type { ClientShellProps } from "@rental-os/platform-client-web/customer";
import { withCustomerBookingContract } from "./booking-contract";
import { withCustomerBookingsForOrder, withCustomerOrderBookings } from "./order-bookings";
import { withCustomerRequestedBookingResult } from "./booking-result";

const contracts = withCustomerBookingContract(createBookingsClientPort);
export function createCustomerBookingPorts(http: OrdersClientRequest, ordersFactory: typeof createOrdersClientPort = createOrdersClientPort,
  options: OrdersClientOptions = {}) {
  const bookings = withCustomerBookingsForOrder(contracts, ordersFactory)(http);
  const request: typeof bookings.request = async (input, scope, lifetime) => {
    try { return await bookings.request(input, scope, lifetime); }
    catch (error) {
      lifetime.assertCurrent();
      if (!(error instanceof ClientError) || error.code !== "unavailable") throw error;
      // 原班期改版或下架时，已发操作仍须回原号；先用本人列表复权，页面只给读取入口。
      await bookings.bookings({ params: {}, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      return { title: "查看原班期申请", description: "当前无法核对所选班期或合同，暂不能从此页提交新申请。已提交或结果待核的申请请按原操作或本人记录查看。",
        availableActionIds: [], items: [{ id: "original-booking-list", title: "查看我的班期申请", destination: { routeId: "transport-bookings" } }],
        emptyText: "请从本人班期申请记录继续。" };
    }
  };
  return { orders: withCustomerOrderBookings(ordersFactory)(http, options), bookings: { ...bookings, request } };
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerBookingResults(http: OrdersClientRequest, previous: Supplement): Supplement {
  // 原结果只需原收据与本人申请，不加载额外合同导航，避免关联页不可读影响本次申请定位。
  return withCustomerRequestedBookingResult(http, createBookingsClientPort, previous);
}

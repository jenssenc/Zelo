/** 本人班期申请贡献；入口由原公开班期携准确版本进入，宿主负责身份、会话与未知操作恢复。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { action, field, route, text } from "./index";
import { bookingWithCurrentActions } from "./booking-continuation";
export interface MultimodalBookingClientPort {
  bookings: ClientRoute["load"]; booking: ClientRoute["load"]; request: ClientRoute["load"];
  prepareRequest: ClientAction["prepare"]; prepareAccept: ClientAction["prepare"]; prepareDecline: ClientAction["prepare"]; prepareCancel: ClientAction["prepare"];
  readReceipt: ClientAction["readReceipt"];
}
export function bookingClientRoutes(port: MultimodalBookingClientPort): ClientContribution["routes"] {
  const evidence = field("evidence", "办理依据与说明", "Evidence and explanation", true, true);
  return [route("transport-bookings", text("我的班期申请", "My schedule bookings"), port.bookings, true),
    route("transport-booking", text("班期申请与确认", "Booking and confirmation"), bookingWithCurrentActions(port.booking), false, [
      action("transport-booking", "accept-booking", text("接受本版本班次与可供量", "Accept this schedule and quantity"), [evidence], port.prepareAccept, port),
      action("transport-booking", "decline-booking", text("拒绝本次提议", "Decline this offer"), [evidence], port.prepareDecline, port),
      action("transport-booking", "cancel-booking", text("申请取消原预订", "Request booking cancellation"), [evidence], port.prepareCancel, port)]),
    route("transport-booking-request", text("申请所选班期", "Request selected schedule"), port.request, false, [action("transport-booking-request", "request-booking", text("提交班期申请", "Submit booking request"), [
      field("cargoDescription", "货物说明", "Cargo description", true, true), field("customerRequirements", "运输要求", "Transport requirements", true, true),
      field("contactName", "联系人", "Contact", true, false, 160), field("contactPhone", "联系电话", "Phone", true, false, 40),
      field("tonne", "申请吨数（班期支持时填写）", "Requested tonnes", false), field("kg", "申请千克数（班期支持时填写）", "Requested kilograms", false),
      field("m3", "申请立方米（班期支持时填写）", "Requested cubic metres", false), field("teu", "申请标准箱位（TEU，非箱只数）", "Requested TEU", false),
      field("wagon", "申请车皮数（班期支持时填写）", "Requested wagons", false), field("piece", "申请件数（班期支持时填写）", "Requested pieces", false),
      field("vehicle", "申请车辆数（班期支持时填写）", "Requested vehicles", false), evidence], port.prepareRequest, port)])];
}

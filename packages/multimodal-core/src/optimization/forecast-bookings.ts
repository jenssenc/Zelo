/** 原预订的班期定位与铁路请求范围；调用方先核本人企业读权，缺班期不代表没有占用。 */
import type { Booking } from "../waybills/booking-contracts";
import type { ForecastScope } from "./forecast-contracts";
import type { ForecastContext } from "./forecast-ports";
import { forecastNode } from "./forecast-demand-source";
import { forecastRouteMatches } from "./forecast-scope";

export const forecastBookingPending = (value: Booking) =>
  ["submitted", "offered", "accepted", "pending_external", "unknown", "cancel_requested"].includes(value.state);
export const forecastBookingSource = (value: Booking) => value.offer
  && (value.state === "offered" || value.acceptedOfferVersion === value.offer.version)
  ? { schedule: value.offer.schedule, capacities: value.offer.capacities }
  : { schedule: value.requestedSchedule, capacities: value.requested };

export async function unscheduledForecastBookingInScope(context: ForecastContext, value: Booking, scope: ForecastScope): Promise<boolean> {
  if (forecastBookingSource(value).schedule) return false;
  const source = value.railwayRequest?.source;
  if (!source) return true;
  if (scope.mode !== "rail" || Date.parse(source.departureUntil) < Date.parse(scope.window.from)
    || Date.parse(source.departureFrom) >= Date.parse(scope.window.until)) return false;
  if (!forecastRouteMatches(scope.route, { from: source.from, to: source.to })) return false;
  const from = await forecastNode(context, source.from);
  return scope.region === null || scope.region === from.data.region;
}

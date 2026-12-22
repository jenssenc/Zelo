/** 日期查询和批量操作共用同一个北京时间接收范围。 */
import { ClientError } from "@rental-os/platform-client-contracts";

export const INBOX_DATES_ROUTE = "message-inbox-dates";

function dayBound(day: string, end: boolean) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith("0000")) throw new ClientError("unavailable");
  const calendar = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) throw new ClientError("unavailable");
  // 原服务的接收时间上下界均含边界。
  return new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}+08:00`).toISOString();
}

export function inboxReceivedRange(fromDay = "", untilDay = "") {
  if (!fromDay && !untilDay) return undefined;
  if (fromDay && untilDay && fromDay > untilDay) throw new ClientError("unavailable");
  return {
    query: { ...(fromDay ? { from: dayBound(fromDay, false) } : {}), ...(untilDay ? { until: dayBound(untilDay, true) } : {}) },
    params: { ...(fromDay ? { fromDay } : {}), ...(untilDay ? { untilDay } : {}) },
    description: `接收日期：${fromDay && untilDay ? `${fromDay} 至 ${untilDay}` : fromDay ? `${fromDay} 起` : `截至 ${untilDay}`}（北京时间）。`
  };
}

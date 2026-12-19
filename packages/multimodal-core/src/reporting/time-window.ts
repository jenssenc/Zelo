/** 前后台共用原业务时区周窗口；只处理日期，不导入统计、摘要或仓储实现。 */
import type { ReportWindow } from "./contracts";

export function businessWeekWindow(now: Date, timeZone: string): ReportWindow {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const parts = (date: Date) => Object.fromEntries(formatter.formatToParts(date).filter(item => item.type !== "literal").map(item => [item.type, Number(item.value)]));
  const current = parts(now), day = new Date(Date.UTC(current.year, current.month - 1, current.day)), weekday = day.getUTCDay();
  day.setUTCDate(day.getUTCDate() - (weekday + 6) % 7);
  const midnight = day.getTime(); let timestamp = midnight;
  for (let attempt = 0; attempt < 4; attempt++) { const local = parts(new Date(timestamp)); const wall = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second); timestamp += midnight - wall; }
  return { from: new Date(timestamp).toISOString(), until: now.toISOString(), timeZone };
}

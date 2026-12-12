/** 有界日历计算；预览与调度共用同一算法。沿明确IANA时区核每日、星期及可选月内日期，不解释cron或脚本。 */
import { AutomationScheduleSchema, type AutomationSchedule } from "@rental-os/core-contracts/automation";
import type { AutomationScheduleOccurrence, AutomationSchedulePreview } from "@rental-os/platform-contracts/automation";

const DAY = 86_400_000, MINUTE = 60_000;
const isoTime = (value: string) => {
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) throw new Error("automation_schedule_time_invalid");
  return time;
};
export function parseAutomationSchedule(input: unknown): AutomationSchedule {
  const schedule = AutomationScheduleSchema.parse(input);
  // Intl使用运行时固定的IANA资料；不把缺少时区数据时的本地时区当作回退。
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: schedule.timeZone });
  if (formatter.resolvedOptions().timeZone !== schedule.timeZone && schedule.timeZone !== "UTC")
    schedule.timeZone = formatter.resolvedOptions().timeZone;
  if (new Set(schedule.weekdays).size !== schedule.weekdays.length) throw new Error("automation_schedule_weekday_duplicate");
  if (schedule.endsAt !== null && isoTime(schedule.endsAt) <= isoTime(schedule.startsAt)) throw new Error("automation_schedule_end_invalid");
  isoTime(schedule.startsAt);
  return schedule;
}

function localParts(formatter: Intl.DateTimeFormat, time: number) {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(time)).map(part => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

/** 最多覆盖366个自然日、100个返回项；DST缺失跳过，重复时刻只选择已保存的一侧。 */
export function previewAutomationSchedule(input: unknown, after: string, through: string, limit = 20): AutomationSchedulePreview {
  const schedule = parseAutomationSchedule(input), from = isoTime(after), until = isoTime(through);
  if (until <= from || until - from > 366 * DAY || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new Error("automation_schedule_preview_range_invalid");
  const formatter = new Intl.DateTimeFormat("en-CA-u-ca-gregory-nu-latn", { timeZone: schedule.timeZone,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const [hour, minute] = schedule.localTime.split(":").map(Number);
  const starts = isoTime(schedule.startsAt), ends = schedule.endsAt === null ? Infinity : isoTime(schedule.endsAt);
  const all: AutomationScheduleOccurrence[] = [], skippedMissingDates: string[] = [];
  for (let day = Math.floor(from / DAY) * DAY - DAY; day <= until + DAY; day += DAY) {
    const date = new Date(day);
    // date表示目标当地日期，UTC仅作日历算术；实际触发时刻仍由下方tzdb换算。
    if (!schedule.weekdays.includes(date.getUTCDay()) || (schedule.monthDays && !schedule.monthDays.includes(date.getUTCDate()))) continue;
    const desired = day + hour * 3_600_000 + minute * MINUTE, offsets = new Set<number>();
    // 两侧偏移均从同一实际tzdb读取，涵盖30分钟DST及跨日切换；不硬编码一小时夏令时。
    for (let probe = desired - 36 * 3_600_000; probe <= desired + 36 * 3_600_000; probe += 6 * 3_600_000) {
      const p = localParts(formatter, probe);
      offsets.add(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - probe);
    }
    const candidates = [...offsets].map(offset => desired - offset).filter(time => {
      const p = localParts(formatter, time);
      return p.year === date.getUTCFullYear() && p.month === date.getUTCMonth() + 1 && p.day === date.getUTCDate()
        && p.hour === hour && p.minute === minute && p.second === 0;
    }).sort((a, b) => a - b);
    const localDate = date.toISOString().slice(0, 10);
    if (!candidates.length) {
      if (desired > from && desired <= until && desired >= starts && desired < ends) skippedMissingDates.push(localDate);
      continue;
    }
    const at = schedule.repeatedTime === "earlier" ? candidates[0] : candidates[candidates.length - 1];
    if (at <= from || at > until || at < starts || at >= ends) continue;
    all.push({ at: new Date(at).toISOString(), localDate, localTime: schedule.localTime, timeZone: schedule.timeZone,
      offsetMinutes: (desired - at) / MINUTE, selection: candidates.length === 1 ? "only" : schedule.repeatedTime });
  }
  all.sort((a, b) => a.at.localeCompare(b.at));
  return { occurrences: all.slice(0, limit), skippedMissingDates, truncated: all.length > limit,
    policies: { missingTime: schedule.missingTime, repeatedTime: schedule.repeatedTime, catchUp: schedule.catchUp,
      catchUpLimit: schedule.catchUpLimit, catchUpHours: schedule.catchUpHours, overlap: schedule.overlap } };
}

/** cursor由持久事务推进；过长停机先截到明确补跑窗口，不逐分钟追补历史。skip只接受最近60秒。 */
export function dueAutomationSchedule(input: unknown, cursor: string, now: string): AutomationSchedulePreview {
  const schedule = parseAutomationSchedule(input), end = isoTime(now), previous = isoTime(cursor);
  if (previous >= end) return { occurrences: [], skippedMissingDates: [], truncated: false,
    policies: { missingTime: schedule.missingTime, repeatedTime: schedule.repeatedTime, catchUp: schedule.catchUp,
      catchUpLimit: schedule.catchUpLimit, catchUpHours: schedule.catchUpHours, overlap: schedule.overlap } };
  const window = schedule.catchUp === "skip" ? MINUTE : schedule.catchUpHours * 3_600_000;
  const from = Math.max(previous, end - window);
  const result = previewAutomationSchedule(schedule, new Date(from).toISOString(), now, 100);
  const maximum = schedule.catchUp === "bounded" ? schedule.catchUpLimit : 1;
  const occurrences = result.occurrences.slice(-maximum);
  return { ...result, occurrences, truncated: result.truncated || occurrences.length < result.occurrences.length || from > previous };
}

/** 有界日历计算。预览与调度按同一 IANA 当地日期核对星期和可选月内日期。 */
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
  if (schedule.timeZone !== "UTC")
    schedule.timeZone = new Intl.DateTimeFormat("en-CA", { timeZone: schedule.timeZone }).resolvedOptions().timeZone;
  if (new Set(schedule.weekdays).size !== schedule.weekdays.length) throw new Error("automation_schedule_weekday_duplicate");
  if (schedule.monthDays && new Set(schedule.monthDays).size !== schedule.monthDays.length)
    throw new Error("automation_schedule_month_day_duplicate");
  const starts = isoTime(schedule.startsAt);
  if (schedule.endsAt !== null && isoTime(schedule.endsAt) <= starts) throw new Error("automation_schedule_end_invalid");
  return schedule;
}

function localCandidates(timeZone: string) {
  if (timeZone === "UTC") return (desired: number) => [desired];
  const formatter = new Intl.DateTimeFormat("en-US-u-nu-latn", {
    timeZone, hour: "2-digit", hourCycle: "h23", timeZoneName: "longOffset"
  });
  // 相邻日期的探测窗口重叠。只在同一次有界计算内复用同一时刻的偏移。
  const offsets = new Map<number, number>();
  const offsetAt = (time: number) => {
    const known = offsets.get(time);
    if (known !== undefined) return known;
    // Historical IANA offsets can include seconds. Read the zone part only,
    // without round-tripping a local calendar date through the host time zone.
    const zone = formatter.formatToParts(time).find(part => part.type === "timeZoneName")?.value;
    const match = zone?.match(/^GMT(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/u);
    if (!match) throw new Error("automation_schedule_offset_unavailable");
    const [, sign, hours = "0", minutes = "0", seconds = "0"] = match;
    const offset = (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * (sign === "-" ? -1000 : 1000);
    offsets.set(time, offset);
    return offset;
  };
  return (desired: number) => {
    const nearby = new Set<number>();
    for (let probe = desired - 1.5 * DAY; probe <= desired + 1.5 * DAY; probe += DAY / 4) nearby.add(offsetAt(probe));
    // 候选时刻必须能还原为原本地时刻，涵盖半小时 DST 和跨日变更。
    return [...nearby].map(offset => desired - offset).filter(at => at + offsetAt(at) === desired).sort((a, b) => a - b);
  };
}

/** 最多覆盖366个自然日、100个返回项；DST缺失跳过，重复时刻只选择已保存的一侧。 */
export function previewAutomationSchedule(input: unknown, after: string, through: string, limit = 20): AutomationSchedulePreview {
  return preview(parseAutomationSchedule(input), isoTime(after), isoTime(through), limit);
}

function preview(schedule: AutomationSchedule, from: number, until: number, limit: number): AutomationSchedulePreview {
  if (until <= from || until - from > 366 * DAY || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new Error("automation_schedule_preview_range_invalid");
  const candidatesAt = localCandidates(schedule.timeZone);
  const [hour, minute] = schedule.localTime.split(":").map(Number);
  const starts = isoTime(schedule.startsAt), ends = schedule.endsAt === null ? Infinity : isoTime(schedule.endsAt);
  const all: AutomationScheduleOccurrence[] = [], skippedMissingDates: string[] = [];
  const firstDay = Math.floor(Math.max(from, starts) / DAY) * DAY - DAY;
  const lastDay = Math.min(until, ends) + DAY;
  for (let day = firstDay; day <= lastDay; day += DAY) {
    const date = new Date(day);
    // 这里的 UTC 字段表示目标时区的日历日。短月缺少的日期自然跳过。
    if (!schedule.weekdays.includes(date.getUTCDay()) || (schedule.monthDays && !schedule.monthDays.includes(date.getUTCDate()))) continue;
    const desired = day + hour * 3_600_000 + minute * MINUTE;
    const candidates = candidatesAt(desired);
    const localDate = date.toISOString().slice(0, 10);
    if (!candidates.length) {
      if (desired > from && desired <= until && desired >= starts && desired < ends) skippedMissingDates.push(localDate);
      continue;
    }
    const at = schedule.repeatedTime === "earlier" ? candidates[0] : candidates[candidates.length - 1];
    if (at <= from || at > until || at < starts || at >= ends) continue;
    all.push({ at: new Date(at).toISOString(), localDate, localTime: schedule.localTime, timeZone: schedule.timeZone,
      offsetMinutes: (desired - at) / MINUTE, selection: candidates.length === 1 ? "only" : schedule.repeatedTime });
    // UTC has neither missing local dates nor repeated times. Other zones
    // still need the entire window to report skipped dates past the limit.
    if (schedule.timeZone === "UTC" && all.length > limit) break;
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
  const result = preview(schedule, from, end, 100);
  const maximum = schedule.catchUp === "bounded" ? schedule.catchUpLimit : 1;
  const occurrences = result.occurrences.slice(-maximum);
  return { ...result, occurrences, truncated: result.truncated || occurrences.length < result.occurrences.length || from > previous };
}

/** 将 ISO-8601 带时区时间转为 input[type=datetime-local] 的 YYYY-MM-DDTHH:mm 本地值。 */
export function isoToLocalInput(iso: string | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 按设备时区录入，交原合同统一的 UTC 时间；不接受夏令时切换时不存在的时刻。 */
export function localInputToIso(localVal: string): string {
  if (!localVal) return "";
  const d = new Date(localVal);
  if (!Number.isFinite(d.getTime())) return "";
  const iso = d.toISOString();
  return isoToLocalInput(iso) === localVal ? iso : "";
}

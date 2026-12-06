/** The project's datetime-local fields represent Manila wall time (UTC+08:00). */
export function fromManilaInput(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new Error("Choose a valid date and time.");
  const date = new Date(`${value}:00+08:00`);
  if (!Number.isFinite(date.getTime()) || toManilaInput(date.toISOString()) !== value)
    throw new Error("This date or time is not valid.");
  return date.toISOString();
}

export function toManilaInput(iso: string): string {
  if (!Number.isFinite(Date.parse(iso))) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

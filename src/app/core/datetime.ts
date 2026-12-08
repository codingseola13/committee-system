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

export function isSameInstant(a: string, b: string): boolean {
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  return Number.isFinite(aMs) && Number.isFinite(bMs) && aMs === bMs;
}

/**
 * Resolves a Manila datetime-local input to a UTC ISO string.
 * When editing a task whose input still matches the original Manila minute,
 * returns the original ISO timestamp so sub-minute precision is preserved.
 */
export function resolveTaskDueInput(
  dueInput: string,
  originalDueDate?: string,
): string {
  if (
    originalDueDate &&
    Number.isFinite(Date.parse(originalDueDate)) &&
    dueInput === toManilaInput(originalDueDate)
  ) {
    return originalDueDate;
  }
  return fromManilaInput(dueInput);
}

/**
 * Computes the Manila datetime-local `min` attribute for task forms.
 * Uses the next whole minute so every selectable value is strictly in the future,
 * and omits `min` when editing a task whose existing due minute precedes it so an
 * unchanged overdue (or current-minute) deadline stays natively valid.
 */
export function minTaskDueInput(
  originalDueDate?: string,
  now = Date.now(),
): string | null {
  const nextMinute = toManilaInput(
    new Date(Math.floor(now / 60_000) * 60_000 + 60_000).toISOString(),
  );
  if (originalDueDate && Number.isFinite(Date.parse(originalDueDate))) {
    const origInput = toManilaInput(originalDueDate);
    if (origInput && origInput < nextMinute) return null;
  }
  return nextMinute;
}

/**
 * Validates a task form's Manila datetime-local value against the domain rule:
 * new tasks and newly changed deadlines must be strictly in the future, while
 * an unchanged existing due instant is preserved even if overdue.
 */
export function validateTaskDueInput(
  dueInput: string,
  originalDueDate?: string,
  now = Date.now(),
): string {
  if (!dueInput) return "";
  try {
    const resolved = resolveTaskDueInput(dueInput, originalDueDate);
    const dueMs = Date.parse(resolved);
    if (!Number.isFinite(dueMs)) return "Choose a valid Manila date and time.";
    const unchanged =
      !!originalDueDate && isSameInstant(resolved, originalDueDate);
    if (!unchanged && dueMs <= now) return "Due date must be in the future.";
  } catch {
    return "Choose a valid Manila date and time.";
  }
  return "";
}

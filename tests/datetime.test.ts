import test from "node:test";
import assert from "node:assert/strict";
import {
  fromManilaInput,
  isSameInstant,
  minTaskDueInput,
  resolveTaskDueInput,
  toManilaInput,
  validateTaskDueInput,
} from "../src/app/core/datetime.ts";

test("Manila datetime-local value round trips across UTC", () => {
  const value = "2026-12-24T17:45";
  const iso = fromManilaInput(value);
  assert.equal(iso, "2026-12-24T09:45:00.000Z");
  assert.equal(toManilaInput(iso), value);
});
test("midnight and boundary dates are preserved in Manila", () => {
  assert.equal(toManilaInput("2026-12-31T16:00:00.000Z"), "2027-01-01T00:00");
});
test("datetime-local conversion rejects invalid or nonexistent values", () => {
  assert.throws(() => fromManilaInput(""));
  assert.throws(() => fromManilaInput("2026-02-30T12:00"));
  assert.throws(() => fromManilaInput("2026-04-11T29:99"));
  assert.throws(() => fromManilaInput("12/24/2026 17:45"));
});

test("AUD-16: task form due-date helpers preserve unchanged overdue precision and reject newly selected past dates", () => {
  const now = Date.parse("2026-12-08T11:06:30.000Z"); // 2026-12-08T19:06:30 Manila
  const overdueWithSeconds = "2026-12-01T09:00:37.500Z"; // 2026-12-01T17:00 Manila
  const sameMinuteFuture = "2026-12-08T11:06:45.000Z"; // 2026-12-08T19:06 Manila (+15s)
  const futureDue = "2026-12-10T09:00:45.000Z"; // 2026-12-10T17:00 Manila

  assert.equal(isSameInstant("2026-12-01T09:00:00.000Z", "2026-12-01T17:00:00+08:00"), true);
  assert.equal(isSameInstant("2026-12-01T09:00:37.500Z", "2026-12-01T09:00:00.000Z"), false);

  // New task creation: min is strictly the next whole Manila minute; current & past minutes fail.
  assert.equal(minTaskDueInput(undefined, now), "2026-12-08T19:07");
  assert.equal(minTaskDueInput(undefined, Date.parse("2026-12-08T11:07:00.000Z")), "2026-12-08T19:08");
  assert.equal(validateTaskDueInput("2026-12-08T19:06", undefined, now), "Due date must be in the future.");
  assert.equal(validateTaskDueInput("2026-12-01T17:00", undefined, now), "Due date must be in the future.");
  assert.equal(validateTaskDueInput("2026-12-08T19:07", undefined, now), "");

  // Editing an overdue task: min is omitted so prefilled value stays natively valid; unchanged input preserves sub-minute ISO instant.
  assert.equal(minTaskDueInput(overdueWithSeconds, now), null);
  const prefilledOverdue = toManilaInput(overdueWithSeconds);
  assert.equal(prefilledOverdue, "2026-12-01T17:00");
  assert.equal(resolveTaskDueInput(prefilledOverdue, overdueWithSeconds), overdueWithSeconds);
  assert.equal(validateTaskDueInput(prefilledOverdue, overdueWithSeconds, now), "");

  // Editing an overdue task to a different past minute (earlier, later, or current minute) is rejected.
  assert.equal(validateTaskDueInput("2026-12-01T16:59", overdueWithSeconds, now), "Due date must be in the future.");
  assert.equal(validateTaskDueInput("2026-12-01T17:01", overdueWithSeconds, now), "Due date must be in the future.");
  assert.equal(validateTaskDueInput("2026-12-08T19:06", overdueWithSeconds, now), "Due date must be in the future.");

  // Editing an overdue task to a new future minute succeeds and resolves to the new UTC ISO instant.
  assert.equal(validateTaskDueInput("2026-12-08T19:07", overdueWithSeconds, now), "");
  assert.equal(resolveTaskDueInput("2026-12-08T19:07", overdueWithSeconds), "2026-12-08T11:07:00.000Z");

  // Editing a task due later in the current minute omits min and preserves exact sub-minute instant when unchanged.
  assert.equal(minTaskDueInput(sameMinuteFuture, now), null);
  assert.equal(resolveTaskDueInput("2026-12-08T19:06", sameMinuteFuture), sameMinuteFuture);
  assert.equal(validateTaskDueInput("2026-12-08T19:06", sameMinuteFuture, now), "");
  assert.equal(validateTaskDueInput("2026-12-08T19:05", sameMinuteFuture, now), "Due date must be in the future.");

  // Editing a future task keeps the next-minute min bound and still preserves seconds when unchanged.
  assert.equal(minTaskDueInput(futureDue, now), "2026-12-08T19:07");
  assert.equal(resolveTaskDueInput("2026-12-10T17:00", futureDue), futureDue);
  assert.equal(validateTaskDueInput("2026-12-10T17:00", futureDue, now), "");
  assert.equal(validateTaskDueInput("2026-12-01T17:00", futureDue, now), "Due date must be in the future.");
  assert.equal(validateTaskDueInput("bad-input", futureDue, now), "Choose a valid Manila date and time.");
});

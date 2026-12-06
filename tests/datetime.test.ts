import test from "node:test";
import assert from "node:assert/strict";
import { fromManilaInput, toManilaInput } from "../src/app/core/datetime.ts";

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

import { test } from "node:test";
import assert from "node:assert/strict";
import { lastSlot, parseSlot, tipText } from "../src/weekly-tip.js";
import { LANGS } from "../src/config.js";

test("default slot is Monday 13:00 UTC (20:00 Bangkok)", () => {
  assert.deepEqual(parseSlot(undefined), { day: 1, minute: 780 });
  assert.deepEqual(parseSlot("3@08:30"), { day: 3, minute: 510 });
  assert.deepEqual(parseSlot("9@99:00"), { day: 1, minute: 780 });
});

test("lastSlot finds the latest Monday 13:00 UTC", () => {
  const slot = parseSlot(undefined);
  // Mon 7 Dec 2026 04:48 UTC -> the week before, Mon 30 Nov 13:00.
  assert.equal(new Date(lastSlot(Date.UTC(2026, 11, 7, 4, 48), slot)).toISOString(), "2026-11-30T13:00:00.000Z");
  assert.equal(new Date(lastSlot(Date.UTC(2026, 11, 7, 13, 0), slot)).toISOString(), "2026-12-07T13:00:00.000Z");
  assert.equal(new Date(lastSlot(Date.UTC(2026, 11, 10, 1, 0), slot)).toISOString(), "2026-12-07T13:00:00.000Z");
});

test("every language has the tip, links help and stays under 2000 characters", () => {
  for (const l of LANGS) {
    const t = tipText(l, "<#123>");
    assert.ok(t.includes("<#123>"), l);
    assert.ok(!t.includes("{help}"), l);
    assert.ok(t.length < 1900, l);
  }
});

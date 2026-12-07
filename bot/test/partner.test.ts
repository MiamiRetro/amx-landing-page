import assert from "node:assert/strict";
import { test } from "node:test";
import { limitText, nextAllowed, PARTNER_EVERY_MS } from "../src/partner.js";

test("a partner's first post is allowed, a second inside 7 days is not", () => {
  const t0 = Date.UTC(2026, 11, 7, 12);
  assert.equal(nextAllowed(undefined, t0), null);
  assert.equal(nextAllowed(t0, t0 + 60_000), t0 + PARTNER_EVERY_MS);
  assert.equal(nextAllowed(t0, t0 + PARTNER_EVERY_MS - 1), t0 + PARTNER_EVERY_MS);
  assert.equal(nextAllowed(t0, t0 + PARTNER_EVERY_MS), null);
});

test("the limit DM names the channel and when the next post opens", () => {
  const text = limitText(Date.UTC(2026, 11, 14, 12), "123");
  assert.match(text, /<#123>/);
  assert.match(text, /<t:\d+:R>/);
  assert.match(text, /one per week/);
});

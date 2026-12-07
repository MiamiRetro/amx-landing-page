import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCountry, waitlistModal, WAITLIST_MODAL } from "../src/waitlist.js";
import { guideText } from "../src/i18n/guide.js";

test("cleanCountry trims and collapses spaces", () => {
  assert.equal(cleanCountry("  United   States \n"), "United States");
  assert.equal(cleanCountry("x".repeat(80)).length, 56);
});

test("waitlist modal has its id and two fields", () => {
  const m = waitlistModal().toJSON();
  assert.equal(m.custom_id, WAITLIST_MODAL);
  assert.equal(m.components.length, 2);
});

test("guide no longer routes the UK to the partner exchanges", () => {
  for (const lang of ["en", "es", "ru", "zh"] as const) {
    assert.ok(!guideText(lang).regionEurope.includes("🇬🇧"), lang);
  }
  assert.ok(guideText("ko").waitlistButton.length > 0, "new keys fall back to English");
});

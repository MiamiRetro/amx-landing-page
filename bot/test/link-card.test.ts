import assert from "node:assert/strict";
import { test } from "node:test";
import { ChannelType } from "discord.js";
import { LANGS } from "../src/config.js";
import { linkCard, postLinkCards } from "../src/verify/link-card.js";
import { handleAddUidSubmit, handleVerifyButton, VERIFY_ADD_MODAL, VERIFY_BUTTON, VERIFY_MODAL } from "../src/verify/panel.js";

test("every language has a card that fits, names the help-desk and carries the Verify button", () => {
  for (const lang of LANGS) {
    const c = linkCard(lang, "<#9>");
    assert.ok(c.content.length <= 2000 && c.content.includes("<#9>") && !/[{}]/.test(c.content), lang);
    const b = c.components[0].components[0].toJSON() as { custom_id: string; label: string };
    assert.equal(b.custom_id, VERIFY_BUTTON);
    assert.ok(b.label.length <= 80, lang);
  }
});

async function press(verified: boolean, uids: unknown[]) {
  const seen: { modal?: string; reply?: string } = {};
  const i: any = {
    inCachedGuild: () => true, user: { id: "u" }, guild: { members: { fetch: async () => ({}) } },
    showModal: async (m: any) => { seen.modal = m.toJSON().custom_id; }, reply: async (r: any) => { seen.reply = r.content; },
  };
  await handleVerifyButton(i, { verify: { exchanges: ["blofin"] } as any, roles: { isVerified: () => verified } as any, uidsOf: async () => uids as any });
  return seen;
}

test("a member with no UID goes straight to the link form, one with UIDs sees them, a newcomer verifies", async () => {
  assert.deepEqual(await press(true, []), { modal: VERIFY_ADD_MODAL });
  const linked = await press(true, [{ exchange: "blofin", uid: "12345678" }]);
  assert.equal(linked.modal, undefined);
  assert.match(linked.reply!, /5678/);
  assert.deepEqual(await press(false, []), { modal: VERIFY_MODAL });
});

test("re-posting pins the new card and removes the old one, and a failed pin still counts as posted", async () => {
  const settings = new Map([["link_card:msg:en", "c-en:old"]]);
  const deleted: string[] = [];
  let pinned = 0;
  const channel = (id: string) => ({
    id, type: ChannelType.GuildText, isTextBased: () => true, messages: { delete: async (m: string) => void deleted.push(m) },
    send: async () => ({ id: `new-${id}`, pin: async () => { if (id === "c-zh") throw new Error("no permission"); pinned++; } }),
  });
  const r = await postLinkCards({
    guild: { id: "g", channels: { fetch: async (id: string) => channel(id) } } as any,
    db: { getSetting: async (_: string, k: string) => settings.get(k) ?? null, setSetting: async (_: string, k: string, v: string) => void settings.set(k, v) } as any,
    groups: { groups: [{ name: "General", members: [{ lang: "en", channel_id: "c-en" }, { lang: "zh", channel_id: "c-zh" }] }] } as any,
  });
  assert.deepEqual(r, { posted: ["en", "zh"], unpinned: ["zh"] });
  assert.deepEqual(deleted, ["old"]);
  assert.equal(pinned, 1);
  assert.equal(settings.get("link_card:msg:en"), "c-en:new-c-en");
});

test("a member whose UID isn't ours is told their access doesn't change", async () => {
  let said = "";
  const i: any = {
    inCachedGuild: () => true, user: { id: "u" }, guild: { members: { fetch: async () => ({ guild: { id: "g" } }) } }, deferReply: async () => {},
    fields: { getStringSelectValues: () => ["bybit"], getTextInputValue: () => "12345678" }, editReply: async (r: any) => { said = r.content; },
  };
  await handleAddUidSubmit(i, {
    verify: { addUid: async () => ({ exchange: "bybit", uid: "12345678", outcome: "not_referred" }) } as any,
    roles: { isVerified: () => true, langOf: () => "en" } as any, memberRoleId: null, uidsOf: async () => [],
  });
  assert.match(said, /access here doesn't change/);
  assert.doesNotMatch(said, /cannot let you in/);
});
